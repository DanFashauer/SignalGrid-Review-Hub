#!/usr/bin/env node
// The iPhone app against our own server, in one run.
//
//   ./scripts/mac/ios-decision-walk.sh               the walk (Mac, Xcode, xcodegen)
//   ./scripts/mac/ios-decision-walk.sh --app <path>  the same with an app already built
//                                                    (signed: an unsigned one has no
//                                                    keychain and opens no session)
//   ./scripts/mac/ios-decision-walk.sh --self-check  the walk against a pretend app
//
// WHAT IT PROVES. The decision number the app acted on (its `assist_decision` line in
// the unified log, written by `DecisionTrace`) is the number the server holds in the
// session, in the decision record the console page reads, and in the audit log. And when
// the server is gone, silent, or its answer is old, the app carries nothing out.
//
// HOW IT BREAKS THE SERVER. The app never talks to the server directly: a relay in this
// file stands between them on 127.0.0.1. It can refuse connections or accept and never
// answer, and it notes the session ids that pass through.
//
// WHAT IT DOES NOT PROVE. The console's PAGE is not opened, only the route it reads. A
// silent relay is not a phone without a network. The simulator has no keychain reader,
// so what the keychain holds after a session is not looked at, and a simulator is never
// MDM-managed. No real badge reader: the badge is injected, and the log says so.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { isMainModule } from "../lib/is-main.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const BUNDLE = "com.enterprise.shell";
// The public fixture keys and refs of the review-demo seed (lib/signalgrid-core/src/seed.ts).
const OPERATOR = "sgk_demo_northwind_operator";
const OWNER = "sgk_demo_northwind_owner";
const PERSON = "nurse.compliant";
const BADGE = "04A3F291";
const DEVICES = { allow: "ipad-ward-01", step_up: "ipad-ward-03", restrict: "ipad-ward-02", deny: "ipad-badge-02" };
const UNANSWERED = "REMOTE_UNAVAILABLE_DENY";
const REAL_TIMES = { appear: 30_000, tapAfter: 65, answer: 20_000, signIn: 40_000, quiet: 12_000, flush: 40_000 };

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The app's line, or null. Only the exact shape `DecisionTrace.line` writes. */
export function parseLine(text) {
  const m = /assist_decision scope=(session_start|host_app|applied) outcome=(\S+) decision=(\S+) reasons=(\S+)(?: zone=none)?\s*$/.exec(text);
  return m && { scope: m[1], outcome: m[2], id: m[3] === "none" ? null : m[3], reasons: m[4] === "none" ? [] : m[4].split("|") };
}

