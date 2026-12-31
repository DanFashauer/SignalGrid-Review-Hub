// One comment when a job on the owner's own machine has been silent longer than allowed, one more when that is
// over (#1564). Any other failure only turns the run red: the lanes repair those (docs/agent/hand-routing.json,
// "heartbeat"), so nobody is named for them.
// Driven by .github/workflows/raised-hands.yml on the schedule only, after check-scheduled-routines.mjs.
// The open/closed state is the last marker github-actions[bot] wrote itself, so a rerun posts nothing and a
// failed post is tried again. The comment text is fixed: no job, machine or path (the repository is public).
//
//   node scripts/routine-silence-alarm.mjs --self-test
import { readFileSync } from "node:fs";
import { load } from "./check-scheduled-routines.mjs";
import { isMainModule } from "./lib/is-main.mjs";

export const LABEL = "raised-hands";
const FUTURE_SKEW_MS = 5 * 60 * 1000; // as in check-scheduled-routines.mjs
const OPEN = "<!-- routine-silence: open -->";
const OVER = "<!-- routine-silence: over -->";
export const ALARM_TEXT = "A scheduled job has been silent for longer than allowed. Somebody should look.";
export const OVER_TEXT = "The alarm is over: the job reports again.";

/** Pure. The jobs that run on the owner's machine: launchd triggers that are not retired. */
export const ownerJobs = (registry) =>
  registry.routines.filter((r) => /^launchd:/.test(r.trigger ?? "") && r.status !== "retired").map((r) => r.id);

/** Pure. The check wrote its whole answer: it passed, or it lists as many findings as it counted, line end included. */
export function isWhole(output) {
  const text = output ?? "";
  if (/^Scheduled-routine check passed/m.test(text)) return true;
  const count = /^Scheduled-routine check FAILED: (\d+) incoherence\(s\)\.$/m.exec(text)?.[1];
  return count !== undefined && Number(count) > 0 && text.endsWith("\n") && text.match(/^ {2}✗ /gm)?.length === Number(count);
}

/** Pure. Every one of these jobs left a readable sign of life that is within its own tolerance. "No fault was
 *  found" is not that: the check also passes when a sign of life is missing, empty or late. */
export function allReported(registry, heartbeats, now = Date.now()) {
  const jobs = registry.routines.filter((r) => ownerJobs(registry).includes(r.id) && r.status !== "awaiting-activation");
  return jobs.length > 0 && jobs.every((r) => {
    let at = Number.NaN;
    try {
      const firedAt = JSON.parse(heartbeats[r.heartbeatPath] ?? "null")?.firedAt;
      if (typeof firedAt === "string") at = Date.parse(firedAt);
    } catch {
      return false;
    }
    const age = now - at;
    return Number.isFinite(age) && Number.isFinite(r.cadenceToleranceHours) && age >= -FUTURE_SKEW_MS && age <= r.cadenceToleranceHours * 3_600_000;
  });
}

/** Pure. "silent" only when the check itself says one of these jobs stopped; "fine" only when `reported` says
 *  they were heard. A hold, another fault on the same row, or an answer that is unreadable or cut off is
 *  "unknown": it starts no alarm and ends none. */
export function verdictOf(output, jobs, reported) {
  if (!isWhole(output)) return "unknown";
  const lines = output.split("\n").map((l) => l.trim());
  const failed = lines.filter((l) => jobs.some((id) => l.startsWith(`✗ ${id}: `)));
  if (failed.some((l) => /: (?:ACTIVE but heartbeat is |UNDECLARED RETIREMENT )/.test(l))) return "silent";
  const held = lines.some((l) => jobs.some((id) => l.startsWith(`· REPORTED: ${id}: `)) && /, HELD until /.test(l));
  return failed.length > 0 || held || reported !== true ? "unknown" : "fine";
}

/** Pure. The run is red unless the check ran, succeeded and says that it passed. */
export const runIsRed = ({ outcome, output }) => outcome !== "success" || !/^Scheduled-routine check passed/m.test(output ?? "");

/** Pure. "alarm" | "over" | "none". Only this workflow's own comments, marker on the last line, count. */
export function decide(verdict, comments) {
  let open = false;
  for (const c of comments) {
    if (c.user?.type !== "Bot" || c.user.login !== "github-actions[bot]") continue;
    const last = String(c.body ?? "").trimEnd().split("\n").pop().trim();
    if (last === OPEN) open = true;
    else if (last === OVER) open = false;
  }
  if (verdict === "silent") return open ? "none" : "alarm";
  return verdict === "fine" && open ? "over" : "none";
}

