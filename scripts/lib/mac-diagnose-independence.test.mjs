// The Mac diagnosis prints into a CI log: it must stay coarse and name nothing private.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { windowJobLines, brainLine, hostNumbersLine, describeHolders, diagnose, publicScriptOf, runtimeRootFromPlist } from "../mac/diagnose-independence.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const known = new Set(["preflight.mjs", "ci-host-verification.sh", "lane-tick.sh"]);

test("the runtime root comes from the plist's WorkingDirectory and nothing else", () => {
  assert.equal(runtimeRootFromPlist("<key>WorkingDirectory</key><string>/a/b.tick-runtimes/" + "c".repeat(40) + "</string>"), "/a/b.tick-runtimes/" + "c".repeat(40));
  assert.equal(runtimeRootFromPlist("<key>WorkingDirectory</key>\n  <string> /x/y </string>"), "/x/y");
  assert.equal(runtimeRootFromPlist("<key>Other</key><string>/x</string>"), null);
  assert.equal(runtimeRootFromPlist("<key>WorkingDirectory</key><string>relative/path</string>"), null);
  assert.equal(runtimeRootFromPlist(""), null);
});

test("only a tracked repository script is ever named from a command line", () => {
  assert.equal(publicScriptOf("/usr/local/bin/node /Users/x/repo/scripts/preflight.mjs --slice 1/4", known), "preflight.mjs");
  assert.equal(publicScriptOf("bash /Users/x/repo/scripts/mac/ci-host-verification.sh abc 1 2", known), "ci-host-verification.sh");
  assert.equal(publicScriptOf("/Users/x/private-brain/scripts/secret-brain.mjs", known), null, "a script this repository does not track");
  assert.equal(publicScriptOf("node /Users/x/elsewhere/preflight.mjs", known), null, "not under a scripts/ directory");
  assert.equal(publicScriptOf("ollama serve --model private", known), null);
  assert.equal(publicScriptOf("", known), null);
});

test("holders are described by age bucket, allowlisted program and public scripts only", () => {
  const own = new Set([10]);
  const rows = [{ pid: 10, ppid: 1, etime: "00:01", comm: "node" }, { pid: 50, ppid: 1, etime: "1-02:00:00", comm: "/bin/bash" }, { pid: 51, ppid: 50, etime: "1-01:59:00", comm: "/usr/local/bin/node" }];
  const args = new Map([[50, "bash /Users/x/repo/scripts/mac/ci-host-verification.sh abc 39600 5400"], [51, "node /Users/x/repo/scripts/preflight.mjs"], [10, "node /Users/x/repo/scripts/lane-tick.sh"]]);
  assert.equal(describeHolders(rows, own, args, known), "hostlock=held>6h:bash scripts=ci-host-verification.sh,preflight.mjs");
  assert.equal(describeHolders([rows[1]], own, new Map([[50, "/opt/private/thing --token abc"]]), known), "hostlock=held>6h:bash scripts=none-public");
  assert.equal(describeHolders([], own, new Map(), known), "hostlock=free");
  assert.equal(describeHolders(null, own, new Map(), known), "hostlock=unknown");
});