/** Stands between the app and the server. `mode`: pass | gone | silent. */
export async function startRelay(targetPort) {
  const sockets = new Set();
  const relay = { mode: "pass", sessions: [], port: 0, unanswered: 0 };
  const server = http.createServer((req, res) => {
    if (relay.mode === "silent") { relay.unanswered += 1; return; } // accepted, never answered
    const up = http.request({ host: "127.0.0.1", port: targetPort, method: req.method, path: req.url, headers: req.headers }, (from) => {
      const chunks = [];
      from.on("data", (c) => chunks.push(c));
      from.on("end", () => {
        const body = Buffer.concat(chunks);
        if (req.method === "POST" && req.url === "/api/v1/sessions/start" && from.statusCode === 200) {
          const { session } = JSON.parse(body.toString("utf8"));
          relay.sessions.push(session.id);
        }
        res.writeHead(from.statusCode, from.headers);
        res.end(body);
      });
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
  const listen = (port) => new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
  await listen(0);
  relay.port = server.address().port;
  relay.set = async (mode) => {
    if (mode === "gone" && server.listening) {
      const closed = new Promise((done) => server.close(done));
      for (const s of sockets) s.destroy();
      await closed;
    }
    if (mode !== "gone" && !server.listening) await listen(relay.port);
    // A connection that stays open would carry the next request past the change.
    if (mode === "silent") for (const s of sockets) s.destroy();
    relay.mode = mode;
  };
  relay.close = () => relay.set("gone");
  return relay;
}

/** The walk. `phone` is a simulator or the pretend app; the checks are the same. */
export async function walk({ phone, relay, serverPort, times, say }) {
  let failed = 0;
  const numbers = [];
  const check = (ok, what) => { say(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed += 1; return ok; };
  const ask = async (route, key) => {
    const r = await fetch(`http://127.0.0.1:${serverPort}/api/v1${route}`, { headers: { authorization: `Bearer ${key}` } });
    return r.ok ? r.json() : null;
  };
  const flags = (device, more = []) => ["-DemoBackendURL", `http://127.0.0.1:${relay.port}`, "-DemoBackendToken", OPERATOR,
    "-DemoBackendIdentity", PERSON, "-DemoBackendDevice", device, "-DemoLocation", "clinic", "-SimulateBadge", BADGE, ...more];
  const lines = () => phone.lines().map(parseLine).filter(Boolean);
  const wait = async (find, ms) => {
    const end = Date.now() + ms;
    for (;;) {
      const hit = lines().find(find);
      if (hit || Date.now() > end) return hit ?? null;
      await sleep(50);
    }
  };
  /** Why a step did not come: the app's last lines, so that one failed run is enough to find the cause. */
  const heard = () => phone.lines().slice(-12).map((l) => `\n        app: ${l.trim().slice(0, 300)}`).join("") || "\n        app: nothing";
  const acted = (from = 0) => lines().slice(from).filter((l) => l.outcome === "allow" || l.scope === "applied");
  /** The number stands in the decision record and in the audit log, with this outcome. */
  const onServer = async (id, outcome) => {
    if (!id) return "the app's line carries no decision number";
    const record = (await ask(`/decisions/${id}`, OPERATOR))?.decision;
    if (record?.id !== id && record?.decisionId !== id) return "the server has no decision with this number";
    if (record.outcome !== outcome) return `the server's record says ${record.outcome}`;
    const events = (await ask("/audit", OWNER))?.events ?? [];
    return events.some((e) => e.type === "decision.evaluated" && JSON.stringify(e).includes(`"${id}"`)) ? null : "the audit log has no entry with this number";
  };
  const compare = async (what, line, outcome) => {
    if (!check(line?.outcome === outcome, `${what}: the app received "${outcome}"${line?.outcome === outcome ? "" : ` — ${line ? `it said "${line.outcome}"` : "no line from the app"}${heard()}`}`)) return;
    const wrong = await onServer(line.id, outcome);
    check(!wrong, `${what}: ${line.id} is in the app, the decision record and the audit log${wrong ? ` — ${wrong}` : ""}`);
    numbers.push({ what, outcome, decision: line.id });
  };

  for (const [outcome, device] of Object.entries(DEVICES)) {
    await relay.set("pass");
    const before = relay.sessions.length;
    await phone.launch(flags(device, ["-DemoAssist", "YES"]));
    const start = await wait((l) => l.scope === "session_start", times.appear);
    await compare(`sign-in, ${outcome}`, start, outcome);
    const id = relay.sessions[before];
    const session = id && (await ask(`/sessions/${id}`, OPERATOR))?.session;
    check(start?.id && session?.id === id && session.decisionId === start.id, `sign-in, ${outcome}: the session on the server carries the same number`);
    if (outcome === "allow") await compare("host app, allow", await wait((l) => l.scope === "host_app", times.appear), "allow");
    else {
      await sleep(times.quiet);
      check(!lines().some((l) => l.scope !== "session_start"), `sign-in, ${outcome}: no session opens and nothing is carried out`);
    }
  }

  for (const mode of ["gone", "silent"]) {
    await relay.set(mode);
    relay.unanswered = 0;
    await phone.launch(flags(DEVICES.allow, ["-DemoAssist", "YES"]));
    const alive = await phone.sawLockScreen(times.appear);
    await sleep(mode === "silent" ? times.signIn : times.quiet); // the app gives up after 30 seconds
    const asked = mode === "gone" || relay.unanswered > 0; // a refused connection leaves no trace to count
    check(alive && asked && acted().length === 0, `server ${mode} at sign-in: the app runs and lets nobody in`);
  }

  for (const mode of ["gone", "silent"]) {
    await relay.set("pass");
    await phone.launch(flags(DEVICES.allow, ["-DemoAssist", "YES", "-DemoTapAfter", String(times.tapAfter)]));
    const first = await wait((l) => l.scope === "host_app", times.appear);
    const opened = first?.outcome === "allow";
    if (!check(opened, `server ${mode} during a session: the session opened first${opened ? "" : ` — ${first ? `it answered "${first.outcome}"` : "no line from the host app"}${heard()}`}`)) continue;
    const from = lines().length;
    await relay.set(mode);
    const refusal = await wait((l) => l.scope === "host_app" && l !== first && l.reasons.includes(UNANSWERED), times.tapAfter * 1000 + times.answer);
    await sleep(times.quiet / 4);
    check(refusal?.outcome === "deny" && refusal.id === null, `server ${mode}, answer too old: the app refuses and names ${UNANSWERED}`);
    check(acted(from).length === 0, `server ${mode}, answer too old: nothing is carried out`);
  }

  await relay.set("pass");
  await phone.launch(flags(DEVICES.allow, ["-DemoAssist", "YES", "-DemoTapAfter", String(times.tapAfter)]));
  const old = await wait((l) => l.scope === "host_app", times.appear);
  const done = await wait((l) => l.scope === "applied", times.tapAfter * 1000 + times.answer);
  check(old?.id && done?.id && done.id !== old.id, "answer too old, server there: the app asks again before it acts");
  await compare("action after asking again", done, "allow");

  const before = relay.sessions.length;
  await phone.launch(flags(DEVICES.allow, ["-DemoAutoEnd", "YES"]));
  const last = await wait((l) => l.scope === "session_start", times.appear);
  await sleep(times.flush); // the app writes its log to disk every 30 seconds
  const id = relay.sessions[before];
  const ended = id && (await ask(`/sessions/${id}`, OPERATOR))?.session;
  // Only the word "ended" for this session counts: no answer, no status or an expiry does not show that the app ended it.
  check(last?.outcome === "allow" && id && ended?.id === id && ended.status === "ended", "session end: the server says that this session is ended");
  const kept = await phone.leftBehind([PERSON, BADGE, OPERATOR]);
  check(kept.logSeen, "session end: the app's own log is on the disk, so the next line looked at something");
  check(kept.found.length === 0, `session end: no name, badge or key in the app's files${kept.found.length ? ` — ${kept.found.join(", ")}` : ""}`);
  return { failed, numbers };
}

// ── the real phone: a simulator made for this run ────────────────────────────

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 3).join(" ")} … ended with ${r.status ?? r.error?.code}\n${`${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-2000)}`);
  return r.stdout;
}

/**
 * The app's log, one stream per start. Each stream writes only into its own text: a stopped one can still
 * hand over lines, and those must neither count for the next start nor pass for its "I listen now".
 */
export function logReader(open, tries = 100) {
  let current = null;
  const stop = () => { current?.child.kill(); };
  return {
    stop,
    lines: () => (current?.text ?? "").split("\n").filter((l) => !l.startsWith("Filtering the log data")),
    async start() {
      stop();
      const mine = (current = { child: open(), text: "" });
      mine.child.stdout.setEncoding("utf8").on("data", (d) => { mine.text += d; });
      for (let i = 0; i < tries && mine.text === ""; i++) await sleep(100); // its header line: it listens now
      if (mine.text === "") throw new Error("the simulator's log did not start");
    },
  };
}

function startSimulator(app, name) {
  const udid = run("xcrun", ["simctl", "create", name, process.env.SIM_NAME ?? "iPhone 17"]).trim();
  const log = logReader(() => spawn("xcrun", ["simctl", "spawn", udid, "log", "stream", "--style", "compact", "--predicate", `subsystem == "${BUNDLE}"`], { stdio: ["ignore", "pipe", "ignore"] }));
  const { lines } = log;
  const remove = () => { log.stop(); spawnSync("xcrun", ["simctl", "shutdown", udid]); spawnSync("xcrun", ["simctl", "delete", udid]); };
  try {
    run("xcrun", ["simctl", "bootstatus", udid, "-b"]);
    run("xcrun", ["simctl", "install", udid, app]);
  } catch (e) { remove(); throw e; }
  return {
    remove, lines,
    async launch(args) {
      spawnSync("xcrun", ["simctl", "terminate", udid, BUNDLE]);
      await log.start();
      run("xcrun", ["simctl", "launch", udid, BUNDLE, ...args]);
    },
    async sawLockScreen(ms) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (lines().some((l) => l.includes("lock_screen_presented"))) return true;
      return false;
    },
    async leftBehind(words) {
      const dir = run("xcrun", ["simctl", "get_app_container", udid, BUNDLE, "data"]).trim();
      return scan(dir, words);
    },
  };
}

/** Every file of the app's own folder, read as bytes. */
export function scan(dir, words) {
  const found = [];
  let logSeen = false;
  for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    const bytes = fs.readFileSync(file);
    if (e.name === "audit_logs.json" && bytes.includes("sessionStarted")) logSeen = true;
    for (const w of words) if (bytes.includes(w) || bytes.includes(Buffer.from(w, "utf16le"))) found.push(`${path.relative(dir, file)} holds "${w === OPERATOR ? "the key" : w}"`);
  }
  return { found, logSeen };
}

