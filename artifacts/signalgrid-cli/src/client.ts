/**
 * The `signalgrid` CLI's only way to learn anything: a request to the /v1 API.
 *
 * The CLI is a CLIENT of the decision core, never a shortcut around it (DR-040,
 * `.claude/skills/cli-anything/SKILL.md`). It decides nothing: every verdict it
 * prints is the one /v1 returned. So every way of NOT getting an answer — no
 * token, no base URL, an unreachable server, a refusal, a body that is not JSON —
 * is an error with a non-zero exit and a message that says which of those it
 * was. None of them is ever rendered as an empty-but-successful result.
 *
 * Read commands are GET-only and never follow redirects. The two write commands
 * (`decide`, `connectors sync`, #212) send one POST each, only with `--allow-write`,
 * and every POST carries an Idempotency-Key.
 */
import { randomUUID } from "node:crypto";

/** Exit codes. Stable: an agent branches on them. */
export const EXIT = {
  ok: 0,
  /** The server answered, but with a refusal or an answer the CLI cannot vouch for. */
  refused: 1,
  /** Usage or configuration error; no request was sent. */
  usage: 2,
  /** No answer was received at all. */
  unreachable: 3,
  /** A write was asked for without `--allow-write`; nothing was sent. */
  writeNotAllowed: 4,
} as const;

export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exit: number,
    /** Machine-readable facts an agent needs to recover (e.g. the idempotency key of a write). */
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export interface Config {
  /** e.g. http://127.0.0.1:8080/api — the prefix /v1 routes hang off. */
  baseUrl: string;
  /** The tenant the operator believes this token belongs to (id or slug). */
  tenant: string;
  token: string;
  /** baseUrl with any userinfo removed — the only form an error message may print. */
  display: string;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Configuration comes from the environment and nowhere else — never from a file
 * in the tree, never from a flag (a token on the command line lands in shell
 * history and `ps`). Missing values refuse; nothing is defaulted.
 */
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const baseUrl = (env["SIGNALGRID_BASE_URL"] ?? "").trim();
  const tenant = (env["SIGNALGRID_TENANT"] ?? "").trim();
  const token = (env["SIGNALGRID_TOKEN"] ?? "").trim();
  const missing = [
    !baseUrl && "SIGNALGRID_BASE_URL",
    !tenant && "SIGNALGRID_TENANT",
    !token && "SIGNALGRID_TOKEN",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new CliError("config_missing", `${missing.join(", ")} not set; no request was sent.`, EXIT.usage);
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new CliError("config_invalid", "SIGNALGRID_BASE_URL is not a URL; no request was sent.", EXIT.usage);
  }
  // Loopback only, over either scheme. This repository is the public Review Hub: the
  // CLI drives a local or fixture api-server and never a live deployment (AGENTS.md:
  // no real vendor/API calls here), so a remote host is refused before the token, or a
  // write, can leave this machine — https or not (review round 5 on PR #1321).
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !LOOPBACK.has(url.hostname)) {
    throw new CliError(
      "config_invalid",
      "SIGNALGRID_BASE_URL must be a loopback api-server (localhost, 127.0.0.1 or ::1); a remote or live deployment is refused and no request was sent.",
      EXIT.usage,
    );
  }
  const display = `${url.protocol}//${url.host}${url.pathname}`.replace(/\/+$/, "");
  return { baseUrl: baseUrl.replace(/\/+$/, ""), tenant, token, display };
}

const ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const isSafeId = (raw: unknown): raw is string => typeof raw === "string" && ID_SHAPE.test(raw);

export function safeId(raw: string | undefined, label: string): string {
  if (!isSafeId(raw)) {
    throw new CliError("id_invalid", `${label} requires an id with 1–128 letters, digits, underscores or hyphens.`, EXIT.usage);
  }
  return raw;
}

