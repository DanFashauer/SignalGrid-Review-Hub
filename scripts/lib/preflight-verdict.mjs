// Pure verdict for ONE finished preflight step. preflight.mjs cannot be imported (it runs
// every step on load), so the classification lives here where
// `check-preflight-ci-parity.mjs --self-test` — already in preflight and CI — can drive it.
//
// Exit 0 is not evidence. Three ways a step exits 0 without having verified anything, or
// while holding a finding, were all printed as a bare "ok":
//   · it SELF-SKIPPED (its input env var unset) — `skipped-env`, or `failed` when the
//     declaration and the behaviour disagree (no SKIPPED printed);
//   · it could not READ what it checks and said so (`REPORTED — could not read …`, the
//     locally-reported form of a check that is fatal in CI) — `unverified`;
//   · it read fine and REPORTED a finding it does not fail on (the step's `surface` regex
//     names that line, e.g. a red-streak count) — `reported`.
//
// The last two are OPT-IN: only a step that declares a `surface` — i.e. says it is
// report-only — can come back `unverified` or `reported`. Every other step exits 0 as `ok`,
// whatever it printed: a self-test that passes may well print a `REPORTED — could not read …`
// line from a fake-fetch case, and calling that step unverified would be a false entry in
// the block whose job is to be trusted.
//
// A fourth way, closed here (GitLab #132, from GitHub #2393): a `--self-test` step that exits 0
// WITHOUT printing its pass line (a module that skips its own body, a swallowed crash, an ignored
// flag). Every `--self-test` step now carries an `expect`: a regex the output must contain,
// defaulting to SELF_TEST_EXPECT, overridable per script. No match => `failed`.
//
// A fifth way, also closed here (GitLab #798): a report-only step (one with a `surface`) prints
// `SKIPPED — …` and exits 0, but declares no `selfSkipsWithout`. That marker is what turns a skip
// into `skipped-env`; without it the step read as `ok`. An undeclared skip is `failed`.
//
// Returns { verdict: "ok" | "skipped-env" | "unverified" | "reported" | "failed", line?, reason? }.
// `line` is the matching output line (trimmed) for `unverified`, `reported` and an undeclared skip;
// `reason` is "missing-expect" when a step exited 0 without the output it must print, and
// "undeclared-skip" when a report-only step skipped without declaring that it can.

const UNREAD = /^[ \t]*REPORTED — could not read/;
const SKIP_LINE = /^[ \t]*SKIPPED —/;

// The pass line a self-test prints. Self-tests are not uniform ("self-test passed (N/N)", "PASS  self-test",
// "N/N passed", "OK: N/N self-test cases ..."), so this is the union of those shapes. It is deliberately a
// pass-SHAPED line, not any mention of "self-test": a banner or usage string that only names it does not count.
export const SELF_TEST_EXPECT =
  /self-?test[^\n]*(?:pass|green|\bok\b|✓|\d+\/\d+)|(?:pass|green|✓)[^\n]*self-?test|\d+\/\d+ (?:[\w-]+ )*(?:passed|self-?test)|PASS\s+\d+\/\d+|self-?test:\s*\d+\/\d+/i;

