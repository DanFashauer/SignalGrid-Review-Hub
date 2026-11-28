#!/usr/bin/env node
// Derived-doc-figure gate — a prose figure that the build already knows must equal it.
//
//   node scripts/check-derived-doc-figures.mjs              # gate
//   node scripts/check-derived-doc-figures.mjs --self-test  # prove the gate can fail
//
// WHY. Three figures in this repository's documentation were repaired by hand on
// 2026-09-02 after drifting: the Bruno collection's request count (docs/INDEX.md and
// the collection README), the Postman collection's request and folder counts
// (docs/API_ACCESS_AND_CONNECTORS.md), and the proof-script count
// (docs/ZERO_COST_LIVE_TEST_MATRIX.md). A hand repair fixes the number and leaves the
// mechanism that produced the drift entirely intact — the next `.bru` file added, the
// next `proof:*` script registered, and the sentence is wrong again with nothing
// watching. These figures drift fastest precisely because they move whenever ordinary
// work lands.
//
// SCOPE IS DERIVED, NEVER HAND-LISTED. Every value here is computed from the artifact
// the figure describes: the request count from the SAME walk `check-api-collection.mjs`
// uses (imported, not copied — one definition of "a request file"), the Postman counts
// by walking the committed collection JSON, the proof count from the root
// package.json's `proof:*` keys. Nothing is shelled out to a running server; this gate
// boots nothing and reads only committed files.
//
// GATED, and only this: a figure whose derivation is unambiguous — a count of files, a
// count of JSON objects, a count of package-script keys. Style, phrasing and any figure
// carrying a measurement date are NOT gated here and deliberately so. The mutation-sweep
// figures (1,367 mutations / 1,287 killed in ZERO_COST_LIVE_TEST_MATRIX.md) carry
// "measured 2026-08-26" by design: they are a dated observation of a sweep, not a
// property of the current tree, and gating them would demand a full sweep on every push
// to keep a true sentence true. Reporting a dated measurement as a figure to chase is
// the mistake this note exists to prevent.
//
// FAIL-CLOSED IN BOTH DIRECTIONS, which is the whole reason for the floors below:
//   · a deriver that returns 0 is a BROKEN PARSER, not an empty repository — fatal;
//   · a document with ZERO matching sentences means the anchor drifted or the sentence
//     was deleted, so the row is silently guarding nothing — fatal. A gate scanning
//     nothing is green about nothing.
//   · a document with MORE THAN ONE matching sentence is fatal too: two homes for one
//     figure is how a repair fixes one and leaves the other (docs/INDEX.md states the
//     request count twice, which is why it carries two rows here rather than one loose
//     regex that would match both and check neither properly).
//
// TWO PASSES, because the table alone had a scope hole. FIGURES is hand-listed, so it
// guards the sentences somebody remembered; the SWEEP below searches every tracked
// markdown document under docs/ and every artifacts/**/README.md for the derived
// INTEGER standing beside that figure's noun, and demands each hit be gated by a row or
// explained. It found five second homes on its first run — "All 97 are live-verified"
// and "78 distinct method+path pairs" in the collection README, and the proof count in
// STATUS.md, LOOP.md and the investor one-pager — every one of them correct that day and
// unwatched. All five now carry rows.
//
// WHAT THE SWEEP DOES NOT CATCH, stated plainly rather than implied: it searches for the
// value the tree derives TODAY, so it finds sentences that are true now and would rot,
// not sentences that are already wrong. A stricter rule — any integer beside "proof
// gates" must equal the derived count — was written, run, and REJECTED, because it
// flagged docs/VALIDATION_EVIDENCE.md:79: "Each of the 28 proof gates **that existed
// when the audit ran**… (the suite has grown well beyond that since)". That sentence is
// true, careful, and says so. A gate that punishes it is the wrong gate, and this
// repository has built that gate three times already.
//
// ADDING A FIGURE IS ONE ROW in FIGURES: the document, a regex with exactly one capture
// group, and the function that derives the truth. If the sweep then reports it FATAL
// somewhere else, that somewhere else is a second home and wants its own row.
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execSync } from "node:child_process";
import { collectionRequestFiles, registeredRoutePairCount } from "./check-api-collection.mjs";
import { connectorEndpoints } from "./check-graph-permission-boundary.mjs";
import { wireTruthFigures } from "./check-wire-truth-ledger.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { deriveEmitterFamilies } from "./lib/emitter-families.mjs";

/**
 * Cases in the shared Assist-wire conformance fixture. The OpenAPI description of
 * /v1/assist/evaluate and the comment above its route in v1.ts both said "42" while
 * the fixture carried 44, then 75 (plan row 29): the count lives in the fixture.
 */
const ASSIST_VECTORS = "native/shared/assist-wire-conformance.json";
export function assistConformanceCaseCount(root = ROOT, readFile = read) {
  const cases = JSON.parse(readFile(ASSIST_VECTORS, root)).cases;
  // A malformed fixture THROWS: returning 0 would read as "a broken parser" in one place and
  // could be mistaken for an empty-but-valid fixture in another; either way it must not pass quietly.
  if (!Array.isArray(cases)) throw new Error(`${ASSIST_VECTORS}: "cases" is not an array — the fixture is malformed, refusing to derive a vector count`);
  return cases.length;
}

/** The connector tree the redirect census walks. */
const INTEGRATIONS = "lib/integrations/src/integrations";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel, root = ROOT) => readFileSync(join(root, rel), "utf8");

// Prose in this repository writes small counts as words and larger ones as digits, and
// both spellings are correct English. The gate reads either rather than forcing an
// author to write "4 folders".
const WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};

/** Pure: a stated figure as a number, or NaN when it is neither digits nor a known word. */
export function readCount(raw) {
  if (typeof raw !== "string") return NaN;
  const t = raw.trim().replace(/,/g, "");
  if (/^\d+$/.test(t)) return Number(t);
  const w = WORDS[t.toLowerCase()];
  return w === undefined ? NaN : w;
}

// The inverse of WORDS, for writing a figure back in the SPELLING the sentence used.
const NUMERALS = Object.fromEntries(Object.entries(WORDS).map(([w, n]) => [n, w]));

/**
 * Pure: `n` written the way `like` was written — digits stay digits, a spelled figure
 * comes back spelled. Returns undefined when `like` was a word and `n` has no spelling
 * in WORDS, so a caller can refuse rather than silently swap forms.
 *
 * THIS EXISTS BECAUSE THE SELF-TEST'S PLANT WAS BROKEN. The per-row "+1 drift" plant
 * substituted `String(derived + 1)` unconditionally, so for the `postman-folders` row —
 * whose capture group is a WORD ("four") — it wrote "74 requests in 5 folders", which
 * that row's `([A-Za-z]+)` regex cannot match at all. The row then failed for
 * "no sentence matching" and the assertion `problems.length === 1` was satisfied by the
 * WRONG problem. The plant proved the anchor could be broken, not that drift is caught:
 * with the `stated !== derived` comparison deleted entirely, that row's plant still
 * "passed". A self-test that passes against a gutted gate is the failure mode this
 * whole file exists to prevent, sitting inside the file itself.
 */
export function writeCount(n, like) {
  const digits = typeof like === "string" && /^\s*\d/.test(like);
  if (digits) return String(n);
  return NUMERALS[n];
}

// ── Derivers ────────────────────────────────────────────────────────────────────────

/** Request `.bru` files in the committed Bruno collection — the api-collection gate's own walk. */
export function bruRequestCount(root = ROOT) {
  return collectionRequestFiles(root).length;
}

const POSTMAN = "docs/postman/SignalGrid.postman_collection.json";

/** Pure: every request object in a Postman collection tree, at any depth. */
export function countPostmanRequests(items) {
  let n = 0;
  for (const it of items ?? []) {
    if (it && it.request) n += 1;
    if (it && Array.isArray(it.item)) n += countPostmanRequests(it.item);
  }
  return n;
}

export function postmanRequestCount(root = ROOT) {
  return countPostmanRequests(JSON.parse(read(POSTMAN, root)).item);
}

/** Top-level `item` entries — the folders a reader sees when the collection is imported. */
export function postmanFolderCount(root = ROOT) {
  const top = JSON.parse(read(POSTMAN, root)).item;
  return Array.isArray(top) ? top.length : 0;
}

/** `proof:*` scripts registered at the repo root — the set `pnpm run proof:*` can reach. */
export function proofScriptCount(root = ROOT) {
  const scripts = JSON.parse(read("package.json", root)).scripts ?? {};
  return Object.keys(scripts).filter((k) => k.startsWith("proof:")).length;
}

/** Tracked files under a git pathspec — the shape every "N files" figure here derives from. */
function trackedCount(pathspec, root = ROOT) {
  const out = execSync(`git ls-files -- ${pathspec}`, { cwd: root, encoding: "utf8" });
  return out.split("\n").filter(Boolean).length;
}

/**
 * Workflow files under .github/workflows. `docs/CI_AND_VALIDATION.md` said "Fifteen"
 * from 2026-08-22 until 2026-09-06, eight lines above the paragraph whose whole
 * subject is that derived numbers must not be copied; `promote.yml` had been retired
 * on 2026-09-02 and `docs/REPO_LAYOUT.md`, beside it, already said 14. The figure
 * was a WORD, which is why the sweep below never saw it (see `sweepHits`).
 */
export function workflowFileCount(root = ROOT) {
  return trackedCount("'.github/workflows/*.yml' '.github/workflows/*.yaml'", root);
}

/**
 * `scripts/src/*-proof.ts` sources — the decomposition `docs/ZERO_COST_LIVE_TEST_MATRIX.md`
 * gives beside the gated proof:* count. It read "140 are …" from the day it was written
 * (2026-09-05, when there were 142) and never added up to its own headline.
 */
export function proofSourceFileCount(root = ROOT) {
  return trackedCount("'scripts/src/*-proof.ts'", root);
}

/**
 * Tracked skill directories under .claude/skills — the derivation
 * `docs/research/MCP_MARKET_LEADERBOARDS.md` names in its own text
 * (`git ls-files .claude/skills | awk -F/ 'NF>3{print $3}' | sort -u | wc -l`). It said
 * 25 from 2026-09-02; `stack-reference` made it 26 and the sentence beside the
 * command that derives it stayed put (tenth round, 2026-09-06).
 */
export function skillDirectoryCount(root = ROOT) {
  const out = execSync("git ls-files -- .claude/skills", { cwd: root, encoding: "utf8" });
  const dirs = new Set();
  for (const f of out.split("\n").filter(Boolean)) {
    const seg = f.split("/");
    if (seg.length > 3) dirs.add(seg[2]);
  }
  return dirs.size;
}

