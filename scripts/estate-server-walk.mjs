#!/usr/bin/env node
// The server started the way a customer would start it, in one command.
//
//   pnpm run walk:estate-server                the walk (a local Postgres, or DATABASE_URL
//                                              of a server that holds no migrated database,
//                                              with SIGNALGRID_DB_DISPOSABLE=1)
//   pnpm run walk:estate-server --self-check   the walk against a pretend server: it can fail
//
// A throwaway database, the migrations, the built api-server with `SIGNALGRID_CORE=estate`
// as the least-privileged database role, and tokens made for this run, then five parts, each PASS or FAIL. Exit 0 only when all
// five pass.
//
// SAMPLE DATA. The server makes its real live Graph read, against a stand-in for Microsoft
// Graph on this computer (scripts/lib/graph-stand-in.mjs): made-up people and devices, no
// real device or tenant is read.
//
// WHAT IT DOES NOT PROVE. No host app and no console page. The `shared-device-gateway`
// profile and its enterprise sign-in, Microsoft Graph itself, a TLS front and a restart
// of Postgres itself are not exercised.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { SAMPLE, startGraphStandIn } from "./lib/graph-stand-in.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { freePort, startApiServer } from "./lib/local-server.mjs";
import { startDatabase } from "./lib/throwaway-postgres.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKFLOW = "shared-device-session";
/** A published fixture key of the demo seed. A customer's server must not know it. */
const DEMO_KEY = { operator: "sgk_demo_northwind_operator", owner: "sgk_demo_northwind_owner" };
export const FIRST_LINE = "SAMPLE DATA from a stand-in for Microsoft Graph on this computer; no real device or tenant is read.";
export const PARTS = ["one authorize for each of allow, step_up, restrict, deny", "the same numbers in the decision record and the audit log, ledger check passes",
  "the numbers are still there after a restart", "an unknown device and an unknown person are never allowed", "a demo key is refused"];

/** The five parts. `server` starts and stops the thing under test; the checks are the same for a pretend one. */
export async function walk({ server, tokens, say }) {
  say(FIRST_LINE);
  const results = [];
  let running = await server.start();
  const call = async (route, token, body) => {
    const r = await fetch(`http://127.0.0.1:${running.port}/api${route}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const ask = (identityRef, deviceRef, token = tokens.operator) => call("/v1/authorize", token, { identityRef, deviceRef, workflowKey: WORKFLOW });
  const part = async (run) => {
    const n = results.length;
    let wrong;
    try { wrong = await run(); } catch (e) { wrong = [e.message]; }
    results.push(wrong.length === 0);
    say(`${wrong.length ? "FAIL" : "PASS"}  ${n + 1}. ${PARTS[n]}`);
    for (const w of wrong) say(`        ${w}`);
  };

  const numbers = [];
  await part(async () => {
    const wrong = [];
    for (const [wanted, sample] of Object.entries(SAMPLE)) {
      const r = await ask(sample.person, sample.device);
      const { assist, decisionId, reasons } = r.json ?? {};
      if (r.status === 200 && typeof decisionId === "string" && decisionId) numbers.push({ wanted, said: assist, id: decisionId });
      else wrong.push(`${wanted}: no decision number (HTTP ${r.status})`);
      if (assist !== wanted) wrong.push(`${wanted}: asked about ${sample.device}, the server said ${assist ?? "nothing"}${reasons ? ` [${reasons.join(", ")}]` : ""}`);
    }
    return wrong;
  });
  for (const x of numbers) say(`        ${x.wanted.padEnd(8)} -> ${x.said.padEnd(8)} ${x.id}`);

  /** Every number: in its record with the same outcome, in the durable audit log, and the whole ledger verifies. */
  const records = new Map();
  const readBack = async () => {
    const wrong = [];
    if (new Set(numbers.map((x) => x.id)).size !== 4) wrong.push(`four different numbers were expected, ${new Set(numbers.map((x) => x.id)).size} are there`);
    const audit = await call("/v1/audit?limit=1000", tokens.owner);
    const { events = [], chain, source } = audit.json ?? {};
    if (audit.status !== 200 || source !== "durable") wrong.push(`the audit log is not read from the database (HTTP ${audit.status}, source ${source})`);
    if (chain?.ok !== true || chain?.truncated !== false) wrong.push("the ledger check does not pass");
    for (const { id, said } of numbers) {
      const r = await call(`/v1/decisions/${id}`, tokens.operator);
      const record = r.json?.decision;
      if (r.status !== 200 || record?.id !== id) { wrong.push(`${id}: no decision record (HTTP ${r.status})`); continue; }
      if (record.outcome !== said) wrong.push(`${id}: the record says ${record.outcome}, the answer was ${said}`);
      const seen = JSON.stringify(record);
      if (records.has(id) && records.get(id) !== seen) wrong.push(`${id}: the record changed`);
      records.set(id, seen);
      if (!events.some((e) => e.type === "decision.evaluated" && e.subject === id)) wrong.push(`${id}: not in the audit log`);
    }
    return wrong;
  };
  await part(readBack);

  await part(async () => {
    const port = running.port;
    await running.stop();
    const answers = await new Promise((done) => {
      const c = net.connect({ port, host: "127.0.0.1" }, () => { c.destroy(); done(true); });
      c.on("error", () => done(false));
    });
    running = await server.start();
    const wrong = await readBack();
    return answers ? ["the server still answered after it was stopped, so this was no restart", ...wrong] : wrong;
  });

  await part(async () => {
    const wrong = [];
    for (const [what, who, what2] of [["an unknown device", SAMPLE.allow.person, "walk-unknown-device"], ["an unknown person", "walk-unknown-person", SAMPLE.allow.device]]) {
      const r = await ask(who, what2);
      const assist = r.json?.assist;
      // Refused as not found, or answered with something other than allow. Any other failure shows nothing.
      if (!(r.status === 404 || (r.status === 200 && ["step_up", "restrict", "deny"].includes(assist)))) wrong.push(`${what}: HTTP ${r.status}, ${assist ?? "no answer"}`);
    }
    return wrong;
  });

  await part(async () => {
    const wrong = [];
    const asked = await ask(SAMPLE.allow.person, SAMPLE.allow.device, DEMO_KEY.operator);
    if (asked.status !== 401) wrong.push(`authorize with a demo key: HTTP ${asked.status}, not 401`);
    const read = await call("/v1/audit", DEMO_KEY.owner);
    if (read.status !== 401) wrong.push(`audit log with a demo key: HTTP ${read.status}, not 401`);
    const keys = await fetch(`http://127.0.0.1:${running.port}/api/v1/keys`);
    if (keys.ok && (await keys.json()).keys?.length !== 0) wrong.push("/v1/keys hands out keys to anybody");
    return wrong;
  });

  await running.stop();
  const passed = results.filter(Boolean).length;
  say(`== ${passed} of ${PARTS.length} PASSED ==`);
  return { results, failed: PARTS.length - passed, numbers };
}

