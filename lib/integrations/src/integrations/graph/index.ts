import {
  GraphPostureConnector,
  guardReadOnly,
  type GraphConnectorConfig,
  type GraphHttpResponse,
  type GraphRequest,
  type GraphTransport,
} from "./posture-connector";
import { GraphConnectorError } from "./types";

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
 * Opt-in renewal; the fixed-token resolver below does not use this wrapper.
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
      } catch {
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
 * "true" AND a read-only access token is configured. In every other case this
 * returns `{ mode: "fixture" }` — and, since the launch-seam work, a WORKING
 * connector over the committed fixture dataset, so a fixture-mode caller runs
 * the same sync → normalize → decide pipeline a live one does, deterministic and
 * offline. `mode` remains the source of truth for what the data IS: a fixture
 * connector serves synthetic posture, never a tenant's.
 */
export type GraphConnectorResolution =
  | { mode: "live"; connector: GraphPostureConnector }
  | { mode: "fixture"; reason: string; connector: GraphPostureConnector };

export function resolveGraphPostureConnector(
  env: NodeJS.ProcessEnv = process.env,
  transportOverride?: GraphTransport,
): GraphConnectorResolution {
  const fixture = (reason: string): GraphConnectorResolution => ({
    mode: "fixture",
    reason,
    connector: createFixtureGraphPostureConnector(),
  });
  const tier = (env.SIGNALGRID_TIER ?? "dev").toLowerCase();
  const liveTier = tier === "beta" || tier === "prod";
  if (!liveTier) {
    return fixture(`tier "${tier}" never makes live vendor calls`);
  }
  if (env.SIGNALGRID_LIVE_INTEGRATIONS !== "true") {
    return fixture("SIGNALGRID_LIVE_INTEGRATIONS is not 'true'");
  }
  const accessToken = env.GRAPH_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    return fixture("GRAPH_ACCESS_TOKEN is not set");
  }
  const config: GraphConnectorConfig = {
    accessToken,
    baseUrl: env.GRAPH_BASE_URL?.trim() || undefined,
  };
  return {
    mode: "live",
    connector: new GraphPostureConnector(config, transportOverride ?? defaultGraphTransport),
  };
}

/** Real transport: a GET with a hard timeout so a hung Graph can't stall a caller. */
const defaultGraphTransport: GraphTransport = async (req: GraphRequest): Promise<GraphHttpResponse> => {
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    signal: AbortSignal.timeout(10000),
  });
  return { status: res.status, ok: res.ok, json: () => res.json() };
};