/**
 * Agent duties in the roster — `roles.length` in docs/agent/org-roster.json. Five
 * docs/company files said 41 after the roster went to 42 on 2026-08-24, while the
 * investor one-pager in the same directory said 42 (tenth round, 2026-09-06).
 */
export function rosterRoleCount(root = ROOT) {
  const roles = JSON.parse(read("docs/agent/org-roster.json", root)).roles;
  return Array.isArray(roles) ? roles.length : 0;
}

/**
 * Distinct Graph endpoints the posture connector reads — the gate that holds the
 * permission page's tables owns the parser; this row holds the page's headline
 * sentence ("Three endpoints, all GET"), which said "Two" for the hours between
 * the third read landing and the gate existing.
 */
export function graphEndpointCount(root = ROOT) {
  return connectorEndpoints(read("lib/integrations/src/integrations/graph/posture-connector.ts", root)).length;
}

/**
 * Operations in the simulation-request allowlist — the top-level entries of
 * `SIM_OPERATIONS` in scripts/lib/sim-operations.mjs, read from the source so this
 * stays synchronous with the other derivers (the module is ESM and would need an
 * async import). Every entry is written `  key: {` at two-space indent; the count is
 * cross-checked against `OPERATION_KEYS.length` by proof:sim-requests's
 * `figures=operations=` line, which printed 26 the day this row was added.
 */
export function simOperationCount(root = ROOT) {
  const src = read("scripts/lib/sim-operations.mjs", root);
  const start = src.indexOf("export const SIM_OPERATIONS");
  const end = src.indexOf("\n};", start);
  if (start < 0 || end < 0) return 0;
  return [...src.slice(start, end).matchAll(/^  (?:"[a-z0-9-]+"|[a-z0-9-]+):\s*\{$/gm)].length;
}

/**
 * Entries of `SIGNAL_CATEGORIES` in the decision core, parsed from the source between
 * the array's opening line and its `] as const;` close (this gate is .mjs, the core is
 * .ts). `docs/PRODUCT_DATA_MODEL.md` restated the list by hand and fell behind twice —
 * 13 against 17, then 17 against 20 after DR-043 (plan row 92) — so the doc now names
 * the array and states only the count, and this row holds the count.
 */
const CORE_TYPES = "lib/signalgrid-core/src/types.ts";
export function signalCategoryCount(root = ROOT) {
  const src = read(CORE_TYPES, root);
  const start = src.indexOf("export const SIGNAL_CATEGORIES = [");
  const end = src.indexOf("] as const;", start);
  if (start < 0 || end < 0) return 0;
  return countArrayEntries(src.slice(start, end));
}

/** Pure: quoted entries, one per line, tolerating a digit in the name and a trailing
 *  same-line `//` comment — a stricter pattern silently skipped both (review of #1234). */
export function countArrayEntries(body) {
  return [...body.matchAll(/^\s*"[a-z0-9_]+",?\s*(?:\/\/.*)?$/gm)].length;
}

/**
 * Distinct `METHOD /path` pairs the mounted routers register — the api-collection gate's
 * OWN parser, imported for the same reason the `.bru` walk is: the collection README
 * publishes this number, and a second parser for "a registered route" would be a second
 * place for it to drift.
 */
export function routePairCount(root = ROOT) {
  return registeredRoutePairCount(root);
}

/**
 * The webhook retry envelope, PARSED from the two shipped config objects.
 *
 * WHY THIS IS DERIVED. The v2 signing docs tell a receiver how wide to set its
 * replay window, and that guidance is only as good as the sender's retry envelope.
 * It landed as hand-computed prose — "31s", "30s", "~217s" — with no gate, which is
 * the exact shape of a figure that rots: change `maxAttempts` or `timeoutMs` and the
 * doc keeps telling receivers a number that is no longer true, and their windows
 * start rejecting the sender's own last retry.
 *
 * Parsed from source text rather than imported because this gate is .mjs and the
 * configs are .ts; the parse is FLOORED (each field must be found, or throw) so a
 * renamed field fails loudly instead of silently deriving from a default.
 */
const WEBHOOK_RETRY = "lib/integrations/src/integrations/webhooks/retry.ts";
const WEBHOOK_DISPATCH = "lib/integrations/src/integrations/webhooks/dispatch.ts";

function numField(text, object, field, where) {
  const block = text.slice(text.indexOf(object));
  const m = new RegExp(`${field}\\s*:\\s*([0-9.]+)`).exec(block);
  if (!m) throw new Error(`could not parse ${object}.${field} from ${where} — the field was renamed or removed`);
  return Number(m[1]);
}

export function webhookRetryEnvelope(root = ROOT) {
  const retry = read(WEBHOOK_RETRY, root);
  const dispatch = read(WEBHOOK_DISPATCH, root);
  const maxAttempts = numField(retry, "DEFAULT_RETRY_CONFIG", "maxAttempts", WEBHOOK_RETRY);
  const baseDelayMs = numField(retry, "DEFAULT_RETRY_CONFIG", "baseDelayMs", WEBHOOK_RETRY);
  const maxDelayMs = numField(retry, "DEFAULT_RETRY_CONFIG", "maxDelayMs", WEBHOOK_RETRY);
  const jitterFactor = numField(retry, "DEFAULT_RETRY_CONFIG", "jitterFactor", WEBHOOK_RETRY);
  const timeoutMs = numField(dispatch, "DEFAULT_DISPATCHER_CONFIG", "timeoutMs", WEBHOOK_DISPATCH);
  // calculateBackoff(attempt) = min(base * 2^(attempt-1), maxDelay); dispatchWithRetry
  // waits after attempts 1..maxAttempts-1 and never after the last.
  let backoffMs = 0;
  for (let attempt = 1; attempt <= maxAttempts - 1; attempt += 1) {
    backoffMs += Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
  }
  const worstMs = maxAttempts * timeoutMs + backoffMs * (1 + jitterFactor);
  return {
    maxAttempts,
    backoffSeconds: backoffMs / 1000,
    timeoutSeconds: timeoutMs / 1000,
    envelopeSeconds: Math.floor(worstMs / 1000),
  };
}

export const webhookMaxAttempts = (root = ROOT) => webhookRetryEnvelope(root).maxAttempts;
export const webhookBackoffSeconds = (root = ROOT) => webhookRetryEnvelope(root).backoffSeconds;
export const webhookTimeoutSeconds = (root = ROOT) => webhookRetryEnvelope(root).timeoutSeconds;
export const webhookEnvelopeSeconds = (root = ROOT) => webhookRetryEnvelope(root).envelopeSeconds;

// ── Redirect refusal: the two halves of the fetch gate's own ratio ─────────────────
//
// The build-plan entry states how many outbound fetches refuse to follow a redirect.
// The first version of that sentence said "every outbound fetch in
// lib/integrations/src/integrations/**", which OVERSHOOTS: the rule is enforced in the
// six emitter families and the 39 sites outside them are REPORTED by
// check-ungated-fetch.mjs, not gated. A prose figure that overstates its own scope is
// the defect this gate exists for, so both numbers are now derived from the same place
// the gate counts them — the call arguments themselves.
//
// COUNTED FROM SOURCE, not from the gate's stdout: parsing another script's output
// would make this row a test of that script's formatting.
function redirectCensus(root = ROOT) {
  const unreadable = [];
  const families = deriveEmitterFamilies(
    () => readdirSync(join(root, INTEGRATIONS), { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name),
    (rel) => readFileSync(join(root, INTEGRATIONS, rel), "utf8"),
    unreadable,
    (rel) => { try { lstatSync(join(root, INTEGRATIONS, rel)); return true; } catch { return false; } },
  );
  if (unreadable.length > 0) throw new Error(`emitter-family input unreadable or misplaced, so the family count would be wrong: ${unreadable.join("; ")}`);
  let refusing = 0;
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith(".ts") || e.name.endsWith(".test.ts")) continue;
      const text = readFileSync(p, "utf8");
      const inFamily = families.some((f) => p.includes(`${INTEGRATIONS}/${f}/`));
      const lines = text.split("\n");
      if (!inFamily) continue;
      lines.forEach((line, i) => {
        // The option belongs to THIS call: search forward to the call's closing. Only
        // the NUMERATOR is derived here. A denominator counted a second way is drift,
        // not evidence — `check-ungated-fetch.mjs` owns the ratio and prints it on
        // every run, so the prose points at that rather than freezing a second copy.
        if (!/^\s*redirect: 'manual',\s*$/.test(line)) return;
        refusing += 1;
      });
    }
  };
  walk(join(root, INTEGRATIONS));
  return { refusing, families: families.length };
}

export const redirectRefusingSites = (root = ROOT) => redirectCensus(root).refusing;
export const emitterFamilyCount = (root = ROOT) => redirectCensus(root).families;


