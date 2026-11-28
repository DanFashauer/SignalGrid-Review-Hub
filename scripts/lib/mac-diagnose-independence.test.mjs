// The Mac diagnosis prints into a CI log: it must stay coarse and name nothing private.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CONSUMER_CATEGORIES, formatConsumers, judge, measure, summary, tickSummary } from "../mac/host-health.mjs";
import { HOST_TICK_LINE, brainStateLine, brainLine, hostNumbersLine, describeHolders, diagnose, publicScriptOf, runtimeRootFromPlist } from "../mac/diagnose-independence.mjs";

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
      "brain-state=no-reply",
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

test("the brain line prints fixed count names and a fixed reason token, and copies nothing from the reply", () => {
  const reply = JSON.stringify({ coordinator: { counts: { queued: 3, running: 0, blocked: 2, "Weird Key": 9, dan_divorce_lawyer: 1, completed: 1e9, failed: "x" }, blocked_reason: "waiting on hunter2 sk-live-abc for dfashauer at /Users/someone/private" }, jobs: [{ text: "PRIVATE JOB TEXT" }], secret: "s3cr3t" });
  const line = brainLine(reply);
  assert.equal(line, "brain=reachable counts=blocked=2,queued=3,running=0 blocked_reason=other");
  assert.equal(brainLine(JSON.stringify({ coordinator: { counts: { queued: 2 }, blocked_reason: "Host resources are reserved; queued work is deferred" } })), "brain=reachable counts=queued=2 blocked_reason=host-reserved");
  assert.equal(brainLine(null), "brain=no-reply (nothing answered on the local brain status address)");
  assert.equal(brainLine(""), "brain=no-reply (nothing answered on the local brain status address)");
  assert.equal(brainLine("{not json"), "brain=unparseable-reply");
  assert.equal(brainLine("[]"), "brain=reachable coordinator=absent");
  assert.equal(brainLine(JSON.stringify({ coordinator: {} })), "brain=reachable counts=unreadable blocked_reason=none");
  assert.equal(brainLine(JSON.stringify({ coordinator: { counts: { queued: 0 }, blocked_reason: "  " } })), "brain=reachable counts=queued=0 blocked_reason=none");
});

test("the host numbers line carries only the three measurements, and an unexpected shape is stated as unreadable", () => {
  assert.equal(hostNumbersLine("host=critical free=41% swap=1.7/2.0G chrome=12p/0.9G (swap 1.7G of 2.0G used)\n"), "host-numbers free=41% swap=1.7G-used-of-2.0G chrome=12-processes-0.9G");
  assert.equal(hostNumbersLine("host=unknown free=?% swap=? chrome=?"), "host-numbers free=unreadable swap=unreadable chrome=unreadable");
  for (const bad of ["host=ok", "", null, "host=ok free=41% swap=/Users/x chrome=1p/0.1G", "free=41% swap=1.0/2.0G chrome=1p/0.1G", "host=ok free=41% swap=1.0/2.0G chrome=1p/0.1G trailing"]) assert.equal(hostNumbersLine(bad), "host-numbers=unreadable");
});

test("the brain-state line copies nothing out of the reply: closed-list words, small counts and booleans only", () => {
  const reply = JSON.stringify({
    coordinator: { active_job: null },
    operations: { build: { state: "failed", result: "state_budget" }, activity: "audit", host_reserved: true, next_build_retry_seconds: 300 },
    intake: { idle_refile: { status: "hold_not_released" }, ready_issues: { ready_observed: 22, status: "idle" } },
    background: { audit_active: true, review_active: false, publication_active: false },
    engine: { model_ready: true },
    cloud: { providers: { claude: { eligible: true }, codex: { eligible: false } } },
  });
  assert.equal(brainStateLine(reply), "brain-state active-job=none build=failed build-result=state_budget activity=audit host-reserved=true retry-seconds=300 refile=hold_not_released ready-issues=22 ready-status=idle audit-active=true review-active=false publication-active=false model-ready=true claude-eligible=true codex-eligible=false");
  assert.equal(brainStateLine(null), "brain-state=no-reply");
  assert.equal(brainStateLine("{bad"), "brain-state=unparseable-reply");
  assert.equal(brainStateLine("[]"), "brain-state=unparseable-reply");
});

