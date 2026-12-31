#!/usr/bin/env node
// server-ready.mjs: one command that says whether a new pilot server is ready for the ward.
//
//   node scripts/pilot/server-ready.mjs http://localhost:8080   # exit 0 READY, 1 NOT READY, 64 usage
//   node scripts/pilot/server-ready.mjs --self-test
//
// Read only: three GET requests, no sign-in, no packages. It never prints an address, a key or a body that
// came back, only the status code and its own words. Each check accepts ONE answer, the one that
// artifacts/api-server gives when all is well; anything else, known or not, is not good:
//   /api/healthz   200 {"status":"ok"}
//   /api/readyz    200 {"status":"ready"}
//   /api/v1/keys   404 {"error":"not_found"}, because the route exists only in the demo setting
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../lib/is-main.mjs";

const TIMEOUT_MS = 5000;

const CHECKS = [
  {
    path: "/api/healthz",
    good: { status: 200, field: "status", value: "ok" },
    pass: "The server is up.",
    fail: "The server is not up, or something else answers at this address.",
  },
  {
    path: "/api/readyz",
    good: { status: 200, field: "status", value: "ready" },
    pass: "It is ready to take work.",
    fail: "It is not ready to take work.",
    known: { 503: "It says itself that it is not ready to take work: check the sign-in settings and the database." },
  },
  {
    path: "/api/v1/keys",
    good: { status: 404, field: "error", value: "not_found" },
    pass: "It gives no sample keys to strangers.",
    fail: "It is not certain that it keeps sample keys from strangers.",
    known: { 200: "It GIVES sample keys to strangers: this is the demo setting. A pilot server must never run it." },
  },
];

/** The server's origin, or null when the text is not a plain http(s) address. */
function parseOrigin(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const plain = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  return plain && (url.protocol === "http:" || url.protocol === "https:") ? url.origin : null;
}

/** One GET. Returns { ok, says, why }, which hold only our own words and the status code. */
async function runCheck(origin, check) {
  const { good, known } = check;
  const no = (why, says = check.fail) => ({ ok: false, says, why });
  const limit = AbortSignal.timeout(TIMEOUT_MS);
  let status;
  let raw;
  try {
    // The time limit covers the body too: a server that starts an answer and never ends it is not up.
    const res = await fetch(origin + check.path, { redirect: "manual", signal: limit });
    status = res.status;
    raw = await res.text();
  } catch {
    // Asked of the limit itself, not of the error: the name of the error is not the same everywhere.
    return no(limit.aborted ? `no full answer in ${TIMEOUT_MS / 1000} seconds` : "no answer, or no trusted certificate");
  }
  if (status !== good.status) {
    const redirect = status >= 300 && status < 400 ? "; it sends us to another address, which we do not follow" : "";
    return no(`code ${status}, expected ${good.status}${redirect}`, known?.[status]);
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return no(`code ${status}, but the answer is not JSON`);
  }
  if (body?.[good.field] !== good.value) return no(`code ${status}, but the answer is not the expected one`);
  return { ok: true, says: check.pass, why: `code ${status}` };
}

async function main(argv) {
  const origin = argv.length === 1 ? parseOrigin(argv[0]) : null;
  if (origin === null) {
    console.error("usage: node scripts/pilot/server-ready.mjs http://<server>[:port]   (no path, no name or password)");
    return 64;
  }
  const results = await Promise.all(CHECKS.map((check) => runCheck(origin, check)));
  for (const r of results) console.log(`${r.ok ? "good    " : "NOT GOOD"}  ${r.says} (${r.why})`);
  console.log("Not checked here: that records are kept in a database, that a backup works, that a real person can sign in, and that it decides on your own data and not on sample data.");
  const ready = results.every((r) => r.ok);
  console.log(ready ? "READY" : "NOT READY");
  return ready ? 0 : 1;
}

// ── self-test ────────────────────────────────────────────────────────────────
// Every case runs this file as its own process against a stand-in server, so the exit code and the whole
// output are what a person gets. The cases run side by side; the slowest is the 5 second time limit.
const MARK = "body-text-that-must-never-be-printed";
const json = (status, body) => (res) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ ...body, note: MARK }));
};
const text = (status, body) => (res) => {
  res.writeHead(status, { "content-type": "text/html" });
  res.end(body);
};
const GOOD = {
  "/api/healthz": json(200, { status: "ok" }),
  "/api/readyz": json(200, { status: "ready" }),
  "/api/v1/keys": json(404, { error: "not_found" }),
};
const redirectToGood = (res, req) => {
  res.writeHead(302, { location: `/moved${req.url}` });
  res.end();
};
const never = () => {};
const halfThenNever = (res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.write('{"status":');
};

// Loaded before the command in one case: every failed request or body then fails as "AbortError".
const RENAME_ERRORS = `data:text/javascript,${encodeURIComponent(`
  const realFetch = globalThis.fetch;
  const rename = () => { throw new DOMException("aborted", "AbortError"); };
  globalThis.fetch = async (...args) => {
    const res = await realFetch(...args).catch(rename);
    const text = res.text.bind(res);
    res.text = () => text().catch(rename);
    return res;
  };
`)}`;

