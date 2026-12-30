/**
 * `signalgrid` — an agent-native command line over SignalGrid's own /v1 API
 * (DR-040; the CLI-Anything method as adapted by `.claude/skills/cli-anything/SKILL.md`).
 *
 * Reads and verifies recorded answers from the loopback /v1 API. Each successful
 * read has a human view and a machine-readable JSON view. The two write commands,
 * `decide` and `connectors sync` (#212), send nothing unless `--allow-write` is given:
 * without it they print the request they would send and exit 4.
 */
import { isDeepStrictEqual, parseArgs } from "node:util";
import { call, CliError, confirmTenant, displayValue, EXIT, idempotencyKey, isObj, isSafeId, readConfig, safeId, writeRecovery, type Config } from "./client.js";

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
    usage: "signalgrid explain <decisionId> [--since <earlierDecisionId>] [--json]",
    summary:
      "Show a recorded decision: outcome, reason codes, matched rules, the server's explanation, and whether its evidence snapshot verifies. With --since, show what differs from an earlier decision for the same device.",
    requests: ["GET /v1/context", "GET /v1/decisions/:id", "GET /v1/decisions/:id/evidence"],
    writes: false,
  },
  signals: {
    usage: "signalgrid signals <decisionId> [--json]",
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
  escapes: {
    usage: "signalgrid escapes [--json]",
    summary:
      "Count unknown-to-trusted escapes: `allow` decisions whose identity or device evidence is unknown, absent or not fresh. Exits 1 on any escape, a partial list, or no `allow` to check.",
    requests: ["GET /v1/context", "GET /v1/decisions", "GET /v1/metrics", "GET /v1/decisions/:id/evidence"],
    writes: false,
  },
  "pilot-report": {
    usage: "signalgrid pilot-report [--json]",
    summary:
      "Count, by device and by decision, the pilot questions the recorded evidence can answer: fresh evidence, compliant but stale, and a missing launch signal. Prints counts only. Exits 1 on a partial list or no decisions.",
    requests: ["GET /v1/context", "GET /v1/decisions", "GET /v1/metrics", "GET /v1/decisions/:id/evidence"],
    writes: false,
  },
  connectors: {
    usage: "signalgrid connectors [--max-age <minutes> | runs <connectorId> | sync <connectorId> [--allow-write [--idempotency-key <key>]]] [--json]",
    summary:
      "List the tenant's connectors, or one connector's sync runs. With --max-age, exit 1 unless every connector is healthy and synced within that many minutes; there is no default, so set it to a few of the server's refresh intervals (SIGNALGRID_ESTATE_REFRESH_SECONDS). `sync` starts a sync run (a WRITE) and needs --allow-write.",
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

type Row = Record<string, unknown>;

interface ReadOutput {
  json: Row;
  human: string;
  exit?: number;
  /** A refusal's human text is an error message, so it goes to stderr like every other. */
  toStderr?: boolean;
}

function invalidOperands(command: string): CliError {
  return new CliError("usage", `Invalid operands. Usage: ${COMMANDS[command]!.usage}`, EXIT.usage);
}

function malformed(message: string): CliError {
  return new CliError("malformed_answer", message, EXIT.refused);
}

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    rows.reduce((width, row) => Math.max(width, row[index]?.length ?? 0), header.length));
  return [headers, widths.map((width) => "-".repeat(width)), ...rows]
    .map((cells) => cells.map((cell, index) => cell.padEnd(widths[index]!)).join("  ").trimEnd())
    .join("\n");
}

const OUTCOMES = new Set(["allow", "step_up", "restrict", "deny"]);

function stepUpLabel(answer: unknown, decision: Row, id: string, tenant: string): string {
  if (answer === null || answer === undefined) {
    return decision["outcome"] === "step_up" ? "unanswered" : "none";
  }
  if (!isObj(answer) || decision["outcome"] !== "step_up" || !isSafeId(answer["id"]) ||
      typeof decision["identityId"] !== "string" || !decision["identityId"] || answer["identityId"] !== decision["identityId"] ||
      answer["decisionId"] !== id || answer["tenantId"] !== tenant || answer["method"] !== "webauthn" ||
      typeof answer["answeredAt"] !== "string" || !Number.isFinite(Date.parse(answer["answeredAt"])) ||
      typeof answer["credentialReference"] !== "string" || !answer["credentialReference"]) {
    throw malformed(`The step-up answer does not belong to the recorded challenge for ${id}.`);
  }
  return `answered by webauthn at ${displayValue(answer["answeredAt"])}`;
}

/** One recorded decision with its snapshot, refused unless both bind to this id and tenant and the snapshot verifies. */
async function loadDecision(cfg: Config, tenant: string, id: string): Promise<{ decision: Row; stepUp: unknown; evidence: Row; signals: Row[] }> {
  const path = `/v1/decisions/${encodeURIComponent(id)}` as const;
  const { decision, stepUp } = await call(cfg, path);
  if (!isObj(decision) || decision["tenantId"] !== tenant || (decision["id"] ?? decision["decisionId"]) !== id ||
      typeof decision["outcome"] !== "string" || !OUTCOMES.has(decision["outcome"])) {
    throw malformed(`GET ${path} did not return the requested decision for the confirmed tenant.`);
  }
  return { decision, stepUp, ...(await loadSnapshot(cfg, tenant, id, decision)) };
}

