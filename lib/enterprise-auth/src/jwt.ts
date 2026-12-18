import { createPublicKey, verify as cryptoVerify, type KeyObject } from "node:crypto";
import { decodeBase64Url, decodeJsonSegment } from "./base64url";

/**
 * Fail-closed RS256 JWT verification for the enterprise (OIDC) sign-in path.
 *
 * This is intentionally dependency-free — it uses only Node's built-in `crypto`
 * so it adds no supply-chain surface. It verifies an RS256 (RSASSA-PKCS1-v1_5 +
 * SHA-256) signature against a caller-supplied JWKS and enforces issuer,
 * audience, and time-window claims. Every check defaults to REJECT: a token is
 * accepted only when it passes every gate, mirroring the product's fail-closed
 * posture. The current time is INJECTED (`nowMs`) rather than read from the
 * clock, so the verifier is deterministic and its proof is reproducible.
 *
 * Only `alg: "RS256"` is accepted. `none` and any HMAC algorithm (`HS*`) are
 * rejected outright — this is the standard defense against the algorithm-
 * confusion attack where an attacker submits an `HS256` token signed with the
 * public key as the shared secret.
 */

export interface JwkKey {
  kty: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
}

export interface Jwks {
  keys: JwkKey[];
}

export interface JwtHeader {
  alg: string;
  kid?: string;
  typ?: string;
}

export interface JwtClaims {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  exp?: number;
  nbf?: number;
  iat?: number;
  [claim: string]: unknown;
}

export interface VerifyOptions {
  /** The signing keys to trust (the IdP's published JWKS). */
  jwks: Jwks;
  /** Exact expected `iss`. */
  issuer: string;
  /** Expected audience; token `aud` must contain this value. */
  audience: string;
  /** Current time in ms since epoch — injected for determinism. */
  nowMs: number;
  /** Allowed clock skew for exp/nbf/iat, in seconds. Default 60. */
  clockToleranceSec?: number;
}

export type VerifyResult =
  | { ok: true; claims: JwtClaims; header: JwtHeader }
  | { ok: false; reason: string };

const SUPPORTED_ALG = "RS256";

/**
 * The most clock skew, in seconds, any caller may ask the verifier to forgive. It is
 * skew allowance, not token lifetime: 1e9 would accept a token 31 years past `exp`.
 * Over the cap the verifier REFUSES (it does not clamp). config.ts imports this for
 * the env knob, so there is one number.
 */
export const MAX_CLOCK_TOLERANCE_SEC = 300;

/**
 * Read the `kid` out of a token's header WITHOUT verifying anything.
 *
 * This is deliberately unverified input and is safe for exactly one purpose:
 * telling the JWKS cache which key a caller is about to ask for, so a rotated
 * signing key can be fetched instead of 401ing for the length of the TTL. The
 * value selects WHICH key to try; it never decides whether the token is good.
 * `verifyJwtRs256` still runs the algorithm gate, the signature check and every
 * claim check afterwards, and an attacker naming a `kid` they like gains only
 * the ability to have a different public key fail to verify their signature.
 *
 * Returns undefined for anything malformed — a caller that cannot parse a header
 * has no hint to offer, which is the same position as a token with no `kid`.
 */