// ── The table ───────────────────────────────────────────────────────────────────────
// Each row: the document, a regex whose ONE capture group is the stated figure, the
// deriver, and a short `from` naming where the truth comes from (printed on failure, so
// whoever hits this knows which artifact to look at rather than which number to retype).
export const FIGURES = [
  {
    id: "redirect-refusing-sites",
    doc: "docs/COMPANY_BUILD_PLAN.md",
    re: /all (\d+) outbound fetches in the six emitter families set `redirect: 'manual'`/,
    derive: redirectRefusingSites,
    from: "fetch call sites carrying `redirect: 'manual'` inside the derived emitter families",
  },
  {
    id: "redirect-emitter-families",
    doc: "docs/COMPANY_BUILD_PLAN.md",
    re: /across the (\d+) emitter families that refuse redirects/,
    derive: emitterFamilyCount,
    from: "directories under lib/integrations/src/integrations whose resolve.ts imports createEmitterResolver",
  },

  {
    id: "signal-categories-data-model",
    doc: "docs/PRODUCT_DATA_MODEL.md",
    re: /One of the \*\*(\d+)\*\* values of `SIGNAL_CATEGORIES`/,
    derive: signalCategoryCount,
    from: `quoted entries of the SIGNAL_CATEGORIES array in ${CORE_TYPES}`,
  },
  {
    id: "bru-requests-index",
    doc: "docs/INDEX.md",
    re: /(\d+) requests as plain-text/,
    derive: bruRequestCount,
    from: "request .bru files under artifacts/api-collection/ (check-api-collection.mjs's walk)",
  },
  {
    id: "bru-requests-index-run",
    doc: "docs/INDEX.md",
    re: /executes all (\d+) against a self-booted fixture server/,
    derive: bruRequestCount,
    from: "request .bru files under artifacts/api-collection/ (the same walk the runner uses)",
  },
  {
    id: "bru-requests-collection-readme",
    doc: "artifacts/api-collection/README.md",
    re: /across (\d+) request files/,
    derive: bruRequestCount,
    from: "request .bru files under artifacts/api-collection/",
  },
  {
    id: "postman-requests",
    doc: "docs/API_ACCESS_AND_CONNECTORS.md",
    re: /(\d+) requests in [A-Za-z]+ folders/,
    derive: postmanRequestCount,
    from: `request objects at any depth in ${POSTMAN}`,
  },
  {
    id: "postman-folders",
    doc: "docs/API_ACCESS_AND_CONNECTORS.md",
    re: /\d+ requests in ([A-Za-z]+) folders/,
    derive: postmanFolderCount,
    from: `top-level item folders in ${POSTMAN}`,
  },
  {
    id: "proof-scripts",
    doc: "docs/ZERO_COST_LIVE_TEST_MATRIX.md",
    re: /(\d+) deterministic proof scripts/,
    derive: proofScriptCount,
    from: "proof:* keys in the root package.json",
  },
  {
    id: "proof-source-files",
    doc: "docs/ZERO_COST_LIVE_TEST_MATRIX.md",
    re: /(\d+) are `scripts\/src\/\*-proof\.ts`/,
    derive: proofSourceFileCount,
    from: "tracked scripts/src/*-proof.ts files (git ls-files)",
  },
  {
    id: "workflow-files",
    doc: "docs/CI_AND_VALIDATION.md",
    re: /\*\*([A-Za-z]+|\d+) workflow files total\*\*/,
    derive: workflowFileCount,
    from: "tracked .github/workflows/*.yml files (git ls-files)",
  },
  {
    id: "skill-directories",
    doc: "docs/research/MCP_MARKET_LEADERBOARDS.md",
    re: /(\d+)\s+tracked skill directories/,
    derive: skillDirectoryCount,
    from: "tracked directories under .claude/skills (the sentence's own derivation)",
  },
  {
    id: "graph-endpoints",
    doc: "docs/connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md",
    re: /([A-Za-z]+|\d+) endpoints, all GET, all on/,
    derive: graphEndpointCount,
    from: "distinct `${this.baseUrl}/…` literals in graph/posture-connector.ts (check-graph-permission-boundary.mjs's parser)",
  },
  // The roster size, stated ten times across five docs/company files. One row per
  // sentence, because a figure with ten homes and one row is nine places to drift.
  { id: "roster-hiring", doc: "docs/company/HIRING_SEQUENCE.md", re: /through the (\d+)-duty agent roster/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-org-structure", doc: "docs/company/ORG_STRUCTURE.md", re: /the (\d+) agent duties that execute work today/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-dri", doc: "docs/company/RESPONSIBILITY_AND_DRI_MATRIX.md", re: /org-roster\.json` \((\d+) duties\) records/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-activation-a", doc: "docs/company/ROLE_ACTIVATION_MATRIX.md", re: /via the (\d+)-role agent roster/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-activation-b", doc: "docs/company/ROLE_ACTIVATION_MATRIX.md", re: /org-roster\.json \((\d+) duties\) as enforcement registry/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-activation-c", doc: "docs/company/ROLE_ACTIVATION_MATRIX.md", re: /protocol, the (\d+)-duty roster, and the review-coverage/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-catalog-a", doc: "docs/company/ROLE_CATALOG.md", re: /declares (\d+) engineering, signal-domain/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-catalog-b", doc: "docs/company/ROLE_CATALOG.md", re: /enforcement registry of (\d+) agent duties/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-catalog-c", doc: "docs/company/ROLE_CATALOG.md", re: /`docs\/LANE_COORDINATION\.md`, the (\d+)-duty registry in/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  { id: "roster-catalog-d", doc: "docs/company/ROLE_CATALOG.md", re: /the same (\d+)-duty registry in/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  // docs/agent/ORG.md said "The thirteen roles in `docs/agent/org-roster.json`" from
  // the commit that installed the four-lane model until 2026-09-06. It was never true:
  // the roster held 41 roles at that very commit and 42 today, so a reader sized the
  // accountability plane at under a third of its width, in the paragraph whose whole
  // job is telling the next session how lanes and domains compose. Ten rows already
  // pinned this figure across five docs/company files; ORG.md was in none of them.
  { id: "roster-org-md", doc: "docs/agent/ORG.md", re: /The (\d+) roles in `docs\/agent\/org-roster\.json`/, derive: rosterRoleCount, from: "roles.length in docs/agent/org-roster.json" },
  {
    id: "sim-operations",
    doc: "docs/LIVE_SYNC_LOOP.md",
    re: /allowlist — (\d+) operations covering/,
    derive: simOperationCount,
    from: "top-level entries of SIM_OPERATIONS in scripts/lib/sim-operations.mjs (the request allowlist)",
  },
  // ── Second homes, found by the sweep below rather than by hand ────────────────────
  // Every row from here down was invisible to the first version of this gate: the same
  // figure, stated in different words, in a document nobody thought to list. They are
  // GATED rather than exempted because each is a live claim in present tense — "All 97
  // are live-verified", "140 proof gates" — not a dated observation.
  {
    id: "bru-requests-collection-readme-verified",
    doc: "artifacts/api-collection/README.md",
    re: /All (\d+) are\s+live-verified/,
    derive: bruRequestCount,
    from: "request .bru files under artifacts/api-collection/ (the set run-bruno-collection.mjs executes)",
  },
  {
    id: "route-pairs-collection-readme",
    doc: "artifacts/api-collection/README.md",
    re: /that is (\d+) distinct method\+path pairs/,
    derive: routePairCount,
    from: "distinct METHOD+path registrations in the mounted routers (check-api-collection.mjs's own parser)",
  },
  {
    id: "proof-scripts-status-table",
    doc: "docs/STATUS.md",
    re: /\| \*\*(\d+)\*\* proof gates \|/,
    derive: proofScriptCount,
    from: "proof:* keys in the root package.json (STATUS.md's truth-state table)",
  },
  {
    id: "proof-scripts-loop",
    doc: "docs/agent/LOOP.md",
    re: /(\d+) proof gates and \w+ native surfaces/,
    derive: proofScriptCount,
    from: "proof:* keys in the root package.json (the LOOP.md discovery reminder)",
  },
  {
    id: "proof-scripts-investor",
    doc: "docs/company/INVESTOR_ONE_PAGER.md",
    re: /\*\*: (\d+) proof gates \(the figure/,
    derive: proofScriptCount,
    from: "proof:* keys in the root package.json (the investor one-pager's proof-first claim)",
  },
  // ── Webhook v2 replay-window guidance ────────────────────────────────────────────
  // GATED: the four integers a receiver's tolerance is derived FROM. NOT gated, and
  // deliberately: the 300000 ms recommendation itself, which is judgement about
  // headroom rather than a fact about the tree. Gate the derivation, report the advice.
  {
    id: "webhook-retry-max-attempts",
    doc: "docs/SIGNALGRID_SECURITY_OPERATIONS_EVIDENCE_MODEL.md",
    re: /is `maxAttempts: (\d+)`/,
    derive: webhookMaxAttempts,
    from: `DEFAULT_RETRY_CONFIG.maxAttempts in ${WEBHOOK_RETRY}`,
  },
  {
    id: "webhook-retry-backoff-seconds",
    doc: "docs/SIGNALGRID_SECURITY_OPERATIONS_EVIDENCE_MODEL.md",
    re: /backoff waits summing to (\d+)s/,
    derive: webhookBackoffSeconds,
    from: `sum of calculateBackoff() over attempts 1..maxAttempts-1, from ${WEBHOOK_RETRY}`,
  },
  {
    id: "webhook-dispatch-timeout-seconds",
    doc: "docs/SIGNALGRID_SECURITY_OPERATIONS_EVIDENCE_MODEL.md",
    re: /allows (\d+)s per attempt/,
    derive: webhookTimeoutSeconds,
    from: `DEFAULT_DISPATCHER_CONFIG.timeoutMs in ${WEBHOOK_DISPATCH}`,
  },
  {
    id: "webhook-retry-envelope-seconds",
    doc: "docs/SIGNALGRID_SECURITY_OPERATIONS_EVIDENCE_MODEL.md",
    re: /in flight (\d+)s after its timestamp/,
    derive: webhookEnvelopeSeconds,
    from: "maxAttempts*timeoutMs + jittered backoff, from retry.ts and dispatch.ts together",
  },
  {
    id: "webhook-tolerance-floor-seconds",
    doc: "docs/SIGNALGRID_SECURITY_OPERATIONS_EVIDENCE_MODEL.md",
    re: /A tolerance below (\d+)s will reject/,
    derive: webhookEnvelopeSeconds,
    from: "the same envelope — the floor a receiver's window must clear, stated as a bound not an estimate",
  },
  // docs/COMPANY_BUILD_PLAN.md row 17: the live-check coverage counts. The ledger holds
  // the records; check-wire-truth-ledger.mjs derives the counts (never stored).
  { id: "wire-truth-checks", doc: "docs/COMPANY_BUILD_PLAN.md", re: /the ledger holds (\d+) live checks/, derive: (root) => wireTruthFigures(root).checks, from: "checks[] in docs/agent/wire-truth-ledger.json" },
  { id: "wire-truth-hits", doc: "docs/COMPANY_BUILD_PLAN.md", re: /live checks, (\d+) of them recorded a fixture-vs-wire divergence/, derive: (root) => wireTruthFigures(root).hits, from: "ledger checks with divergenceFound: true in docs/agent/wire-truth-ledger.json" },
  { id: "wire-truth-checked-dimensions", doc: "docs/COMPANY_BUILD_PLAN.md", re: /and (\d+) of the tree's \d+ signal dimensions have a live check/, derive: (root) => wireTruthFigures(root).checked, from: "distinct ledger dimensions that are directories under lib/integrations/src/integrations/" },
  { id: "wire-truth-dimensions", doc: "docs/COMPANY_BUILD_PLAN.md", re: /of the tree's (\d+) signal dimensions have a live check/, derive: (root) => wireTruthFigures(root).dimensions, from: "directories under lib/integrations/src/integrations/ except adapters/" },
  { id: "wire-truth-unchecked-dimensions", doc: "docs/COMPANY_BUILD_PLAN.md", re: /have a live check and (\d+) have none/, derive: (root) => wireTruthFigures(root).uncheckedCount, from: "dimension directories no entry in docs/agent/wire-truth-ledger.json names", zeroValid: "every dimension gaining a live check is the goal this count tracks, so 0 is a finished state, not a broken parser" },
  // docs/COMPANY_BUILD_PLAN.md row 29: the Assist-wire vector count, re-typed in the
  // contract and in the route that serves it.
  { id: "assist-conformance-vectors-openapi", doc: "lib/api-spec/v1-openapi.yaml", re: /Bound by the (\d+) shared conformance vectors/, derive: assistConformanceCaseCount, from: `cases.length in ${ASSIST_VECTORS}` },
  { id: "assist-conformance-vectors-plan", doc: "docs/COMPANY_BUILD_PLAN.md", re: /the fixture now holds `(\d+)`, non-ASCII/, derive: assistConformanceCaseCount, from: `cases.length in ${ASSIST_VECTORS}` },
  { id: "assist-conformance-vectors-route", doc: "artifacts/api-server/src/routes/v1.ts", re: /The (\d+) shared conformance vectors \(native\/shared\/assist-wire-conformance\.json\)/, derive: assistConformanceCaseCount, from: `cases.length in ${ASSIST_VECTORS}` },
];

// ── Two rows considered on 2026-09-02 and deliberately NOT added ─────────────────────
// A row over ZERO matching sentences is fatal by design (see auditFigure), so a row may
// only be added for a figure some document actually states. Both of these were checked
// against the tree before the decision, not assumed:
//   · LAB-REGISTRY ENTRY COUNT. docs/INDEX.md stated "37 repositories" while
//     `node scripts/check-lab-registry.mjs` printed 48. The numeral was removed from the
//     index rather than corrected — the entry now says the gate prints the count live —
//     so there is no INDEX sentence left for a row to match. The same numeral had a third
//     home — docs/OPEN_SOURCE_LAB_REGISTRY.md:3 opened "The owner's 30-repo research
//     index" while the gate printed 48 — and it was fixed the same way on 2026-09-02:
//     the numeral is gone and the sentence points at the gate that prints the count. No
//     stated figure is left for a row to guard, which is the outcome a row would have
//     forced anyway.
//   · REASON-CODE COUNT. docs/INDEX.md said "all 38 codes the launch decision core can
//     emit"; `node scripts/check-reason-codes.mjs` prints 40, and docs/REASON_CODES.md
//     says "**40 codes** the decision core can emit: 28 reachable" — so the index was
//     wrong twice, in the count and in calling the catalog launch-only. The numeral is
//     gone from the index. The only remaining statement lives in REASON_CODES.md, which
//     is GENERATED by gen-reason-codes.mjs and held byte-faithful by check-reason-codes.mjs
//     — already gated, from source. A row here would be a second place to fix one figure,
//     which is the defect the SWEEP_EXEMPT note about STATUS.md already records.

// ── The sweep: second homes the table cannot see ─────────────────────────────────────
// THE HOLE THE TABLE HAD. FIGURES is hand-listed, so it guards the sentences somebody
// remembered. It cannot see the SAME figure written in different words somewhere else —
// and it had five of those: "All 97 are live-verified" and "78 distinct method+path
// pairs" in the collection README, and the proof count in STATUS.md, LOOP.md and the
// investor one-pager. Each is a live claim that would have gone stale silently while
// this gate reported green about the sentences it happened to know.
//
// So the scope of the SEARCH is derived even though the scope of the TABLE is not: for
// every derived value, sweep every tracked markdown document under docs/ plus every
// artifacts/ README for that INTEGER standing next to the figure's noun, and demand
// each hit be accounted for. A hit that is neither gated nor exempted is FATAL — the
// gate refuses to be green about a number it found and cannot explain.
//
// GATED vs REPORTED, explicitly:
//   · GATED   — a hit covered by a FIGURES row. The row compares it to the tree.
//   · REPORTED — a hit exempted by the dated-measurement rule, or by a listed exemption
//     with a reason. Both are printed on every run, never silent.
//   · FATAL   — a hit that is neither.
const SWEEP_FILES = "tracked markdown under docs/, plus artifacts/**/README.md";

export const SWEEP = [
  {
    id: "bru-requests",
    label: "Bruno request files",
    derive: bruRequestCount,
    // "97 requests", "97 request files", "All 97 are live-verified".
    noun: "request files|requests|live-verified",
    totalNoun: "request files|requests as plain-text",
  },
  {
    id: "proof-scripts",
    label: "proof:* scripts",
    derive: proofScriptCount,
    noun: "proof scripts|proof gates|proofs|proof:\\*",
    totalNoun: "deterministic proof scripts|proof gates|falsifiable proofs",
  },
  {
    id: "proof-source-files",
    label: "scripts/src/*-proof.ts files",
    derive: proofSourceFileCount,
    noun: "`scripts/src/\\*-proof\\.ts`|-proof\\.ts files|proof sources",
    // The only sentence that states this figure writes it as "140 are
    // `scripts/src/*-proof.ts`" — the noun does not follow the number, so the
    // adjacency rule below cannot see it and the pinned row is its only guard.
    // Declared rather than left silent: an omission nobody wrote down is a hole.
    totalNoun: null,
    totalNounReason: "the only spelling in the tree puts a verb between the figure and the noun (\"140 are `scripts/src/*-proof.ts`\"), which the adjacency rule deliberately does not match",
  },
  {
    id: "workflow-files",
    label: "workflow files",
    derive: workflowFileCount,
    noun: "workflow files|workflows",
    totalNoun: "workflow files",
  },
  {
    id: "skill-directories",
    label: "skill directories",
    derive: skillDirectoryCount,
    noun: "tracked skill directories|skill directories",
    // "skill directories" alone is not a total: docs/agent/EVIDENCE.md:1333 says
    // "14 vendored skill directories", which is a true statement about a SUBSET.
    // The derivation's own spelling — tracked — is the one that means all of them.
    totalNoun: "tracked skill directories",
  },
  {
    id: "roster-roles",
    label: "agent duties (roster size)",
    derive: rosterRoleCount,
    noun: "agent duties|-duty (?:agent )?(?:roster|registry)|-role agent roster|duties\\) records|duties\\) as enforcement",
    totalNoun: "agent duties|dut(?:y|ies)[ -](?:agent )?(?:roster|registry)|role agent roster|roles in `docs/agent/org-roster\\.json`",
  },
  {
    id: "postman-requests",
    label: "Postman requests",
    derive: postmanRequestCount,
    noun: "requests in [A-Za-z]+ folders|requests",
    totalNoun: "requests in [A-Za-z0-9]+ folders",
  },
  { id: "postman-folders", label: "Postman top-level folders", derive: postmanFolderCount, noun: "folders", totalNoun: "folders" },
  {
    id: "route-pairs",
    label: "registered method+path pairs",
    derive: routePairCount,
    noun: "method\\+path pairs|method/path pairs",
    totalNoun: "distinct method\\+path pairs|distinct method/path pairs",
  },
];

// Hits that are real and correctly NOT gated here, each with the reason, each printed.
// Keep short: an exemption nobody can explain is a hole somebody will widen.
export const SWEEP_EXEMPT = [
  {
    doc: "docs/STATUS.md",
    near: /proof gates: \*\*\d+/,
    count: 1,
    reason:
      "gated by check-status-figures.mjs, which owns the Inventory line and derives the same proof:* count. " +
      "Two gates on one sentence is two places to fix it; this one defers.",
  },
  {
    doc: "docs/STATUS.md",
    near: /workflows: \*\*\d+/,
    count: 1,
    reason:
      "the same Inventory line: check-status-figures.mjs derives the workflow count from .github/workflows " +
      "and regenerates the sentence; this gate defers to the owner of the line.",
  },
  {
    doc: "docs/CLAIM_INVENTORY.md",
    near: /review-hub-ci\.yml:63\s*\|\s*\|\s*17/,
    count: 1,
    reason:
      "a claim-inventory ROW ID (17), not a count of workflow files: the preceding row's evidence cell ends in a " +
      "workflows/ citation, so the sweep window sees 'workflow' beside the next row's id. Collided when the " +
      "raised-hands workflow (2026-09-23) moved the derived workflow count to 17. `\\s*` for the raw-document reader.",
  },
  {
    doc: "docs/company/ROLE_LENS_REVIEW_2026-08-21.md",
    near: /desktop\.yml:17(?![0-9])/,
    count: 1,
    reason:
      "a LINE-NUMBER citation (desktop.yml lines 17-31) in a dated 2026-08-21 review, not a count of workflow files. " +
      "Collided when the raised-hands workflow (2026-09-23) moved the derived workflow count to 17.",
  },
  {
    doc: "docs/CLAIM_INVENTORY.md",
    near: /proofs check"\)\s*\|\s*\|\s*148/,
    count: 0,
    reason:
      "a claim-inventory ROW ID (148-152), not a count of anything. The sweep matched it because the PRECEDING row's " +
      "evidence cell happens to end in \"not the catalogue the proofs check\", putting the words within its " +
      "window. It collided with the derived figure only while that figure was 148; the live count is now 153, and " +
      "the sweep looks only for the current figure, so this row id produces no hit — count 0. The matcher must satisfy " +
      "two readers: the sweep hands it a whitespace-NORMALISED snippet, while the stale-exemption self-test tests it " +
      "against the RAW document, where a newline sits between the two table cells. Hence `\\s*` rather than literal " +
      "spaces. Kept as a trip-wire should the derived figure ever return to 148.",
  },
  {
    doc: "docs/agent/LOOP.md",
    near: /proofs 148(?! proof)/,
    count: 0,
    reason:
      "a dated record of review round seven: the number of ASSERTIONS in two proof modules before and after " +
      "that round (148 -> 154), not the number of proof:* scripts. It collided with the derived figure while " +
      "that figure was 148, and collides again now the live count is 154 (PR #929 added proof:app-protection, " +
      "2026-09-25): the '154' is the assertion total after the round. Rewriting it would falsify the " +
      "history it records. The derived figure moved off 154 to 155 (proof:webauthn-revocation, 2026-09-30), so " +
      "it absorbs nothing again — count 0, kept as a trip-wire should the figure return to 148 or 154.",
  },
  {
    doc: "docs/agent/EVIDENCE.md",
    near: /stayed green \(auditor: 157/,
    count: 1,
    reason:
      "a dated review record: '157/157' is the ASSERTION total one proof printed with a guard deleted, not the " +
      "number of proof:* scripts. It collides with the derived figure only while that figure is 157 " +
      "(proof:live-keycloak-access-governance, row 17b, revived 2026-11-23). Rewriting a quoted run would falsify " +
      "the record; drops to 0 when the figure moves, and the count must follow.",
  },
  {
    doc: "docs/agent/ORG_SELF_EVALUATION_2026-09-12.md",
    near: /154 `-- self-skipping proofs/,
    count: 0,
    reason:
      "a LINE NUMBER in a dated evaluation (validate-sim-macos.sh:154, the line that prints the self-skipping " +
      "proofs), not a count of proof:* scripts. It collides with the derived figure only while that figure is 154 " +
      "(PR #929, 2026-09-25); rewriting a cited line number would break the citation. The figure moved to 155 " +
      "(proof:webauthn-revocation, 2026-09-30) — count 0, kept as a trip-wire should it return to 154.",
  },
  {
    doc: "docs/BUILD_BACKLOG.md",
    near: /\d+ `proof:\*/,
    count: 0,
    reason:
      "a quotation inside the 2026-09-01 backlog entry recording what a scan found that day. The date sits four " +
      "lines above the figure, out of the 80-character window the dated-measurement rule uses, so it is named here " +
      "rather than caught by rule. Rewriting it to today's count would falsify the record it is part of.",
  },
];