/** A decision's evidence snapshot, refused unless it binds to the decision and tenant and verifies. */
async function loadSnapshot(cfg: Config, tenant: string, id: string, decision: Row): Promise<{ evidence: Row; signals: Row[] }> {
  const path = `/v1/decisions/${encodeURIComponent(id)}` as const;
  const { evidence, verified } = await call(cfg, `${path}/evidence`);
  if (!isObj(evidence) || !isSafeId(decision["evidenceSnapshotId"]) ||
      evidence["id"] !== decision["evidenceSnapshotId"] || evidence["decisionId"] !== id || evidence["tenantId"] !== tenant) {
    throw malformed(`GET ${path}/evidence did not return the snapshot bound to the decision.`);
  }
  const signals = evidence["signalsUsed"];
  if (!Array.isArray(signals) || !signals.every((signal) => isObj(signal) && signal["tenantId"] === tenant)) {
    throw malformed("The snapshot did not contain a signal list bound to the confirmed tenant.");
  }
  if (verified !== true) throw new CliError("evidence_unverified", `Evidence verification failed for ${id}.`, EXIT.refused);
  return { evidence, signals };
}

async function decisionRead(cfg: Config, command: "explain" | "signals", id: string): Promise<ReadOutput> {
  const tenant = await confirmTenant(cfg);
  const { decision, stepUp, signals } = await loadDecision(cfg, tenant, id);

  const json = { ok: true, command, tenant, evidenceVerified: true };
  if (command === "signals") {
    const columns = ["category", "subjectType", "value", "freshness", "observedAt", "sourceReference"];
    return {
      json: { ...json, decisionId: id, signals },
      human: `${signals.length} signals for ${id}\n${table(columns, signals.map((signal: Row) => columns.map((key) => displayValue(signal[key]))))}`,
    };
  }
  const rules = Array.isArray(decision["matchedRules"]) ? decision["matchedRules"].filter(isObj) : [];
  const reasonCodes = Array.isArray(decision["reasonCodes"]) ? decision["reasonCodes"].map(displayValue).join(", ") : "unknown";
  const stepUpState = stepUpLabel(stepUp, decision, id, tenant);
  return {
    json: { ...json, decision, stepUp: stepUp ?? null },
    human: [
      `decision    ${id}`,
      `outcome     ${decision["outcome"]}`,
      `reasons     ${reasonCodes}`,
      `policy      ${displayValue(decision["policyVersionId"])}`,
      `explanation ${displayValue(decision["explanation"])}`,
      `step-up     ${stepUpState}`,
      `evidence    digest verifies (${signals.length} signals)`,
      "",
      table(["rule", "reason", "outcome", "severity"],
        rules.map((rule) => ["ruleId", "reasonCode", "outcome", "severity"].map((key) => displayValue(rule[key])))),
    ].join("\n"),
  };
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function decisionTime(decision: Row, id: string): number {
  const raw = decision["createdAt"];
  const time = typeof raw === "string" && ISO_TIME.test(raw) ? Date.parse(raw) : NaN;
  if (!Number.isFinite(time)) {
    throw new CliError("since_time_unreadable", `The recorded time of ${id} cannot be read, so the order is unknown; nothing is compared.`, EXIT.refused);
  }
  return time;
}

function reasonCodesOf(decision: Row, id: string): string[] {
  const codes = decision["reasonCodes"];
  if (!Array.isArray(codes) || !codes.every((code) => typeof code === "string")) {
    throw malformed(`Decision ${id} did not contain a list of reason codes; nothing is compared.`);
  }
  return codes;
}

function matchedRuleIds(decision: Row, id: string): string[] {
  const rules = decision["matchedRules"];
  if (!Array.isArray(rules) || !rules.every((rule) => isObj(rule) && typeof rule["ruleId"] === "string")) {
    throw malformed(`Decision ${id} did not contain a list of matched rules; nothing is compared.`);
  }
  return rules.map((rule: Row) => rule["ruleId"] as string);
}

function listChange(earlier: string[], later: string[]): { added: string[]; removed: string[] } {
  return { added: later.filter((item) => !earlier.includes(item)), removed: earlier.filter((item) => !later.includes(item)) };
}

/** A field on one side only says so; a list or object is named, not printed. */
function fieldValue(facts: Row, field: string): unknown {
  if (!Object.hasOwn(facts, field)) return "not recorded";
  const value = facts[field];
  return value !== null && typeof value === "object" ? "changed" : value;
}

const shown = (value: unknown): string => (value === null ? "null" : displayValue(value));

/** `explain <id> --since <earlierId>`: what differs between two recorded decisions for one device. It does not say why. */
async function decisionSince(cfg: Config, id: string, sinceId: string): Promise<ReadOutput> {
  if (id === sinceId) {
    throw new CliError("since_same_decision", "--since names the decision being explained; no request was sent.", EXIT.usage);
  }
  const tenant = await confirmTenant(cfg);
  const later = await loadDecision(cfg, tenant, id);
  const earlier = await loadDecision(cfg, tenant, sinceId);
  const device = later.decision["deviceId"];
  if (typeof device !== "string" || !device || earlier.decision["deviceId"] !== device) {
    throw new CliError("since_other_device", `${id} and ${sinceId} are not recorded for the same device; nothing is compared.`, EXIT.refused);
  }
  if (decisionTime(earlier.decision, sinceId) > decisionTime(later.decision, id)) {
    throw new CliError("since_not_earlier", `${sinceId} was recorded after ${id}; nothing is compared.`, EXIT.refused);
  }

  const compared = (key: string): "same" | "different" | "not recorded" => {
    const before = earlier.decision[key];
    const after = later.decision[key];
    if (typeof before !== "string" || !before || typeof after !== "string" || !after) return "not recorded";
    return before === after ? "same" : "different";
  };
  const asked = { person: compared("identityId"), workflow: compared("workflowId"), policyVersion: compared("policyVersionId") };
  const reasonCodes = listChange(reasonCodesOf(earlier.decision, sinceId), reasonCodesOf(later.decision, id));
  const matchedRules = listChange(matchedRuleIds(earlier.decision, sinceId), matchedRuleIds(later.decision, id));
  const before = earlier.evidence["evidence"];
  const after = later.evidence["evidence"];
  if (!isObj(before) || !isObj(after)) throw malformed("A snapshot did not contain its evidence fields; nothing is compared.");
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter((field) => !(Object.hasOwn(before, field) && Object.hasOwn(after, field) && isDeepStrictEqual(before[field], after[field])))
    .map((field) => ({ field, earlier: fieldValue(before, field), later: fieldValue(after, field) }));
  const coreChanged = earlier.evidence["coreNormalizationVersion"] !== later.evidence["coreNormalizationVersion"];

  const side = (decision: Row, decisionId: string) => ({ decisionId, outcome: decision["outcome"], createdAt: decision["createdAt"] });
  const sameVerdict = earlier.decision["outcome"] === later.decision["outcome"];
  const names: Record<string, string> = { person: "person", workflow: "workflow", policyVersion: "policy version" };
  const question = Object.entries(asked).map(([key, state]) => `${names[key]!} ${state}`).join(", ");
  const change = (label: string, list: { added: string[]; removed: string[] }): string[] => [
    `${label} added    ${list.added.map(displayValue).join(", ") || "none"}`,
    `${label} removed  ${list.removed.map(displayValue).join(", ") || "none"}`,
  ];
  return {
    json: {
      ok: true, command: "explain", tenant, evidenceVerified: true,
      asked, earlier: side(earlier.decision, sinceId), later: side(later.decision, id), sameVerdict,
      reasonCodes, matchedRules, evidence: fields, coreNormalizationChanged: coreChanged,
    },
    human: [
      "What differs",
      `${question}${Object.values(asked).every((state) => state === "same") ? "" : " (the two decisions may not have asked the same question)"}`,
      `earlier     ${sinceId} · ${shown(earlier.decision["outcome"])} · ${shown(earlier.decision["createdAt"])}`,
      `later       ${id} · ${shown(later.decision["outcome"])} · ${shown(later.decision["createdAt"])}`,
      `verdict     ${sameVerdict ? "the same" : "different"}`,
      "",
      ...change("reasons", reasonCodes),
      ...change("rules  ", matchedRules),
      "",
      fields.length
        ? table(["evidence field", "earlier", "later"], fields.map((row) => [displayValue(row.field), shown(row.earlier), shown(row.later)]))
        : "evidence fields: none differ",
      ...(coreChanged ? ["", "The code that derives the evidence also changed, so a field may differ for that reason."] : []),
    ].join("\n"),
  };
}

// The evidence fields `escapes` and `pilot-report` judge, each with the values the /v1 contract can hold.
const BOOLEAN_FACT: unknown[] = [true, false, "unknown"];
const KNOWN_FIELDS: Record<string, unknown[]> = {
  identityEnabled: BOOLEAN_FACT,
  deviceManaged: BOOLEAN_FACT,
  deviceCompliance: ["compliant", "non_compliant", "unknown"],
  deviceEncrypted: BOOLEAN_FACT,
  osSupported: BOOLEAN_FACT,
  postureFreshness: ["fresh", "stale", "expired", "missing", "unknown"],
  localAuthorityState: ["verified", "withheld", "unverified"],
  managementHealthState: ["healthy", "degraded", "broken", "unknown"],
};
const MUST_BE_KNOWN = ["identityEnabled", "deviceManaged", "deviceCompliance", "deviceEncrypted", "osSupported"];

// These two routes save their decisions to the database now. Before that repair they did not, so in an
// older database those decisions are in neither the list nor `total`. Only `pilot-report` still reads this list.
const NOT_LISTED_WITH_A_DATABASE = ["POST /v1/app-workflows/evaluate", "POST /v1/app-workflows/complete-step-up"];

interface RecordedDecision {
  id: string;
  decision: Row;
  createdAt: string;
}

/** Every decision the API lists, and what it says about the ones it does not. */
async function recordedDecisions(cfg: Config, tenant: string): Promise<{ rows: RecordedDecision[]; total: number; olderDropped: boolean; window: Row; source: "durable" | "memory" | null }> {
  const { decisions, total, source } = await call(cfg, "/v1/decisions");
  if (!Array.isArray(decisions) || typeof total !== "number" || !Number.isSafeInteger(total) || total < decisions.length) {
    throw malformed("GET /v1/decisions did not return a decision list and a total that covers it.");
  }
  // Without a database `total` is only the length of the list, so it cannot show that the API's cap
  // dropped older decisions. Asked after the list, so a drop between the two reads still counts.
  // `capped` describes the API's memory only, so for a list from the database it is a false alarm.
  // `source` says which one it was; a missing or unrecognised one is null, never a guess. A list from
  // an older database can still lack what two routes decided before they saved: see NOT_LISTED_WITH_A_DATABASE.
  const { metrics } = await call(cfg, "/v1/metrics");
  const window = isObj(metrics) ? metrics["window"] : undefined;
  const olderDropped = isObj(window) ? window["capped"] : undefined;
  if (!isObj(window) || typeof olderDropped !== "boolean") {
    throw malformed("GET /v1/metrics did not say whether older decisions were dropped; nothing is counted.");
  }
  const seen = new Set<string>();
  const rows = decisions.map((decision: unknown) => {
    const id = isObj(decision) ? (decision["id"] ?? decision["decisionId"]) : undefined;
    if (!isObj(decision) || !isSafeId(id) || seen.has(id) || decision["tenantId"] !== tenant ||
        typeof decision["outcome"] !== "string" || !OUTCOMES.has(decision["outcome"])) {
      throw malformed("GET /v1/decisions returned an entry that is repeated, unreadable or not the confirmed tenant's.");
    }
    seen.add(id);
    const createdAt = decision["createdAt"];
    if (typeof createdAt !== "string" || !ISO_TIME.test(createdAt) || !Number.isFinite(Date.parse(createdAt))) {
      throw malformed(`The recorded time of ${id} cannot be read; nothing is counted.`);
    }
    return { id, decision, createdAt };
  });
  return { rows, total, olderDropped, window, source: source === "durable" || source === "memory" ? source : null };
}

/** The evidence fields of one decision's verified snapshot, refused if a judged field holds a value outside the contract. */
async function recordedFacts(cfg: Config, tenant: string, { id, decision }: RecordedDecision): Promise<Row> {
  const { evidence } = await loadSnapshot(cfg, tenant, id, decision);
  const facts = evidence["evidence"];
  if (!isObj(facts)) throw malformed(`The snapshot of ${id} did not contain its evidence fields; nothing is counted.`);
  for (const [field, known] of Object.entries(KNOWN_FIELDS)) {
    if (Object.hasOwn(facts, field) && !known.includes(facts[field])) {
      throw malformed(`The snapshot of ${id} holds an unrecognised ${field}; nothing is counted.`);
    }
  }
  return facts;
}

/** The first and last recorded time. */
function recordedWindow(rows: RecordedDecision[]): { first: string | null; last: string | null } {
  const times = rows.map((row) => row.createdAt).sort((a, b) => Date.parse(a) - Date.parse(b));
  return { first: times[0] ?? null, last: times.at(-1) ?? null };
}

function partialLines(read: number, total: number, olderDropped: boolean): string[] {
  return [
    ...(total > read ? [`PARTIAL: read ${read} of ${total}`] : []),
    ...(olderDropped ? ["PARTIAL: the API's memory has dropped older decisions. If this API runs with a database, the list may still be complete; the command cannot tell yet."] : []),
  ];
}

const mayNotCover = (): string[] => [
  "may not be covered             if this API runs with a database, decisions made through:",
  ...NOT_LISTED_WITH_A_DATABASE.map((route) => `  ${route}`),
];

/** `escapes`: recorded `allow` decisions that rest on evidence nobody proved. Judges the raw fields only. */
async function escapes(cfg: Config): Promise<ReadOutput> {
  const tenant = await confirmTenant(cfg);
  const { rows, total, olderDropped: memoryDropped, source } = await recordedDecisions(cfg, tenant);
  // Only the API's own word that the list came from the database sets the memory's cap aside.
  const olderDropped = memoryDropped && source !== "durable";

  const found: string[] = [];
  let allows = 0;
  const unanswered = { localAuthority: 0, managementHealth: 0 };
  for (const row of rows) {
    const { id, decision } = row;
    if (decision["outcome"] !== "allow") continue;
    allows += 1;
    const facts = await recordedFacts(cfg, tenant, row);
    const unproven = (field: string): boolean => !Object.hasOwn(facts, field) || facts[field] === "unknown";
    if (MUST_BE_KNOWN.some(unproven) || facts["postureFreshness"] !== "fresh") found.push(id);
    // Silence is not an answer, so an absent field counts the same as the silent value.
    if (unproven("localAuthorityState") || facts["localAuthorityState"] === "unverified") unanswered.localAuthority += 1;
    if (unproven("managementHealthState")) unanswered.managementHealth += 1;
  }

  const { first, last } = recordedWindow(rows);
  const partial = source === null || olderDropped || total > rows.length;
  const passed = !partial && allows > 0 && found.length === 0;
  const headline = [
    ...partialLines(rows.length, total, false),
    ...(source === null ? ["PARTIAL: the API did not say whether this list came from its database or from its memory, so decisions may be missing."] : []),
    ...(olderDropped ? ["PARTIAL: the API's memory has dropped older decisions."] : []),
    ...(allows === 0 ? ["No allow decisions were read, so there was nothing to check."] : []),
  ];
  return {
    exit: passed ? EXIT.ok : EXIT.refused,
    json: {
      ok: passed, command: "escapes", tenant, source, partial, olderDropped, read: rows.length, total, allow: allows,
      nothingToCheck: allows === 0, escapes: found, allowedWithoutAnswer: unanswered,
      first, last,
    },
    human: [
      ...headline,
      `escapes                        ${allows === 0 ? "not checked" : `${found.length} (expected 0)`}`,
      ...found.map((id) => `  ${id}`),
      `allowed without an answer      local authority ${unanswered.localAuthority} · management health ${unanswered.managementHealth}`,
      `decisions read                 ${rows.length} of ${total}${olderDropped ? " still held" : ""} · allow ${allows}`,
      `recorded                       ${first ? `${first} to ${last}` : "none"}`,
      ...(source === "durable" ? ["Decisions that the two app workflow routes made before they saved to the database can be missing in an older database."] : []),
    ].join("\n"),
  };
}

// The pilot questions (docs/PILOT_PACKAGE.md) that no recorded decision answers.
const NOT_MEASURED = [
  { question: 2, about: "local evidence against the system of record" },
  { question: 5, about: "time for an operator to understand a changed verdict" },
  { question: 6, about: "recovery verified after a fix" },
];

/** What one snapshot says for the pilot. An absent field is silence, so it reads as the silent value. */
function pilotAnswers(facts: Row): { fresh: boolean; compliantButStale: boolean; contextMissing: boolean; compliantNeverSynced: boolean } {
  const compliance = facts["deviceCompliance"] ?? "unknown";
  const freshness = facts["postureFreshness"] ?? "missing";
  const authority = facts["localAuthorityState"] ?? "unverified";
  return {
    fresh: freshness === "fresh",
    compliantButStale: compliance === "compliant" && (freshness === "stale" || freshness === "expired"),
    contextMissing: compliance === "unknown" || freshness === "missing" || freshness === "unknown" || authority === "unverified",
    compliantNeverSynced: compliance === "compliant" && freshness === "missing",
  };
}

/** `pilot-report`: how many devices and decisions answer each pilot question. Prints counts, never an identifier. */
async function pilotReport(cfg: Config): Promise<ReadOutput> {
  const tenant = await confirmTenant(cfg);
  const { rows, total, olderDropped, window } = await recordedDecisions(cfg, tenant);
  const memoryLimit = window["maxPerTenant"];
  if (typeof memoryLimit !== "number" || !Number.isSafeInteger(memoryLimit) || memoryLimit < 1) {
    throw malformed("GET /v1/metrics did not say how many decisions the API keeps in memory; nothing is counted.");
  }
  const answers: ReturnType<typeof pilotAnswers>[] = [];
  const byDevice = new Map<string, typeof answers>();
  for (const row of rows) {
    const device = row.decision["deviceId"];
    if (typeof device !== "string" || !device) throw malformed(`Decision ${row.id} does not name its device; nothing is counted.`);
    const answer = pilotAnswers(await recordedFacts(cfg, tenant, row));
    answers.push(answer);
    byDevice.set(device, [...(byDevice.get(device) ?? []), answer]);
  }
  const devices = [...byDevice.values()];
  const anyOf = (key: keyof (typeof answers)[number]): number => devices.filter((all) => all.some((answer) => answer[key])).length;
  const count = (key: keyof (typeof answers)[number]): number => answers.filter((answer) => answer[key]).length;
  const counted = rows.length > 0;
  const deviceCounts = {
    seen: devices.length,
    // The one question a single bad reading must spoil: fresh every time, not once.
    fresh: devices.filter((all) => all.every((answer) => answer.fresh)).length,
    compliantButStale: anyOf("compliantButStale"), contextMissing: anyOf("contextMissing"), compliantNeverSynced: anyOf("compliantNeverSynced"),
  };
  const decisionCounts = {
    seen: rows.length, fresh: count("fresh"),
    compliantButStale: count("compliantButStale"), contextMissing: count("contextMissing"), compliantNeverSynced: count("compliantNeverSynced"),
  };

  const { first, last } = recordedWindow(rows);
  const partial = olderDropped || total > rows.length;
  const headline = [
    ...partialLines(rows.length, total, olderDropped),
    ...(counted ? [] : ["No decisions were read. There is nothing to report."]),
  ];
  const line = (label: string, key: keyof typeof deviceCounts): string[] => [label, String(deviceCounts[key]), String(decisionCounts[key])];
  return {
    exit: counted && !partial ? EXIT.ok : EXIT.refused,
    json: {
      ok: counted && !partial, command: "pilot-report", tenant, headline, partial, olderDropped, nothingToReport: !counted,
      read: rows.length, total, first, last, memoryLimit,
      devices: counted ? deviceCounts : null, decisions: counted ? decisionCounts : null,
      notMeasured: NOT_MEASURED, mayNotCoverWithDatabase: NOT_LISTED_WITH_A_DATABASE,
    },
    human: [
      ...headline,
      ...(counted ? [
        table(["pilot question", "devices", "decisions"], [
          line("seen", "seen"),
          line("1 fresh evidence (a device: in every decision read)", "fresh"),
          line("3 compliant, but stale or expired", "compliantButStale"),
          line("4 a launch signal missing (compliance, freshness or local authority)", "contextMissing"),
          line("  compliant, but no sync time", "compliantNeverSynced"),
        ]),
        "",
      ] : []),
      ...NOT_MEASURED.map((item) => `${item.question} ${item.about}: not measured by this command`),
      "",
      `decisions read                 ${rows.length} of ${total}${olderDropped ? " still held" : ""}`,
      `recorded                       ${first ? `${first} to ${last}` : "none"}`,
      `memory limit                   without a database the API keeps at most ${memoryLimit} decisions per tenant and drops the oldest`,
      ...mayNotCover(),
    ].join("\n"),
  };
}

/** A rate-limited read ends the whole count: a shorter list must never look like a clean one. */
async function countOrRefuse(count: () => Promise<ReadOutput>): Promise<ReadOutput> {
  try {
    return await count();
  } catch (err) {
    if (err instanceof CliError && err.code === "http_error" && err.message.endsWith("HTTP 429.")) {
      throw new CliError("rate_limited", `${err.message} The API is limiting requests; nothing is counted.`, EXIT.refused);
    }
    throw err;
  }
}

const CONNECTOR_KINDS = new Set(["microsoft-entra-intune", "dockbridge-custody", "wfm-shift"]);
const CONNECTOR_MODES = new Set(["fixture", "live"]);
const CONNECTOR_STATUSES = new Set(["healthy", "degraded", "never_synced"]);
const SYNC_STATUSES = new Set(["success", "partial", "failed"]);

function inVocabulary(value: unknown, vocabulary: Set<string>): boolean {
  return typeof value === "string" && vocabulary.has(value);
}

/** An ISO time in milliseconds, or undefined when it cannot be read. */
function isoTime(raw: unknown): number | undefined {
  const time = typeof raw === "string" && ISO_TIME.test(raw) ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? time : undefined;
}

/**
 * One connector against `--max-age`. `degraded` is judged before the age, because a refresh that
 * carried no records also moves `lastSyncAt`. Minutes are rounded up, so an age that prints as the
 * limit is within it.
 */
function sourceAge(connector: Row, answeredAt: number, maxAge: number): { ageMinutes: number | null; result: string } {
  if (connector["lastSyncAt"] === null || connector["status"] === "never_synced") return { ageMinutes: null, result: "never synced" };
  const syncedAt = isoTime(connector["lastSyncAt"]);
  const ageMinutes = syncedAt === undefined || syncedAt > answeredAt ? null : Math.ceil((answeredAt - syncedAt) / 60_000);
  if (connector["status"] === "degraded") return { ageMinutes, result: "degraded" };
  if (ageMinutes === null) return { ageMinutes, result: "time not usable" };
  return { ageMinutes, result: ageMinutes > maxAge ? "too old" : "current" };
}

/** `connectors --max-age`: passes only if every source is healthy and was read recently enough. */
function connectorAges(tenant: string, list: Row[], timestamp: unknown, maxAge: number): ReadOutput {
  const answeredAt = isoTime(timestamp);
  if (answeredAt === undefined) {
    throw malformed("GET /v1/connectors did not say when it answered, so no age can be worked out.");
  }
  const rows: Row[] = list.map((connector) => ({ ...connector, ...sourceAge(connector, answeredAt, maxAge) }));
  const passing = rows.filter((row) => row["result"] === "current").length;
  const passed = rows.length > 0 && passing === rows.length;
  const columns = ["id", "kind", "mode", "status", "lastSyncAt", "ageMinutes", "result"];
  return {
    exit: passed ? EXIT.ok : EXIT.refused,
    json: { ok: passed, command: "connectors", tenant, maxAgeMinutes: maxAge, answeredAt: timestamp, connectors: rows },
    human: [
      rows.length ? `${passing} of ${rows.length} connectors current · limit ${maxAge} minutes · answered at ${displayValue(timestamp)}` : "no connectors to check",
      ...(rows.length ? [table(columns, rows.map((row) => columns.map((key) => (row[key] === null ? "none" : displayValue(row[key])))))] : []),
      "A recent sync means the source was read, not that every device in it reported recently.",
    ].join("\n"),
  };
}

async function connectors(cfg: Config, id: string | undefined, maxAge?: number): Promise<ReadOutput> {
  const tenant = await confirmTenant(cfg);
  if (id !== undefined) {
    const { syncRuns } = await call(cfg, `/v1/connectors/${encodeURIComponent(id)}/sync-runs`);
    if (!Array.isArray(syncRuns) || !syncRuns.every((run) => isObj(run) && isSafeId(run["id"]) &&
          run["connectorId"] === id && run["tenantId"] === tenant && inVocabulary(run["status"], SYNC_STATUSES))) {
      throw malformed(`The API did not return a valid sync-run list for connector ${id} and the confirmed tenant.`);
    }
    const columns = ["id", "status", "startedAt", "recordsProcessed", "signalsNormalized"];
    return {
      json: { ok: true, command: "connectors runs", tenant, connectorId: id, syncRuns },
      human: table(columns, syncRuns.map((run: Row) => columns.map((key) => displayValue(run[key])))),
    };
  }
  const { connectors: list, timestamp } = await call(cfg, "/v1/connectors");
  if (!Array.isArray(list) || !list.every((connector) => isObj(connector) && isSafeId(connector["id"]) &&
        connector["tenantId"] === tenant && inVocabulary(connector["kind"], CONNECTOR_KINDS) &&
        inVocabulary(connector["mode"], CONNECTOR_MODES) && inVocabulary(connector["status"], CONNECTOR_STATUSES))) {
    throw malformed("The API did not return a valid connector list for the confirmed tenant.");
  }
  if (maxAge !== undefined) return connectorAges(tenant, list, timestamp, maxAge);
  const columns = ["id", "kind", "mode", "status", "lastSyncAt"];
  return {
    json: { ok: true, command: "connectors", tenant, connectors: list },
    human: table(columns, list.map((connector: Row) => columns.map((key) => displayValue(connector[key])))),
  };
}

/**
 * A write asked for without `--allow-write`: nothing is sent, no configuration is read,
 * and the request it would have sent is printed so the operator can see what it does.
 */
function writeRefused(command: string, path: string, body: Row | undefined): ReadOutput {
  const wouldSend = { method: "POST", path, body: body ?? null };
  return {
    exit: EXIT.writeNotAllowed,
    toStderr: true,
    json: {
      ok: false,
      command,
      sent: false,
      error: { code: "write_not_allowed", message: `${command} writes; pass --allow-write to send it.`, exit: EXIT.writeNotAllowed },
      wouldSend,
    },
    human: [
      `NOT SENT — \`${command}\` makes the server write, and --allow-write was not given.`,
      `It would send: POST ${path}${body === undefined ? "" : ` ${JSON.stringify(body)}`}`,
      "No request was made: nothing was sent and nothing was recorded.",
    ].join("\n"),
  };
}

function required(value: string | undefined, flag: string): string {
  if (value === undefined || !value.trim()) throw new CliError("usage", `${flag} is required; nothing was sent. Usage: ${COMMANDS["decide"]!.usage}`, EXIT.usage);
  return value;
}

interface WriteFlags {
  allowWrite: boolean;
  key: string | undefined;
}

async function decide(env: NodeJS.ProcessEnv, request: Row, flags: WriteFlags): Promise<ReadOutput> {
  const path = "/v1/decisions/evaluate";
  if (!flags.allowWrite) return writeRefused("decide", path, request);
  const cfg = readConfig(env);
  const key = idempotencyKey(flags.key);
  const tenant = await confirmTenant(cfg);
  const { decision } = await call(cfg, path, { body: request, key });
  const recovery = writeRecovery(key);
  if (!isObj(decision) || !isSafeId(decision["decisionId"]) || !isSafeId(decision["evidenceSnapshotId"]) ||
      typeof decision["outcome"] !== "string" || !OUTCOMES.has(decision["outcome"])) {
    throw new CliError("malformed_answer",
      `POST ${path} answered without a recognisable outcome, decision id and evidence snapshot id; nothing is reported as decided.${recovery.suffix}`,
      EXIT.refused, recovery.extra);
  }
  const id = decision["decisionId"];
  const snapshotId = decision["evidenceSnapshotId"];
  const extra = { decisionId: id, ...recovery.extra };
  // From here the decision exists on the server; every failure names it and the key.
  const recorded = (code: string, problem: string) =>
    new CliError(code, `decision ${id} was recorded, but ${problem}; nothing is reported as decided.${recovery.suffix}`, EXIT.refused, extra);
  // The API names the subject of the decision it recorded. An answer about somebody else, or one
  // that does not say, must not be reported as this person's verdict. The other name is not printed.
  if (decision["subjectId"] !== request["identityRef"]) {
    throw recorded("subject_mismatch", typeof decision["subjectId"] !== "string" || !decision["subjectId"]
      ? "the answer does not name the subject it decided about"
      : "the answer is about a different subject than the one requested");
  }
  const decisionPath = `/v1/decisions/${encodeURIComponent(id)}` as const;
  let evidenceAnswer: Row;
  let storedAnswer: Row;
  try {
    evidenceAnswer = await call(cfg, `${decisionPath}/evidence`);
    storedAnswer = await call(cfg, decisionPath);
  } catch (err) {
    const e = err instanceof CliError ? err : new CliError("unexpected", (err as Error).name, EXIT.refused);
    throw new CliError(e.code, `decision ${id} was recorded, but it could not be read back (${e.message}); nothing is reported as decided.${recovery.suffix}`, e.exit, extra);
  }
  const { evidence, verified } = evidenceAnswer;
  if (!isObj(evidence) || evidence["id"] !== snapshotId || evidence["decisionId"] !== id || evidence["tenantId"] !== tenant ||
      !Array.isArray(evidence["signalsUsed"]) || !evidence["signalsUsed"].every((signal) => isObj(signal) && signal["tenantId"] === tenant) ||
      verified !== true) {
    throw recorded("evidence_unverified", `its evidence snapshot ${snapshotId} does not verify against it`);
  }
  // The snapshot digest covers the evidence, not the outcome: the recorded decision must
  // carry the same outcome and snapshot, in this tenant, before the verdict is reported.
  const stored = storedAnswer["decision"];
  if (!isObj(stored) || (stored["id"] ?? stored["decisionId"]) !== id || stored["outcome"] !== decision["outcome"] ||
      stored["evidenceSnapshotId"] !== snapshotId || stored["tenantId"] !== tenant) {
    throw recorded("decision_mismatch", "the recorded decision does not match the evaluate answer (outcome, snapshot or tenant)");
  }
  const reasons = Array.isArray(decision["reasonCodes"]) ? decision["reasonCodes"].map(displayValue).join(", ") : "unknown";
  return {
    json: { ok: true, command: "decide", tenant, sent: true, idempotencyKey: key, decision, evidenceVerified: true },
    human: [
      `outcome     ${decision["outcome"]}`,
      `decision    ${id}`,
      `reasons     ${reasons || "none"}`,
      `policy      ${displayValue(decision["policyVersionId"])}`,
      `explanation ${displayValue(decision["explanation"])}`,
      `evidence    digest verifies (${snapshotId})`,
      `key         ${key}`,
    ].join("\n"),
  };
}

async function connectorSync(env: NodeJS.ProcessEnv, id: string, flags: WriteFlags): Promise<ReadOutput> {
  const path = `/v1/connectors/${encodeURIComponent(id)}/sync` as const;
  if (!flags.allowWrite) return writeRefused("connectors sync", path, undefined);
  const cfg = readConfig(env);
  const key = idempotencyKey(flags.key);
  const tenant = await confirmTenant(cfg);
  const { syncRun } = await call(cfg, path, { key });
  if (!isObj(syncRun) || !isSafeId(syncRun["id"]) || syncRun["connectorId"] !== id || syncRun["tenantId"] !== tenant ||
      !inVocabulary(syncRun["status"], SYNC_STATUSES)) {
    const recovery = writeRecovery(key);
    throw new CliError("malformed_answer",
      `POST ${path} did not return a sync run of ${id} in the confirmed tenant with a recognised status; nothing is reported.${recovery.suffix}`,
      EXIT.refused, recovery.extra);
  }
  return {
    json: { ok: true, command: "connectors sync", tenant, sent: true, idempotencyKey: key, syncRun },
    human: `sync run ${syncRun["id"]} · status ${syncRun["status"]} · key ${key}`,
  };
}

const AUDIT_PAGE_SIZE = 1000;
const AUDIT_MAX_PAGES = 100;

function auditVerdict(chain: Row, source: "memory" | "durable", received: number): string | undefined {
  if (typeof chain["ok"] === "boolean" && typeof chain["valid"] === "boolean" && chain["ok"] !== chain["valid"]) {
    return "contradictory verdict";
  }
  if (source === "memory") {
    if (chain["valid"] === false) return `broken at sequence ${displayValue(chain["brokenAtSeq"])}`;
    if (chain["valid"] !== true || chain["length"] !== received) return "verdict does not cover the returned events";
    return undefined;
  }
  if (chain["ok"] === false) return `broken at index ${displayValue(chain["brokenAtIndex"])}`;
  if (chain["truncated"] === true) return "inconclusive because the verifier stopped at its read limit";
  const count = chain["count"];
  const head = chain["headHash"];
  if (chain["ok"] !== true || chain["truncated"] !== false || chain["scope"] !== "global-ledger" ||
      typeof count !== "number" || !Number.isSafeInteger(count) || count < received ||
      typeof head !== "string" || (count > 0 && !head)) {
    return "verdict does not identify a complete ledger covering the returned events";
  }
  return undefined;
}

async function audit(cfg: Config, limit: number | undefined): Promise<ReadOutput> {
  const tenant = await confirmTenant(cfg);
  const seen = new Set<string>();
  let shown: Row[] = [];
  let received = 0;
  let firstChain: Row | undefined;
  let firstSource: unknown;
  for (let page = 0; page < AUDIT_MAX_PAGES; page++) {
    const offset = page * AUDIT_PAGE_SIZE;
    const { events, chain, source, offset: returnedOffset, limit: returnedLimit } =
      await call(cfg, `/v1/audit?limit=${AUDIT_PAGE_SIZE}&offset=${offset}`);
    if (!Array.isArray(events) || !events.every((event) => isObj(event) && event["tenantId"] === tenant) ||
        !isObj(chain) || (source !== "memory" && source !== "durable")) {
      throw malformed("GET /v1/audit did not return a tenant-bound event list and chain verdict.");
    }
    if (firstChain && (firstSource !== source || JSON.stringify(firstChain) !== JSON.stringify(chain))) {
      throw malformed("The audit backend or chain changed during pagination.");
    }
    firstSource = source;
    firstChain = chain;
    if (source === "durable") {
      if (returnedOffset !== offset || returnedLimit !== AUDIT_PAGE_SIZE || events.length > AUDIT_PAGE_SIZE) {
        throw malformed("The durable ledger returned a different audit page than requested.");
      }
      for (const event of events) {
        const id: unknown = event.id;
        if (!isSafeId(id) || seen.has(id)) throw malformed("The durable ledger returned an invalid or repeated event id.");
        seen.add(id);
      }
    }
    received += events.length;
    shown.push(...events);
    if (limit !== undefined) shown = shown.slice(-limit);
    const problem = auditVerdict(chain, source, received);
    if (problem || source === "memory" || events.length < AUDIT_PAGE_SIZE) {
      const retained = source === "memory" && chain["truncated"] === true ? " (retained window only)" : "";
      const rows = shown.map((event) => [event["seq"] ?? event["id"], event["recordedAt"] ?? event["ts"],
        event["type"] ?? event["eventType"], event["actor"], event["subject"] ?? event["target"]].map(displayValue));
      return {
        exit: problem ? EXIT.refused : EXIT.ok,
        json: { ok: problem === undefined, command: "audit", tenant, source, chain, events: shown },
        human: [`chain ${problem ?? `valid${retained}`} · source ${source} · showing ${shown.length}`,
          table(["event", "at", "type", "actor", "subject"], rows)].join("\n"),
      };
    }
  }
  throw new CliError("too_large", "The final audit page is beyond the CLI's read limit.", EXIT.refused);
}

export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string; exit: number }> {
  // `pnpm run start -- <command>` forwards the `--` itself, and parseArgs would read every
  // flag after it as a positional (silently dropping --json). No command begins with `--`,
  // so one leading `--` is only ever that separator.
  if (argv[0] === "--") argv = argv.slice(1);
  let json = argv.includes("--json");
  try {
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
        since: { type: "string" },
        "max-age": { type: "string" },
        "idempotency-key": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    json = values.json === true;
    const [command, ...args] = positionals;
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
    // Each command accepts only its own flags: --allow-write and --idempotency-key belong to
    // the two writes alone, so on a read command they are refused before any request.
    const isSync = command === "connectors" && args[0] === "sync";
    const accepted = new Set(["json",
      ...(command === "audit" ? ["limit"] : []),
      ...(command === "explain" ? ["since"] : []),
      ...(command === "connectors" && args.length === 0 ? ["max-age"] : []),
      ...(command === "decide" ? ["identity", "device", "workflow"] : []),
      ...(command === "decide" || isSync ? ["allow-write", "idempotency-key"] : [])]);
    const flags = Object.keys(values).filter((key) => !accepted.has(key));
    if (flags.length) {
      throw new CliError("usage", `${command} does not accept ${flags.map((key) => `--${key}`).join(", ")}.`, EXIT.usage);
    }
    if (values["idempotency-key"] !== undefined && values["allow-write"] !== true) {
      throw new CliError("usage", "--idempotency-key is used only with --allow-write; nothing was sent.", EXIT.usage);
    }
    const writeFlags: WriteFlags = { allowWrite: values["allow-write"] === true, key: values["idempotency-key"] };
    let result: ReadOutput;
    switch (command) {
      case "decide": {
        if (args.length) throw invalidOperands(command);
        const request = {
          identityRef: required(values.identity, "--identity"),
          deviceRef: required(values.device, "--device"),
          workflowKey: required(values.workflow, "--workflow"),
        };
        result = await decide(env, request, writeFlags);
        break;
      }
      case "explain":
      case "signals": {
        if (args.length > 1) throw invalidOperands(command);
        const id = safeId(args[0], command);
        result = values.since === undefined
          ? await decisionRead(readConfig(env), command, id)
          : await decisionSince(readConfig(env), id, safeId(values.since, "--since"));
        break;
      }
      case "escapes": {
        if (args.length) throw invalidOperands(command);
        const cfg = readConfig(env);
        result = await countOrRefuse(() => escapes(cfg));
        break;
      }
      case "pilot-report": {
        if (args.length) throw invalidOperands(command);
        const cfg = readConfig(env);
        result = await countOrRefuse(() => pilotReport(cfg));
        break;
      }
      case "audit": {
        if (args.length) throw invalidOperands(command);
        const rawLimit = values.limit;
        const limit = rawLimit === undefined ? undefined : Number(rawLimit);
        if (rawLimit !== undefined && (!/^[0-9]+$/.test(rawLimit) || !Number.isSafeInteger(limit) || limit! < 1)) {
          throw new CliError("usage", "--limit must be a positive integer.", EXIT.usage);
        }
        result = await audit(readConfig(env), limit);
        break;
      }
      default: {
        if (isSync) {
          if (args.length !== 2) throw invalidOperands(command);
          result = await connectorSync(env, safeId(args[1], "connectors sync"), writeFlags);
          break;
        }
        if (args.length && (args.length !== 2 || args[0] !== "runs")) throw invalidOperands(command);
        const id = args.length ? safeId(args[1], "connectors runs") : undefined;
        const rawMaxAge = values["max-age"];
        const maxAge = rawMaxAge === undefined ? undefined : Number(rawMaxAge);
        if (rawMaxAge !== undefined && (!/^[0-9]+$/.test(rawMaxAge) || !Number.isSafeInteger(maxAge) || maxAge! < 1)) {
          throw new CliError("usage", "--max-age must be a whole number of minutes, 1 or more; no request was sent.", EXIT.usage);
        }
        result = await connectors(readConfig(env), id, maxAge);
      }
    }
    if (!json && result.toStderr) return { stdout: "", stderr: `signalgrid: ${result.human}\n`, exit: result.exit ?? EXIT.ok };
    return { stdout: `${json ? JSON.stringify(result.json, null, 2) : result.human}\n`, stderr: "", exit: result.exit ?? EXIT.ok };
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
