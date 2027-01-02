// The estate queue remembers what it read for a pull request (ticket #2202). GitHub's hourly limit is
// shared with every landing, so a second pass asks again only for what can have changed, and a memory it
// cannot trust means "ask for everything". The script runs as the lane tick runs it, against a stand-in `gh`.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
appendFileSync(dir + "/calls.log", args[0] + "\\n");
const prs = JSON.parse(readFileSync(dir + "/world.json", "utf8"));
const at = args[0].replace("repos/${REPO}/", "");
const say = (x) => { process.stdout.write(JSON.stringify(x)); process.exit(0); };
const pull = (p) => ({ number: p.number, state: "open", title: "t" + p.number, user: { login: "someone" }, draft: false,
  auto_merge: null, labels: p.labels || [], updated_at: p.updated, head: { ref: "b" + p.number, sha: p.head } });
if (at.startsWith("pulls?")) say(prs.map(pull));
let m;
if ((m = /^pulls\\/(\\d+)$/.exec(at))) { const p = prs.find((x) => x.number === Number(m[1])); say({ ...pull(p), mergeable_state: p.mergeable || "clean" }); }
if (/^pulls\\/\\d+\\/files/.test(at)) say([{ filename: "docs/agent/NOTE.md" }]);
if (/^pulls\\/\\d+\\/ccr\\/review_threads$/.test(at)) {
  const p = prs.find((x) => x.number === Number(at.split("/")[1]));
  if (p.threadsUnreadable) process.exit(1);
  say([]);
}
if (args[0] === "graphql") process.exit(1);
if (at.startsWith("compare/")) say({ status: "ahead", total_commits: 1, commits: [{ parents: [{}], commit: { committer: { date: process.env.FAKE_WORK_DATE } } }] });
if ((m = /^commits\\/([0-9a-f]{40})\\/check-runs/.exec(at))) {
  const runs = prs.find((x) => x.head === m[1]).runs.map(([name, status, conclusion]) => ({ name, status, conclusion }));
  say({ total_count: runs.length, check_runs: runs });
}
process.exit(1);
`;

const GREEN = [[GATING, "completed", "success"]];
const world = () => [
  { number: 7, updated: "2027-01-02T01:00:00Z", head: head("a"), runs: GREEN },
  { number: 9, updated: "2027-01-02T02:00:00Z", head: head("b"), runs: GREEN },
];

/** A scratch machine: its own stand-in, its own state folder. */
function machine(t) {
  const dir = mkdtempSync(join(tmpdir(), "estate-memory-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "state"));
  writeFileSync(join(dir, "bin", "gh"), FAKE_GH, { mode: 0o755 });
  const memory = join(dir, "state", "estate-memory.json");
  const workDate = new Date(Date.now() - 24 * HOUR).toISOString();
  return {
    memory,
    /** One `plan --json` against `prs`: the calls it made and what it answered. */
    async pass(prs) {
      writeFileSync(join(dir, "world.json"), JSON.stringify(prs));
      writeFileSync(join(dir, "calls.log"), "");
      const env = { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, FAKE_GH_DIR: dir, FAKE_WORK_DATE: workDate,
        SIGNALGRID_REPO: REPO, SIGNALGRID_STATE_DIR: join(dir, "state") };
      delete env.SIGNALGRID_ESTATE_LEDGER;
      const r = await promisify(execFile)(process.execPath, [SCRIPT, "plan", "--json"], { encoding: "utf8", env }); // throws unless it exits 0
      const calls = readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter(Boolean);
      const items = JSON.parse(r.stdout);
      return {
        lists: calls.filter((c) => c.includes("/pulls?")).length,
        details: calls.filter((c) => !c.includes("/pulls?")).length,
        asked: items.map((i) => i.number).filter((n) => calls.includes(`repos/${REPO}/pulls/${n}`)),
        warnings: r.stderr,
        ages: items.map((i) => i.ageDays),
        answer: items.map(({ ageDays, ...rest }) => rest),
      };
    },
    edit(change) {
      const m = JSON.parse(readFileSync(memory, "utf8"));
      change(m);
      writeFileSync(memory, JSON.stringify(m));
    },
  };
}

describe("estate queue: what it remembers of a pull request", { concurrency: true }, () => {
  test("a second pass with nothing changed asks only for the list and answers the same", async (t) => {
    const m = machine(t);
    const first = await m.pass(world());
    assert.deepEqual(first.asked, [7, 9]);
    assert.deepEqual(first.answer.map((i) => i.action), ["land-ready", "land-ready"]);
    const second = await m.pass(world());
    assert.equal(second.lists, 1);
    assert.equal(second.details, 0, "no call but the list");
    assert.deepEqual(second.answer, first.answer);
    second.ages.forEach((age, i) => assert.ok(age >= first.ages[i] && age - first.ages[i] < 0.01, "the age of the work goes on"));
  });

  test("a new head and a newer updated_at are asked again, and only those", async (t) => {
    for (const change of [{ head: head("c") }, { updated: "2027-01-02T03:00:00Z" }]) {
      const m = machine(t);
      await m.pass(world());
      const prs = world();
      Object.assign(prs[1], change);
      assert.deepEqual((await m.pass(prs)).asked, [9], JSON.stringify(change));
      assert.equal((await m.pass(prs)).details, 0, "and remembered from then on");
    }
  });

  test("a running or missing check is asked again until it has ended", async (t) => {
    for (const runs of [[...GREEN, ["CodeQL", "in_progress", null]], [[GATING, "queued", null]], []]) {
      const m = machine(t);
      const prs = world();
      prs[0].runs = runs;
      await m.pass(prs);
      assert.deepEqual((await m.pass(prs)).asked, [7], JSON.stringify(runs));
      // The check ends red: neither updated_at nor the head changes, and the answer must.
      prs[0].runs = [[GATING, "completed", "failure"]];
      const ended = await m.pass(prs);
      assert.deepEqual(ended.asked, [7]);
      assert.equal(ended.answer[0].action, "fix");
      assert.equal((await m.pass(prs)).details, 0);
    }
  });

  test("a fact that was not read, or not computed yet, is asked again", async (t) => {
    for (const gap of [{ threadsUnreadable: true }, { mergeable: "unknown" }]) {
      const m = machine(t);
      const prs = world();
      Object.assign(prs[0], gap);
      assert.equal((await m.pass(prs)).answer[0].action, "unknown");
      assert.deepEqual((await m.pass(prs)).asked, [7], JSON.stringify(gap));
    }
  });

  test("a memory older than six hours, or from the future, is asked again", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const readAt = (ms) => m.edit((x) => { x.prs[7].readAt = Date.now() + ms; });
    readAt(-5.9 * HOUR);
    assert.deepEqual((await m.pass(world())).asked, []);
    readAt(-6.1 * HOUR);
    assert.deepEqual((await m.pass(world())).asked, [7]);
    readAt(HOUR);
    assert.deepEqual((await m.pass(world())).asked, [7]);
  });

  test("remembering does not make a memory younger", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const then = Date.now() - 5 * HOUR;
    m.edit((x) => { x.prs[7].readAt = then; });
    await m.pass(world());
    assert.equal(JSON.parse(readFileSync(m.memory, "utf8")).prs[7].readAt, then);
  });

  test("a missing, broken or foreign memory asks for everything", async (t) => {
    const m = machine(t);
    const first = await m.pass(world());
    const spoil = {
      missing: () => rmSync(m.memory),
      "cut off": () => writeFileSync(m.memory, readFileSync(m.memory, "utf8").slice(0, 90)),
      empty: () => writeFileSync(m.memory, ""),
      null: () => writeFileSync(m.memory, "null"),
      "another repository": () => m.edit((x) => { x.repo = "example/other"; }),
      "another version": () => m.edit((x) => { x.version = 0; }),
      "no entries": () => m.edit((x) => { delete x.prs; }),
      "entries of another shape": () => m.edit((x) => { x.prs = { 7: null, 9: { ...x.prs[9], facts: [] } }; }),
      "facts of another type": () => m.edit((x) => { x.prs[7].facts.unresolvedThreads = "none"; x.prs[9].facts.files = "docs"; }),
    };
    for (const [name, act] of Object.entries(spoil)) {
      act();
      const again = await m.pass(world());
      assert.deepEqual(again.asked, [7, 9], name);
      assert.deepEqual(again.answer, first.answer, name);
      assert.equal((await m.pass(world())).details, 0, `${name}: written anew`);
    }
  });

  test("labels come from the fresh list, and a pull request that is gone is forgotten", async (t) => {
    const m = machine(t);
    await m.pass(world());
    const prs = world().slice(0, 1);
    prs[0].labels = [{ name: "standing" }];
    const second = await m.pass(prs);
    assert.equal(second.details, 0);
    assert.equal(second.answer[0].action, "keep");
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
    assert.deepEqual(second.asked, [7, 9]);
    assert.deepEqual(second.answer, first.answer);
    assert.match(second.warnings, /WARN could not write .*estate-memory\.json/);
  });
});
