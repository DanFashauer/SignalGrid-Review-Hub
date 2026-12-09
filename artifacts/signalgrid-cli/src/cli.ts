/**
 * `signalgrid` — an agent-native command line over SignalGrid's own /v1 API
 * (DR-040; the CLI-Anything method as adapted by `.claude/skills/cli-anything/SKILL.md`).
 *
 * Skeleton slice (#210, slice 1 of #62), ported from the archived GitHub branch
 * `github-archive/claude/build-signalgrid-cli-harness`. This slice carries the launcher,
 * the command table that drives `--help`, and the fail-closed edges: no command, an
 * unknown command, an unknown option. The commands themselves land in #211 (read-only)
 * and #212 (the --allow-write guard). Until then each one refuses with a non-zero exit
 * and sends nothing: a command that cannot answer must never look like one that did.
 *
 * Laws this slice already holds:
 *   1. It decides nothing, and in this slice it sends nothing at all.
 *   2. Fail closed. Usage errors and unbuilt commands exit non-zero with a message.
 *   3. Dual output. Human text by default; `--json` prints the same facts as one JSON
 *      object on stdout, errors included.
 */
import { parseArgs } from "node:util";
import { CliError, EXIT } from "./client.js";

interface CommandSpec {
  usage: string;
  summary: string;
  /** The /v1 requests it will make. A non-GET entry is a write. */
  requests: string[];
  writes: boolean;
}

/** Drives `--help`, so the help text and the command table cannot drift apart. */
export const COMMANDS: Record<string, CommandSpec> = {
  decide: {
    usage: "signalgrid decide --identity <ref> --device <ref> --workflow <key> [--allow-write [--idempotency-key <key>]] [--json]",
    summary:
      "Ask /v1 for a decision. WRITES (a decision record and an audit event), so without --allow-write it prints the request it would send and exits 4.",
    requests: ["GET /v1/context", "POST /v1/decisions/evaluate", "GET /v1/decisions/:id/evidence", "GET /v1/decisions/:id"],
    writes: true,
  },
  explain: {
    usage: "signalgrid explain [<decisionId>] [--json]",
    summary:
      "Show a recorded decision: outcome, reason codes, matched rules, the server's explanation, and whether its evidence snapshot verifies.",
    requests: ["GET /v1/context", "GET /v1/decisions/:id", "GET /v1/decisions/:id/evidence"],
    writes: false,
  },
  signals: {
    usage: "signalgrid signals [<decisionId>] [--json]",
    summary: "List the normalized signals a decision's evidence snapshot used, with freshness and source reference.",
    requests: ["GET /v1/context", "GET /v1/decisions/:id", "GET /v1/decisions/:id/evidence"],
    writes: false,
  },
  audit: {
    usage: "signalgrid audit [--limit <n>] [--json]",
    summary:
      "Show the tenant's audit events (newest last; --limit keeps the newest n) and the ledger's chain verdict. A broken or inconclusive chain exits 1.",
    requests: ["GET /v1/context", "GET /v1/audit"],
    writes: false,
  },
  connectors: {
    usage: "signalgrid connectors [runs <connectorId> | sync <connectorId> [--allow-write [--idempotency-key <key>]]] [--json]",
    summary:
      "List the tenant's connectors, or one connector's sync runs. `sync` starts a sync run (a WRITE) and needs --allow-write.",
    requests: ["GET /v1/context", "GET /v1/connectors", "GET /v1/connectors/:id/sync-runs", "POST /v1/connectors/:id/sync"],
    writes: true,
  },
};

export function help(): string {
  return [
    "signalgrid — the SignalGrid /v1 control plane from the command line (read-only by default)",
    "",
    ...Object.values(COMMANDS).map((c) => `  ${c.usage}\n      ${c.summary}`),
    "",
    "Environment: SIGNALGRID_BASE_URL, SIGNALGRID_TENANT, SIGNALGRID_TOKEN (required).",
    `Exit: ${EXIT.ok} ok · ${EXIT.refused} refused · ${EXIT.usage} usage · ${EXIT.unreachable} unreachable · ${EXIT.writeNotAllowed} write not allowed`,
  ].join("\n");
}

export async function main(argv: string[], _env: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string; exit: number }> {
  // `pnpm run start -- <command>` forwards the `--` itself, and parseArgs would read every
  // flag after it as a positional (silently dropping --json). No command begins with `--`,
  // so one leading `--` is only ever that separator.
  if (argv[0] === "--") argv = argv.slice(1);
  let json = argv.includes("--json");
  try {
    // Every option the full CLI accepts is declared, so a valid flag is not misreported as
    // unknown before its command exists; anything else is a parse error (usage, exit 2).
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: "boolean" },
        "allow-write": { type: "boolean" },
        identity: { type: "string" },
        device: { type: "string" },
        workflow: { type: "string" },
        limit: { type: "string" },
        "idempotency-key": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    json = values.json === true;
    const [command] = positionals;
    if (values.help || !command) {
      if (!values.help) throw new CliError("usage", `no command given. ${help()}`, EXIT.usage);
      if (json) {
        const commands = Object.entries(COMMANDS).map(([name, c]) => ({ name, usage: c.usage, summary: c.summary, writes: c.writes, requests: c.requests }));
        return { stdout: `${JSON.stringify({ ok: true, command: "help", commands, exit: EXIT }, null, 2)}\n`, stderr: "", exit: EXIT.ok };
      }
      return { stdout: `${help()}\n`, stderr: "", exit: EXIT.ok };
    }
    // An own-property check: `in` would accept inherited keys such as "constructor".
    if (!Object.hasOwn(COMMANDS, command)) throw new CliError("usage", `unknown command "${command}". Run signalgrid --help.`, EXIT.usage);
    throw new CliError("not_built", `"${command}" is not built yet (#211, #212); nothing was sent.`, EXIT.usage);
  } catch (err) {
    // An argument-parser error is a usage error; anything else unexpected is still a
    // non-zero exit, but labelled as what it is rather than as the operator's mistake.
    const parseError = String((err as { code?: unknown }).code ?? "").startsWith("ERR_PARSE_ARGS");
    const e = err instanceof CliError
      ? err
      : parseError
        ? new CliError("usage", (err as Error).message, EXIT.usage)
        : new CliError("unexpected", `unexpected error (${(err as Error).name}); nothing is reported.`, EXIT.refused);
    return json
      ? { stdout: `${JSON.stringify({ ok: false, error: { code: e.code, message: e.message, exit: e.exit, ...e.extra } }, null, 2)}\n`, stderr: "", exit: e.exit }
      : { stdout: "", stderr: `signalgrid: ${e.message}\n`, exit: e.exit };
  }
}