// `bad` names the paths that must be reported NOT GOOD; every other one must be good.
const CASES = [
  { name: "all good", answers: {}, bad: [] },
  { name: "nothing listens", down: true, bad: Object.keys(GOOD), says: /no answer/ },
  { name: "up but answers 500", answers: { "/api/healthz": json(500, { status: "ok" }) }, bad: ["/api/healthz"], says: /code 500/ },
  { name: "503 on ready", answers: { "/api/readyz": json(503, { error: "not_ready" }) }, bad: ["/api/readyz"], says: /code 503/ },
  { name: "200 on ready, but the body does not say ready", answers: { "/api/readyz": json(200, { status: "starting" }) }, bad: ["/api/readyz"] },
  { name: "sample keys given", answers: { "/api/v1/keys": json(200, { keys: [{ token: MARK }] }) }, bad: ["/api/v1/keys"], says: /GIVES sample keys/ },
  { name: "keys answers 500", answers: { "/api/v1/keys": json(500, { error: "not_found" }) }, bad: ["/api/v1/keys"] },
  { name: "keys answers a 404 page of something else", answers: { "/api/v1/keys": text(404, MARK) }, bad: ["/api/v1/keys"] },
  { name: "garbage body", answers: { "/api/healthz": text(200, `<html>${MARK}`) }, bad: ["/api/healthz"], says: /not JSON/ },
  { name: "JSON null body", answers: { "/api/readyz": text(200, "null") }, bad: ["/api/readyz"] },
  { name: "never answers", answers: { "/api/readyz": never }, bad: ["/api/readyz"], says: /no full answer in 5 seconds/ },
  { name: "starts a body and never ends it", answers: { "/api/healthz": halfThenNever }, bad: ["/api/healthz"], says: /no full answer in 5 seconds/ },
  { name: "the time limit arrives under another error name", answers: { "/api/healthz": halfThenNever }, bad: ["/api/healthz"], says: /no full answer in 5 seconds/, preload: RENAME_ERRORS },
  { name: "a redirect to a good answer", answers: { "/api/healthz": redirectToGood }, bad: ["/api/healthz"], says: /sends us to another address/ },
];

function runSelf(args, preload) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...(preload ? ["--import", preload] : []), fileURLToPath(import.meta.url), ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => done({ code, out }));
  });
}

async function runCase(c) {
  const seen = [];
  const moved = Object.entries(GOOD).map(([path, answer]) => [`/moved${path}`, answer]);
  const routes = [...Object.entries({ ...GOOD, ...c.answers }), ...moved];
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    // Compared with a fixed list, so that the address of a request never picks a function by its name.
    const route = routes.find(([path]) => path === req.url);
    (route ? route[1] : text(404, MARK))(res, req);
  });
  await new Promise((up) => server.listen(0, "127.0.0.1", up));
  const { port } = server.address();
  if (c.down) await new Promise((closed) => server.close(closed));
  const started = Date.now();
  const { code, out } = await runSelf([`http://127.0.0.1:${port}`], c.preload);
  const seconds = (Date.now() - started) / 1000;
  if (!c.down) {
    server.closeAllConnections();
    server.close();
  }

  const problems = [];
  if (seconds > 15) problems.push(`took ${seconds} seconds; the time limit is 5`);
  const lines = out.trimEnd().split("\n");
  const wantReady = c.bad.length === 0;
  if (code !== (wantReady ? 0 : 1)) problems.push(`exit code ${code}`);
  if (lines.at(-1) !== (wantReady ? "READY" : "NOT READY")) problems.push(`last line "${lines.at(-1)}"`);
  Object.keys(GOOD).forEach((path, i) => {
    const want = c.bad.includes(path) ? "NOT GOOD  " : "good      ";
    if (!lines[i]?.startsWith(want)) problems.push(`${path}: "${lines[i]}"`);
  });
  if (c.says && !c.says.test(out)) problems.push(`does not say ${c.says}`);
  if (out.includes(MARK)) problems.push("prints a body that came back");
  const asked = Object.keys(GOOD).map((p) => `GET ${p}`).sort().join();
  if (!c.down && [...seen].sort().join() !== asked) problems.push(`asked ${seen.join()}`);
  return problems.map((p) => `${c.name}: ${p}`);
}

async function runUsageCases() {
  const bad = [[], ["localhost:8080"], ["ftp://127.0.0.1"], ["http://a@127.0.0.1"], ["http://:b@127.0.0.1"], ["http://127.0.0.1/api"], ["http://127.0.0.1", "x"]];
  const runs = await Promise.all(bad.map((args) => runSelf(args)));
  return runs.flatMap((r, i) => (r.code === 64 && r.out.startsWith("usage:") ? [] : [`usage ${JSON.stringify(bad[i])}: exit code ${r.code}`]));
}

async function selfTest() {
  const problems = (await Promise.all([...CASES.map(runCase), runUsageCases()])).flat();
  for (const p of problems) console.error(`self-test FAILED: ${p}`);
  if (problems.length === 0) console.log(`server-ready self-test: ${CASES.length} answers and the usage cases pass`);
  return problems.length === 0 ? 0 : 1;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  const args = process.argv.slice(2);
  process.exitCode = args.length === 1 && args[0] === "--self-test" ? await selfTest() : await main(args);
}
