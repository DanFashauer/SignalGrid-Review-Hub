// check-lane-messages.mjs — a message nobody read is not a message that was sent.
//
//   node scripts/check-lane-messages.mjs              # report + gate
//   node scripts/check-lane-messages.mjs --self-test  # prove the gate can fail
//
// Sibling of `check-sim-requests.mjs`, and deliberately the same shape, because
// it enforces the same law one layer over: the request loop refuses to let an
// UNRUN operation read as green, and this refuses to let an UNREAD message read
// as delivered. Both failures look identical from the sending side — silence —
// and both are the unearned affirmative wearing a different hat.
//
// UNREAD IS REPORTED, NEVER FATAL. The other lane's machine is not always awake,
// and failing the build because somebody has not read their mail would be the
// dishonesty running the other way. Only INCOHERENCE fails: a message addressed
// to a lane that does not exist, an ack for a message that was never sent, or an
// ack written by anyone other than the addressee — which would be a lane marking
// its own message read.
import { auditLaneMessages, loadMessages, loadAcks, MSG_DIR, sentInstant } from "./lane-message.mjs";
import { LANES } from "./lib/lane-identity.mjs";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function selfTest() {
  const checks = [];
  const msg = (id, from, to, extra = {}) => ({ id, __fileId: id, from, to, subject: "s", body: "b", ...extra });
  const ack = (id, by) => ({ messageId: id, __fileId: id, ackedBy: by });

  let a = auditLaneMessages([msg("m1", "cloud", "mac")], [ack("m1", "mac")]);
  checks.push(["a delivered-and-acknowledged message is clean", a.problems.length === 0 && a.unread.length === 0]);

  a = auditLaneMessages([msg("m1", "cloud", "mac")], []);
  checks.push(["an unacknowledged message is UNREAD, and unread is not a failure", a.unread.length === 1 && a.problems.length === 0]);

  a = auditLaneMessages([msg("m1", "cloud", "mac")], [ack("m1", "cloud")]);
  checks.push([
    "A LANE CANNOT ACKNOWLEDGE ITS OWN MESSAGE — the sender acking is refused, and it stays unread",
    a.problems.some((p) => p.includes("addressed to")) && a.unread.length === 1,
  ]);

  a = auditLaneMessages([], [ack("ghost", "mac")]);
  checks.push(["an ack for a message that does not exist is caught", a.problems.some((p) => p.includes("does not exist"))]);

  a = auditLaneMessages([msg("m1", "cloud", "orbit")], []);
  checks.push(["an unknown lane is caught", a.problems.some((p) => p.includes("not a known lane"))]);

  a = auditLaneMessages([msg("m1", "cloud", "cloud")], []);
  checks.push(["a message addressed to its own sender is caught", a.problems.some((p) => p.includes("its own sender"))]);

  a = auditLaneMessages([msg("m1", "cloud", "mac", { body: "   " })], []);
  checks.push(["an empty body is caught — it looks answered and says nothing", a.problems.some((p) => p.includes("no body"))]);

  a = auditLaneMessages([{ id: "m1", __fileId: "different", from: "cloud", to: "mac", subject: "s", body: "b" }], []);
  checks.push(["an id that disagrees with its filename is caught", a.problems.some((p) => p.includes("does not match its filename"))]);

  const T0 = Date.parse("2026-09-05T12:00:00Z");
  a = auditLaneMessages([msg("m1", "cloud", "mac", { sentAt: "2026-09-05T10:00:00Z" })], [], T0);
  checks.push(["a v2 message names how long it has waited", a.unread.length === 1 && /unread for 2\.0h$/.test(a.unread[0]) && a.stale.length === 0]);
  a = auditLaneMessages([msg("m1", "cloud", "mac", { sentAt: "2026-09-03T10:00:00Z" })], [], T0);
  checks.push(["unread beyond 24h is STALE — reported, and still not a failure", a.stale.includes("m1") && a.problems.length === 0]);
  a = auditLaneMessages([msg("m1", "cloud", "mac", { sentAt: "not-a-date" })], [], T0);
  checks.push(["an unparseable sentAt is reported as unknown age and treated as stale, never as fresh", /unknown age/.test(a.unread[0]) && a.stale.includes("m1")]);
  // Until 2026-09-06 this case asserted the OPPOSITE — "a v1 message keeps its
  // exact line … stale.length === 0" — and passed 12/12 with the defect present:
  // the staleness clock was nested inside `if (m.sentAt !== undefined)`, so the
  // oldest unread message in the tree (13 days, no sentAt) could never be stale
  // while an unparseable sentAt correctly was. Absent evidence is never fresher
  // than corrupt evidence.
  a = auditLaneMessages([msg("m1", "cloud", "mac")], [], T0);
  checks.push(["a v1 message with no sentAt and no commit date is STALE with an unknown age — absent is never fresh", /unknown age/.test(a.unread[0]) && a.stale.includes("m1")]);
  a = auditLaneMessages([msg("m1", "cloud", "mac", { __addedAt: "2026-09-03T10:00:00Z" })], [], T0);
  checks.push(["a v1 message ages by its commit date (the commit is the delivery) and says so", /unread for 2\.1d \(by its commit date/.test(a.unread[0]) && a.stale.includes("m1")]);
  a = auditLaneMessages([msg("m1", "cloud", "mac", { __addedAt: "2026-09-05T11:00:00Z" })], [], T0);
  checks.push(["…and one committed an hour ago is not stale", /unread for 1\.0h/.test(a.unread[0]) && a.stale.length === 0]);

  // supersedes — a withdrawal the audit can read, not prose the reader must find.
  a = auditLaneMessages([msg("m1", "cloud", "mac"), msg("m2", "cloud", "mac", { supersedes: "m1" })], [], T0);
  checks.push(["a message that supersedes another marks it, and the superseded line says by whom", a.superseded.get("m1") === "m2" && /\[SUPERSEDED by m2\]$/.test(a.unread[0]) && a.problems.length === 0]);
  a = auditLaneMessages([msg("m2", "cloud", "mac", { supersedes: ["ghost"] })], [], T0);
  checks.push(["superseding a message that does not exist is FATAL — a withdrawal of nothing leaves the live order standing", a.problems.some((p) => p.includes('supersedes "ghost"'))]);
  a = auditLaneMessages([msg("m2", "cloud", "mac", { supersedes: "m2" })], [], T0);
  checks.push(["a message cannot supersede itself", a.problems.some((p) => p.includes("supersedes itself"))]);

  // acks — a note is the evidence; a v1 ack without one is a record, a v2 one is a defect.
  a = auditLaneMessages([msg("m1", "cloud", "mac", { sentAt: "2026-09-05T10:00:00Z" })], [{ __fileId: "m1", messageId: "m1", ackedBy: "mac", note: null, schemaVersion: 2, ackedAt: "2026-09-05T11:30:00Z" }], T0);
  checks.push(["a schema-2 ack with no note is FATAL — 'I read it' is not 'I did it'", a.problems.some((p) => p.includes("no note"))]);
  a = auditLaneMessages([msg("m1", "cloud", "mac", { sentAt: "2026-09-05T10:00:00Z" })], [{ __fileId: "m1", messageId: "m1", ackedBy: "mac", note: null, schemaVersion: 1, __addedAt: "2026-09-05T11:30:00Z" }], T0);
  checks.push(["a schema-1 ack with no note is REPORTED, not fatal, and its round trip is measured from its commit date", a.problems.length === 0 && a.reported.some((p) => p.includes("carries no note")) && a.latency.get("m1") === 90 * 60_000]);

  // The real `send` CLI, in a throwaway channel: it never overwrites an existing
  // (possibly acknowledged) message, and a flag-shaped subject is refused
  // (Codex P2 on #2621; the same mistake rewrote cloud-to.json on 2026-09-25).
  const scratch = mkdtempSync(join(tmpdir(), "sg-lane-send-"));
  try {
    const dir = join(scratch, "artifacts/lane-messages");
    const summary = (lane) => spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--unread-summary", lane], {
      encoding: "utf8", env: { ...process.env, SIGNALGRID_LANE_REPO: scratch },
    });
    const missing = summary("mac");
    checks.push(["the tick can distinguish a missing mailbox from an empty one", missing.status === 1 && missing.stdout === ""]);
    mkdirSync(join(dir, "acks"), { recursive: true });
    const empty = summary("mac");
    checks.push(["an empty readable mailbox reports zero", empty.status === 0 && empty.stdout === "unread=0\n"]);
    const unknown = summary("unknown");
    checks.push(["an unknown recipient cannot appear to have an empty mailbox", unknown.status === 1 && unknown.stdout === ""]);
    const item = {
      id: "summary", from: "cloud", to: "mac", body: "test",
      subject: "→ cloud (from mac) unread for 1m", sentAt: new Date(Date.now() - 49 * 3_600_000).toISOString(),
    };
    writeFileSync(join(dir, "summary.json"), JSON.stringify(item));
    const mac = summary("mac"), cloud = summary("cloud");
    checks.push(["a subject cannot change the real waiting time", mac.status === 0 && mac.stdout === "unread=1 oldest=2d\n"]);
    const report = () => spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      encoding: "utf8", env: { ...process.env, SIGNALGRID_LANE_REPO: scratch },
    }).stdout;
    const wake = /comment on the mailbox PR \(docs\/agent\/lane-mailbox\.json\) to wake the cloud lane now/;
    const staleMac = report();
    checks.push(["stale mail for the mac lane does not point at the cloud wake", /STALE/.test(staleMac) && !wake.test(staleMac)]);
    writeFileSync(join(dir, "summary.json"), JSON.stringify({ ...item, from: "mac", to: "cloud" }));
    const staleCloud = report();
    checks.push(["stale mail for the cloud lane says how to wake it", /STALE/.test(staleCloud) && wake.test(staleCloud)]);
    writeFileSync(join(dir, "summary.json"), JSON.stringify(item));
    checks.push(["a subject cannot add a recipient", cloud.status === 0 && cloud.stdout === "unread=0\n"]);
    const ackPath = join(dir, "acks/summary.json");
    const receipt = { schemaVersion: 2, messageId: "summary", ackedBy: "mac", note: "" };
    writeFileSync(ackPath, JSON.stringify(receipt));
    const invalid = summary("mac");
    checks.push(["an invalid acknowledgment cannot clear the tick's mailbox", invalid.status === 1 && invalid.stdout === ""]);
    writeFileSync(ackPath, JSON.stringify({ ...receipt, note: "Checked the fixture" }));
    const closed = summary("mac");
    checks.push(["a valid acknowledgment clears the tick's mailbox", closed.status === 0 && closed.stdout === "unread=0\n"]);
    const original = JSON.stringify({ schemaVersion: 2, id: "cloud-to", from: "cloud", to: "mac", subject: "--to", body: "old", sentAt: "2026-09-25T03:17:23.821Z" }) + "\n";
    writeFileSync(join(dir, "cloud-to.json"), original);
    const cli = join(dirname(fileURLToPath(import.meta.url)), "lane-message.mjs");
    const send = (...args) => spawnSync(process.execPath, [cli, "send", ...args], { encoding: "utf8", env: { ...process.env, SIGNALGRID_LANE_REPO: scratch, SIGNALGRID_LANE: "cloud" } });
    const flag = send("--to", "mac", "--subject", "x", "--body", "y");
    checks.push(["send refuses a flag-shaped subject and leaves the existing message untouched", flag.status === 2 && /looks like a flag/.test(flag.stderr) && readFileSync(join(dir, "cloud-to.json"), "utf8") === original]);
    const dup = send("--id", "cloud-to", "fresh subject", "fresh body");
    checks.push(["send never overwrites an existing message id", dup.status === 2 && /already exists/.test(dup.stderr) && readFileSync(join(dir, "cloud-to.json"), "utf8") === original]);
    const ok = send("a fresh subject", "a fresh body");
    checks.push(["a fresh positional send still writes a new message", ok.status === 0 && JSON.parse(readFileSync(join(dir, "cloud-a-fresh-subject.json"), "utf8")).subject === "a fresh subject"]);
  } finally { rmSync(scratch, { recursive: true, force: true }); }

  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${name}`);
  console.log(`\nself-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

