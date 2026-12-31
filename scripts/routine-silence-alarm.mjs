// One comment when a scheduled job has been silent longer than allowed, one more when that is over (#1564).
// Driven by .github/workflows/raised-hands.yml on the schedule only, after check-scheduled-routines.mjs.
// The open/closed state is the last marker github-actions[bot] wrote itself, so a rerun posts nothing and a
// failed post is tried again. The comment text is fixed: no job, machine or path (the repository is public).
//
//   node scripts/routine-silence-alarm.mjs --self-test
import { isMainModule } from "./lib/is-main.mjs";

export const LABEL = "raised-hands";
const OPEN = "<!-- routine-silence: open -->";
const OVER = "<!-- routine-silence: over -->";
export const ALARM_TEXT = "A scheduled job has been silent for longer than allowed. Somebody should look.";
export const OVER_TEXT = "The alarm is over: the check passes again.";

/** Pure. Anything but a successful run that says it passed is silent; a declared hold is neither. */
export function verdictOf({ outcome, output }) {
  if (outcome !== "success" || !/^Scheduled-routine check passed/m.test(output ?? "")) return "silent";
  return /^\s*· REPORTED: .*, HELD until /m.test(output) ? "held" : "fine";
}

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
export async function runAlarm({ github, context, outcome, output }) {
  const verdict = verdictOf({ outcome, output });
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
  return { verdict, action };
}

async function selfTest() {
  const bot = { type: "Bot", login: "github-actions[bot]" };
  const passed = "Scheduled-routine check passed — ok.";
  const silent = { outcome: "failure", output: "Scheduled-routine check FAILED: 1" };
  const fine = { outcome: "success", output: passed };
  const world = () => {
    const w = { comments: [], refuse: false, issues: [{ number: 1 }] };
    const issues = {
      listForRepo: async () => ({ data: w.issues }),
      listComments: async () => ({ data: w.comments }),
      createComment: async ({ body }) => {
        if (w.refuse) throw new Error("comment refused");
        w.comments.push({ user: bot, body });
      },
    };
    w.run = (input) => runAlarm({ github: { rest: { issues }, paginate: async (m, a) => (await m(a)).data }, context: { repo: { owner: "fixture-owner", repo: "hub" } }, ...input });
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
  check("a crashed age check is silent", verdictOf({ outcome: "failure", output: passed }) === "silent");
  check("a skipped or unknown outcome is silent", verdictOf({ outcome: undefined, output: passed }) === "silent");
  check("a check that printed nothing is silent", verdictOf({ outcome: "success", output: "" }) === "silent" && verdictOf({ outcome: "success" }) === "silent");
  const held = { outcome: "success", output: `  · REPORTED: x: stale 9.0h, HELD until 2030-01-01 (#1): y\n${passed}` };
  check("a held silence does not announce that the alarm is over", decide(verdictOf(held), w.comments) === "none");
  const f = world();
  f.refuse = true;
  const threw = await f.run(silent).then(() => false, () => true);
  f.refuse = false;
  check("a failed post throws and is tried again", threw && f.comments.length === 0 && (await f.run(silent)).action === "alarm" && f.comments.length === 1);
  const n = world();
  n.issues = [{ number: 2, pull_request: {} }];
  check("no open issue is an error, never a silent success", await n.run(silent).then(() => false, () => true));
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
