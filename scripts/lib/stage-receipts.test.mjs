// A stage passes only on the right kind of receipt, in order, for the open revision. Everything else is not a pass.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { evaluate, PROFILES } from "./stage-receipts.mjs";
import { logPath, main, withLock } from "../stage-receipts.mjs";

const REV = "a".repeat(40);
const AT = "2026-12-24T02:00:00Z";
const open = (revision = REV, over = {}) => ({ type: "open", at: AT, workstream: "bridge", profile: "session-bridge", revision, ...over });
const rec = (stage, over = {}) => ({ type: "receipt", at: AT, revision: REV, stage, result: "pass", source: "live", id: `r-${stage}`, by: "mac", ...over });
const LIVE = { terminal: 1, duplicates: 0 };
const upTo = (n) => [open(), rec("transfer"), rec("checksum"), rec("skill-load"), rec("reconnect-code", { source: "fixture" }), rec("approval", { source: "owner" })].slice(0, n + 1);
const stage = (log, name) => evaluate(log).stages.find((s) => s.stage === name);

test("every step proven, once: passed", () => {
  const s = evaluate([...upTo(5), rec("live-reconnect", LIVE)]);
  assert.deepEqual([s.state, s.next], ["passed", null]);
});

test("a passing fixture proves the reconnect code and leaves the live step pending", () => {
  const log = [...upTo(5), rec("live-reconnect", { source: "fixture", ...LIVE })];
  assert.equal(stage(log, "reconnect-code").state, "passed");
  assert.equal(stage(log, "live-reconnect").state, "pending");
  assert.deepEqual([evaluate(log).state, evaluate(log).next], ["pending", "live-reconnect"]);
});

test("the live step needs exactly one terminal receipt and zero duplicates", () => {
  const live = (over) => stage([...upTo(5), rec("live-reconnect", { ...LIVE, ...over })], "live-reconnect").state;
  assert.equal(live({}), "passed");
  assert.equal(live({ terminal: 0 }), "pending");
  assert.equal(live({ terminal: 2 }), "failed");
  assert.equal(live({ duplicates: 1 }), "failed");
  for (const over of [{ terminal: undefined }, { duplicates: undefined }, { duplicates: "0" }, { terminal: -1 }]) {
    assert.equal(evaluate([...upTo(5), rec("live-reconnect", { ...LIVE, ...over })]).ok, false);
  }
});

test("a duplicate is not undone by a later clean run, and two different runs are two", () => {
  const twice = [...upTo(5), rec("live-reconnect", { ...LIVE, duplicates: 1, id: "a" }), rec("live-reconnect", { ...LIVE, id: "b" })];
  assert.equal(stage(twice, "live-reconnect").state, "failed");
  assert.equal(stage([...upTo(5), rec("live-reconnect", { ...LIVE, id: "a" }), rec("live-reconnect", { ...LIVE, id: "b" })], "live-reconnect").state, "failed");
  assert.equal(stage([...upTo(5), rec("live-reconnect", LIVE), rec("live-reconnect", LIVE)], "live-reconnect").state, "passed", "the same receipt twice is one");
});

test("a failed run that ended counts as a terminal receipt; one that never ended does not", () => {
  const then = (terminal) => stage([...upTo(5), rec("live-reconnect", { result: "fail", terminal, duplicates: 0, id: "a" }), rec("live-reconnect", { ...LIVE, id: "b" })], "live-reconnect").state;
  assert.equal(then(1), "failed");
  assert.equal(then(0), "passed");
});

test("one run has one answer: the same id with a second, different result fails", () => {
  const two = (a, b) => stage([...upTo(5), rec("live-reconnect", { ...LIVE, result: a }), rec("live-reconnect", { ...LIVE, result: b })], "live-reconnect").state;
  assert.equal(two("fail", "pass"), "failed");
  assert.equal(two("pass", "fail"), "failed");
  assert.equal(two("unknown", "pass"), "passed", "an uncertain run may get its answer");
  assert.equal(stage([...upTo(5), rec("live-reconnect", { ...LIVE, result: "fail", terminal: 0 }), rec("live-reconnect", LIVE)], "live-reconnect").state, "failed");
});

