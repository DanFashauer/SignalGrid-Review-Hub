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
 * Read commands are GET-only and never follow redirects.
 */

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

export async function call(cfg: Config, path: `/v1/${string}`): Promise<Record<string, unknown>> {
  if (/[?#]/.test(cfg.baseUrl)) {
    throw new CliError("config_invalid", "SIGNALGRID_BASE_URL cannot include a query or fragment. No request was sent.", EXIT.usage);
  }
  let response: Response;
  try {
    response = await fetch(`${cfg.baseUrl}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${cfg.token}`, accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new CliError("unreachable", `Could not reach ${displayValue(cfg.display)}.`, EXIT.unreachable);
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new CliError("redirect_refused", `GET ${path} answered with HTTP ${response.status}. The CLI refuses redirects.`, EXIT.refused);
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new CliError("unreachable", `GET ${path} did not return a complete answer.`, EXIT.unreachable);
  }
  if (!response.ok) {
    // Keep request, status and error stable without printing server strings that may echo input.
    throw new CliError("http_error", `GET ${path} returned HTTP ${response.status}.`, EXIT.refused);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new CliError("malformed_answer", `GET ${path} returned invalid JSON.`, EXIT.refused);
  }
  if (!isObj(body)) {
    throw new CliError("malformed_answer", `GET ${path} returned JSON without an object.`, EXIT.refused);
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
