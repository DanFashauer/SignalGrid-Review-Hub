import {
  GraphPostureConnector,
  guardReadOnly,
  type GraphConnectorConfig,
  type GraphHttpResponse,
  type GraphRequest,
  type GraphTransport,
} from "./posture-connector";
import { GraphConnectorError } from "./types";
import { createGraphClientCredentialTokenFetcher, type GraphTokenTransport } from "./client-credential";

export * from "./types";
export * from "./posture-connector";
export * from "./conditional-access";
export * from "./client-credential";
export { parseMinimumOsVersions, toEstateSubjects, type GraphEstateMapping, type MinimumOsVersions } from "./estate";
export { createMockGraphTransport, type MockGraphOptions } from "./mock-transport";
export {
  createFixtureGraphPostureConnector,
  FIXTURE_GRAPH_TOKEN,
  FIXTURE_GRAPH_USERS,
  FIXTURE_GRAPH_RISKY_USERS,
  FIXTURE_GRAPH_DEVICES,
} from "./fixtures";

import { createFixtureGraphPostureConnector } from "./fixtures";

/**
 * Opt-in renewal; the resolver below uses it for client credentials, never for a fixed token.
 * `now` returns milliseconds. Token lifetime is measured from fetch start, so
 * time spent acquiring it cannot extend its validity. Short-lived tokens serve
 * the current waiting batch, but are renewed on the next separate read.
 */
export function createRenewingGraphTransport(
  inner: GraphTransport,
  now: () => number,
  fetchToken: () => Promise<{ accessToken: string; expiresInSeconds: number }>,
  tokenFetchTimeoutMs = 10_000,
): GraphTransport {
  type Token = { accessToken: string; expiresAt: number; renewAt: number };
  let cached: Token | undefined;
  let pending: Promise<Token> | undefined;
  const authFailed = () => new GraphConnectorError("auth_failed", "Graph token acquisition failed.");
  const clock = (): number => {
    try {
      const value = now();
      if (Number.isFinite(value)) return value;
    } catch { /* Do not expose a caller's error or credentials. */ }
    throw authFailed();
  };

  const getToken = async (): Promise<Token> => {
    if (cached && clock() < cached.renewAt) return cached;
    if (pending) return pending;
    cached = undefined; // A failed renewal must never fall back to an old token.
    pending = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!Number.isFinite(tokenFetchTimeoutMs) || tokenFetchTimeoutMs <= 0 || tokenFetchTimeoutMs > 2_147_483_647) throw authFailed();
        const started = clock();
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(authFailed()), tokenFetchTimeoutMs);
        });
        const result = await Promise.race([Promise.resolve().then(fetchToken), deadline]);
        if (typeof result?.accessToken !== "string" || result.accessToken.trim() === "" ||
            !Number.isFinite(result.expiresInSeconds) || result.expiresInSeconds <= 0) throw authFailed();
        const expiresAt = started + result.expiresInSeconds * 1000;
        if (!Number.isFinite(expiresAt) || expiresAt <= clock()) throw authFailed();
        // Only the winning race can populate the cache: a timed-out provider's
        // late success cannot overwrite a later successful acquisition.
        cached = { accessToken: result.accessToken, expiresAt, renewAt: expiresAt - 300_000 };
        return cached;
      } catch (err) {
        if (err instanceof GraphTokenTooWide) throw err; // Our own fixed text.
        throw authFailed(); // No provider text, token, or original cause escapes.
      } finally {
        clearTimeout(timer);
      }
    })();
    try {
      return await pending;
    } finally {
      pending = undefined; // Rejections and timeouts are not remembered.
    }
  };

  return async (req) => {
    guardReadOnly(req.method); // Refuse writes before any token acquisition.
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => name.toLowerCase() !== "authorization"));
    let used = await getToken();
    for (let attempt = 0; ; attempt += 1) {
      if (clock() >= used.expiresAt) throw authFailed();
      let res: GraphHttpResponse;
      try {
        res = await inner({ ...req, headers: { ...headers, authorization: `Bearer ${used.accessToken}` } });
      } catch {
        // A transport may include request headers in its error text.
        throw new GraphConnectorError("upstream_error", "Graph read failed.");
      }
      if (res.status !== 401) return res; // A 403 needs permission, not renewal.
      // A delayed 401 for an old generation must not evict its replacement.
      if (cached === used) cached = undefined;
      if (attempt === 1) return res;
      // Reuse another read's replacement even when its short lifetime puts it
      // inside the renewal margin. It still must not have expired.
      used = cached && clock() < cached.expiresAt ? cached : await getToken();
    }
  };
}

/**
 * Gated resolution of the read-only Graph posture connector, mirroring the
 * product's live-integration policy exactly: dev and alpha NEVER make live
 * vendor calls; beta and prod may, but ONLY when SIGNALGRID_LIVE_INTEGRATIONS is
 * "true" AND a credential is configured: a read-only access token, or the three
 * client-credential settings, which renew by themselves. In every other case this
 * returns `{ mode: "fixture" }` — and, since the launch-seam work, a WORKING
 * connector over the committed fixture dataset, so a fixture-mode caller runs
 * the same sync → normalize → decide pipeline a live one does, deterministic and
 * offline. `mode` remains the source of truth for what the data IS: a fixture
 * connector serves synthetic posture, never a tenant's.
 */
export type GraphConnectorResolution =
  /** `credentialRef` names the setting that holds the credential, never its value. */
  | { mode: "live"; connector: GraphPostureConnector; credentialRef: string }
  | { mode: "fixture"; reason: string; connector: GraphPostureConnector };