export const isObj = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Keep server-provided control characters out of terminal output. */
export function displayValue(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "unknown");
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (char) =>
    `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** The Idempotency-Key a write sends: the operator's (to recover a lost answer) or a fresh one. */
export function idempotencyKey(given: string | undefined): string {
  if (given === undefined) return randomUUID();
  if (!isSafeId(given)) {
    throw new CliError("usage", "--idempotency-key must be 1–128 letters, digits, underscores or hyphens; no request was sent.", EXIT.usage);
  }
  return given;
}

/**
 * What every failure AFTER a write was sent must still tell the operator: the server may
 * have recorded it. The server replays only a 2xx answer for a key, so a refusal is never
 * replayed; either way the operator checks the audit log before retrying. There is no
 * automatic retry: a retry is the operator's deliberate act, never a reflex.
 */
export function writeRecovery(key: string): { suffix: string; extra: Record<string, unknown> } {
  return {
    suffix: ` The write may have been recorded (idempotency key ${key}). Check \`signalgrid audit\` (a credential holding audit:read) before retrying; a retry with --idempotency-key ${key} MAY replay a recorded 2xx answer, but cannot be relied on.`,
    extra: { idempotencyKey: key, mayHaveWritten: true },
  };
}

export interface Write {
  /** JSON body; omitted for a POST with no body. */
  body?: unknown;
  key: string;
}

/**
 * Every request the CLI makes. Without `write` it is a GET; with it, one POST carrying
 * the Idempotency-Key (artifacts/api-server/src/middlewares/idempotency.ts). Once a POST
 * may have left this machine, every error names the key (`writeRecovery`).
 */
export async function call(cfg: Config, path: `/v1/${string}`, write?: Write): Promise<Record<string, unknown>> {
  if (/[?#]/.test(cfg.baseUrl)) {
    throw new CliError("config_invalid", "SIGNALGRID_BASE_URL cannot include a query or fragment. No request was sent.", EXIT.usage);
  }
  const method = write ? "POST" : "GET";
  const sent = (code: string, message: string, exit: number): CliError => {
    if (!write) return new CliError(code, message, exit);
    const { suffix, extra } = writeRecovery(write.key);
    return new CliError(code, `${message}${suffix}`, exit, extra);
  };
  let response: Response;
  try {
    response = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${cfg.token}`,
        accept: "application/json",
        ...(write ? { "idempotency-key": write.key } : {}),
        ...(write?.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(write?.body === undefined ? {} : { body: JSON.stringify(write.body) }),
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw sent("unreachable", `Could not reach ${displayValue(cfg.display)}.`, EXIT.unreachable);
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw sent("redirect_refused", `${method} ${path} answered with HTTP ${response.status}. The CLI refuses redirects.`, EXIT.refused);
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw sent("unreachable", `${method} ${path} did not return a complete answer.`, EXIT.unreachable);
  }
  if (!response.ok) {
    // Keep request, status and error stable without printing server strings that may echo input.
    throw sent("http_error", `${method} ${path} returned HTTP ${response.status}.`, EXIT.refused);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw sent("malformed_answer", `${method} ${path} returned invalid JSON.`, EXIT.refused);
  }
  if (!isObj(body)) {
    throw sent("malformed_answer", `${method} ${path} returned JSON without an object.`, EXIT.refused);
  }
  return body;
}

export async function confirmTenant(cfg: Config): Promise<string> {
  const { tenant } = await call(cfg, "/v1/context");
  if (!isObj(tenant) || typeof tenant["id"] !== "string" || !tenant["id"]) {
    throw new CliError("malformed_answer", "GET /v1/context did not identify a tenant.", EXIT.refused);
  }
  if (cfg.tenant !== tenant["id"] && cfg.tenant !== tenant["slug"]) {
    throw new CliError("tenant_mismatch", "SIGNALGRID_TENANT disagrees with the tenant returned by /v1/context.", EXIT.usage);
  }
  return tenant["id"];
}