// ── The COMPANION RULE: the sweep's blind direction ──────────────────────────────────
//
// THE HOLE THE SWEEP HAD, and it is the sweep's own construction. `sweepAll` searches
// for the value the tree derives TODAY, so a sentence that states the RIGHT number is
// found and a sentence that states the WRONG one is invisible. Both directions were
// measured before this was written, on docs/agent/ORG.md, which said "The thirteen
// roles in `docs/agent/org-roster.json`" while the roster held 42:
//
//   sweepHits(ORG.md, derived=42) = []      <- nothing to find; the figure is wrong
//   sweepHits(ORG.md, 13)         = []      <- and the sweep is never asked about 13
//
// So the gate was green about a figure that had never once been true — the roster held
// 41 at the very commit that wrote "thirteen". A correct-but-unregistered figure was
// caught; a wrong one was caught by nothing.
//
// THE RULE. For every derived value, find a number standing IMMEDIATELY BEFORE one of
// that figure's TOTAL-CLAIM spellings, in every document the sweep already reads, and
// require it to equal the derived value.
//
// WHY "IMMEDIATELY BEFORE", AND WHY A SEPARATE `totalNoun`. Both narrowings are the
// result of running the loose rule on the live tree rather than reasoning about it, and
// both were forced by false positives on TRUE sentences:
//
//   · The loose rule — any number within 30 characters of the sweep's own `noun`, in
//     either order — produced 315 hits, 269 of them surviving the dated-measurement
//     exemption. Measured 2026-09-06, before any of this was enabled. Almost every one
//     was honest English about a SUBSET: "five proofs", "two MCP proofs", "seven pull
//     requests", "Two of those workflows" — and a long tail of path fragments where the
//     noun was a directory and the number a line number
//     (".github/workflows/review-hub-ci.yml:67"). A gate that flags 269 true sentences
//     is not a strict gate, it is a gate somebody switches off, and this repository has
//     shipped that gate three times.
//   · `totalNoun` is the spelling that can only mean the WHOLE population. It is not a
//     second copy of anything the build knows — the scope of the search stays derived
//     (every tracked document, every derived value); this is vocabulary, which is the
//     one thing a parser cannot derive from a tree. Every probe declares either a
//     `totalNoun` or a `totalNounReason` saying why it has none, and the self-test
//     refuses a probe that declares neither.
//   · Adjacency — number, then at most three separator characters, then the noun —
//     is how a count is written in English ("42 agent duties", "42-duty roster",
//     "**144** proof gates"). It is what distinguishes "74 requests in four folders"
//     (a statement about requests) from a statement about folders, and it is what let
//     "request files are authored by one" stop being a hit.
//
// With both narrowings the live tree yields 20 agreeing hits, 1 dated, 3 quoted and 2
// listed exemptions, and zero unexplained mismatches — so this rule is GATED, not
// REPORTED. That decision was made from the measurement, not before it.
//
// GATED vs REPORTED, explicitly:
//   · GATED    — a number immediately before a `totalNoun` that does not equal the
//                derived value, in a tracked document, unexplained. Fatal.
//   · REPORTED — a hit exempt by the dated-measurement rule, by the QUOTATION rule, or
//                by a listed exemption. All three are printed on every run.
//   · NOT COVERED, deliberately — any figure with no registered deriver. Guessing what
//     a bare number means is how a gate earns a suppression.