test("a count that is given must be a whole number, whatever the result", () => {
  for (const over of [{ duplicates: null }, { duplicates: NaN }, { terminal: "two" }, { terminal: 1.5 }]) {
    assert.equal(evaluate([...upTo(5), rec("live-reconnect", { result: "unknown", ...over })]).ok, false, JSON.stringify(over));
  }
  assert.equal(evaluate([...upTo(5), rec("live-reconnect", { result: "unknown" })]).ok, true, "leaving it out is allowed");
});

test("a revision cannot be opened again to lose its duplicate", () => {
  const log = [...upTo(5), rec("live-reconnect", { ...LIVE, duplicates: 1 }), open("b".repeat(40)), open()];
  assert.match(evaluate(log).problems.join(), /opened before/);
});

test("an uncertain live attempt is settled by its own id, not by a second try", () => {
  const unsure = rec("live-reconnect", { result: "unknown", id: "a" });
  assert.equal(stage([...upTo(5), unsure], "live-reconnect").state, "pending");
  assert.equal(stage([...upTo(5), unsure, rec("live-reconnect", { ...LIVE, id: "b" })], "live-reconnect").state, "pending");
  assert.equal(stage([...upTo(5), unsure, rec("live-reconnect", { ...LIVE, id: "a" })], "live-reconnect").state, "passed");
});

test("an uncertain result on an ordinary step is not a pass", () => {
  assert.equal(stage([open(), rec("transfer", { result: "unknown" })], "transfer").state, "pending");
});

test("approval comes only from the owner, and each step only from its own kind of run", () => {
  for (const def of PROFILES["session-bridge"]) {
    for (const source of ["live", "fixture", "owner"].filter((s) => s !== def.source)) {
      const i = PROFILES["session-bridge"].indexOf(def);
      assert.equal(stage([...upTo(i), rec(def.stage, { source, ...LIVE })], def.stage).state, "pending", `${def.stage} from ${source}`);
    }
  }
});

test("a step cannot pass ahead of an earlier one, or on a receipt older than it", () => {
  assert.equal(stage([open(), rec("checksum")], "checksum").state, "pending");
  assert.equal(stage([open(), rec("checksum"), rec("transfer")], "checksum").state, "pending");
  const undone = [...upTo(5), rec("live-reconnect", LIVE), rec("checksum", { result: "fail", id: "c2" })];
  assert.equal(evaluate(undone).state, "failed");
  assert.equal(stage(undone, "live-reconnect").state, "pending");
});

test("a new revision starts again from the first step", () => {
  const s = evaluate([...upTo(5), rec("live-reconnect", LIVE), open("b".repeat(40))]);
  assert.deepEqual([s.state, s.next], ["pending", "transfer"]);
});

test("a damaged log is unreadable, never judged", () => {
  const bad = [
    [], null, [rec("transfer")], [open("abc")], [open(REV, { profile: "toString" })], [open(REV, { workstream: "" })],
    [open(), null], [open(), rec("nope")], [open(), rec("transfer", { result: "ok" })], [open(), rec("transfer", { source: "guess" })],
    [open(), rec("transfer", { id: "" })], [open(), rec("transfer", { at: "later" })], [open(), rec("transfer", { revision: "b".repeat(40) })],
    [open(), open(REV, { workstream: "other" })], [open(), { ...rec("transfer"), type: "note" }],
  ];
  for (const log of bad) assert.equal(evaluate(log).ok, false, JSON.stringify(log));
});