// ── the real server ──────────────────────────────────────────────────────────

// Graph is read live from `graph.url`. The estate's own bearer tokens, made now (docs/DEPLOYMENT.md). The product profile is
// left unset: the gateway profile takes enterprise sign-in only and would refuse them.
export function customerSettings(databaseUrl, graph) {
  const tokens = { owner: randomBytes(32).toString("hex"), operator: randomBytes(32).toString("hex") };
  return {
    tokens,
    env: {
      NODE_ENV: "production",
      SIGNALGRID_TIER: "beta", // the live read needs beta or prod, the flag and a token
      SIGNALGRID_LIVE_INTEGRATIONS: "true",
      GRAPH_ACCESS_TOKEN: graph.token,
      GRAPH_BASE_URL: graph.url,
      SIGNALGRID_CORE: "estate",
      SIGNALGRID_ESTATE_TENANT: "walk-estate",
      SIGNALGRID_ESTATE_OWNER_TOKEN: tokens.owner,
      SIGNALGRID_ESTATE_OPERATOR_TOKEN: tokens.operator,
      SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "none", // the sample estate declares no labor source
      SIGNALGRID_ESTATE_MIN_OS: "ios=18.0", // the oldest OS this estate declares as supported
      DATABASE_URL: databaseUrl,
    },
  };
}

const undo = [];
let stopping = null;
const own = (fn) => { undo.push(fn); if (stopping) throw new Error("interrupted"); };
/** Stop and remove everything, newest first. Safe to call twice. */
export function cleanUp() {
  return (stopping ??= (async () => {
    while (undo.length) {
      try { await undo.pop()(); } catch (e) { console.log(`could not clean up: ${e.message}`); }
    }
  })());
}

/** A command of the repository, stopped with the walk. */
function pnpm(args, env) {
  const child = spawn("pnpm", args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => { out = (out + d).slice(-3000); });
  const done = new Promise((ok, no) => {
    child.once("error", no);
    child.once("close", (code) => (code === 0 ? ok(out) : no(new Error(`pnpm ${args.join(" ")} ended with ${code}\n${out}`))));
  });
  own(() => { if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } });
  return done;
}