const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

// The server listens on every address, and here it runs with the public fixture keys.
// Loaded before it, this keeps it on this computer; any other way to listen stops it.
const ONLY_HERE = `import net from "node:net";
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, done, ...more) {
  if (typeof port !== "number" || typeof done !== "function" || more.length) throw new Error("the walk does not know this way to listen");
  return listen.call(this, { port, host: "127.0.0.1" }, done);
};`;

/** The addresses other computers would use, where something answers on this port. */
export async function openAddresses(port) {
  const outside = Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal && a.family === "IPv4").map((a) => a.address);
  const answers = await Promise.all(outside.map((host) => new Promise((done) => {
    const c = net.connect({ port, host, timeout: 1000 }, () => { c.destroy(); done(host); });
    c.on("error", () => done(null)).on("timeout", () => { c.destroy(); done(null); });
  })));
  return answers.filter(Boolean);
}

/** Everything to stop at the end, noted the moment it starts. */
export function holder() {
  const stops = [];
  return { add: (stop) => { stops.push(stop); }, release: () => { while (stops.length) stops.pop()(); } };
}

async function spawnServer() {
  run("pnpm", ["--filter", "@workspace/api-server", "run", "build"], { cwd: ROOT });
  const port = await freePort();
  // No inherited settings: a DATABASE_URL of the machine would turn this into another test.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "development", SIGNALGRID_LAUNCH_PROFILE: "review-demo", PORT: String(port) };
  return { port, child: spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(ONLY_HERE)}`, "dist/index.mjs"], { cwd: path.join(ROOT, "artifacts/api-server"), env, stdio: "ignore" }) };
}

/** `own` gets the way to stop the server before the wait for it: a run broken off meanwhile leaves nothing behind. */
export async function startServer(own = () => {}, begin = spawnServer) {
  const { port, child } = await begin();
  own(() => child.kill());
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`the server ended with ${child.exitCode}`);
    const r = await fetch(`http://127.0.0.1:${port}/api/v1/context`).catch(() => null);
    if (r?.status === 401) {
      const open = await openAddresses(port);
      if (open.length === 0) return { port, stop: () => child.kill() };
      child.kill();
      throw new Error(`the server answers the network at ${open.join(", ")}`);
    }
    await sleep(200);
  }
  child.kill();
  throw new Error("the server did not answer within 20 seconds");
}