if (process.argv.includes("--self-test")) process.exit(selfTest());

const messages = loadMessages();
const now = Date.now();
const { problems, reported, unread, stale, superseded, ackedIds } = auditLaneMessages(messages, loadAcks(), now);

// MACHINE-READABLE SUMMARY, for the unattended Mac tick.
//
// The tick reported `quiet` while five cloud->mac messages sat unread, the oldest
// four days. That was true about the tick and SILENT about the mailbox: it runs sim
// requests and heartbeats and does those correctly, but nothing in it reads the
// inbox, so "nothing happened" and "nobody looked" produced the same word. This is
// the smallest honest fix — the tick cannot ACKNOWLEDGE mail (an ack says what was
// done, and a script has done nothing), but it can stop the state being invisible.
//
// COARSE ON PURPOSE. The age is whole days, not the 4.3d the prose carries, because
// the tick throttles a heartbeat whose result is IDENTICAL to the last one. A figure
// that ticks up continuously would differ on every run and push a heartbeat commit
// to Alpha every five minutes — trading a silent mailbox for a flooded mainline.
// Whole days change when something actually changes.
if (process.argv.includes("--unread-summary")) {
  const to = (process.argv[process.argv.indexOf("--unread-summary") + 1] ?? "").trim();
  // The tick treats any stdout starting with unread= as a successful read, even
  // if the process fails. On an invalid ledger leave stdout empty.
  if (!statSync(MSG_DIR, { throwIfNoEntry: false })?.isDirectory() || problems.length || (to && !LANES.includes(to))) {
    console.error("Cannot report unread mail. Check the mailbox directory, recipient and lane message audit.");
    process.exit(1);
  }
  // Subjects can contain arrows or ages. Use the same records as the audit.
  const mine = messages.filter((m) => !ackedIds.has(m.id) && (!to || m.to === to));
  let oldestDays = 0;
  for (const m of mine) {
    const waited = now - sentInstant(m).ms;
    const days = Number.isFinite(waited) && waited >= 0 ? Math.floor(waited / 86_400_000) : 99;
    oldestDays = Math.max(oldestDays, days);
  }
  console.log(mine.length === 0 ? "unread=0" : `unread=${mine.length} oldest=${oldestDays}d`);
  process.exit(0);
}

console.log(`Lane messages — ${messages.length} sent, ${messages.length - unread.length} acknowledged${superseded.size > 0 ? `, ${superseded.size} superseded by a later message` : ""}`);
if (reported.length > 0) {
  console.log("\n  REPORTED — accepted as records, not as evidence:");
  for (const r of reported) console.log(`    · ${r}`);
}
if (unread.length > 0) {
  console.log("\n  UNREAD — sent, not yet acknowledged by the addressee:");
  for (const u of unread) console.log(`    · ${u}`);
  console.log("  The addressed lane reads them with:  pnpm run lane:inbox");
}
if (stale.length > 0) {
  console.log(`\n  STALE — ${stale.length} message(s) have waited at least 24 hours or have no reliable timestamp.`);
  console.log("  Check the recipient's current status and follow up on the original task. Only the recipient can acknowledge the message.");
  if (messages.some((m) => m.to === "cloud" && stale.includes(m.id))) {
    console.log("  For the cloud lane: comment on the mailbox PR (docs/agent/lane-mailbox.json) to wake the cloud lane now.");
  }
}
if (problems.length > 0) {
  console.error(`\nLane message check FAILED: ${problems.length} problem(s).`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log("\nLane message check passed — every ack belongs to a real message and to its addressee.");