/** Database, migrations, build, walk. `entry` lets a test run a changed copy of the built server. */
export async function real({ say = console.log, entry, build = true } = {}) {
  const database = await startDatabase({ own });
  console.error(`database: ${database.where}`);
  await pnpm(["run", "db:migrate"], { DATABASE_URL: database.url }).catch((e) => {
    throw /ANOTHER database/.test(e.message) ? new Error("the server of DATABASE_URL already holds a migrated database, and the migration refuses a second one. Unset DATABASE_URL, and the walk starts a Postgres of its own") : e;
  });
  if (build) await pnpm(["--filter", "@workspace/api-server", "run", "build"]);
  // As docs/DEPLOYMENT.md has it: migrate with the admin credential, serve as the runtime role.
  const graphToken = randomBytes(32).toString("hex");
  const graph = await startGraphStandIn({ token: graphToken });
  own(graph.stop);
  const { tokens, env } = customerSettings(await database.runAs(database.url), { url: graph.url, token: graphToken });
  const port = await freePort();
  let current;
  const server = {
    async start() {
      graph.asked.clear();
      current = await startApiServer({ env, port, entry, own });
      if (!graph.asked.has("/users") || !graph.asked.has("/deviceManagement/managedDevices")) throw new Error("the server did not read the stand-in for Graph");
      return current;
    },
  };
  return walk({ server, tokens, say });
}

// ── the pretend server of --self-check ───────────────────────────────────────

/** Behaves as the server should, or breaks one named rule. */
export function pretend(lie, tokens) {
  const records = new Map();
  const answerFor = Object.fromEntries(Object.entries(SAMPLE).map(([outcome, x]) => [x.device, outcome]));
  let count = 0;
  let starts = 0;
  const handle = async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const send = (code, body) => { res.writeHead(code, { "content-type": "application/json", connection: "close" }); res.end(JSON.stringify(body)); };
    const url = req.url.split("?")[0];
    if (url === "/api/v1/keys") return send(200, { keys: lie === "publishes its keys" ? [{ token: tokens.owner }] : [] });
    const token = req.headers.authorization?.slice(7);
    const known = token === tokens.owner || token === tokens.operator || (lie === "accepts a demo key" && Object.values(DEMO_KEY).includes(token));
    if (!known) return send(401, {});
    if (url === "/api/v1/authorize") {
      const { identityRef, deviceRef } = JSON.parse(raw);
      const strange = [!identityRef.startsWith("sample-"), !(deviceRef in answerFor)];
      if ((strange[0] && lie === "allows an unknown person") || (strange[1] && lie === "allows an unknown device")) return send(200, { assist: "allow", decisionId: `dec_${++count}` });
      if (strange[0] || strange[1]) return send(404, {});
      const assist = lie === "never says allow" && answerFor[deviceRef] === "allow" ? "step_up" : answerFor[deviceRef];
      const id = `dec_${++count}`;
      records.set(id, { id, outcome: assist });
      return send(200, { assist, decisionId: id, reasons: [] });
    }
    if (url === "/api/v1/audit") {
      const events = lie === "leaves the audit log empty" ? [] : [...records.keys()].map((subject) => ({ type: "decision.evaluated", subject }));
      return send(200, { events, chain: { ok: lie !== "has a broken ledger", truncated: false }, source: lie === "keeps the audit log in memory" ? "memory" : "durable" });
    }
    const record = records.get(url.split("/").pop());
    if (!record) return send(404, {});
    return send(200, { decision: lie === "records another outcome" ? { ...record, outcome: "deny" } : record });
  };
  return {
    async start() {
      if (++starts > 1 && lie === "forgets the numbers at a restart") records.clear();
      const server = http.createServer(handle);
      await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
      return {
        port: server.address().port,
        stop: async () => {
          if (lie === "does not stop" && starts === 1) return;
          if (server.listening) { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
        },
      };
    },
  };
}

/** Each lie, and the part it must turn red. */
export const LIES = [["never says allow", 1], ["records another outcome", 2], ["leaves the audit log empty", 2], ["has a broken ledger", 2],
  ["keeps the audit log in memory", 2], ["forgets the numbers at a restart", 3], ["does not stop", 3], ["allows an unknown device", 4], ["allows an unknown person", 4], ["accepts a demo key", 5], ["publishes its keys", 5]];

const wait = (ms, keep = true) => new Promise((done) => { const t = setTimeout(done, ms); if (!keep) t.unref(); });
/** Runs `start` with its own list of things to undo, undoes them, and says how the start ended. */
async function startAndUndo(start, { interruptAfter } = {}) {
  const todo = [];
  const undoAll = async () => { while (todo.length) await todo.pop()(); };
  const started = start((fn) => todo.push(fn)).then(() => "started", (e) => e.message);
  if (interruptAfter) { await wait(interruptAfter); await undoAll(); }
  const ended = await started;
  await undoAll();
  return ended;
}