async function real(argv) {
  if (process.platform !== "darwin") throw new Error("macOS only");
  const at = argv.indexOf("--app");
  if (argv.length && (at !== 0 || argv.length !== 2)) throw new Error("usage: ios-decision-walk.sh [--app <path to EnterpriseShell.app>]");
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "signalgrid-walk-"));
  let app = argv[1];
  if (!app) {
    console.log("Building the app …");
    run("xcodegen", ["generate"], { cwd: path.join(ROOT, "native/ios") });
    run("xcodebuild", ["-project", "EnterpriseShell.xcodeproj", "-scheme", "EnterpriseShell", "-sdk", "iphonesimulator", "-destination", "generic/platform=iOS Simulator",
      "-configuration", "Debug", "-derivedDataPath", path.join(out, "build"), "build"], { cwd: path.join(ROOT, "native/ios") });
    app = path.join(out, "build/Build/Products/Debug-iphonesimulator/EnterpriseShell.app");
  }
  let relay;
  const held = holder();
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { held.release(); process.exit(130); });
  try {
    const server = await startServer(held.add);
    relay = await startRelay(server.port);
    const phone = startSimulator(app, path.basename(out));
    held.add(phone.remove);
    const result = await walk({ phone, relay, serverPort: server.port, times: REAL_TIMES, say: console.log });
    fs.writeFileSync(path.join(out, "decisions.json"), `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Decision numbers: ${path.join(out, "decisions.json")}`);
    return result.failed;
  } finally {
    await relay?.close();
    held.release();
  }
}

