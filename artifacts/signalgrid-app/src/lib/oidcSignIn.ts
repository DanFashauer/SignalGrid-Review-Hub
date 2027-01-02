/**
 * Browser sign-in by authorization code with PKCE S256
 * (`docs/AUTHENTICATION_AND_CREDENTIAL_ARCHITECTURE.md`). No UI: the console calls
 * it from `companySignIn.ts`.
 *
 * The access token is kept in memory only, until it expires. No refresh token is
 * requested or kept. The API stays the only judge of the token: nothing here
 * reads a role or a tenant from it. Every failure throws a named reason and
 * leaves no token. A server-held session would be stronger and is not this.
 */

export interface OidcConfig {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  redirectUri: string;
  scope: string;
}

export interface OidcDeps {
  fetch: typeof fetch;
  /** Milliseconds since the epoch. */
  now: () => number;
  randomBytes: (length: number) => Uint8Array;
  /** Must survive the redirect to the provider: `sessionStorage` in a browser. */
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

export type OidcRefusal =
  | "insecure_endpoint"
  | "state_mismatch"
  | "provider_error"
  | "no_code"
  | "token_unreachable"
  | "token_http"
  | "token_not_json"
  | "no_access_token"
  | "not_bearer"
  | "bad_expires_in";

/** The reason is the whole message: no token, code or provider text goes into it. */
export class OidcSignInError extends Error {
  readonly code: OidcRefusal;
  constructor(code: OidcRefusal) {
    super(`sign-in refused: ${code}`);
    this.name = "OidcSignInError";
    this.code = code;
  }
}

const STATE_KEY = "signalgrid.oidc.state";
const VERIFIER_KEY = "signalgrid.oidc.verifier";

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function requireHttps(endpoint: string): void {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new OidcSignInError("insecure_endpoint");
  }
  if (url.protocol === "https:") return;
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return;
  throw new OidcSignInError("insecure_endpoint");
}

export function createOidcSignIn(config: OidcConfig, deps: OidcDeps) {
  requireHttps(config.authorizationEndpoint);
  requireHttps(config.tokenEndpoint);

  let held: { token: string; expiresAt: number } | null = null;

  /** Returns the URL to send the browser to. */
  async function start(): Promise<string> {
    held = null;
    const state = base64url(deps.randomBytes(32));
    const verifier = base64url(deps.randomBytes(32));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    deps.storage.setItem(STATE_KEY, state);
    deps.storage.setItem(VERIFIER_KEY, verifier);

    const url = new URL(config.authorizationEndpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", config.redirectUri);
    // `offline_access` is how a refresh token is asked for, so it never goes out.
    url.searchParams.set("scope", config.scope.split(/\s+/).filter((s) => s && s !== "offline_access").join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", base64url(new Uint8Array(digest)));
    url.searchParams.set("code_challenge_method", "S256");
    return url.toString();
  }

  /** Takes the URL the provider redirected to, and exchanges its code once. */
  async function finish(callbackUrl: string): Promise<void> {
    held = null;
    const params = new URL(callbackUrl).searchParams;
    const state = deps.storage.getItem(STATE_KEY);
    const verifier = deps.storage.getItem(VERIFIER_KEY);
    if (!state || !verifier || params.get("state") !== state) throw new OidcSignInError("state_mismatch");
    // Before the exchange, so a callback works once.
    deps.storage.removeItem(STATE_KEY);
    deps.storage.removeItem(VERIFIER_KEY);
    if (params.has("error")) throw new OidcSignInError("provider_error");
    const code = params.get("code");
    if (!code) throw new OidcSignInError("no_code");

    // Counted from before the request, so the token never outlives its grant.
    const issuedAt = deps.now();
    let response: Response;
    try {
      response = await deps.fetch(config.tokenEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: config.redirectUri,
          client_id: config.clientId,
          code_verifier: verifier,
        }).toString(),
        credentials: "omit",
        // A redirect could carry the code and verifier somewhere unchecked.
        redirect: "error",
      });
    } catch {
      throw new OidcSignInError("token_unreachable");
    }
    if (!response.ok) throw new OidcSignInError("token_http");
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new OidcSignInError("token_not_json");
    }

    const { access_token, token_type, expires_in } = (body ?? {}) as Record<string, unknown>;
    if (typeof access_token !== "string" || !access_token) throw new OidcSignInError("no_access_token");
    if (typeof token_type !== "string" || token_type.toLowerCase() !== "bearer") throw new OidcSignInError("not_bearer");
    if (typeof expires_in !== "number" || !Number.isFinite(expires_in) || expires_in <= 0) {
      throw new OidcSignInError("bad_expires_in");
    }
    held = { token: access_token, expiresAt: issuedAt + expires_in * 1000 };
  }

  /** Hands over the access token and its end (milliseconds since the epoch), once: no copy stays here. */
  function take(): { token: string; endsAt: number } | null {
    const token = tokenSource();
    const endsAt = held?.expiresAt;
    held = null;
    return token === null || endsAt === undefined ? null : { token, endsAt };
  }

  /** Fits `setV1TokenSource`: the access token until it expires, then null. */
  function tokenSource(): string | null {
    // Written so that an unreadable clock (NaN) drops the token.
    if (held && !(deps.now() < held.expiresAt)) held = null;
    return held?.token ?? null;
  }

  return { start, finish, tokenSource, take };
}