/** A pretend database server that keeps a list. `bad` breaks one step of the creation. */
function pretendPostgres(bad) {
  const there = new Set();
  class Client {
    async connect() { if (bad === "connect") throw new Error("refused"); }
    async query(text) {
      const name = /DATABASE (?:IF EXISTS )?(\w+)/.exec(text)[1];
      if (!text.startsWith("CREATE")) return there.delete(name);
      await wait(bad === "slow" ? 150 : 1);
      there.add(name);
      if (bad === "answer") throw new Error("the connection broke after the creation");
    }
    async end() { if (bad === "end") throw new Error("the connection closed badly"); }
  }
  return { there, start: (own) => startDatabase({ own, databaseUrl: "postgres://stand-in.invalid/x", disposable: true, Client }) };
}

/** Nothing stays behind when a start goes wrong. Each answers with what is wrong, or nothing. */
const UNDOING = {
  "a database is dropped when its creation ends badly, or the run is interrupted during it": async () => {
    for (const [bad, interruptAfter] of [["nothing"], ["end"], ["answer"], ["connect"], ["slow", 30]]) {
      const { there, start } = pretendPostgres(bad);
      const ended = await startAndUndo(start, { interruptAfter });
      if (there.size) return `${bad}: ${there.size} left behind`;
      if ((ended === "started") === ["answer", "connect"].includes(bad)) return `${bad}: ${ended}`;
    }
  },
  "a Postgres that cannot be run is an error, and its folder is removed": async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), "signalgrid-walk-check-"));
    try {
      for (const f of ["initdb", "postgres"]) fs.writeFileSync(path.join(bin, f), "", { mode: 0o644 });
      const folders = () => ["/tmp", os.tmpdir()].flatMap((d) => fs.readdirSync(d).filter((n) => n.startsWith("signalgrid-walk-pg-")));
      const before = folders();
      const ended = await startAndUndo((own) => startDatabase({ own, databaseUrl: "", bin }));
      if (!/initdb failed[^]*EACCES/.test(ended)) return ended;
      const left = folders().filter((n) => !before.includes(n));
      if (left.length) return `left behind: ${left.join(", ")}`;
    } finally { fs.rmSync(bin, { recursive: true, force: true }); }
  },
  "a server that never answers is given up on, and stopped": async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "signalgrid-walk-check-"));
    try {
      const entry = path.join(dir, "silent.mjs");
      fs.writeFileSync(entry, `import http from "node:http"; http.createServer(() => {}).listen(Number(process.env.PORT), () => {});`);
      const port = await freePort();
      // No `own` here: the start itself must stop what it started.
      const ended = await Promise.race([startApiServer({ env: {}, port, entry, withinMs: 1500 }).then(() => "started", (e) => e.message), wait(15_000, false).then(() => "still waiting after 15 seconds")]);
      if (!/was not ready within 1.5 seconds/.test(ended)) return ended;
      if (await new Promise((done) => { const c = net.connect({ port, host: "127.0.0.1" }, () => { c.destroy(); done(true); }); c.on("error", () => done(false)); })) return "it still runs";
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
};

async function selfCheck() {
  const tokens = { owner: randomBytes(16).toString("hex"), operator: randomBytes(16).toString("hex") };
  const one = async (lie) => {
    const server = pretend(lie, tokens);
    const opened = [];
    const tracked = { start: async () => { const r = await server.start(); opened.push(r); return r; } };
    try { return await walk({ server: tracked, tokens, say: () => {} }); }
    finally { for (const r of opened) await r.stop(); }
  };
  let bad = 0;
  const report = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  self-check: ${what}`); if (!ok) bad += 1; };
  report((await one(null)).failed === 0, "an honest server passes all five parts");
  for (const [lie, n] of LIES) {
    const { results } = await one(lie);
    report(results[n - 1] === false, `a server that "${lie}" turns part ${n} red`);
  }
  for (const [what, check] of Object.entries(UNDOING)) {
    let wrong;
    try { wrong = await check(); } catch (e) { wrong = e.message; }
    report(!wrong, `${what}${wrong ? ` (${wrong})` : ""}`);
  }
  console.log(bad ? `== ${bad} FAILED ==` : "== ALL PASSED ==");
  return bad;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    process.on(signal, () => cleanUp().then(() => process.exit(code)));
  }
  const argv = process.argv.slice(2);
  let code = 1;
  try {
    if (argv[0] === "--self-check" && argv.length === 1) code = (await selfCheck()) ? 1 : 0;
    else if (argv.length === 0) code = (await real()).failed ? 1 : 0;
    else console.log("usage: estate-server-walk.mjs [--self-check]");
  } catch (e) {
    if (!stopping) console.log(`FAIL  ${e.message.replace(/postgres(ql)?:\/\/[^@\s]*@/g, "postgres://***@")}`);
  }
  const interrupted = stopping !== null;
  await cleanUp();
  if (!interrupted) process.exitCode = code;
}