test("the command line: private file only, in order, append only", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stages-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "bridge.jsonl");
  const said = [];
  const run = (...a) => main([a[0], "--file", file, ...a.slice(1)], () => AT, (l) => said.push(l), (l) => said.push(l));
  const record = (name, source, ...more) => run("record", "--stage", name, "--result", "pass", "--source", source, "--id", `r-${name}`, "--by", "mac", ...more);

  assert.equal(run("status"), 1, "no log is not a pass");
  assert.equal(record("transfer", "live"), 1, "nothing is open yet");
  assert.equal(run("open", "--workstream", "bridge", "--profile", "session-bridge", "--revision", REV), 0);
  assert.equal(run("status"), 3);
  assert.equal(record("checksum", "live"), 1, "transfer first");
  assert.match(said.at(-1), /transfer is pending/);
  assert.equal(record("transfer", "live", "--revision", "b".repeat(40)), 1, "the revision moved");
  for (const [s, src] of [["transfer", "live"], ["checksum", "live"], ["skill-load", "live"], ["reconnect-code", "fixture"], ["approval", "owner"]]) assert.equal(record(s, src), 0, s);
  const before = readFileSync(file, "utf8");
  assert.equal(record("live-reconnect", "live"), 1, "counts are required");
  assert.equal(record("live-reconnect", "live", "--terminal", "1", "--duplicates", "x"), 1);
  assert.equal(run("record", "--stage", "live-reconnect", "--result", "unknown", "--source", "live", "--id", "a", "--by", "mac", "--duplicates", "two"), 1, "an unreadable count is refused, not dropped");
  assert.equal(readFileSync(file, "utf8"), before, "a refusal writes nothing");
  assert.equal(record("live-reconnect", "live", "--terminal", "1", "--duplicates", "0"), 0);
  assert.equal(run("status"), 0);
  assert.ok(readFileSync(file, "utf8").startsWith(before), "append only");
  appendFileSync(file, '{"type":"rec');
  assert.equal(run("status"), 1, "a torn line is unreadable");
  assert.equal(run("delete"), 64);
});

test("sessions that write at the same moment leave a log that reads, with every accepted entry in it", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stages-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "bridge.jsonl");
  const quiet = () => {};
  assert.equal(main(["open", "--file", file, "--workstream", "bridge", "--profile", "session-bridge", "--revision", REV], () => AT, quiet, quiet), 0);
  const run = (...a) => new Promise((done) => spawn(process.execPath, [resolve("scripts/stage-receipts.mjs"), a[0], "--file", file, ...a.slice(1)]).on("close", done));
  const codes = await Promise.all([..."bcdefa012345"].map((c, i) => (i % 2
    ? run("open", "--workstream", "bridge", "--profile", "session-bridge", "--revision", c.repeat(40))
    : run("record", "--stage", "transfer", "--result", "pass", "--source", "live", "--id", `t${i}`, "--by", "mac"))));
  const log = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(evaluate(log).ok, true);
  assert.equal(log.length, 1 + codes.filter((c) => c === 0).length);
  assert.equal(existsSync(`${file}.lock`), false);
});

test("a held lock is refused, not taken over, and freed after an error", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stages-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "bridge.jsonl");
  assert.throws(() => withLock(file, () => withLock(file, () => {}, 0)), /another session holds/);
  assert.equal(withLock(file, () => "free", 0), "free");
  const said = [];
  const args = ["open", "--file", file, "--workstream", "bridge", "--profile", "session-bridge", "--revision", REV];
  assert.equal(withLock(file, () => main(args, () => AT, () => {}, (l) => said.push(l), 0), 0), 1, "the command line takes the same lock");
  assert.match(said.join(), /another session holds/);
  assert.equal(existsSync(file), false);
});

test("the log is refused inside this checkout, also through a link", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "stages-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  symlinkSync(repo, join(dir, "link"));
  writeFileSync(join(repo, "x.jsonl"), "");
  symlinkSync(join(repo, "x.jsonl"), join(dir, "x.jsonl"));
  for (const p of [join(repo, "a.jsonl"), join(dir, "link", "a.jsonl"), join(dir, "x.jsonl")]) assert.throws(() => logPath(p, repo), /outside this repository/);
  assert.throws(() => logPath(join(repo, "a.jsonl"), join(dir, "link")), /outside this repository/, "the repository itself named through a link");
  mkdirSync(join(dir, "other", "deep"), { recursive: true });
  writeFileSync(join(dir, "other", ".git"), "gitdir: elsewhere");
  assert.throws(() => logPath(join(dir, "other", "deep", "a.jsonl"), repo), /outside every checkout/, "another checkout or worktree");
  mkdirSync(join(repo, "..receipts"));
  assert.throws(() => logPath(join(repo, "..receipts", "a.jsonl"), repo), /outside this repository/, "a folder whose name starts with two dots");
  symlinkSync(join(repo, "later.jsonl"), join(dir, "dangling.jsonl"));
  assert.throws(() => logPath(join(dir, "dangling.jsonl"), repo), /leads nowhere/);
  assert.equal(logPath(join(dir, "ok.jsonl"), repo).endsWith("ok.jsonl"), true);
  assert.throws(() => logPath(resolve("scripts", "a.jsonl")), /outside this repository/);
});