/** Number tokens the companion rule reads: digits, grouped digits, or a WORDS spelling. */
const NUMBER_TOKEN = `(?:\\d{1,3}(?:,\\d{3})+|\\d+|${Object.keys(WORDS)
  .map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`)
  .join("|")})`;

/**
 * The number, guarded on both sides so the shapes the finding predicted cannot fire:
 *   · ORDINALS — "the 13th roster" (digit + st/nd/rd/th) and "thirteenth" (the word
 *     followed by a word character) are both refused.
 *   · VERSION NUMBERS — "v2" and "Schemathesis 4.4.4" are refused: a digit preceded by
 *     a word character, or followed by "." or another digit, is not a count.
 *   · PERCENTAGES — "100% of pull requests" is refused.
 *   · PATH, LINE AND RANGE FRAGMENTS — "src/2", "ci.yml:67" and "1-4" are refused by the
 *     same guards; a number after a colon is a line reference, never a count.
 */
const COUNTER_NUMBER = `(?<![\\w,.$/:-])(${NUMBER_TOKEN})(?!(?:st|nd|rd|th)\\b)(?![\\w,.%])`;

/** At most three separators — a space, a backtick, bold/italic marks, or a hyphen. */
const COUNTER_GAP = "[\\s`*_-]{1,3}";

/**
 * Pure: every place a number stands IMMEDIATELY BEFORE one of `totalNoun`'s spellings.
 * Returns the raw token so the caller reads it with `readCount` — one definition of
 * "a stated figure" for both passes.
 */
export function counterHits(text, totalNoun) {
  const rx = new RegExp(`${COUNTER_NUMBER}${COUNTER_GAP}(?:${totalNoun})`, "g");
  return [...text.matchAll(rx)].map((m) => ({
    index: m.index,
    raw: m[1],
    snippet: m[0].replace(/\s+/g, " "),
  }));
}

/**
 * Pure: does the hit sit inside a double-quoted span on its own line?
 *
 * A document REPORTING what another document says is not making the claim. Three live
 * hits have exactly this shape — docs/agent/EVIDENCE.md and docs/agent/LOOP.md quoting
 * `"Fifteen workflow files total"` while recording that it was wrong and was fixed —
 * and gating them would demand falsifying a record of a repair to keep a gate green.
 * That is the failure this file's header already names three times. REPORTED, never
 * silent: every quoted hit is printed with its document and line on every run.
 */
export function isQuotedFromElsewhere(text, index) {
  const start = text.lastIndexOf("\n", index) + 1;
  let end = text.indexOf("\n", index);
  if (end < 0) end = text.length;
  const line = text.slice(start, end);
  const rel = index - start;
  let open = -1;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] !== '"') continue;
    if (open < 0) {
      open = i;
    } else {
      if (rel > open && rel < i) return true;
      open = -1;
    }
  }
  return false;
}

/**
 * Mismatches that are real and correctly NOT fatal, each with the reason, each printed.
 * Same discipline as SWEEP_EXEMPT: short, weighable, and self-tested to still match
 * something — a stale exemption is a hole.
 */
export const COUNTER_EXEMPT = [
  {
    doc: "docs/VALIDATION_EVIDENCE.md",
    near: /28 proof gates/,
    reason:
      "\"Each of the 28 proof gates **that existed when the audit ran** was …\" — the sentence this file's " +
      "header already names as the reason a stricter rule was rejected once before. It is true, it scopes " +
      "itself in its own words, and a gate that flags it is the gate that punishes honest writing.",
  },
];

// (docs/MCP_AND_SKILLS_LANE_PARITY.md:18 was listed here for a stale "25 tracked skill directories";
// the twenty-third round rewrote it to the derived count with its date, so the exemption came out —
// the self-test refuses a listed exemption that no longer matches its document.)

const QUOTED_RULE = "the figure sits inside a double-quoted span — the document is quoting another document, not claiming";

/**
 * The companion pass. Returns { fatal, agreeing, exemptDated, exemptQuoted, exemptListed,
 * probes, scanned }.
 *
 * FLOORED like everything else here: a probe whose `totalNoun` finds NOTHING anywhere in
 * the tree is fatal, because the vocabulary has drifted away from the prose and the
 * probe is guarding a spelling nobody uses.
 */
export function counterSweepAll(root = ROOT, probes = SWEEP) {
  const docs = sweepDocs(root);
  const fatal = [];
  const agreeing = [];
  const exemptDated = [];
  const exemptQuoted = [];
  const exemptListed = [];
  let active = 0;

  for (const probe of probes) {
    if (!probe.totalNoun) continue;
    active += 1;
    const value = probe.derive(root);
    if (!Number.isInteger(value) || value < 1) {
      fatal.push(`counter ${probe.id}: deriver returned ${JSON.stringify(value)} — refusing to judge figures against a broken derivation.`);
      continue;
    }
    let found = 0;
    for (const doc of docs) {
      let text;
      try {
        text = read(doc, root);
      } catch {
        continue;
      }
      for (const hit of counterHits(text, probe.totalNoun)) {
        const stated = readCount(hit.raw);
        if (!Number.isInteger(stated)) continue;
        found += 1;
        const line = text.slice(0, hit.index).split("\n").length;
        const where = `${doc}:${line}`;
        if (stated === value) {
          agreeing.push({ where, id: probe.id, snippet: hit.snippet, value });
          continue;
        }
        if (isDatedMeasurement(text, hit.index)) {
          exemptDated.push({ where, snippet: hit.snippet, stated, value });
          continue;
        }
        if (isQuotedFromElsewhere(text, hit.index)) {
          exemptQuoted.push({ where, snippet: hit.snippet, stated, value });
          continue;
        }
        const listed = COUNTER_EXEMPT.find((e) => e.doc === doc && e.near.test(hit.snippet));
        if (listed) {
          exemptListed.push({ where, snippet: hit.snippet, stated, value, reason: listed.reason });
          continue;
        }
        fatal.push(
          `counter ${probe.id}: ${where} states ${stated} beside "${probe.label}" ("${hit.snippet}"), but the tree ` +
            `derives ${value}. A WRONG figure is invisible to the sweep by construction — the sweep only looks for the ` +
            `RIGHT one — which is how "The thirteen roles in docs/agent/org-roster.json" survived a roster of 42. ` +
            `Correct the sentence; or, if it is a dated observation, a quotation, or true-as-scoped, date it, quote it, ` +
            `or add it to COUNTER_EXEMPT with the reason.`,
        );
      }
    }
    if (found === 0) {
      fatal.push(
        `counter ${probe.id}: the total-claim spelling /${probe.totalNoun}/ matches NOTHING in ${docs.length} documents. ` +
          `A probe that finds no sentence is green about nothing — the vocabulary drifted away from the prose, or the ` +
          `sentence was deleted. Fix the spelling, or drop the probe with a totalNounReason.`,
      );
    }
  }
  return { fatal, agreeing, exemptDated, exemptQuoted, exemptListed, probes: active, scanned: docs.length };
}