// ── the pretend app and server of --self-check ───────────────────────────────

export const FAST = { appear: 1500, tapAfter: 0.25, answer: 600, signIn: 400, quiet: 120, flush: 250 };

/** The three routes the walk reads, with the same answers for the same devices. */
async function pretendServer(lie) {
  let n = 0;
  const decisions = new Map();
  const sessions = new Map();
  const outcomeOf = Object.fromEntries(Object.entries(DEVICES).map(([o, d]) => [d, o]));
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const [, , , kind, id, end] = req.url.split("/");
    const decide = () => { const d = { id: `dec_${++n}`, outcome: outcomeOf[JSON.parse(raw).deviceRef] }; decisions.set(d.id, d); return d; };
    if (req.url === "/api/v1/sessions/start") {
      const d = decide();
      const s = { id: `sess_${n}`, decisionId: lie === "session has another number" ? "dec_0" : d.id, status: "active" };
      sessions.set(s.id, s);
      return send(200, { session: s, decision: { decisionId: d.id, outcome: d.outcome, reasonCodes: ["R"] } });
    }
    if (kind === "authorize") { const d = decide(); return send(200, { assist: d.outcome, decisionId: d.id, reasons: ["R"] }); }
    if (end === "end") { sessions.get(id).status = "ended"; return send(200, {}); }
    if (kind === "sessions") {
      const s = sessions.get(id);
      if (s.status === "ended") {
        if (lie === "cannot read the ended session") return send(500, {});
        if (lie === "has no ended session") return send(200, {});
        if (lie === "gives the ended session no status") return send(200, { session: { ...s, status: undefined } });
        if (lie === "says that the session expired") return send(200, { session: { ...s, status: "expired" } });
        if (lie === "answers with another session") return send(200, { session: { ...s, id: "sess_0" } });
      }
      return send(200, { session: s });
    }
    if (kind === "decisions") return decisions.has(id) ? send(200, { decision: decisions.get(id) }) : send(404, {});
    return send(200, { events: lie === "audit log is empty" ? [] : [...decisions.keys()].map((subject) => ({ type: "decision.evaluated", subject })) });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { port: server.address().port, stop: () => { server.close(); server.closeAllConnections(); } };
}

/** Behaves as the shell should, or tells one named lie. */
export function pretendPhone(lie, dir) {
  let run = 0;
  let text = [];
  return {
    lines: () => text,
    remove() {},
    async launch(args) {
      const me = ++run;
      const mine = (text = []);
      const flag = (name) => args[args.indexOf(name) + 1];
      const has = (name) => args.includes(name);
      const emit = (scope, d) => { if (me === run) mine.push(`x assist_decision scope=${scope} outcome=${d.outcome} decision=${d.id ?? "none"} reasons=${d.reasons.join("|")}`); };
      const post = async (route) => {
        const body = { identityRef: flag("-DemoBackendIdentity"), deviceRef: flag("-DemoBackendDevice"), workflowKey: "clinical-session" };
        const headers = { "content-type": "application/json", authorization: `Bearer ${flag("-DemoBackendToken")}` };
        const r = await fetch(`${flag("-DemoBackendURL")}/api/v1/${route}`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(200) });
        return r.json();
      };
      const nobody = () => (lie === "acts without an answer" ? { outcome: "allow", id: null, reasons: ["LOCAL"] } : { outcome: "deny", id: null, reasons: [lie === "does not say why" ? "OTHER" : UNANSWERED] });
      const authorize = () => post("authorize").then((a) => ({ outcome: a.assist, id: lie === "shows another number" ? "dec_x" : a.decisionId, reasons: a.reasons }), nobody);
      (async () => {
        if (lie !== "does not start") mine.push("x lock_screen_presented trigger=t");
        const s = await post("sessions/start").catch(() => null);
        if (!s) { if (lie === "lets people in") emit("session_start", { outcome: "allow", id: null, reasons: ["LOCAL"] }); return; }
        emit("session_start", { outcome: s.decision.outcome, id: s.decision.decisionId, reasons: s.decision.reasonCodes });
        if (s.decision.outcome !== "allow" && lie !== "opens after a refusal") return;
        fs.writeFileSync(path.join(dir, "audit_logs.json"), JSON.stringify(lie === "keeps the name" ? ["sessionStarted", PERSON] : lie === "writes no log" ? [] : ["sessionStarted"]));
        if (has("-DemoAutoEnd")) { if (lie !== "leaves the session open") await post(`sessions/${s.session.id}/end`); return; }
        let d = await authorize();
        emit("host_app", d);
        if (!has("-DemoTapAfter")) return;
        await sleep(Number(flag("-DemoTapAfter")) * 1000);
        if (lie !== "acts on the old answer") { d = await authorize(); emit("host_app", d); }
        if (d.outcome === "allow") emit("applied", d);
      })();
    },
    async sawLockScreen() { await sleep(20); return text.some((l) => l.includes("lock_screen_presented")); },
    async leftBehind(words) { return scan(dir, words); },
  };
}

