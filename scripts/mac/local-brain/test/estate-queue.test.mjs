// The estate queue remembers what it read for a pull request (ticket #2202). GitHub's hourly limit is
// shared with every landing, so a pass asks fresh only for the list, the tip of mainline and the checks,
// and for the rest when it can have changed. A wrong next task is worse than a few calls: after every
// change the answer must be the one that a run without a memory gives. The script runs as the lane tick
// runs it, against a stand-in `gh`.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const SCRIPT = fileURLToPath(new URL("../../estate-queue.mjs", import.meta.url));
const REPO = "example/repo";
const GATING = "Typecheck, build, and proof scaffold";
const HOUR = 3600 * 1000;
const head = (c) => c.repeat(40);

// Answers the calls of the script from world.json and writes one line per call to calls.log.
const FAKE_GH = `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const dir = process.env.FAKE_GH_DIR;
const args = process.argv.slice(3);
const at = args[0].replace("repos/${REPO}/", "");
appendFileSync(dir + "/calls.log", at + "\\n");
const { tip, prs } = JSON.parse(readFileSync(dir + "/world.json", "utf8"));
const say = (x) => { process.stdout.write(JSON.stringify(x)); process.exit(0); };
const byNumber = (n) => prs.find((x) => x.number === Number(n));
const pull = (p) => ({ number: p.number, state: "open", title: "t" + p.number, user: { login: "someone" }, draft: false,
  auto_merge: null, labels: p.labels || [], updated_at: p.updated, head: { ref: "b" + p.number, sha: p.head } });
let m;
if (at.startsWith("pulls?")) say(prs.map(pull));
if (at === "git/ref/heads/SignalGrid_Alpha" && tip) say({ object: { sha: tip } });
if ((m = /^pulls\\/(\\d+)$/.exec(at))) say({ ...pull(byNumber(m[1])), mergeable_state: byNumber(m[1]).mergeable || "clean" });
if ((m = /^pulls\\/(\\d+)\\/files/.exec(at))) say((byNumber(m[1]).files || ["docs/agent/NOTE.md"]).map((filename) => ({ filename })));
if ((m = /^pulls\\/(\\d+)\\/ccr\\/review_threads$/.exec(at)) && !byNumber(m[1]).threadsUnreadable) say([]);
if ((m = /^compare\\/SignalGrid_Alpha\\.\\.\\.(.*)$/.exec(at))) say({ status: prs.find((x) => x.head === m[1]).compare || "ahead", total_commits: 1,
  merge_base_commit: { sha: prs.find((x) => x.head === m[1]).mergeBase || "0".repeat(40) },
  commits: [{ parents: [{}], commit: { committer: { date: process.env.FAKE_WORK_DATE } } }] });
if ((m = /^commits\\/([0-9a-f]{40})\\/check-runs/.exec(at))) {
  const p = prs.find((x) => x.head === m[1]);
  if (p.checksUnreadable) process.exit(1);
  say({ total_count: p.runs.length, check_runs: p.runs.map(([id, name, status, conclusion]) => ({ id, name, status, conclusion })) });
}
process.exit(1);
`;

const GREEN = [1, GATING, "completed", "success"];
const world = () => ({
  tip: head("1"),
  prs: [
    { number: 7, updated: "2027-01-02T01:00:00Z", head: head("a"), runs: [GREEN] },
    { number: 9, updated: "2027-01-02T02:00:00Z", head: head("b"), runs: [GREEN] },
  ],
});

