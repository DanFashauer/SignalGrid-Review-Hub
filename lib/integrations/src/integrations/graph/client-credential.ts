import type { GraphHttpResponse } from "./posture-connector";
import { GraphConnectorError } from "./types";

export interface GraphClientCredentialConfig {
  tenantId: string;
  clientId: string;
  /** One current secret only; a staged successor is never tried. */
  clientSecret: string;
}

/** Separate from GraphTransport: this POST goes only to the identity endpoint. */
export interface GraphTokenRequest {
  method: "POST";
  url: string;
  headers: Record<string, string>;
  body: string;
  redirect: "error";
  signal: AbortSignal;
}

/** The injected transport must honor redirect:error and the abort signal. */
export type GraphTokenTransport = (request: GraphTokenRequest) => Promise<GraphHttpResponse>;

/**
 * Opt-in token source for createRenewingGraphTransport; no environment reads,
 * token cache, retries, logging or server wiring. The deadline also covers JSON
 * consumption and settles even when the injected transport ignores cancellation.
 */
export function createGraphClientCredentialTokenFetcher(
  config: GraphClientCredentialConfig,
  transport: GraphTokenTransport,
  timeoutMs = 10_000,
): () => Promise<{ accessToken: string; expiresInSeconds: number }> {
  return async () => {
    const authFailed = () => new GraphConnectorError("auth_failed", "Graph token acquisition failed.");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { tenantId, clientId, clientSecret } = config;
      // Only a literal GUID or DNS name may occupy this single path segment.
      const guid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
      const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
      if (typeof tenantId !== "string" || tenantId !== tenantId.trim() || tenantId.length > 253 ||
          (!guid.test(tenantId) && !domain.test(tenantId)) ||
          typeof clientId !== "string" || clientId.trim() === "" ||
          typeof clientSecret !== "string" || clientSecret.trim() === "" ||
          !Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) throw authFailed();

      const controller = new AbortController();
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(authFailed());
          controller.abort();
        }, timeoutMs);
      });
      const acquire = async () => {
        const res = await transport({
          method: "POST",
          url: `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "client_credentials",
            client_id: clientId,
            client_secret: clientSecret,
            scope: "https://graph.microsoft.com/.default",
          }).toString(),
          redirect: "error",
          signal: controller.signal,
        });
        if (res.status !== 200) throw authFailed();
        const body = await res.json();
        if (typeof body !== "object" || body === null || Array.isArray(body)) throw authFailed();
        const { access_token, expires_in, token_type } = body as Record<string, unknown>;
        if (typeof access_token !== "string" || access_token.trim() === "" ||
            typeof expires_in !== "number" || !Number.isFinite(expires_in) || expires_in <= 0 ||
            typeof token_type !== "string" || token_type.toLowerCase() !== "bearer") throw authFailed();
        return { accessToken: access_token, expiresInSeconds: expires_in };
      };
      return await Promise.race([acquire(), deadline]);
    } catch {
      throw authFailed(); // Never expose provider text, credentials, tenant or cause.
    } finally {
      clearTimeout(timer);
    }
  };
}
