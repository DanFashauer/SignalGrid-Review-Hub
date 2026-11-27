#!/usr/bin/env node
// pnpm run brain:activation-print — PRINT-ONLY. Shows the activation file that would be current
// for the files the tick pins, and the one command that would write it. It never writes a file,
// never creates a directory, never touches the state directory except to read activation.json
// the way brain:activation-check does. It does not turn publication on: writing the file AND re-sealing the private anchor record does.
//
// Every pin comes from scripts/lib/brain-activation-check.mjs, the code the check compares with,
// so the two cannot disagree. The CLI edge reads the clock only to test "not-before is in the
// past" and to suggest a default in the usage text; the library takes `now` as an argument.
//
// Default source of the pinned bytes is the INSTALLED tick runtime (the launchd plist's
// WorkingDirectory); --checkout uses this checkout instead. --json-only prints just the file
// contents, for the redirect in the printed command; with --expect-sha256 <hex> it prints nothing and exits
// non-zero unless those bytes hash to that value. --self-test proves the round trip on a
// throwaway directory and runs on any OS.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLISHER, TICK, activationBytes, assess, buildActivation, digestMatches, pinnedDependencies, render, validateActivationId, validatePrintableNotBefore } from "./lib/brain-activation-check.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { runtimeRootFromPlist } from "./mac/diagnose-independence.mjs";

const SCRIPT = fileURLToPath(import.meta.url);
const LABEL = "com.signalgrid.lane-tick";
// `CI` is set by every major provider; `GITHUB_ACTIONS` is belt-and-braces for this repo's workflows.
const IN_CI = process.env.CI === "true" || process.env.CI === "1" || !!process.env.GITHUB_ACTIONS;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const sha = (b) => createHash("sha256").update(b).digest("hex");

function refuse(msg) { process.stderr.write(`brain:activation-print: REFUSED: ${msg}\n`); process.exit(2); }

function head(root) {
  const r = spawnSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 10000 });
  const v = (r.stdout ?? "").trim();
  return !r.error && r.status === 0 && /^[0-9a-f]{40}$/.test(v) ? v : "unknown";
}