// Per-script overrides, for a self-test whose pass line has another shape (script path -> RegExp).
// Add a row here; never loosen the default. Each row was measured against the script's real output (#132,
// 2026-12-06: these three were the only misses among the 157 `--self-test` steps then in preflight).
export const SELF_TEST_EXPECT_OVERRIDES = new Map([
  // Delegates to `node --test`; at least one test must pass (a run of zero tests prints "ℹ pass 0").
  // Spec reporter ("ℹ", Node 24 default) or TAP ("#", older Node or NODE_TEST_REPORTER=tap).
  ["scripts/check-gitlab-review-context.mjs", /^(?:#|ℹ) pass [1-9]\d*$/m],
  ["scripts/check-build-tick-host-gate.mjs", /^build-tick host gate passed: /m],
  ["scripts/check-keep-awake-installer.mjs", /^keep-awake installer check passed: /m],
]);

/** The regex a finished step's output must contain, or null when the step declares none.
 *  `cmd` is the argv ([bin, script, ...args]); an explicit `declared` regex wins. A `--self-test`
 *  command always has one, so adopting it is not opt-in. */
export function expectFor(cmd, declared) {
  if (declared instanceof RegExp) return declared;
  if (!Array.isArray(cmd) || !cmd.includes("--self-test")) return null;
  const script = cmd.find((a, i) => i > 0 && /\.(?:mjs|sh|py)$/.test(a));
  return (script && SELF_TEST_EXPECT_OVERRIDES.get(script)) || SELF_TEST_EXPECT;
}

// GitLab #186. pnpm-workspace.yaml strips the web-build native binaries for every triple but linux-x64 (and, by owner
// exception, darwin-arm64), so on linux-arm64 a self-test that needs one cannot run. Such a step is SKIPPED with its
// reason by run-preflight-self-tests.mjs, never counted as a pass. Script path -> the native package prefix it needs
// (as platform-native-build.mjs names its blockers) and why. Each row was found by running every `--self-test` step
// with the linux-x64 natives hidden and the tsx cache off (2026-12-11): this was the only step that failed.
export const SELF_TEST_NATIVE_NEEDS = new Map([
  ["scripts/check-reason-codes.mjs", {
    blocker: "@esbuild/",
    why: "its self-test runs scripts/src/dump-reason-truth.ts through the workspace tsx (gen-reason-codes.mjs runTruthDump), and tsx transforms with esbuild's native binary",
  }],
]);

/** Why this `--self-test` step cannot run here, or null when it can. `exclusion` is what
 *  platform-native-build.mjs nativeBuildExclusion() returns; the runner passes the real one and tests inject one,
 *  so the arm64 case is exercised on any host. Only a blocker of the family the step needs buys a skip: no
 *  exclusion, or an exclusion of another family, returns null and the step runs. */
export function nativeSkipReason(cmd, exclusion, needs = SELF_TEST_NATIVE_NEEDS) {
  if (!Array.isArray(cmd) || !cmd.includes("--self-test") || !exclusion?.excluded || !Array.isArray(exclusion.packages)) return null;
  const script = cmd.find((a, i) => i > 0 && /\.(?:mjs|sh|py)$/.test(a));
  const need = script && needs.get(script);
  if (!need) return null;
  const blocked = exclusion.packages.filter((p) => typeof p === "string" && p.startsWith(need.blocker));
  if (!blocked.length) return null;
  return `native web build unavailable on ${exclusion.target}: pnpm-workspace.yaml strips ${blocked.join(", ")} and it is not installed; ${need.why}`;
}

export function classifyStep({ status, combined, selfSkipsWithout, envSet, surface, expect }) {
  if (status !== 0) return { verdict: "failed" };
  if (selfSkipsWithout && !envSet) return { verdict: /\bSKIPPED\b/.test(combined) ? "skipped-env" : "failed" };
  // search(), not test(): an expect with the g/y flag would carry lastIndex between calls.
  if (expect && combined.search(expect) === -1) return { verdict: "failed", reason: "missing-expect" };
  if (!surface) return { verdict: "ok" };
  const lines = combined.split("\n");
  const skip = selfSkipsWithout ? undefined : lines.find((l) => SKIP_LINE.test(l));
  if (skip) return { verdict: "failed", reason: "undeclared-skip", line: skip.trim() };
  const unread = lines.find((l) => UNREAD.test(l));
  if (unread) return { verdict: "unverified", line: unread.trim() };
  // search(), not test(): a surface with the g flag would carry lastIndex between lines.
  const hit = lines.find((l) => l.search(surface) !== -1);
  if (hit) return { verdict: "reported", line: hit.trim() };
  return { verdict: "ok" };
}

// Read the actual producer's metadata-only projection. A green aggregate cannot
// distinguish a diagnostic step's clean output from reported/unverified output,
// so evidence conservatively excludes every step that can report without passing.
// Missing, duplicate, stale or untyped metadata refuses emission, never defaults green.
export function readStepReports(listing, registered) {
  // Same transport as selfTestFilesInListing: native exclusions print a banner
  // before the one JSON line. Parse only the last nonempty line; malformed
  // trailing output must refuse rather than falling back to an earlier array.
  const line = String(listing ?? "").split("\n").filter((l) => l.trim() !== "").pop() ?? "";
  const rows = JSON.parse(line);
  if (!Array.isArray(rows) || rows.length === 0 || rows.length !== registered.size) throw new Error("preflight evidence: step metadata does not match the registry");
  const out = new Map();
  for (const row of rows) {
    if (!row || typeof row.name !== "string" || !registered.has(row.name) || out.has(row.name) || typeof row.reportOnly !== "boolean" || (row.selfSkipsWithout !== null && (typeof row.selfSkipsWithout !== "string" || row.selfSkipsWithout.trim().length === 0)) || !Array.isArray(row.cmd) || row.cmd.length === 0 || row.cmd.some((part) => typeof part !== "string" || part.length === 0)) {
      throw new Error("preflight evidence: invalid or duplicate step metadata");
    }
    out.set(row.name, { reportOnly: row.reportOnly, selfSkipsWithout: row.selfSkipsWithout, cmd: row.cmd });
  }
  return out;
}

// Diagnostics for an ALREADY FAILED browser step, never a verdict or a source of
// passing counts. Playwright's JSON reporter also records launch/global errors
// without a spec. Bound input, traversal and output; the caller retains the raw
// report and reports an unavailable summary when this parser refuses it.
export function playwrightFailureSummary(raw) {
  const refuse = () => { throw new TypeError("preflight: unavailable or malformed Playwright JSON report"); };
  const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (typeof raw !== "string" || !raw.trim() || Buffer.byteLength(raw, "utf8") > 4 * 1024 * 1024) refuse();
  const report = JSON.parse(raw);
  if (!object(report) || !Array.isArray(report.suites) || !Array.isArray(report.errors)) refuse();
  let visited = 0, shown = 0, omitted = false;
  const clean = (text) => text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  const clip = (text, limit) => {
    const bytes = Buffer.from(text, "utf8");
    if (bytes.length <= limit) return text;
    return bytes.subarray(0, limit - 20).toString("utf8").replace(/\ufffd$/, "") + "\n[truncated]";
  };
  const label = (text, limit) => clip(clean(text).replace(/\s+/g, " "), limit);
  const errorText = (error) => {
    if (++visited > 20000 || !object(error)) refuse();
    for (const key of ["message", "stack", "value"]) if (error[key] !== undefined && typeof error[key] !== "string") refuse();
    const message = clean(error.message ?? error.value ?? ""), stack = clean(error.stack ?? "");
    return clip(stack && (!message || stack.includes(message)) ? stack : [message, stack].filter(Boolean).join("\n"), 4096) || "No error message or stack was recorded.";
  };
  const indentedError = (text) => clip("  " + text.replace(/\n/g, "\n  "), 4096);
  const blocks = [], globalErrors = report.errors.map(errorText);
  for (const error of globalErrors.slice(0, 6)) blocks.push("Playwright global/launch error:\n" + indentedError(error));
  if (globalErrors.length > 6) blocks.push("Further global errors omitted from this bounded summary.");
  const pending = report.suites.map((suite) => ({ suite, titles: [], depth: 0 })).reverse();
  const outcomes = new Set(["expected", "unexpected", "flaky", "skipped"]);
  const statuses = new Set(["passed", "failed", "timedOut", "skipped", "interrupted"]);
  while (pending.length) {
    const { suite, titles, depth } = pending.pop();
    if (++visited > 20000 || depth > 64 || !object(suite) || typeof suite.title !== "string" || !Array.isArray(suite.specs) || (suite.suites !== undefined && !Array.isArray(suite.suites))) refuse();
    const path = [...titles, suite.title];
    for (const spec of suite.specs) {
      if (++visited > 20000 || !object(spec) || typeof spec.id !== "string" || !spec.id || typeof spec.file !== "string" || !spec.file || !Number.isSafeInteger(spec.line) || spec.line < 1 || typeof spec.title !== "string" || !spec.title || !Array.isArray(spec.tests) || !spec.tests.length) refuse();
      for (const test of spec.tests) {
        if (++visited > 20000 || !object(test) || !outcomes.has(test.status) || !Array.isArray(test.results) || (test.projectName !== undefined && typeof test.projectName !== "string")) refuse();
        const errors = [];
        for (const result of test.results) {
          if (++visited > 20000 || !object(result) || (result.status !== undefined && !statuses.has(result.status)) || !Array.isArray(result.errors)) refuse();
          if (result.error !== undefined) errors.push(errorText(result.error));
          for (const error of result.errors) errors.push(errorText(error));
        }
        if (test.status !== "unexpected") continue;
        if (shown === 6) { omitted = true; continue; }
        shown++;
        const project = test.projectName ? " [" + label(test.projectName, 128) + "]" : "";
        const detail = clip([...new Set(errors)].join("\n\n") || "No error message or stack was recorded for this unexpected case.", 4096);
        blocks.push("FAILED " + label(spec.id, 160) + " " + label(spec.file, 512) + ":" + spec.line + project + " " + label([...path, spec.title].filter(Boolean).join(" > "), 1024) + "\n" + indentedError(detail));
      }
    }
    for (const child of [...(suite.suites ?? [])].reverse()) pending.push({ suite: child, titles: path, depth: depth + 1 });
  }
  if (omitted) blocks.push("Further unexpected cases omitted from this bounded summary.");
  if (!blocks.length) blocks.push("Playwright failed, but its JSON report recorded no unexpected case or global error; no passing result is inferred.");
  return clip(blocks.join("\n\n"), 64 * 1024);
}