/** Throws when the comment cannot be read or posted: the step goes red and the next run tries again. */
export async function runAlarm({ github, context, outcome, output, source = load() }) {
  const { registry, heartbeats } = source;
  const verdict = verdictOf(output, ownerJobs(registry), allReported(registry, heartbeats));
  const red = runIsRed({ outcome, output });
  const { data } = await github.rest.issues.listForRepo({ ...context.repo, state: "open", labels: LABEL, per_page: 5 });
  const issue = data.find((i) => !i.pull_request);
  if (!issue) throw new Error("no open raised-hands issue to comment on");
  const issueRef = { ...context.repo, issue_number: issue.number };
  const comments = await github.paginate(github.rest.issues.listComments, { ...issueRef, per_page: 100 });
  const action = decide(verdict, comments);
  if (action !== "none") {
    const [text, marker] = action === "alarm" ? [ALARM_TEXT, OPEN] : [OVER_TEXT, OVER];
    await github.rest.issues.createComment({ ...issueRef, body: `@${context.repo.owner} ${text}\n\n${marker}` });
  }
  return { verdict, red, action };
}

async function selfTest() {
  const bot = { type: "Bot", login: "github-actions[bot]" };
  const passed = "Scheduled-routine check passed — ok.";
  const registry = { routines: [
    { id: "home-tick", trigger: "launchd:x (installed by y.sh)", status: "active", heartbeatPath: "home.json", cadenceToleranceHours: 3 },
    { id: "old-tick", trigger: "launchd:z (installed by y.sh)", status: "retired" },
    { id: "cloud-job", trigger: "trig_1" },
  ] };
  const failedWith = (line) => ({ outcome: "failure", output: `Scheduled-routine check FAILED: 1 incoherence(s).\n  ✗ ${line}\n` });
  const heard = (hoursAgo) => ({ "home.json": JSON.stringify({ firedAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString() }) });
  const silent = failedWith("home-tick: ACTIVE but heartbeat is 9.5h old, past 3x its 3h tolerance");
  const fine = { outcome: "success", output: passed };
  const world = () => {
    const w = { comments: [], refuse: false, issues: [{ number: 1 }], heartbeats: heard(1) };
    const issues = {
      listForRepo: async () => ({ data: w.issues }),
      listComments: async () => ({ data: w.comments }),
      createComment: async ({ body }) => {
        if (w.refuse) throw new Error("comment refused");
        w.comments.push({ user: bot, body });
      },
    };
    w.run = (input) => runAlarm({ github: { rest: { issues }, paginate: async (m, a) => (await m(a)).data }, context: { repo: { owner: "fixture-owner", repo: "hub" } }, source: { registry, heartbeats: w.heartbeats }, ...input });
    return w;
  };
  const results = [];
  const check = (name, held) => results.push([name, Boolean(held)]);
  const w = world();
  check("silent for the first time posts one comment", (await w.run(silent)).action === "alarm" && w.comments.length === 1);
  check("the comment mentions the owner from the context and says nothing else", w.comments[0]?.body === `@fixture-owner ${ALARM_TEXT}\n\n${OPEN}`);
  check("still silent posts nothing", (await w.run(silent)).action === "none" && w.comments.length === 1);
  check("over posts one comment", (await w.run(fine)).action === "over" && w.comments.length === 2);
  check("still fine posts nothing", (await w.run(fine)).action === "none" && w.comments.length === 2);
  check("silent again posts one comment", (await w.run(silent)).action === "alarm" && w.comments.length === 3);
  for (const [who, user] of [["a person", { type: "User", login: "github-actions[bot]" }], ["another bot", { type: "Bot", login: "other[bot]" }]]) {
    check(`an open marker from ${who} is ignored`, decide("silent", [{ user, body: `x\n\n${OPEN}` }]) === "alarm");
    check(`an over marker from ${who} does not close the alarm`, decide("silent", [{ user: bot, body: `x\n\n${OPEN}` }, { user, body: `x\n\n${OVER}` }]) === "none");
  }
  check("a marker quoted above the last line is ignored", decide("silent", [{ user: bot, body: `- quoted\n${OPEN}\n\n<!-- hand-notification: x -->` }]) === "alarm");
  const jobs = ownerJobs(registry);
  check("only a live job on the owner's machine can raise the alarm", jobs.join() === "home-tick");
  check("a job there that never fired is silent", verdictOf(failedWith("home-tick: UNDECLARED RETIREMENT — authorized 9 days ago").output, jobs, false) === "silent");
  const other = world();
  const cloud = await other.run(failedWith("cloud-job: ACTIVE but heartbeat is 9.5h old, past 3x its 3h tolerance"));
  check("a silent cloud job turns the run red and names nobody", cloud.red && cloud.action === "none" && other.comments.length === 0);
  check("…and does not hide the owner's machine falling silent too", (await other.run(silent)).action === "alarm" && other.comments.length === 1);
  check("…and once that machine reports again, a cloud job still silent does not keep the alarm open", (await other.run(failedWith("cloud-job: ACTIVE but heartbeat is 9.5h old"))).action === "over");
  for (const [what, input] of [
    ["a crashed check", { outcome: "failure", output: "" }],
    ["a check with no outcome", { outcome: undefined, output: "" }],
    ["a check that succeeded and printed nothing", { outcome: "success" }],
    ["another fault on the same job", failedWith("home-tick: heartbeat at x.json does not parse")],
    ["a failed answer cut off after its first line", { outcome: "failure", output: "Scheduled-routine check FAILED: 1 incoherence(s).\n" }],
    ["a failed answer with fewer findings than it counted", { outcome: "failure", output: silent.output.replace("1 inc", "2 inc") }],
    ["a failed answer cut off inside its last finding", { outcome: "failure", output: silent.output.trimEnd() }],
  ]) {
    const u = world();
    const first = await u.run(input);
    check(`${what} is red, names nobody`, first.red && first.action === "none");
    await u.run(silent);
    check(`${what} does not end an open alarm`, (await u.run(input)).action === "none" && u.comments.length === 1);
  }
  for (const [what, heartbeats] of [
    ["missing", {}],
    ...["null", "false", "0", '""', "{}", "[]", "{", '{"firedAt":null}', '{"firedAt":0}', '{"firedAt":"soon"}'].map((text) => [text, { "home.json": text }]),
    ["late, though not late enough for the check to fail", heard(4)],
    ["in the future", heard(-1)],
  ]) {
    const u = world();
    await u.run(silent);
    u.heartbeats = heartbeats;
    const kept = (await u.run(fine)).action === "none" && u.comments.length === 1;
    u.heartbeats = heard(1);
    check(`a passed check does not end an alarm while the sign of life is ${what}; a fresh one does`, kept && (await u.run(fine)).action === "over");
  }
  check("one job heard does not speak for another", !allReported({ routines: [...registry.routines, { id: "b", trigger: "launchd:b", status: "active", heartbeatPath: "b.json", cadenceToleranceHours: 3 }] }, heard(1)));
  check("no job at all is no proof that all is well", !allReported({ routines: [] }, heard(1)));
  const held = { outcome: "success", output: `  · REPORTED: home-tick: stale 9.0h, HELD until 2030-01-01 (#1): y\n${passed}` };
  check("a held silence neither starts nor ends an alarm", verdictOf(held.output, jobs, true) === "unknown" && !runIsRed(held));
  check("a passed check is green", !(await w.run(fine)).red);
  const f = world();
  f.refuse = true;
  const threw = await f.run(silent).then(() => false, () => true);
  f.refuse = false;
  check("a failed post throws and is tried again", threw && f.comments.length === 0 && (await f.run(silent)).action === "alarm" && f.comments.length === 1);
  const n = world();
  n.issues = [{ number: 2, pull_request: {} }];
  check("no open issue is an error, never a silent success", await n.run(silent).then(() => false, () => true));
  const source = readFileSync(new URL("./check-scheduled-routines.mjs", import.meta.url), "utf8");
  for (const words of ["Scheduled-routine check passed", "Scheduled-routine check FAILED", "`${name}: ACTIVE but heartbeat is ", "`${name}: UNDECLARED RETIREMENT ", ", HELD until ", "`  ✗ ${f}`", "`  · REPORTED: ${r}`", "FAILED: ${fatal.length} incoherence(s).`"])
    check(`check-scheduled-routines.mjs still prints ${words}`, source.includes(words));
  const live = ownerJobs(JSON.parse(readFileSync(new URL("../docs/agent/scheduled-routines.json", import.meta.url), "utf8")));
  check("the live registry names at least one job on the owner's machine", live.length > 0);
  for (const [name, ok] of results) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${name}`);
  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\nself-test ${failed ? "FAILED" : "passed"} (${results.length - failed}/${results.length})`);
  return failed ? 1 : 0;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  if (!process.argv.includes("--self-test")) {
    console.error("usage: node scripts/routine-silence-alarm.mjs --self-test (the workflow imports runAlarm)");
    process.exit(64);
  }
  process.exit(await selfTest());
}