export function peekJwtKid(token: string): string | undefined {
  if (typeof token !== "string") return undefined;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return undefined;
  try {
    const header = decodeJsonSegment<JwtHeader>(parts[0]);
    return typeof header.kid === "string" ? header.kid : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read a STABLE CALLER REFERENCE out of a token's payload WITHOUT verifying anything.
 *
 * `iss\nsub` when both are present and non-empty, otherwise undefined. Like
 * `peekJwtKid` this is deliberately unverified input, and like it there is exactly
 * one thing it may be used for: BUCKETING. The `/v1` rate limiter runs UPSTREAM of
 * authentication by design — a 429 must be answerable before a JWKS fetch, and a
 * limiter behind auth cannot throttle the unauthenticated flood it exists for — so
 * it cannot have a verified principal to key on, and keying on the raw bearer gave a
 * refreshed or concurrently-minted JWT a brand-new bucket every time.
 *
 * SAID PLAINLY, because "unverified" has a cost here and it is not zero: a caller who
 * forges `iss`/`sub` can land in another tenant's bucket and consume their quota.
 * That is a throttling nuisance, never an authorization decision — nothing downstream
 * reads this value, and `verifyJwtRs256` still decides who the caller is. It is
 * bounded by the per-address global limiter, which the forger is also subject to.
 * The alternative — a per-token bucket a refresh resets — is a rate limit that does
 * not limit, which is strictly worse.
 */
export function peekJwtCallerRef(token: string): string | undefined {
  if (typeof token !== "string") return undefined;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return undefined;
  try {
    const claims = decodeJsonSegment<JwtClaims>(parts[1]);
    const iss = typeof claims.iss === "string" ? claims.iss.trim() : "";
    const sub = typeof claims.sub === "string" ? claims.sub.trim() : "";
    return iss.length > 0 && sub.length > 0 ? `${iss}\n${sub}` : undefined;
  } catch {
    return undefined;
  }
}

export function verifyJwtRs256(token: string, opts: VerifyOptions): VerifyResult {
  if (typeof token !== "string") {
    return fail("token is not a string");
  }
  // A NaN clock or tolerance (or Infinity) makes the `exp` comparison false, so an
  // EXPIRED token would verify; an unbounded finite tolerance does the same in
  // effect. Refuse whatever the token is, before any key material is touched.
  const toleranceSec = opts.clockToleranceSec ?? 60;
  if (!Number.isFinite(opts.nowMs) || !Number.isFinite(toleranceSec) || toleranceSec > MAX_CLOCK_TOLERANCE_SEC) {
    return fail(`verifier clock inputs refused: nowMs and clockToleranceSec must be finite, clockToleranceSec at most ${MAX_CLOCK_TOLERANCE_SEC}`);
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    return fail("token is not a well-formed JWS (expected 3 non-empty segments)");
  }
  const [headerSeg, payloadSeg, signatureSeg] = parts;

  let header: JwtHeader;
  let claims: JwtClaims;
  try {
    header = decodeJsonSegment<JwtHeader>(headerSeg);
    claims = decodeJsonSegment<JwtClaims>(payloadSeg);
  } catch {
    return fail("header or payload is not valid base64url JSON");
  }
  // Valid JSON is not enough: `null`, a number, a string or an array parses fine
  // and would throw on the first property read. Refuse at the decode boundary.
  if (!isJsonObject(header) || !isJsonObject(claims)) {
    return fail("header or payload is not a JSON object");
  }

  // `alg` and `kid` are echoed into refusal messages; a non-string (an object with a
  // hostile `toString`, say) would throw there. Refuse it before it can be stringified.
  if (typeof header.alg !== "string") {
    return fail("header alg is not a string");
  }
  if (header.kid !== undefined && typeof header.kid !== "string") {
    return fail("header kid is not a string");
  }

  // Algorithm gate FIRST — reject `none`/HMAC before touching key material.
  if (header.alg !== SUPPORTED_ALG) {
    return fail(`unsupported alg "${String(header.alg)}" (only ${SUPPORTED_ALG} is accepted)`);
  }

  const key = selectKey(opts.jwks, header.kid);
  if (!key) {
    return fail(header.kid ? `no JWKS key matches kid "${header.kid}"` : "no usable RSA key in JWKS");
  }

  let publicKey: KeyObject;
  try {
    publicKey = createPublicKey({ key: key as unknown as Record<string, unknown>, format: "jwk" });
  } catch {
    return fail("JWKS key could not be imported as an RSA public key");
  }

  let signatureValid = false;
  try {
    const signingInput = `${headerSeg}.${payloadSeg}`;
    const signature = decodeBase64Url(signatureSeg);
    signatureValid = cryptoVerify(
      "RSA-SHA256",
      Buffer.from(signingInput, "ascii"),
      publicKey,
      signature,
    );
  } catch {
    return fail("signature could not be verified");
  }
  if (!signatureValid) {
    return fail("signature does not match");
  }

  // Signature is valid — now enforce the registered claims. Still fail-closed.
  const tolMs = Math.max(0, toleranceSec) * 1000;
  const now = opts.nowMs;

  // RFC 7519 NumericDate: a FINITE JSON number. `nbf`/`iat` are optional, but a
  // PRESENT one that is not a finite number (a numeric string, null, an object,
  // or `1e999`, which JSON.parse turns into Infinity) refuses the token. Checking
  // them only when `typeof === "number"` let a malformed claim SKIP the time
  // check — an unparseable input loosening the answer (golden rule 2).
  const rawClaims = claims as Record<string, unknown>;
  if (!isNumericDate(rawClaims.exp)) {
    return fail(rawClaims.exp === undefined ? "missing exp claim" : "exp claim is not a finite NumericDate");
  }
  if (rawClaims.nbf !== undefined && !isNumericDate(rawClaims.nbf)) {
    return fail("nbf claim is present but not a finite NumericDate");
  }
  if (rawClaims.iat !== undefined && !isNumericDate(rawClaims.iat)) {
    return fail("iat claim is present but not a finite NumericDate");
  }
  if (typeof claims.exp !== "number") {
    return fail("missing exp claim");
  }
  // freshness: local-by-design — not the sighting-freshness rule — RFC 7519 `exp` validation with the OIDC clock tolerance (`clockToleranceSec`, default 60s, operator-configurable by standard)
  if (now > claims.exp * 1000 + tolMs) {
    return fail("token has expired");
  }
  if (typeof claims.nbf === "number" && now + tolMs < claims.nbf * 1000) {
    return fail("token is not yet valid (nbf)");
  }
  if (typeof claims.iat === "number" && now + tolMs < claims.iat * 1000) {
    return fail("token issued in the future (iat)");
  }
  if (claims.iss !== opts.issuer) {
    return fail(`issuer mismatch (expected "${opts.issuer}")`);
  }
  if (!audienceMatches(claims.aud, opts.audience)) {
    return fail(`audience mismatch (expected "${opts.audience}")`);
  }
  if (typeof claims.sub !== "string" || claims.sub.length === 0) {
    return fail("missing sub claim");
  }

  return { ok: true, claims, header };
}

function selectKey(jwks: Jwks, kid: string | undefined): JwkKey | null {
  const keys = Array.isArray(jwks.keys) ? jwks.keys : [];
  const usable = keys.filter(
    (k) => isJsonObject(k) && k.kty === "RSA" && typeof k.n === "string" && typeof k.e === "string",
  );
  if (usable.length === 0) {
    return null;
  }
  if (kid) {
    return usable.find((k) => k.kid === kid) ?? null;
  }
  // No kid in the header: only safe when the JWKS has exactly one usable key.
  return usable.length === 1 ? usable[0] : null;
}

function isNumericDate(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function audienceMatches(aud: string | string[] | undefined, expected: string): boolean {
  if (typeof aud === "string") {
    return aud === expected;
  }
  if (Array.isArray(aud)) {
    return aud.includes(expected);
  }
  return false;
}

function isJsonObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function fail(reason: string): VerifyResult {
  return { ok: false, reason };
}