test("a hostile reply cannot put a secret, a name, a hash, a path or free text on the brain-state line", () => {
  // The token-shaped fixture is assembled at run time so this file holds no credential-shaped literal.
  const secrets = ["hunter2", ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join(""), ["sk", "_live_", "abc123"].join(""), "dfashauer", "private-repo", "dan-divorce-notes",
    "e3b0c44298fc1c149afb", "sha-e3b0c44298fc1c14", "summarize my therapy notes", "Users?dan", "555 123 4567", "divorce_lawyer_call"];
  const s = (i) => secrets[i % secrets.length];
  const reply = JSON.stringify({
    coordinator: { active_job: { id: s(0), token: s(1), divorce_lawyer_call: true, pid: 4242 } },
    operations: { build: { state: s(0), result: s(2) }, activity: s(3), host_reserved: s(4), next_build_retry_seconds: 5551234567, pid: 4242 },
    intake: { idle_refile: { status: s(5) }, ready_issues: { ready_observed: s(6), status: s(8) } },
    background: { audit_active: s(7), review_active: 1, publication_active: null, message: s(8) },
    engine: { model_ready: s(9), model: s(4) },
    cloud: { providers: { claude: { eligible: s(10), account: s(3) }, codex: { eligible: [true] } } },
    [s(11)]: s(0), notes: [{ body: s(8), value: s(0) }],
  });
  const line = brainStateLine(reply);
  assert.equal(line, "brain-state active-job=present build=other build-result=other activity=other host-reserved=unknown retry-seconds=unknown refile=other ready-issues=unknown ready-status=other audit-active=unknown review-active=unknown publication-active=unknown model-ready=unknown claude-eligible=unknown codex-eligible=unknown");
  for (const secret of [...secrets, "4242", "5551234567"]) assert.ok(!line.includes(secret), secret);
});

// Real host-health.mjs output (its own measure -> judge -> summary/tickSummary, with injected runners), not
// hand-written lines: the two files cannot drift apart on the `top=` field without this failing.
test("diagnose parses what host-health actually prints, with and without top=", () => {
  const GiB = 1024 ** 3;
  const mk = (ps, free = 45) => (cmd, args) => cmd === "ps" ? ps : cmd === "memory_pressure" ? `System-wide memory free percentage: ${free}%` : args.join(" ") === "-n vm.swapusage" ? "total = 2048.00M  used = 100.00M  free = 1948.00M" : args.join(" ") === "-n hw.memsize" ? String(8 * GiB) : args.join(" ") === "-n kern.memorystatus_vm_pressure_level" ? "1" : null;
  const ps = "1048576 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n  409600 /usr/local/bin/node\n  2048 /usr/sbin/cfprefsd\n";
  for (const [label, psText, free] of [["healthy", "  2048 /usr/sbin/cfprefsd\n", 45], ["pressure with consumers", ps, 15], ["pressure with unreadable ps", "garbled process output", 15], ["healthy with unreadable ps", null, 45]]) {
    const m = measure({ platform: "darwin", runner: mk(psText, free) });
    const reading = judge(m);
    const tick = tickSummary(reading, m.consumers);
    const plain = summary(reading, m);
    assert.ok(HOST_TICK_LINE.test(tick), `${label}: tick line must be accepted: ${tick}`);
    assert.notEqual(hostNumbersLine(plain), "host-numbers=unreadable", `${label}: plain line must be readable: ${plain}`);
    assert.match(hostNumbersLine(plain), /^host-numbers free=\d+% swap=\d+\.\dG-used-of-\d+\.\dG chrome=/);
  }
  // the consumers part itself reaches the plain line and the tick line on a non-ok host, categories only
  const m = measure({ platform: "darwin", runner: mk(ps, 15) });
  assert.match(tickSummary(judge(m), m.consumers), / top=chrome:1p\/1000MB,node:1p\/400MB,other:1p\/100MB$/);
  assert.ok(HOST_TICK_LINE.test("host=pressure (free<20%) top=unknown"));
  // nothing wider than the allowlisted shape is accepted
  for (const bad of ["host=pressure top=/Users/x/secret:1p/100MB", "host=pressure top=chrome", "host=pressure top=", "host=ok top=chrome:1p/100MB,", "host=ok  top=unknown"]) assert.ok(!HOST_TICK_LINE.test(bad), bad);
});

test("the host top= field is a closed vocabulary: lowercase words, long numbers and extra entries are refused", () => {
  const line = (top) => `host=pressure top=${top}`;
  for (const bad of ["danfashauer:1p/100MB", "chrome:1p/100MB,danfashauer:1p/100MB", "chrom:1p/100MB", "chrome:123456p/100MB", "chrome:1p/12345678MB", "chrome:1p/100MBx"]) assert.ok(!HOST_TICK_LINE.test(line(bad)), bad);
  const all = CONSUMER_CATEGORIES.map((c) => `${c}:1p/100MB`);
  assert.ok(HOST_TICK_LINE.test(line(all.join(","))), "one entry per allowlisted category is accepted");
  assert.ok(!HOST_TICK_LINE.test(line([...all, "chrome:1p/100MB"].join(","))), "more entries than categories is refused");
  assert.ok(HOST_TICK_LINE.test(line("unknown")));
  // real host-health formatting for every allowlisted category, and for the widest numbers it can print
  for (const category of CONSUMER_CATEGORIES) assert.ok(HOST_TICK_LINE.test(line(formatConsumers([{ category, procs: 99999, mb: 1000000 }]))), category);
  assert.ok(HOST_TICK_LINE.test(line(formatConsumers(CONSUMER_CATEGORIES.map((category) => ({ category, procs: 12, mb: 2100 }))))));
  // the plain line shares the same pattern
  assert.equal(hostNumbersLine("host=ok free=41% swap=1.0/2.0G chrome=1p/0.1G top=danfashauer:1p/100MB"), "host-numbers=unreadable");
});