export function resolveGraphPostureConnector(
  env: NodeJS.ProcessEnv = process.env,
  transportOverride?: GraphTransport,
  renewal: { now?: () => number; tokenTransport?: GraphTokenTransport } = {},
): GraphConnectorResolution {
  const fixture = (reason: string): GraphConnectorResolution => ({
    mode: "fixture",
    reason,
    connector: createFixtureGraphPostureConnector(),
  });
  const accessToken = env.GRAPH_ACCESS_TOKEN?.trim();
  const baseUrl = env.GRAPH_BASE_URL?.trim() || undefined;
  // Checked before the gate: a half-filled credential never ends in demo data.
  const client = graphClientCredential(env, accessToken, baseUrl);
  const tier = (env.SIGNALGRID_TIER ?? "dev").toLowerCase();
  const liveTier = tier === "beta" || tier === "prod";
  if (!liveTier) {
    return fixture(`tier "${tier}" never makes live vendor calls`);
  }
  if (env.SIGNALGRID_LIVE_INTEGRATIONS !== "true") {
    return fixture("SIGNALGRID_LIVE_INTEGRATIONS is not 'true'");
  }
  const transport = transportOverride ?? defaultGraphTransport;
  if (client) {
    const fetchToken = createGraphClientCredentialTokenFetcher(client, renewal.tokenTransport ?? graphTokenTransport);
    const readOnlyToken = async () => {
      const token = await fetchToken();
      if (!isReadOnlyGraphToken(token.accessToken)) throw new GraphTokenTooWide();
      return token;
    };
    return {
      mode: "live",
      credentialRef: "env:GRAPH_CLIENT_SECRET",
      // The wrapper puts the current token on every read; the connector holds none.
      connector: new GraphPostureConnector(
        { accessToken: "", baseUrl },
        createRenewingGraphTransport(transport, renewal.now ?? Date.now, readOnlyToken),
      ),
    };
  }
  if (!accessToken) {
    return fixture("GRAPH_ACCESS_TOKEN is not set");
  }
  if (/[^\x21-\x7e]/.test(accessToken)) {
    // Refused here, because the request itself would fail with the token in its error text.
    throw new GraphConnectorError("auth_failed", "GRAPH_ACCESS_TOKEN holds a space, a line break or another character no token has.");
  }
  const config: GraphConnectorConfig = { accessToken, baseUrl };
  return {
    mode: "live",
    credentialRef: "env:GRAPH_ACCESS_TOKEN",
    connector: new GraphPostureConnector(config, transport),
  };
}

/**
 * The client-credential settings, or undefined when none is set. Anything in between
 * refuses, so a typing error cannot start a deployment on demo data. Messages name
 * settings, never values.
 */
function graphClientCredential(env: NodeJS.ProcessEnv, accessToken: string | undefined, baseUrl: string | undefined) {
  const names = ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET"] as const;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length === names.length) return undefined;
  if (missing.length > 0) {
    throw new GraphConnectorError("auth_failed", `Graph client credentials are incomplete: ${missing.join(", ")} not set.`);
  }
  if (accessToken) {
    throw new GraphConnectorError("auth_failed", "GRAPH_ACCESS_TOKEN and the Graph client credentials are both set; keep one.");
  }
  // The sign-in address and the scope are those of Microsoft's worldwide cloud, and
  // its token belongs to no other host.
  if (baseUrl !== undefined && !/^https:\/\/graph\.microsoft\.com(?:\/|$)/i.test(baseUrl)) {
    throw new GraphConnectorError("auth_failed", "Graph client credentials work only with GRAPH_BASE_URL on https://graph.microsoft.com.");
  }
  const [tenantId, clientId, clientSecret] = names.map((name) => env[name]!.trim()) as [string, string, string];
  return { tenantId, clientId, clientSecret };
}

/** Every permission the connector uses. A token that carries any other is refused. */
const READ_PERMISSIONS = new Set(["User.Read.All", "DeviceManagementManagedDevices.Read.All", "IdentityRiskyUser.Read.All"]);

/** The entry Microsoft puts in `wids` when an application holds no directory role. */
const NO_DIRECTORY_ROLE = "0997a1d0-0d1d-4acb-b408-d5ca73121e90";

/** Kept apart from a failed sign-in, so an operator can see which of the two it is. */
class GraphTokenTooWide extends GraphConnectorError {
  constructor() {
    super("auth_failed", "Graph token refused: it must hold only the three read permissions and no directory role.");
  }
}

/**
 * True only when the token holds nothing but the connector's read permissions. An
 * application gets all it was granted, so the grant is checked and not only the
 * request. No signature check: the token comes straight from Microsoft's sign-in
 * address. A token that cannot be read, or names no permission, is refused.
 */
function isReadOnlyGraphToken(accessToken: string): boolean {
  try {
    const claims = JSON.parse(Buffer.from(accessToken.split(".")[1]!, "base64url").toString("utf8")) as Record<string, unknown>;
    const { roles, wids = [], scp } = claims;
    return Array.isArray(roles) && roles.length > 0 && roles.every((role) => READ_PERMISSIONS.has(role)) &&
      Array.isArray(wids) && wids.every((id) => id === NO_DIRECTORY_ROLE) && scp === undefined;
  } catch {
    return false;
  }
}

/** Real token request. Aborted at the fetcher's time limit, and never redirected. */
export const graphTokenTransport: GraphTokenTransport = async (req) => {
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
    redirect: req.redirect,
    signal: req.signal,
  });
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/** Real transport: a GET with a hard timeout so a hung Graph can't stall a caller. */
const defaultGraphTransport: GraphTransport = async (req: GraphRequest): Promise<GraphHttpResponse> => {
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    redirect: "error", // Another address must not answer for Graph.
    signal: AbortSignal.timeout(10000),
  });
  return { status: res.status, ok: res.ok, json: () => res.json() };
};