async function selfCheck() {
  const lies = ["session has another number", "audit log is empty", "shows another number", "opens after a refusal", "does not start", "lets people in",
    "acts without an answer", "does not say why", "acts on the old answer", "leaves the session open", "cannot read the ended session", "has no ended session",
    "gives the ended session no status", "says that the session expired", "answers with another session", "keeps the name", "writes no log"];
  const one = async (lie) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signalgrid-walk-check-"));
    const server = await pretendServer(lie);
    const relay = await startRelay(server.port);
    const said = [];
    try {
      const { failed } = await walk({ phone: pretendPhone(lie, dir), relay, serverPort: server.port, times: FAST, say: (l) => said.push(l) });
      return { failed, said };
    } finally { await relay.close(); server.stop(); fs.rmSync(dir, { recursive: true }); }
  };
  // One after the other: side by side, the machine's own load is slower than the pretend app's 200 ms, and an honest app fails.
  const honest = await one(null);
  const caught = [];
  for (const lie of lies) caught.push(await one(lie));
  let bad = 0;
  const report = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  self-check: ${what}`); if (!ok) bad += 1; };
  report(honest.failed === 0, `an honest app passes all ${honest.said.length} checks`);
  if (honest.failed) console.log(honest.said.filter((l) => l.startsWith("FAIL")).join("\n"));
  lies.forEach((lie, i) => report(caught[i].failed > 0, `an app or server that "${lie}" is caught`));

  // The two parts that only the real run uses, with streams and a process that are played.
  const streams = [];
  const log = logReader(() => { const child = { stdout: new PassThrough(), kill() {} }; streams.push(child.stdout); return child; }, 3);
  streams.length = 0;
  const first = log.start(); streams[0].write("header one\n"); await first;
  const second = log.start().then(() => "listens", () => "does not listen");
  streams[0].write("a late line of the start before\n");
  report((await second) === "does not listen" && log.lines().every((l) => l === ""), "a late line of the start before counts for nothing, not even for \"it listens now\"");
  const third = log.start(); streams[2].write("header\nown line\n"); await third;
  report(log.lines().includes("own line"), "the lines of this start are read");

  const held = holder();
  let killed = 0;
  const waiting = startServer(held.add, async () => ({ port: 1, child: { get exitCode() { return killed ? 1 : null; }, kill: () => { killed += 1; } } })).then(() => "up", () => "ended");
  await sleep(50); // broken off while the server is still coming up
  held.release();
  const stopped = killed;
  report(stopped === 1 && (await waiting) === "ended", "a run broken off while the server starts stops the server");
  return bad;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const argv = process.argv.slice(2);
  try {
    const failed = await (argv[0] === "--self-check" ? selfCheck() : real(argv));
    console.log(failed ? `== ${failed} FAILED ==` : "== ALL PASSED ==");
    process.exitCode = failed ? 1 : 0;
  } catch (e) {
    console.log(`FAIL  ${e.message}`);
    process.exitCode = 1;
  }
}