const DATED_RULE =
  "a YYYY-MM-DD within 80 characters of the figure, or a markdown table row whose first cell is a date";

/** Pure: is this hit a DATED MEASUREMENT — an observation carrying its date, not a property of the tree? */
export function isDatedMeasurement(text, index) {
  const window = text.slice(Math.max(0, index - 80), index + 80);
  if (/\d{4}-\d{2}-\d{2}/.test(window)) return true;
  // A ledger row can be thousands of characters long with its date in the first cell;
  // the whole row is one dated entry however far the figure sits from the date.
  const lineStart = text.lastIndexOf("\n", index) + 1;
  return /^\s*\|\s*\d{4}-\d{2}-\d{2}\s*\|/.test(text.slice(lineStart, lineStart + 40));
}

/**
 * Pure: every place `value` stands within 30 characters of one of `noun`'s spellings —
 * as DIGITS or, for a value WORDS can spell, as the word ("Fifteen workflow files").
 *
 * The word form was missing until 2026-09-06. The pattern interpolated the digits
 * only, so a figure an author wrote out in English could never be a hit, and
 * `docs/CI_AND_VALIDATION.md` carried "Fifteen workflow files total" for four days
 * after the fifteenth workflow was retired while this sweep reported the tree fully
 * accounted for. The rows above already read either spelling (`readCount`); the sweep
 * now searches either spelling. Sentence-initial capitals are matched by class rather
 * than by an `i` flag, so the noun alternatives keep their exact case.
 */
export function sweepHits(text, value, noun) {
  const n = `(?:${noun})`;
  const word = NUMERALS[value];
  const wordAlt = word ? `|\\b[${word[0].toUpperCase()}${word[0]}]${word.slice(1)}\\b` : "";
  const v = `(?:(?<![\\d,.])${value}(?![\\d,.%])${wordAlt})`;
  const rx = new RegExp(`${v}[\\s\\S]{0,30}?${n}|${n}[\\s\\S]{0,30}?${v}`, "g");
  return [...text.matchAll(rx)].map((m) => ({ index: m.index, end: m.index + m[0].length, snippet: m[0].replace(/\s+/g, " ") }));
}

/** Tracked documents the sweep reads — derived from git, never a hand-kept list. */
export function sweepDocs(root = ROOT) {
  const out = execSync("git ls-files -- 'docs/*.md' 'docs/**/*.md' 'artifacts/**/README.md' 'artifacts/*/README.md'", {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.trim().split("\n").filter(Boolean))].sort();
}

/**
 * The second pass. Returns { fatal, gated, exemptDated, exemptListed, scanned } —
 * `fatal` are the hits nothing accounts for.
 */
export function sweepAll(root = ROOT, rows = FIGURES, probes = SWEEP, exempts = SWEEP_EXEMPT) {
  const docs = sweepDocs(root);
  const fatal = [];
  const gated = [];
  const exemptDated = [];
  const exemptListed = [];
  // How many hits each listed exemption actually absorbed. A `near` that matches the
  // 30-char snippet is document-wide by construction — it exempts EVERY occurrence of
  // that spelling, not the ones its reason names — so a future live second home would
  // ride the same exemption unseen. Each entry therefore declares `count`, the exact
  // number of CURRENT-derived-figure hits it is allowed to absorb; a divergence is fatal.
  const listedHits = new Map();

  // Where each row's sentence actually sits, so "covered by a row" is a SPAN overlap
  // rather than a document-name match. A row for INDEX.md must not silently account for
  // a second, ungated statement of the same figure elsewhere in INDEX.md — that is the
  // two-homes defect, one level up.
  const rowSpans = [];
  for (const row of rows) {
    let text;
    try {
      text = read(row.doc, root);
    } catch {
      continue;
    }
    for (const m of text.matchAll(new RegExp(row.re.source, `${row.re.flags}g`))) {
      rowSpans.push({ doc: row.doc, id: row.id, start: m.index, end: m.index + m[0].length });
    }
  }

  for (const probe of probes) {
    const value = probe.derive(root);
    if (!Number.isInteger(value) || value < 1) {
      fatal.push(`sweep ${probe.id}: deriver returned ${JSON.stringify(value)} — refusing to sweep for a broken figure.`);
      continue;
    }
    for (const doc of docs) {
      let text;
      try {
        text = read(doc, root);
      } catch {
        continue;
      }
      for (const hit of sweepHits(text, value, probe.noun)) {
        const line = text.slice(0, hit.index).split("\n").length;
        const where = `${doc}:${line}`;
        const row = rowSpans.find((s) => s.doc === doc && s.start < hit.end && hit.index < s.end);
        if (row) {
          gated.push({ where, id: row.id, snippet: hit.snippet });
          continue;
        }
        if (isDatedMeasurement(text, hit.index)) {
          exemptDated.push({ where, snippet: hit.snippet });
          continue;
        }
        const listed = exempts.find((e) => e.doc === doc && e.near.test(hit.snippet));
        if (listed) {
          listedHits.set(listed, (listedHits.get(listed) || 0) + 1);
          exemptListed.push({ where, snippet: hit.snippet, reason: listed.reason });
          continue;
        }
        fatal.push(
          `sweep ${probe.id}: ${where} states the derived figure ${value} beside "${probe.label}" ` +
            `("${hit.snippet}") and NO row guards it. A second home for a gated figure is how a repair fixes ` +
            `one sentence and leaves the other. Add a row to FIGURES, or — if it is a dated observation or ` +
            `owned by another gate — add it to SWEEP_EXEMPT with the reason.`,
        );
      }
    }
  }
  // Reconcile each listed exemption against the occurrences it declared. `count` is the
  // exact number of current-derived-figure hits the entry may absorb (0 for a quotation of
  // a PAST value, invisible to the sweep). More than declared means a new second home rode
  // the exemption unseen; fewer means the sentence it named has moved or gone — either way
  // the exemption no longer describes the tree, and a reviewer must look.
  for (const e of exempts) {
    if (typeof e.count !== "number") continue;
    const actual = listedHits.get(e) || 0;
    if (actual !== e.count) {
      fatal.push(
        `sweep exemption ${e.doc} (${e.near}) declared count ${e.count} but absorbed ${actual} current-figure hit(s). ` +
          `A near-matcher exempts EVERY occurrence of its spelling, not the ones its reason names — so a new live ` +
          `second home would ride it unseen. Bind the matcher tighter, or update count with the reason for the change.`,
      );
    }
  }

  return { fatal, gated, exemptDated, exemptListed, scanned: docs.length, listedHits };
}

// ── The audit ───────────────────────────────────────────────────────────────────────

/**
 * Pure: audit one row against a document's text and an already-computed derived value.
 * Pure so the self-test can feed it synthetic text and synthetic derivations, and so a
 * mutation of the real document can be judged without writing to the tree.
 *
 * @returns { matches, stated, derived, line, problems: string[] }
 */
export function auditFigure(row, text, derived) {
  const problems = [];
  const rx = new RegExp(row.re.source, row.re.flags.includes("g") ? row.re.flags : `${row.re.flags}g`);
  const ms = [...text.matchAll(rx)];

  // zeroValid: a row whose count legitimately reaches 0 says why in its own words.
  const floor = typeof row.zeroValid === "string" && row.zeroValid.length > 12 ? 0 : 1;
  if (!Number.isInteger(derived) || derived < floor) {
    problems.push(
      `${row.id}: the deriver returned ${JSON.stringify(derived)} — a count of at least ${floor} was expected. ` +
        `This says the PARSER broke (${row.from}), not that the repository is empty. Refusing to compare.`,
    );
  }
  if (ms.length === 0) {
    problems.push(
      `${row.id}: ${row.doc} contains no sentence matching ${row.re} — the anchor drifted, or the ` +
        `sentence was removed. A gate scanning nothing is green about nothing; fix the regex or restore the sentence.`,
    );
  } else if (ms.length > 1) {
    problems.push(
      `${row.id}: ${row.doc} contains ${ms.length} sentences matching ${row.re}. Exactly one is required — ` +
        `two homes for one figure is how a repair fixes one and leaves the other. Give the second one its own row.`,
    );
  }

  let stated;
  let line;
  if (ms.length === 1) {
    stated = readCount(ms[0][1]);
    line = text.slice(0, ms[0].index).split("\n").length;
    if (!Number.isInteger(stated)) {
      problems.push(`${row.id}: could not read "${ms[0][1]}" in ${row.doc} as a number.`);
    }
  }

  if (problems.length === 0 && stated !== derived) {
    problems.push(
      `${row.id}: ${row.doc}:${line} states ${stated}, but the tree derives ${derived} — ${row.from}. ` +
        `Update the sentence; do not update the deriver to match the prose.`,
    );
  }
  return { matches: ms.length, stated, derived, line, problems };
}

export function auditAll(rows = FIGURES, root = ROOT) {
  return rows.map((row) => {
    let derived;
    try {
      derived = row.derive(root);
    } catch (err) {
      return { row, result: { matches: 0, problems: [`${row.id}: deriver threw — ${err.message}`] } };
    }
    let text;
    try {
      text = read(row.doc, root);
    } catch (err) {
      return { row, result: { matches: 0, derived, problems: [`${row.id}: cannot read ${row.doc} — ${err.message}`] } };
    }
    return { row, result: auditFigure(row, text, derived) };
  });
}

