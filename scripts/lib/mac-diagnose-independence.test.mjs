// The Mac diagnosis prints into a CI log: it must stay coarse and name nothing private.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { brainStateLine, brainLine, hostNumbersLine, describeHolders, diagnose, publicScriptOf, runtimeRootFromPlist, HOST_TICK_LINE } from "../mac/diagnose-independence.mjs";
import { TICK_TAGS, TICK_VERDICTS, judge, tickSummary } from "../mac/host-health.mjs";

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

const GiB = 1024 ** 3;
const real = (o) => tickSummary(judge({ platform: "darwin", memBytes: 8 * GiB, chrome: { procs: 1, rssBytes: 0 }, swap: { totalBytes: 4 * GiB, usedBytes: 0 }, level: 1, freePct: 60, ...o }));

test("the tick line the log echoes is closed over host-health's own verdicts and tags", () => {
  assert.deepEqual([...TICK_VERDICTS], ["ok", "pressure", "critical", "unknown"]);
  assert.equal(TICK_TAGS.length, new Set(TICK_TAGS).size, "no duplicate tag");
  assert.ok(TICK_TAGS.includes("other"), "the fallback tag is part of the vocabulary");
});

test("real host-health output for every verdict passes the echo pattern", () => {
  const lines = {
    ok: real({}),
    pressure: real({ freePct: 15 }),
    critical: real({ freePct: 5 }),
    unknown: real({ freePct: null }),
    kernel: real({ level: 4 }),
    swapCritical: real({ swap: { totalBytes: 4 * GiB, usedBytes: 4 * GiB }, level: null }),
    chromeRunaway: real({ chrome: { procs: 40, rssBytes: 4 * GiB } }),
    chromeUnreadable: real({ chrome: null }),
    memsize: real({ memBytes: null }),
    notMac: tickSummary(judge({ platform: "linux" })),
    swapUnreadable: real({ swap: null }),
  };
  assert.deepEqual(new Set(Object.values(lines).map((l) => /^host=([a-z]+)/.exec(l)[1])), new Set(TICK_VERDICTS), "the fixtures cover all four verdicts");
  for (const [name, line] of Object.entries(lines)) assert.match(line, HOST_TICK_LINE, `${name}: ${line}`);
});

test("every listed tag, alone and combined, passes; a free word, verdict or tag does not", () => {
  for (const t of TICK_TAGS) assert.match(`host=critical (${t})`, HOST_TICK_LINE, t);
  assert.match(`host=unknown (${TICK_TAGS.join(",")})`, HOST_TICK_LINE);
  for (const bad of [
    "host=pwned", "host=Ok", "host=ok ()", "host=ok (free<10%,)", "host=ok (secret-path)", "host=ok (free<10%,/Users/x)", "host=ok (free<10%) extra",
    "host=ok top=unknown", "host=okay", "host=ok\nhost=ok", "host= (free<10%)", "host=critical (free<10% )", "host=critical (Free<10%)", "host=critical (free.10%)", "",
  ]) assert.doesNotMatch(bad, HOST_TICK_LINE, JSON.stringify(bad));
});