function selfTest() {
  const root = mkdtempSync(join(tmpdir(), "brain-activation-print-selftest-"));
  try {
    const here = resolve(dirname(SCRIPT), "..");
    const tick = readFileSync(join(here, TICK));
    const deps = pinnedDependencies(tick.toString("utf8"));
    if (!deps) throw new Error("the tick's pinned dependency list could not be read");
    for (const rel of [TICK, PUBLISHER, ...deps]) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), rel === TICK ? tick : `self-test copy of ${rel}\n`);
    }
    const state = join(root, "state");
    mkdirSync(state);
    const now = Date.UTC(2026, 10, 27, 12, 0, 0);
    writeFileSync(join(state, "activation.json"), activationBytes(buildActivation({ repoRoot: root, id: "self-test", notBefore: "2026-11-01T00:00:00Z", now })));
    const current = assess({ stateDir: state, repoRoot: root, now }).verdict;
    writeFileSync(join(root, PUBLISHER), "changed\n");
    const stale = assess({ stateDir: state, repoRoot: root, now }).verdict;
    if (current !== "current" || stale !== "stale") throw new Error(`round trip gave ${current}/${stale}, expected current/stale`);
    process.stdout.write("self-test: ok (printed activation reads current; one changed pinned byte reads stale)\n");
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function main(argv) {
  const flags = new Set(); const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--checkout" || a === "--json-only" || a === "--self-test") flags.add(a);
    else if (a === "--id" || a === "--not-before" || a === "--expect-sha256") { if (i + 1 >= argv.length) refuse(`${a} needs a value`); opt[a] = argv[++i]; }
    else refuse(`unknown argument ${a} (known: --id <value> --not-before <UTC ISO> --checkout --json-only [--expect-sha256 <hex>] --self-test)`);
  }
  if (IN_CI) refuse("this is CI. The activation lives on the Mac; nothing was printed.");
  if (flags.has("--self-test")) { selfTest(); return; }
  const expect = opt["--expect-sha256"];
  if (expect !== undefined && !flags.has("--json-only")) refuse("--expect-sha256 belongs with --json-only");
  if (flags.has("--json-only")) {
    // Argument problems are refused before anything is read, so they never depend on the machine.
    try {
      if (opt["--id"] !== undefined) validateActivationId(opt["--id"]);
      if (opt["--not-before"] !== undefined) validatePrintableNotBefore(opt["--not-before"], Date.now());
    } catch (e) { refuse(e.message); }
    if (expect !== undefined && !/^[0-9a-f]{64}$/.test(expect)) refuse("--expect-sha256 must be 64 lowercase hex characters");
  }
  if (process.platform !== "darwin") refuse("the activation belongs to the Mac that runs the tick. Run this on that Mac (or use --self-test).");

  const checkoutRoot = resolve(dirname(SCRIPT), "..");
  let root = checkoutRoot, kind = "this checkout";
  if (!flags.has("--checkout")) {
    const plist = join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`);
    if (!existsSync(plist)) refuse("no installed tick (no launchd plist). Run `bash scripts/mac/install-launchd.sh` first, or pass --checkout to pin this checkout.");
    const runtime = runtimeRootFromPlist(readFileSync(plist, "utf8"));
    if (!runtime || !existsSync(join(runtime, TICK))) refuse("the installed tick's runtime root could not be read. Re-run `bash scripts/mac/install-launchd.sh`, or pass --checkout.");
    root = runtime; kind = "installed tick runtime";
  }
  const stateDir = process.env.SIGNALGRID_BRAIN_PUBLICATION_STATE || join(homedir(), ".local/state/signalgrid/brain-publications");
  const target = join(stateDir, "activation.json");
  const now = Date.now();

  const id = opt["--id"], notBefore = opt["--not-before"];
  let bytes = null, problem = null;
  if (id !== undefined && notBefore !== undefined) {
    try { validatePrintableNotBefore(notBefore, now); bytes = activationBytes(buildActivation({ repoRoot: root, id, notBefore, now })); } catch (e) { problem = e.message; }
  }
  if (flags.has("--json-only")) {
    if (bytes === null) refuse(problem ?? "--json-only needs --id and --not-before");
    if (expect !== undefined && !digestMatches(bytes, expect)) refuse("the bytes this would print do not hash to --expect-sha256; nothing was printed");
    process.stdout.write(bytes);
    return;
  }

  const out = [];
  out.push(`pins computed from: ${kind} ${root} at commit ${head(root)}`);
  out.push("", "current activation file, as it is now:");
  out.push(render(assess({ stateDir, repoRoot: root, now })).trimEnd());
  out.push("");
  if (bytes === null) {
    const suggest = new Date(now - 60_000).toISOString().replace(/\.\d+Z$/, "Z");
    if (problem) out.push(`NOT PRINTED: ${problem}`);
    out.push(`usage: pnpm run brain:activation-print -- --id <name> --not-before <UTC time>${flags.has("--checkout") ? " --checkout" : ""}`);
    out.push(`example: --id publication-2026-11-27 --not-before ${suggest}`);
    out.push("The id is a name you choose (letters, digits, _ and -). The time is UTC and must already have passed.");
    process.stdout.write(out.join("\n") + "\n");
    process.exit(2);
  }
  const temp = `${target}.new`;
  const self = `node ${q(SCRIPT)} --json-only${flags.has("--checkout") ? " --checkout" : ""} --id ${q(id)} --not-before ${q(notBefore)} --expect-sha256 ${sha(bytes)}`;
  out.push("activation file that would be current for these files:", bytes.toString("utf8").trimEnd(), "");
  out.push(`belongs at: ${target}`);
  if (!existsSync(stateDir)) out.push("note: that directory does not exist. This tool does not create it; the tick needs it private (mode 700, yours).");
  out.push("to write it, run (noclobber: a leftover or planted file at the temporary name is refused; the temporary file is removed on failure):", `  (set -C; umask 077; ${self} > ${q(temp)}) && chmod 600 ${q(temp)} && mv ${q(temp)} ${q(target)} || { rm -f ${q(temp)}; false; }`);
  out.push("then confirm with:", "  pnpm run brain:activation-check");
  out.push("", `The custody anchor (~/.local/state/signalgrid/brain-publication-custody.json) binds the activation file's sha256, which will be ${sha(bytes)}.`);
  out.push("This tool cannot write or compute that anchor; a new activation file needs it re-sealed or the tick still refuses.");
  out.push("", "Writing that file AND re-sealing the private anchor record is what turns unattended publication on, for exactly these bytes. It is your decision; this tool does not make it.");
  process.stdout.write(out.join("\n") + "\n");
}

if (isMainModule(process.argv[1], import.meta.url)) main(process.argv.slice(2));