// ── Self-test ───────────────────────────────────────────────────────────────────────
// Synthetic controls for the shape of the check, then — the part that matters — the
// REAL text of every row's document with its figure mutated by one. If a planted defect
// in the live document does not fail the row, that row guards nothing.
function selfTest() {
  const checks = [];
  // The synthetic controls are written against the Bruno index row's matcher, so
  // they select it by id: FIGURES[0] silently became a different row the first
  // time a batch inserted rows at the top of the table, and two controls failed
  // for a reason that had nothing to do with the gate.
  const row = FIGURES.find((r) => r.id === "bru-requests-index");
  if (!row) throw new Error("self-test: the bru-requests-index row is gone; the synthetic controls need a row whose matcher they were written for");

  checks.push(["a matching figure equal to the derived value passes", auditFigure(row, "— 7 requests as plain-text `.bru` files", 7).problems.length === 0]);
  checks.push(["A WRONG FIGURE IS FLAGGED — the gate's whole purpose", auditFigure(row, "— 8 requests as plain-text `.bru` files", 7).problems.length === 1]);
  checks.push(["ZERO matches is FATAL, never a quiet pass", auditFigure(row, "nothing to see here", 7).problems.some((p) => p.includes("no sentence matching"))]);
  checks.push([
    "TWO matches is FATAL — one figure, one home",
    auditFigure(row, "— 7 requests as plain-text a\n— 7 requests as plain-text b", 7).problems.some((p) => p.includes("Exactly one is required")),
  ]);
  checks.push([
    "a deriver returning 0 is a BROKEN PARSER, not an empty tree — fatal, and no comparison is made",
    auditFigure(row, "— 0 requests as plain-text", 0).problems.some((p) => p.includes("PARSER broke")),
  ]);
  checks.push([
    "a zeroValid row accepts 0 but still refuses a negative or non-integer derivation",
    auditFigure({ ...row, zeroValid: "a count whose finished state is none left" }, "— 0 requests as plain-text `.bru` files", 0).problems.length === 0 &&
      auditFigure({ ...row, zeroValid: "a count whose finished state is none left" }, "— 0 requests as plain-text `.bru` files", -1).problems.some((p) => p.includes("PARSER broke")) &&
      auditFigure({ ...row, zeroValid: "a count whose finished state is none left" }, "— 0 requests as plain-text `.bru` files", NaN).problems.some((p) => p.includes("PARSER broke")),
  ]);
  const throwsMalformed = (json) => { try { assistConformanceCaseCount(ROOT, () => json); return false; } catch (e) { return /malformed|JSON/i.test(String(e && e.message)); } };
  checks.push([
    "assistConformanceCaseCount: a malformed fixture THROWS (missing/non-array cases, bad JSON), never returns 0; a valid one counts",
    throwsMalformed("{}") && throwsMalformed('{"cases":"x"}') && throwsMalformed("not json") && assistConformanceCaseCount(ROOT, () => '{"cases":[1,2,3]}') === 3,
  ]);
  checks.push(["a spelled figure reads as a number", readCount("four") === 4 && readCount("12") === 12 && readCount("1,367") === 1367]);
  checks.push(["…and an unreadable one is NaN, never coerced to 0", Number.isNaN(readCount("several")) && Number.isNaN(readCount(undefined))]);
  checks.push([
    "the Postman walk counts requests at any depth, not just the top level",
    countPostmanRequests([{ request: {} }, { item: [{ request: {} }, { item: [{ request: {} }] }] }]) === 3,
  ]);
  checks.push(["every row declares exactly one capture group", FIGURES.every((r) => new RegExp(`${r.re.source}|`).exec("").length - 1 === 1)]);
  checks.push(["every row names where its truth comes from", FIGURES.every((r) => typeof r.from === "string" && r.from.length > 12)]);
  checks.push([
    "the SIGNAL_CATEGORIES parse counts an entry with a digit or a trailing // comment",
    countArrayEntries('[\n  "a_one",\n  // a comment line is not an entry\n  "zz_new", // note\n  "v2_state"\n') === 3,
  ]);
  checks.push(["the table is not empty and the ids are unique", FIGURES.length >= 3 && new Set(FIGURES.map((r) => r.id)).size === FIGURES.length]);

  // Floors on the live tree: every deriver must find something, and every document must
  // hold exactly one matching sentence, BEFORE any mutation is judged.
  const live = auditAll();
  checks.push(["every deriver produces at least 1 against the real tree (0 only where the row says why)", live.every(({ row: r, result }) => Number.isInteger(result.derived) && result.derived >= (r.zeroValid ? 0 : 1))]);
  checks.push(["every document holds exactly one matching sentence", live.every(({ result }) => result.matches === 1)]);
  checks.push(["…and the real tree is clean right now (the positive control)", live.every(({ result }) => result.problems.length === 0)]);

  // The plant, per row, over the real document text.
  //
  // TWO THINGS ARE LOAD-BEARING HERE and both were wrong before 2026-09-02. First the
  // substitution is written in the SPELLING the sentence used (see `writeCount`), so a
  // word-captured figure stays matchable — otherwise the plant breaks the anchor instead
  // of the number. Second the assertion reads the PROBLEM TEXT, not just the count: with
  // `problems.length === 1` alone, "no sentence matching" satisfied the check just as
  // well as "states 5, but the tree derives 4", and a row whose plant only ever broke
  // its own anchor proved nothing about drift. Deleting the `stated !== derived`
  // comparison entirely must now fail every one of these.
  for (const { row: r, result } of live) {
    const text = read(r.doc);
    const rx = new RegExp(r.re.source, r.re.flags.includes("d") ? r.re.flags : `${r.re.flags}d`);
    const m = rx.exec(text);
    const drifted = m === null ? undefined : writeCount(Number(result.derived) + 1, m[1]);
    const span = m?.indices?.[1];
    const mutated =
      m === null || drifted === undefined || !span ? null : text.slice(0, span[0]) + drifted + text.slice(span[1]);
    const after = mutated === null ? null : auditFigure(r, mutated, result.derived);
    checks.push([
      `a planted drift in ${r.doc} (${r.id}) IS REPORTED AS DRIFT — "${m ? m[1] : "?"}" → "${drifted ?? "UNPLANTABLE"}"`,
      after !== null && after.problems.length === 1 && after.problems[0].includes("but the tree derives"),
    ]);
  }

  // ── The sweep: the figure's OTHER homes ───────────────────────────────────────────
  const sweep = sweepAll();
  checks.push(["the sweep reads a plausible number of documents, not zero", sweep.scanned >= 50]);
  checks.push(["…and finds the live tree fully accounted for (the positive control)", sweep.fatal.length === 0]);
  checks.push([
    "…and it actually FOUND figures rather than sweeping past them — a hit-count floor",
    sweep.gated.length + sweep.exemptDated.length + sweep.exemptListed.length >= 8,
  ]);
  checks.push([
    "AN UNGATED SECOND HOME IS FATAL — a synthetic doc stating the derived figure that no row guards",
    (() => {
      const value = bruRequestCount();
      const hits = sweepHits(`SignalGrid ships ${value} requests today.`, value, "request files|requests");
      return hits.length === 1;
    })(),
  ]);
  checks.push([
    "…and a DIFFERENT number beside the same noun is not a hit (the sweep is about THIS figure)",
    sweepHits(`SignalGrid ships ${bruRequestCount() + 1} requests today.`, bruRequestCount(), "request files|requests").length === 0,
  ]);
  checks.push([
    "…and the integer must stand NEAR the noun — 200 characters away is not a statement about it",
    sweepHits(`${bruRequestCount()} ${"x".repeat(200)} requests`, bruRequestCount(), "requests").length === 0,
  ]);
  checks.push([
    "…and a longer number CONTAINING the figure is not a hit (1970 is not 97)",
    sweepHits("1970 requests", 97, "requests").length === 0 && sweepHits("in 1997 requests", 97, "requests").length === 0,
  ]);
  checks.push([
    "A FIGURE WRITTEN AS A WORD IS A HIT — \"Fifteen workflow files\" is the sentence that hid for four days",
    sweepHits("- **Fifteen workflow files total** — the Apple lane", 15, "workflow files|workflows").length === 1 &&
      sweepHits("fifteen workflows run", 15, "workflow files|workflows").length === 1,
  ]);
  checks.push([
    "…and a DIFFERENT word beside the noun is not a hit, nor is the word inside another word",
    sweepHits("Fourteen workflow files", 15, "workflow files|workflows").length === 0 &&
      sweepHits("thirtyfifteen workflows", 15, "workflow files|workflows").length === 0,
  ]);
  checks.push([
    "the live workflow-files row reads a WORD figure and the deriver counts tracked workflow files",
    (() => {
      const row = FIGURES.find((r) => r.id === "workflow-files");
      const m = read(row.doc).match(row.re);
      return !!m && Number.isInteger(readCount(m[1])) && readCount(m[1]) === workflowFileCount() && workflowFileCount() >= 5;
    })(),
  ]);
  checks.push([
    `the dated-measurement rule exempts ${DATED_RULE}`,
    isDatedMeasurement("measured 2026-08-26: 140 proof scripts", 25) &&
      isDatedMeasurement("| 2026-09-01 | " + "y".repeat(400) + " 140 proofs |", 420) &&
      !isDatedMeasurement("140 proof scripts run on every push", 0),
  ]);
  checks.push([
    "every listed sweep exemption carries a doc, a matcher, a reason and an exact count a reviewer can weigh",
    SWEEP_EXEMPT.every(
      (e) =>
        typeof e.doc === "string" &&
        e.near instanceof RegExp &&
        typeof e.reason === "string" &&
        e.reason.length > 40 &&
        Number.isInteger(e.count) &&
        e.count >= 0,
    ),
  ]);
  checks.push([
    "…and a new second home the exemption would silently absorb is FATAL (the count is enforced, not decorative)",
    // A near-matcher exempts EVERY occurrence of its spelling, so `count` must equal the hits
    // it absorbs on the live tree; declaring fewer must be fatal, declaring the truth must be
    // quiet. DERIVED AT TEST TIME (fixed 2026-09-10): the first version hard-coded a plant of
    // /fifteen workflows/ in COMPANY_BUILD_PLAN.md and expected "declared count 1 but absorbed
    // 2" — true only while the tree held fifteen workflow files. The day the sixteenth landed,
    // "fifteen" absorbed nothing and this check went red on mainline for hours: the self-test
    // had pinned itself to a figure that moved, the exact defect the gate exists to catch. Now
    // it takes the real exemption that absorbs the most current-figure hits, declares one fewer
    // (fatal), then the truth (quiet). If nothing absorbs anything, the check FAILS rather than
    // passing vacuously — enforcement that cannot be exercised is not proven.
    (() => {
      const live = sweepAll(ROOT, FIGURES, SWEEP, SWEEP_EXEMPT);
      if (!(live.listedHits instanceof Map)) return false; // the real absorption map, or nothing is proven
      let target = null, hits = 0;
      for (const e of SWEEP_EXEMPT) {
        const n = live.listedHits.get(e) || 0;
        if (n > hits) { target = e; hits = n; }
      }
      if (!target || hits < 1) return false;
      const under = sweepAll(ROOT, FIGURES, SWEEP, [{ ...target, count: hits - 1 }]).fatal;
      const exact = sweepAll(ROOT, FIGURES, SWEEP, [{ ...target, count: hits }]).fatal;
      return under.some((f) => f.includes(`declared count ${hits - 1} but absorbed ${hits}`)) &&
        exact.every((f) => !f.includes("declared count"));
    })(),
  ]);
  checks.push([
    "…and every listed exemption still MATCHES something — a stale exemption is a hole",
    // Tested against the document's text, not against this run's sweep hits: an
    // exemption for a dated quotation of an OLD value stops appearing in the sweep
    // the moment the derived figure moves (the quotation no longer states the
    // current figure, which is exactly why it needed no gate), while the sentence
    // it covers is still there. The hole is a sentence that is gone.
    SWEEP_EXEMPT.every((e) => {
      try {
        return e.near.test(read(e.doc, ROOT));
      } catch {
        return false;
      }
    }),
  ]);
  checks.push([
    "every sweep probe derives from the tree and names its noun",
    SWEEP.length >= 4 && SWEEP.every((p) => typeof p.derive === "function" && p.noun.length > 3 && p.label.length > 5),
  ]);
  checks.push([
    "a sweep probe whose deriver returns 0 is FATAL, never a quiet empty sweep",
    sweepAll(ROOT, FIGURES, [{ id: "broken", label: "x", derive: () => 0, noun: "requests" }]).fatal.some((f) =>
      f.includes("refusing to sweep"),
    ),
  ]);


  // ── The companion rule: the WRONG-figure direction ────────────────────────────
  const counter = counterSweepAll();
  checks.push(["every sweep probe declares a totalNoun or a stated reason it has none", SWEEP.every((pr) => (typeof pr.totalNoun === "string" && pr.totalNoun.length > 3) || (pr.totalNoun === null && typeof pr.totalNounReason === "string" && pr.totalNounReason.length > 40))]);
  checks.push(["the companion rule runs over a plausible number of probes and documents, not zero", counter.probes >= 5 && counter.scanned >= 50]);
  checks.push(["…and it actually FOUND figures rather than matching nothing — a hit-count floor", counter.agreeing.length >= 12]);
  checks.push(["…and the live tree has no unexplained wrong figure (the positive control)", counter.fatal.length === 0]);
  checks.push([
    "A WRONG FIGURE BESIDE A TOTAL NOUN IS FLAGGED — the ORG.md defect, which the sweep above cannot see",
    (() => {
      const noun = SWEEP.find((pr) => pr.id === "roster-roles").totalNoun;
      const derived = rosterRoleCount();
      const wrong = counterHits("The thirteen roles in `docs/agent/org-roster.json` are ACCOUNTABILITY DOMAINS", noun);
      const right = counterHits(`The ${derived} roles in \`docs/agent/org-roster.json\` are ACCOUNTABILITY DOMAINS`, noun);
      return wrong.length === 1 && readCount(wrong[0].raw) === 13 && readCount(wrong[0].raw) !== derived &&
        right.length === 1 && readCount(right[0].raw) === derived;
    })(),
  ]);
  checks.push([
    "…and the SWEEP is blind to that same wrong figure in both directions — the hole this rule fills",
    sweepHits("The thirteen roles in `docs/agent/org-roster.json` are ACCOUNTABILITY DOMAINS", rosterRoleCount(), SWEEP.find((pr) => pr.id === "roster-roles").noun).length === 0 &&
      sweepHits("The thirteen roles in `docs/agent/org-roster.json` are ACCOUNTABILITY DOMAINS", 13, SWEEP.find((pr) => pr.id === "roster-roles").noun).length === 0,
  ]);
  checks.push([
    "ORDINALS DO NOT FIRE — \"the 13th agent duties\" and \"thirteenth agent duties\" are not counts",
    counterHits("the 13th agent duties rotation", "agent duties").length === 0 &&
      counterHits("the thirteenth agent duties rotation", "agent duties").length === 0 &&
      counterHits("our 1st agent duties review", "agent duties").length === 0,
  ]);
  checks.push([
    "VERSION NUMBERS DO NOT FIRE — \"v2 agent duties\", \"4.4.4 agent duties\", \"LAUNCH_PROFILE_VERSION 5\"-style decimals",
    counterHits("v2 agent duties", "agent duties").length === 0 &&
      counterHits("Schemathesis 4.4.4 agent duties", "agent duties").length === 0 &&
      counterHits("2.1 agent duties", "agent duties").length === 0 &&
      counterHits("workflows/ci.yml:67 agent duties", "agent duties").length === 0,
  ]);
  checks.push([
    "…nor do percentages, while the plain count still does",
    counterHits("100% agent duties", "agent duties").length === 0 && counterHits("42 agent duties", "agent duties").length === 1,
  ]);
  checks.push([
    "the number must stand IMMEDIATELY before the noun — a subset sentence with words between is not a total claim",
    counterHits("request files are authored by one lane", "request files").length === 0 &&
      // "74 requests in four folders" states BOTH figures; the folder probe must read
      // "four", never the 74 sitting 15 characters to its left.
      counterHits("74 requests in four folders", "folders").map((h) => h.raw).join() === "four" &&
      counterHits("four folders", "folders").length === 1,
  ]);
  checks.push([
    "…and the separators a repository actually writes ARE crossed: `42`, **42**, 42-duty",
    counterHits("`42` agent duties", "agent duties").length === 1 &&
      counterHits("**42** agent duties", "agent duties").length === 1 &&
      counterHits("a 42-duty roster", "dut(?:y|ies)[ -](?:agent )?(?:roster|registry)").length === 1,
  ]);
  checks.push([
    `the quotation rule (${QUOTED_RULE}) exempts a quoted figure and only a quoted one`,
    isQuotedFromElsewhere('said "Fifteen workflow files total" four days after', 24) &&
      !isQuotedFromElsewhere("- **Fifteen workflow files total** — the Apple lane", 4) &&
      !isQuotedFromElsewhere('a "quoted phrase" then Fifteen workflow files', 30),
  ]);
  checks.push([
    "every listed counter-exemption carries a doc, a matcher and a reason a reviewer can weigh",
    COUNTER_EXEMPT.every((e) => typeof e.doc === "string" && e.near instanceof RegExp && typeof e.reason === "string" && e.reason.length > 60),
  ]);
  checks.push([
    "…and every listed counter-exemption still MATCHES its document — a stale exemption is a hole",
    COUNTER_EXEMPT.every((e) => {
      try {
        return e.near.test(read(e.doc, ROOT));
      } catch {
        return false;
      }
    }),
  ]);
  checks.push([
    "a companion probe whose deriver returns 0 is FATAL, never a quiet empty pass",
    counterSweepAll(ROOT, [{ id: "broken", label: "x", derive: () => 0, totalNoun: "agent duties" }]).fatal.some((f) => f.includes("broken derivation")),
  ]);
  checks.push([
    "…and a probe whose totalNoun matches NOTHING in the tree is FATAL — a spelling nobody uses guards nothing",
    counterSweepAll(ROOT, [{ id: "unspoken", label: "x", derive: () => 42, totalNoun: "quadrupedal agent duties" }]).fatal.some((f) => f.includes("matches NOTHING")),
  ]);
  checks.push([
    "A SYNTHETIC VIOLATION IS FATAL end to end — a probe whose derived value is deliberately wrong turns the live tree red",
    counterSweepAll(ROOT, [{ id: "planted", label: "agent duties", derive: () => rosterRoleCount() + 1, totalNoun: "agent duties" }]).fatal.some((f) => f.includes("A WRONG figure is invisible to the sweep")),
  ]);
  checks.push([
    "the ORG.md row is pinned, reads one sentence, and its planted 13 IS reported as drift",
    (() => {
      const r = FIGURES.find((x) => x.id === "roster-org-md");
      if (!r) return false;
      const text = read(r.doc);
      const live = auditFigure(r, text, rosterRoleCount());
      const planted = text.replace(r.re, "The 13 roles in `docs/agent/org-roster.json`");
      const after = auditFigure(r, planted, rosterRoleCount());
      return live.matches === 1 && live.problems.length === 0 &&
        after.problems.length === 1 && after.problems[0].includes("states 13, but the tree derives");
    })(),
  ]);

  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${name}`);
  console.log(`\nself-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

// Exact-entry guard: importing this module must never gate as a side effect.
if (isMainModule(process.argv[1], import.meta.url)) {
  if (process.argv.includes("--self-test")) process.exit(selfTest());
  const results = auditAll();
  const sweep = sweepAll();
  const counter = counterSweepAll();
  const problems = [...results.flatMap(({ result }) => result.problems), ...sweep.fatal, ...counter.fatal];
  if (problems.length > 0) {
    console.error(`Derived-doc-figure check FAILED: ${problems.length} problem(s):`);
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(1);
  }
  console.log("GATED — each figure compared against the artifact it describes:");
  for (const { row, result } of results) {
    console.log(`  ${row.doc}:${result.line} states ${result.stated} — derived ${result.derived} (${row.id})`);
  }
  console.log(
    `\nSWEEP — ${SWEEP.length} derived value(s) searched across ${sweep.scanned} document(s) ` +
      `(${SWEEP_FILES}) for the same integer beside its noun:`,
  );
  console.log(`  ${sweep.gated.length} hit(s) GATED by a row above.`);
  console.log(`  REPORTED, exempt by rule (${DATED_RULE}) — ${sweep.exemptDated.length} hit(s):`);
  for (const e of sweep.exemptDated) console.log(`    · ${e.where} — "${e.snippet}"`);
  console.log(`  REPORTED, exempt by declaration — ${sweep.exemptListed.length} hit(s):`);
  for (const e of sweep.exemptListed) console.log(`    · ${e.where} — "${e.snippet}"\n      ${e.reason}`);
  console.log(
    `\nCOMPANION RULE (GATED) — ${counter.probes} total-claim spelling(s) searched across ${counter.scanned} document(s) ` +
      "for a figure that does NOT equal the derived value (the direction the sweep above is blind to):",
  );
  console.log(`  ${counter.agreeing.length} hit(s) state the derived figure and agree with the tree.`);
  console.log(`  REPORTED, exempt by rule (${DATED_RULE}) — ${counter.exemptDated.length} hit(s):`);
  for (const e of counter.exemptDated) console.log(`    · ${e.where} states ${e.stated} (derived ${e.value}) — "${e.snippet}"`);
  console.log(`  REPORTED, exempt by rule (${QUOTED_RULE}) — ${counter.exemptQuoted.length} hit(s):`);
  for (const e of counter.exemptQuoted) console.log(`    · ${e.where} states ${e.stated} (derived ${e.value}) — "${e.snippet}"`);
  console.log(`  REPORTED, exempt by declaration — ${counter.exemptListed.length} hit(s):`);
  for (const e of counter.exemptListed) console.log(`    · ${e.where} states ${e.stated} (derived ${e.value}) — "${e.snippet}"\n      ${e.reason}`);
  console.log(
    `\nDerived-doc-figure check passed — ${results.length} figure(s) across ` +
      `${new Set(FIGURES.map((r) => r.doc)).size} document(s) match the tree they describe, ` +
      `and every other statement of those figures is gated or explained.`,
  );
}