test("on a machine with no tick installed every line degrades to a stated unknown, and nothing private is printed", () => {
  const home = mkdtempSync(join(tmpdir(), "mac-diagnose-home-"));
  try {
    const dead = (cmd) => cmd === process.execPath ? { ok: true, status: 4, stdout: "host=unknown (not-macos)\n" } : { ok: false, status: null, stdout: "" };
    const lines = diagnose({ repoRoot: repo, home, env: {}, now: 0, runner: dead });
    assert.deepEqual(lines, [
      "tick-install=absent (no launchd plist for the lane tick)",
      "runtime-age=unknown (no readable installed runtime)",
      "publication installed-runtime=unknown this-checkout=not-activated",
      "hostlock=unknown",
      "host=unknown (not-macos) -> build-tick.sh skips every build until this reads host=ok",
      "brain=no-reply (nothing answered on the local brain status address)",
      "host-numbers=unreadable",
      "window=unreadable (no hold subject with an issue number and a window id)",
    ]);
    assert.ok(lines.every((l) => !l.includes(home)));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("an installed versioned runtime is reported by public commit id and never by path", () => {
  const home = mkdtempSync(join(tmpdir(), "mac-diagnose-home-"));
  try {
    const sha = "a".repeat(40), root = join(home, "repo.tick-runtimes", sha);
    mkdirSync(join(root, "scripts/mac"), { recursive: true });
    writeFileSync(join(root, "scripts/mac/lane-tick.sh"), "#!/bin/bash\n");
    mkdirSync(join(home, "Library/LaunchAgents"), { recursive: true });
    writeFileSync(join(home, "Library/LaunchAgents/com.signalgrid.lane-tick.plist"), `<plist><dict><key>WorkingDirectory</key><string>${root}</string></dict></plist>`);
    const runner = (cmd, args) => {
      if (cmd === "launchctl") return { ok: true, status: 0, stdout: "" };
      if (cmd === "git" && args.includes("rev-parse")) return { ok: true, status: 0, stdout: sha + "\n" };
      if (cmd === "git" && args.includes("cat-file")) return { ok: true, status: 0, stdout: "" };
      if (cmd === "git" && args.includes("rev-list")) return { ok: true, status: 0, stdout: "37\n" };
      if (cmd === "git" && args.includes("log")) return { ok: true, status: 0, stdout: "2026-11-23T20:00:00+00:00\n" };
      if (cmd === "git" && args.includes("diff")) return { ok: true, status: 0, stdout: "scripts/mac/lane-tick.sh\nscripts/lib/tick-runtime.mjs\n" };
      if (cmd === "lsof") return { ok: true, status: 1, stdout: "" };
      if (cmd === "ps") return { ok: true, status: 0, stdout: " 1\n" };
      if (cmd === "git") return { ok: true, status: 0, stdout: "" };
      return { ok: true, status: 0, stdout: "host=ok\n" };
    };
    const lines = diagnose({ repoRoot: repo, home, env: {}, now: 0, runner });
    assert.equal(lines[0], `tick-install=present loaded runtime=versioned commit=${sha}`);
    assert.equal(lines[1], "runtime-age=behind-this-checkout-by 37 commits; installed-commit-date=2026-11-23T20:00:00+00:00; tick-files-changed-since=lane-tick.sh,tick-runtime.mjs");
    assert.equal(lines[2], "publication installed-runtime=not-activated this-checkout=not-activated");
    assert.equal(lines[3], "hostlock=free");
    assert.equal(lines[4], "host=ok");
    assert.equal(lines[5], "brain=unparseable-reply", "the stub answers curl with text that is not brain JSON; that is stated, not read as idle");
    assert.ok(lines.every((l) => !l.includes(home) && !l.includes("/")), "no path in any line");
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("the brain line prints counts and a short sanitized reason, and nothing else from the reply", () => {
  const reply = JSON.stringify({ coordinator: { counts: { queued: 3, running: 0, blocked: 2, "Weird Key": 9, huge: 1e9, text: "x" }, blocked_reason: "Host resources are reserved for a verification chain at /Users/someone/private/path and more text beyond sixty characters" }, jobs: [{ text: "PRIVATE JOB TEXT" }], secret: "s3cr3t" });
  const line = brainLine(reply);
  assert.equal(line, "brain=reachable counts=blocked=2,queued=3,running=0 blocked_reason=Host resources are reserved for a verification chain at ?Use");
  assert.ok(!line.includes("PRIVATE") && !line.includes("s3cr3t") && !line.includes("/"));
  assert.equal(brainLine(null), "brain=no-reply (nothing answered on the local brain status address)");
  assert.equal(brainLine(""), "brain=no-reply (nothing answered on the local brain status address)");
  assert.equal(brainLine("{not json"), "brain=unparseable-reply");
  assert.equal(brainLine("[]"), "brain=reachable coordinator=absent");
  assert.equal(brainLine(JSON.stringify({ coordinator: {} })), "brain=reachable counts=unreadable blocked_reason=none");
  assert.equal(brainLine(JSON.stringify({ coordinator: { counts: { queued: 0 }, blocked_reason: "  " } })), "brain=reachable counts=queued=0 blocked_reason=none");
  assert.equal(brainLine('{"coordinator":{"counts":{"queued":1},"blocked_reason":"tab\there"}}'), "brain=reachable counts=queued=1 blocked_reason=tab here");
});

test("the host numbers line carries only the three measurements, and an unexpected shape is stated as unreadable", () => {
  assert.equal(hostNumbersLine("host=critical free=41% swap=1.7/2.0G chrome=12p/0.9G (swap 1.7G of 2.0G used)\n"), "host-numbers free=41% swap=1.7G-used-of-2.0G chrome=12-processes-0.9G");
  assert.equal(hostNumbersLine("host=unknown free=?% swap=? chrome=?"), "host-numbers free=unreadable swap=unreadable chrome=unreadable");
  for (const bad of ["host=ok", "", null, "host=ok free=41% swap=/Users/x chrome=1p/0.1G", "free=41% swap=1.0/2.0G chrome=1p/0.1G", "host=ok free=41% swap=1.0/2.0G chrome=1p/0.1G trailing"]) assert.equal(hostNumbersLine(bad), "host-numbers=unreadable");
});

test("the open window's job is reported coarsely: tokens and state words, never paths or free text", () => {
  const id = "146d4883be3e49170dbc1762";
  const reply = JSON.stringify({ coordinator: { jobs: [
    { id, issue: 2690, status: "review", blocked_reason: "no admitted /Users/x coding capacity", worktree: "/Users/x/secret", prompt: "long private text", updated_at: "2026-11-27T17:20:00Z", attempts: 2 },
    { id: "ffff", issue: 1, status: "done" },
  ] } });
  const lines = windowJobLines([["-api-brain", reply], ["-api-jobs", null], ["-api-x", "{bad"]], { windowId: id, issue: 2690 });
  const job = lines.find((l) => l.startsWith("window-job in -api-brain:"));
  assert.match(job, /status=review/);
  assert.match(job, /attempts=2/);
  assert.match(job, /blocked_reason="no admitted <x> coding capacity"/);
  assert.match(job, /updated_at=2026-11-27T17:20:00Z/);
  assert.match(job, /worktree=<text 15>/);
  assert.match(job, /prompt=<text 17>/);
  assert.ok(lines.every((l) => !l.includes("/Users") && !l.includes("private")));
  assert.ok(lines.includes("brain-endpoint -api-jobs=no-reply"));
  assert.ok(lines.includes("brain-endpoint -api-x=unparseable"));
  assert.deepEqual(windowJobLines([["-a", JSON.stringify({ a: 1 })]], { windowId: id, issue: 2690 }).at(-1), "window-job in -a: not found");
});

const ghp = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const hex64 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const leakFixture = () => {
  const id = "146d4883be3e49170dbc1762";
  return { id, reply: JSON.stringify({
    coordinator: {
      active_job: { id, issue: 2690, status: "review", blocked_reason: "waiting for host free 41% attempts 2 at /Users/dfashauer/p", error: `Authorization: Bearer ${ghp} rejected`,
        token: ghp, api_key: "sk-ant-api03-abc", sha256: hex64, value: hex64, message: "/Users/dfashauer/secret/notes.md", user: "dfashauer", host: "dans-mac.local", repo: "dfashauer/signalgrid", owner_email: "dan@example.com",
        Meeting_with_Dr_Smith: "yes", link: "https://github.com/dfashauer/private/pull/1", short_token: ghp.slice(0, 40), updated_at: "2026-11-27T17:20:00Z", attempts: 2 },
    },
    background: { state: "idle", note: "Dr Smith patient file", reason: `deadbeef ${hex64} ${ghp}` },
    engine: { status: "ok", detail: { reason: "free text that must not show", stage: "running" } },
    background_events: [{ at: "2026-11-27T17:00:00Z", kind: "tick", message: `ran /Users/dfashauer/x with ${ghp} ok 3 times`, user: "dfashauer" }],
  }) };
};
const LEAKS = [ghp, ghp.slice(0, 40), "sk-ant", hex64, "Bearer", "/Users", "dfashauer", "dans-mac", "example.com", "Meeting_with_Dr_Smith", "Dr Smith", "github.com", "signalgrid", "secret", "notes.md", "must not show"];

test("a crafted reply leaks no token, hash, path, identity, key name or free text, while the plain facts still print", () => {
  const { id, reply } = leakFixture();
  const lines = windowJobLines([["-api-brain", reply]], { windowId: id, issue: 2690 });
  const all = lines.join("\n");
  for (const bad of LEAKS) assert.ok(!all.includes(bad), `leaked ${bad}:\n${all}`);
  assert.ok(!lines.some((l) => /[A-Za-z0-9]{25,}/.test(l.replace(id, ""))), "no long identifier-shaped run survives");
  const job = lines.find((l) => l.startsWith("window-job in -api-brain:"));
  assert.match(job, /status=review/);
  assert.match(job, /attempts=2/);
  assert.match(job, /updated_at=2026-11-27T17:20:00Z/);
  assert.match(job, /blocked_reason="waiting for host free 41% attempts 2 at <x>"/);
  assert.match(job, /error="<x> <x> <x> rejected"/);
  assert.match(job, /<key>=yes/);
  assert.ok(lines.some((l) => l.includes("brain-state -api-brain.background_events[]: at=2026-11-27T17:00:00Z kind=tick message=\"ran <x> with <x> ok 3 times\"")));
  assert.ok(lines.some((l) => /api-brain\.engine: detail\.reason=<text 28> detail\.stage=running status=ok/.test(l)));
  assert.ok(!lines.some((l) => /detail\.reason="/.test(l)), "a fixed subtree never shows reason text");
});

test("mutant guard: the credential-prefix refusal is what keeps a short token from printing", () => {
  // A word-shaped credential must not pass as a state word or a reason token.
  const lines = windowJobLines([["-a", JSON.stringify({ issue: 2690, a: "sk-abcdefghij", b: "ghp_abcdefghijk", status: "sk-lowercase-word" })]], { issue: 2690 });
  const all = lines.join("\n");
  assert.ok(!all.includes("sk-abcdefghij") && !all.includes("ghp_abcdefghijk") && !all.includes("sk-lowercase-word"), all);
});