/** A scratch machine: its own stand-in, its own state folder. */
function machine(t) {
  const dir = mkdtempSync(join(tmpdir(), "estate-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "state"));
  writeFileSync(join(dir, "bin", "gh"), FAKE_GH, { mode: 0o755 });
  const memory = join(dir, "state", "estate-memory.json");
  const workDate = new Date(Date.now() - 24 * HOUR).toISOString();
  /** One `plan --json`: the calls it made and what it answered. */
  async function pass(w, state = join(dir, "state")) {
    writeFileSync(join(dir, "world.json"), JSON.stringify(w));
    writeFileSync(join(dir, "calls.log"), "");
    const env = { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, FAKE_GH_DIR: dir, FAKE_WORK_DATE: workDate,
      SIGNALGRID_REPO: REPO, SIGNALGRID_STATE_DIR: state };
    delete env.SIGNALGRID_ESTATE_LEDGER;
    const r = await promisify(execFile)(process.execPath, [SCRIPT, "plan", "--json"], { encoding: "utf8", env }); // throws unless it exits 0
    const calls = readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter(Boolean);
    const items = JSON.parse(r.stdout);
    const askedFor = (what) => items.map((i) => i.number).filter((n) => calls.includes(what(n)));
    return {
      calls,
      pulls: askedFor((n) => `pulls/${n}`),
      files: askedFor((n) => `pulls/${n}/files?per_page=100`),
      warnings: r.stderr,
      ages: items.map((i) => i.ageDays),
      actions: items.map((i) => i.action),
      answer: items.map(({ ageDays, ...rest }) => rest),
    };
  }
  return {
    memory,
    pass,
    /** The same, and the answer must be the one of a machine that remembers nothing. */
    async samePass(w, why) {
      const r = await pass(w);
      const fresh = await pass(w, mkdtempSync(join(dir, "fresh-")));
      assert.deepEqual(r.answer, fresh.answer, `${why}: as a fresh read`);
      return r;
    },
    edit(change) {
      const m = JSON.parse(readFileSync(memory, "utf8"));
      change(m);
      writeFileSync(memory, JSON.stringify(m));
    },
  };
}
const unchangedCalls = (w) => ["pulls?state=open&per_page=100&base=SignalGrid_Alpha", "git/ref/heads/SignalGrid_Alpha",
  ...w.prs.map((p) => `commits/${p.head}/check-runs?per_page=100`)];

describe("estate queue: what it remembers of a pull request", { concurrency: true }, () => {
  test("a second pass with nothing changed asks only for the list, the tip and the checks, and answers the same", async (t) => {
    const m = machine(t);
    const first = await m.pass(world());
    assert.deepEqual(first.files, [7, 9]);
    assert.deepEqual(first.actions, ["land-ready", "land-ready"]);
    const second = await m.pass(world());
    assert.deepEqual(second.calls, unchangedCalls(world()));
    assert.deepEqual(second.answer, first.answer);
    second.ages.forEach((age, i) => assert.ok(age >= first.ages[i] && age - first.ages[i] < 0.01, "the age of the work goes on"));
  });

  test("mainline moves and a clean pull request now conflicts: seen in the next pass", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const w = world();
    w.tip = head("2");
    w.prs[1].mergeable = "dirty";
    const next = await m.samePass(w, "conflict");
    assert.deepEqual(next.actions, ["land-ready", "fix"]);
    assert.deepEqual(next.pulls, [7, 9], "what depends on mainline is read again");
    assert.deepEqual(next.files, [], "what belongs to the head is not");
    assert.deepEqual((await m.pass(w)).calls, unchangedCalls(w), "and remembered from then on");
  });

  test("mainline moves and a pull request falls behind, or is already on it: seen in the next pass", async (t) => {
    for (const [change, action] of [[{ mergeable: "behind" }, "wait"], [{ compare: "behind" }, "superseded"]]) {
      const m = machine(t);
      await m.pass(world());
      const w = world();
      w.tip = head("2");
      Object.assign(w.prs[0], change);
      assert.deepEqual((await m.samePass(w, action)).actions, [action, "land-ready"]);
    }
  });

  test("mainline takes in an earlier commit of a branch, and the branch now touches another file: seen in the next pass", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const w = world();
    w.tip = head("2");
    Object.assign(w.prs[0], { mergeBase: head("3"), files: ["docs/DECISION_RECORDS.md"] });
    const next = await m.samePass(w, "other files");
    assert.deepEqual(next.actions, ["owner", "land-ready"]);
    assert.deepEqual(next.files, [7], "only where the common base differs");
    assert.deepEqual((await m.pass(w)).calls, unchangedCalls(w), "and remembered from then on");
  });

  test("a finished check is started again, both ways: seen in the next pass", async (t) => {
    const m = machine(t);
    const w = world();
    const run = async (runs, mergeable, action) => {
      Object.assign(w.prs[0], { runs, mergeable });
      const r = await m.samePass(w, action);
      assert.deepEqual(r.actions, [action, "land-ready"]);
      assert.deepEqual(r.files, [], "what belongs to the head is not read again");
    };
    await m.pass(w);
    await run([[2, GATING, "in_progress", null]], "blocked", "wait"); // green, now running again
    await run([[2, GATING, "completed", "failure"]], "blocked", "fix");
    await run([[3, GATING, "queued", null]], "blocked", "wait");
    await run([[3, GATING, "completed", "success"]], "clean", "land-ready"); // red, now green
    await run([[3, GATING, "completed", "success"], [4, "CodeQL", "completed", "failure"]], "unstable", "fix"); // another check
    assert.deepEqual((await m.pass(w)).calls, unchangedCalls(w));
  });

  test("a check that is missing at first is seen when it comes", async (t) => {
    const m = machine(t);
    const w = world();
    w.prs[0].runs = [];
    assert.deepEqual((await m.pass(w)).actions, ["wait", "land-ready"]);
    w.prs[0].runs = [GREEN];
    assert.deepEqual((await m.samePass(w, "the check came")).actions, ["land-ready", "land-ready"]);
  });

  test("a new head and a newer updated_at are read again in full, and only those", async (t) => {
    for (const change of [{ head: head("c") }, { updated: "2027-01-02T03:00:00Z" }]) {
      const m = machine(t);
      await m.pass(world());
      const w = world();
      Object.assign(w.prs[1], change);
      const next = await m.samePass(w, JSON.stringify(change));
      assert.deepEqual([next.pulls, next.files], [[9], [9]], JSON.stringify(change));
      assert.deepEqual((await m.pass(w)).calls, unchangedCalls(w), "and remembered from then on");
    }
  });

  test("a fact that was not read, or not computed yet, is asked again", async (t) => {
    for (const gap of [{ threadsUnreadable: true }, { mergeable: "unknown" }, { checksUnreadable: true }]) {
      const m = machine(t);
      const w = world();
      Object.assign(w.prs[0], gap);
      assert.deepEqual((await m.pass(w)).actions, ["unknown", "land-ready"], JSON.stringify(gap));
      assert.deepEqual((await m.pass(w)).pulls, [7], JSON.stringify(gap));
      assert.deepEqual((await m.pass(world())).actions, ["land-ready", "land-ready"], "read at last");
    }
  });

  test("an unread tip of mainline is not an unmoved one", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const w = { ...world(), tip: null };
    w.prs[0].mergeable = "dirty";
    assert.deepEqual((await m.samePass(w, "no tip")).actions, ["fix", "land-ready"]);
    assert.deepEqual((await m.pass(w)).pulls, [7, 9], "nor is it remembered as one");
  });

  test("a memory older than six hours, or from the future, is asked again", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const readAt = (ms) => m.edit((x) => { x.prs[7].readAt = Date.now() + ms; });
    readAt(-5.9 * HOUR);
    assert.deepEqual((await m.pass(world())).calls, unchangedCalls(world()));
    readAt(-6.1 * HOUR);
    assert.deepEqual((await m.pass(world())).files, [7]);
    readAt(HOUR);
    assert.deepEqual((await m.pass(world())).files, [7]);
  });

  test("using a memory, or reading a part of it again, does not make it younger", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const then = Date.now() - 5 * HOUR;
    m.edit((x) => { x.prs[7].readAt = then; });
    for (const tip of [head("1"), head("2")]) {
      await m.pass({ ...world(), tip });
      assert.equal(JSON.parse(readFileSync(m.memory, "utf8")).prs[7].readAt, then);
    }
  });

  test("a missing, broken or foreign memory asks for everything", async (t) => {
    const m = machine(t);
    const first = await m.pass(world());
    const good = `${m.memory}.good`;
    cpSync(m.memory, good);
    const spoil = {
      missing: () => rmSync(m.memory),
      "cut off": () => writeFileSync(m.memory, readFileSync(m.memory, "utf8").slice(0, 90)),
      empty: () => writeFileSync(m.memory, ""),
      null: () => writeFileSync(m.memory, "null"),
      "another repository": () => m.edit((x) => { x.repo = "example/other"; }),
      "another version": () => m.edit((x) => { x.version = 0; }),
      "no entries": () => m.edit((x) => { delete x.prs; }),
      "entries of another shape": () => m.edit((x) => { x.prs = { 7: null, 9: [] }; }),
      "facts of another type": () => m.edit((x) => { for (const n of [7, 9]) Object.assign(x.prs[n], { files: "docs", unresolvedThreads: "none" }); }),
    };
    for (const [name, act] of Object.entries(spoil)) {
      cpSync(good, m.memory);
      act();
      const again = await m.pass(world());
      assert.deepEqual([again.pulls, again.files], [[7, 9], [7, 9]], name);
      assert.deepEqual(again.answer, first.answer, name);
    }
  });

  test("labels come from the fresh list, and a pull request that is gone is forgotten", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const w = world();
    w.prs.pop();
    w.prs[0].labels = [{ name: "standing" }];
    const second = await m.pass(w);
    assert.deepEqual(second.calls, unchangedCalls(w));
    assert.deepEqual(second.actions, ["keep"]);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(m.memory, "utf8")).prs), ["7"]);
  });

  test("a memory that cannot be written is said, and the answer stands", async (t) => {
    const m = machine(t);
    const first = await m.pass(world());
    rmSync(m.memory);
    mkdirSync(join(m.memory, "in-the-way"), { recursive: true });
    const second = await m.pass(world());
    assert.deepEqual(second.answer, first.answer);
    assert.match(second.warnings, /WARN could not write .*estate-memory\.json/);
    assert.deepEqual(readdirSync(join(m.memory, "..")), ["estate-memory.json"], "no half-written file is left");
  });

  test("a state folder that is a file is said, and the answer stands", async (t) => {
    const m = machine(t);
    const first = await m.pass(world());
    const state = join(m.memory, "..");
    rmSync(state, { recursive: true });
    writeFileSync(state, "not a folder");
    const second = await m.pass(world());
    assert.deepEqual(second.files, [7, 9]);
    assert.deepEqual(second.answer, first.answer);
    assert.match(second.warnings, /WARN could not write .*estate-memory\.json/);
  });
});
