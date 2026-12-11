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
 * Skeleton slice (#210): configuration, exit codes and the error type only. The
 * request path arrives with the read-only commands (#211).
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
