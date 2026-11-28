// The two observations the tick line gains must be coarse, private-safe and never read "good" when unknown.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ageBucket, hostLockToken, ownChain, parseEtime, programName, publicationToken, readLockHolders, tickStallTokens } from "./tick-stall-probes.mjs";

test("ps etime parses in every shape and refuses anything else", () => {
  assert.equal(parseEtime("00:07"), 7);
  assert.equal(parseEtime("12:34"), 754);
  assert.equal(parseEtime("01:02:03"), 3723);
  assert.equal(parseEtime("3-04:05:06"), 3 * 86400 + 4 * 3600 + 5 * 60 + 6);
  for (const bad of ["", "abc", "1:2:3:4", "99:99", "-1:00", "1-25:00:00", "12"]) assert.equal(parseEtime(bad), null, bad);
});

test("age buckets are coarse and stable across a tick interval", () => {
  assert.equal(ageBucket(0), "<10m");
  assert.equal(ageBucket(599), "<10m");
  assert.equal(ageBucket(600), "<1h");
  assert.equal(ageBucket(3600), "<6h");
  assert.equal(ageBucket(21600), ">6h");
  assert.equal(ageBucket(3 * 86400), ">6h");
  assert.equal(ageBucket(86400), ageBucket(86400 + 300), "five minutes later reads the same");
  for (const bad of [NaN, -1, Infinity]) assert.equal(ageBucket(bad), null);
});

test("only an allowlisted program name is printed; anything else is 'other'", () => {
  assert.equal(programName("/usr/local/bin/node"), "node");
  assert.equal(programName("-bash"), "bash");
  assert.equal(programName("/Users/someone/private-tool/secret-brain"), "other");
  assert.equal(programName("node --secret=1"), "other");
  assert.equal(programName(""), "other");
});

const own = new Set([10, 11]);
test("no foreign process with the lock open reads free", () => {
  assert.equal(hostLockToken([], own), "hostlock=free");
  assert.equal(hostLockToken([{ pid: 10, ppid: 1, etime: "05:00", comm: "bash" }, { pid: 11, ppid: 10, etime: "00:01", comm: "node" }], own), "hostlock=free");
});

test("the oldest foreign holder speaks for the chain, with a coarse age", () => {
  const rows = [
    { pid: 10, ppid: 1, etime: "9-00:00:00", comm: "bash" },              // the asking tick itself, however old
    { pid: 50, ppid: 1, etime: "2-03:00:00", comm: "/usr/local/bin/node" },
    { pid: 51, ppid: 50, etime: "00:30", comm: "/bin/bash" },
  ];
  assert.equal(hostLockToken(rows, own), "hostlock=held>6h:node");
  assert.equal(hostLockToken([{ pid: 60, ppid: 1, etime: "04:10", comm: "perl" }], own), "hostlock=held<10m:perl");
  assert.equal(hostLockToken([{ pid: 61, ppid: 1, etime: "45:00", comm: "/opt/private/thing" }], own), "hostlock=held<1h:other");
});

test("an unreadable holder table is unknown, never free", () => {
  assert.equal(hostLockToken(null, own), "hostlock=unknown");
  assert.equal(hostLockToken([{ pid: 70, ppid: 1, etime: "garbage", comm: "node" }], own), "hostlock=unknown");
  assert.equal(hostLockToken([{ pid: 0, ppid: 1, etime: "00:01", comm: "node" }], own), "hostlock=unknown");
});

test("lsof and ps output become holder rows; failures become null", () => {
  const ok = (stdout, status = 0) => ({ ok: true, status, stdout });
  const runner = (cmd, args) => cmd === "lsof" ? ok("50\n51\n50\n") : ok("   50     1 2-03:00:00 /usr/local/bin/node\n   51    50       00:30 /bin/bash\n");
  assert.deepEqual(readLockHolders("/x", runner), [
    { pid: 50, ppid: 1, etime: "2-03:00:00", comm: "/usr/local/bin/node" },
    { pid: 51, ppid: 50, etime: "00:30", comm: "/bin/bash" },
  ]);
  assert.deepEqual(readLockHolders("/x", () => ok("", 1)), [], "lsof exit 1 with no output means nothing has it open");
  assert.equal(readLockHolders("/x", () => ({ ok: false, status: null, stdout: "" })), null, "lsof missing or timed out");
  assert.equal(readLockHolders("/x", () => ok("not-a-pid\n")), null);
  assert.equal(readLockHolders("/x", () => ok("some error text\n", 1)), null, "exit 1 WITH output is not 'free'");
  assert.equal(readLockHolders("/x", (cmd) => cmd === "lsof" ? ok("50\n") : ok("unparseable line\n")), null);
});

test("the asking chain is read to the root, and an unreadable chain is null", () => {
  const parents = { 300: "200", 200: "100", 100: "1" };
  assert.deepEqual([...ownChain(300, (cmd, args) => ({ ok: true, status: 0, stdout: ` ${parents[args[3]]}\n` }))].sort(), [100, 200, 300]);
  assert.equal(ownChain(300, () => ({ ok: false, status: null, stdout: "" })), null);
  assert.equal(ownChain(300, () => ({ ok: true, status: 0, stdout: "garbage" })), null);
});

test("the publication token names the first stale repository file by basename only", () => {
  assert.equal(publicationToken({ verdict: "current", pins: [] }), "publication=current");
  assert.equal(publicationToken({ verdict: "not-activated", pins: [] }), "publication=not-activated");
  assert.equal(publicationToken({ verdict: "switched-off", pins: [] }), "publication=switched-off");
  assert.equal(publicationToken({ verdict: "stale", pins: [{ path: "scripts/mac/brain-proposal-pr.mjs", state: "current" }, { path: "scripts/mac/lane-tick.sh", state: "stale" }] }), "publication=stale:lane-tick.sh");
  assert.equal(publicationToken({ verdict: "unknown", pins: [] }), "publication=unknown");
  assert.equal(publicationToken({ verdict: "stale", pins: [] }), "publication=unknown", "stale with no named pin is not a claim");
  assert.equal(publicationToken({ verdict: "stale", pins: [{ path: "weird name;rm", state: "stale" }] }), "publication=unknown");
  assert.equal(publicationToken(null), "publication=unknown");
  assert.equal(publicationToken({ verdict: "anything-else" }), "publication=unknown");
});

test("the tick suffix never throws, never prints a path or a hash, and degrades to unknown", () => {
  const dead = () => ({ ok: false, status: null, stdout: "" });
  const text = tickStallTokens({ repoRoot: "/nonexistent-repo-root", home: "/nonexistent-home", env: {}, now: 0, runner: dead });
  assert.equal(text, "publication=not-activated hostlock=unknown");
  assert.doesNotMatch(text, /[0-9a-f]{16,}|\/|nonexistent/);
  const thrown = tickStallTokens({ repoRoot: "/nonexistent-repo-root", home: "/nonexistent-home", env: {}, now: 0, runner: () => { throw new Error("boom /private/path"); } });
  assert.equal(thrown, "publication=not-activated hostlock=unknown");
  assert.match(tickStallTokens({ repoRoot: "/nonexistent-repo-root", home: "/nonexistent-home", env: {}, now: 0, runner: (cmd) => cmd === "lsof" ? { ok: true, status: 1, stdout: "" } : { ok: true, status: 0, stdout: " 1\n" } }), /hostlock=free$/);
});
