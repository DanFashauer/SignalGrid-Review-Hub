/**
 * iphone-way.sh with real sockets: https with the test authority works; no trust,
 * plain http and a wrong name are refused; the one test phone signs in and its work
 * is decided by our server; nothing listens on all addresses; and after Ctrl-C, TERM
 * or the time limit nothing listens and the folder is gone.
 *
 *   node scripts/mac/iphone-way-proof.mjs      (builds the api-server first)
 *
 * Needs a local network (non-loopback) IPv4 address. No iPhone and no iOS here.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { X509Certificate, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { createSecureContext } from "node:tls";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const script = join(here, "iphone-way.sh");
const NAME = "sg-test.local";
const ADDRESS = Object.values(os.networkInterfaces())
  .flat()
  .find((i) => i.family === "IPv4" && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|192\.0\.2\.)/.test(i.address))?.address;
assert.ok(ADDRESS, "this test needs a local network IPv4 address");

const build = spawnSync("pnpm", ["--filter", "@workspace/api-server", "run", "build"], { cwd: repo, encoding: "utf8", timeout: 300_000 });
assert.equal(build.status, 0, `the api-server did not build:\n${build.stdout}${build.stderr}`);

const tmp = mkdtempSync(join(os.tmpdir(), "iphone-way-test-"));
let passed = 0;
const ok = (what) => (passed++, console.log(`ok - ${what}`));

const freePort = () =>
  new Promise((done) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

// Starting the app: xcrun is played here, and says what it was given.
const bin = mkdtempSync(join(os.tmpdir(), "iphone-way-xcrun-"));
writeFileSync(join(bin, "xcrun"), '#!/bin/sh\nprintf "%s\\n" "$@"; env | grep ^DEVICECTL_CHILD_ | sort\n', { mode: 0o700 });
const launchWith = (more, dir, ...args) => spawnSync("bash", [join(dir, "start-app.sh"), ...args], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, ...more } });
const launch = (...args) => launchWith({}, ...args);
const given = (dir, name) => new RegExp(`^DEVICECTL_CHILD_${name}=(.+)$`, "m").exec(launch(dir, "My iPhone").stdout)?.[1];

const env = (extra) => ({ ...process.env, TMPDIR: tmp, SG_PHONE_ADDRESS: ADDRESS, SG_PHONE_NAME: NAME, ...extra });
const running = new Set();

/** A run that does not end is a failure, not a hang. */
const within = (exit) =>
  Promise.race([exit, new Promise((_, reject) => setTimeout(() => reject(new Error("did not stop")), 30_000).unref())]);

async function start(extra = {}) {
  const port = await freePort();
  const child = spawn("bash", [script], { env: env({ SG_PHONE_PORT: String(port), ...extra }), detached: true });
  running.add(child);
  let out = "";
  const exit = new Promise((done) => child.on("close", (code) => (running.delete(child), done(code))));
  await new Promise((done, reject) => {
    const take = (d) => ((out += d), out.includes("press Ctrl-C") && done());
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    exit.then((code) => reject(new Error(`ended early (${code}): ${out}`)));
    setTimeout(() => reject(new Error(`not ready: ${out}`)), 30_000).unref();
  });
  const profile = /profile for the iPhone: (.+)/.exec(out)[1];
  const dir = dirname(profile);
  // Every question below is asked with what the start file gives the app, nothing else.
  const trust = createSecureContext({ ca: readFileSync(join(dir, "ca.pem")) });
  return { child, exit: within(exit), port, trust, device: given(dir, "DEVICE_REF"), token: given(dir, "BACKEND_BEARER_TOKEN"), apiPort: () => Number(/server on 127\.0\.0\.1:(\d+)/.exec(out)?.[1]), dir, profile, out: () => out };
}

/** What the app sends: a question as JSON, with this run's token and its own device number. */
const ask = (run, path, body, { device, token = run.token, from } = {}) =>
  new Promise((done, reject) => {
    const req = https.request({
      host: ADDRESS, port: run.port, secureContext: run.trust, servername: NAME, agent: false, timeout: 30_000, localAddress: from,
      path: `/api/v1/${path}`, method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(device ? { "x-device-id": device } : {}) },
    }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (d) => (text += d)).on("end", () => done({ status: res.statusCode, json: text ? JSON.parse(text) : null }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout"))).on("error", reject).end(body && JSON.stringify(body));
  });
const PERSON = "badge:MANUAL-OVERRIDE";
const WORK = "clinical-session";
const question = (deviceRef, identityRef = PERSON) => ({ identityRef, deviceRef, workflowKey: WORK });

const get = (lib, options) =>
  new Promise((done) => {
    const req = lib.get({ host: ADDRESS, agent: false, timeout: 3000, ...options }, (res) => {
      res.resume();
      done({ status: res.statusCode });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (e) => done({ error: e.code ?? e.message }));
  });

const connects = (host, port) =>
  new Promise((done) => {
    const s = net.connect({ host, port, timeout: 1000 });
    const end = (v) => (s.destroy(), done(v));
    s.on("connect", () => end(true)).on("error", () => end(false)).on("timeout", () => end(false));
  });

/** Linux only: the addresses a port is listening on, from the kernel's own table. */
const listeners = (port) =>
  ["/proc/net/tcp", "/proc/net/tcp6"].filter(existsSync).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((c) => c[3] === "0A" && parseInt(c[1].split(":")[1], 16) === port)
      .map((c) => c[1].split(":")[0]),
  );
const hex = (ip) => Buffer.from(ip.split(".").map(Number).reverse()).toString("hex").toUpperCase();

async function gone(run, how) {
  assert.equal(await connects(ADDRESS, run.port), false, `${how}: front still listening`);
  if (run.apiPort()) assert.equal(await connects("127.0.0.1", run.apiPort()), false, `${how}: server still listening`);
  assert.equal(existsSync(run.dir), false, `${how}: folder still there`);
  assert.deepEqual(readdirSync(tmp), [], `${how}: something left in TMPDIR`);
}

try {
  const run = await start();
  const ca = readFileSync(join(run.dir, "ca.pem"));
  const token = readFileSync(join(run.dir, "token"), "utf8").trim();
  const trusted = { port: run.port, ca, servername: NAME, path: "/api/healthz" };
  const bearer = (t) => ({ headers: { authorization: `Bearer ${t}` } });

  assert.deepEqual(await get(https, trusted), { status: 200 });
  assert.deepEqual(await get(https, { ...trusted, servername: undefined }), { status: 200 });
  ok("https with the authority works, by name and by address");

  const phone = randomUUID().toUpperCase(); // as iOS writes it
  const api = { ...trusted, path: "/api/v1/decisions" };
  assert.deepEqual(await get(https, api), { status: 401 });
  assert.deepEqual(await get(https, { ...api, ...bearer("sgk_demo_northwind_operator") }), { status: 401 });
  assert.equal((await ask(run, "sessions/start", question(run.device), { device: phone, token: "x" })).status, 401);
  assert.equal((await ask(run, "sessions/start", question(run.device))).status, 409);
  assert.equal((await ask(run, "sessions/start", question(run.device), { device: "a" })).status, 409);
  ok("only this run's token is accepted, and only from an app that names itself");

  const command = ["devicectl", "device", "process", "launch", "--terminate-existing", "--device", "My iPhone", "com.enterprise.shell"];
  const settings = [`DEVICECTL_CHILD_BACKEND_BASE_URL=https://${NAME}:${run.port}`, `DEVICECTL_CHILD_BACKEND_BEARER_TOKEN=${token}`, `DEVICECTL_CHILD_DEVICE_REF=${readFileSync(join(run.dir, "device"), "utf8")}`, "DEVICECTL_CHILD_EXPECTED_ZONE=none"];
  assert.deepEqual(launch(run.dir, "My iPhone").stdout.trim().split("\n"), [...command, ...settings]);
  assert.deepEqual(launch(run.dir, "My iPhone", "--no-token").stdout.trim().split("\n"), [...command, settings[0], settings[2], settings[3]]);
  assert.deepEqual(launchWith({ SHELL_BUNDLE_ID: "com.example.own" }, run.dir, "My iPhone").stdout.trim().split("\n"), [...command.slice(0, -1), "com.example.own", ...settings]);
  assert.equal(launch(run.dir).status, 1);
  assert.ok(!readFileSync(join(run.dir, "start-app.sh"), "utf8").includes(token), "the token is written into the start file");
  ok("the app is started with the address, the device name and the zone rule; the token comes from its file");

  const [first, again] = await Promise.all([1, 2].map(() => ask(run, "sessions/start", question(run.device), { device: phone })));
  for (const r of [first, again]) assert.deepEqual([r.status, r.json.decision?.outcome, r.json.session?.identityRef], [200, "allow", PERSON]);
  const work = await ask(run, "authorize", question(run.device)); // the app sends no number of its own here
  assert.deepEqual([work.status, work.json.assist, work.json.basis], [200, "allow", "live"]);
  assert.match(run.device, /^sample-phone-[0-9a-f]{8}$/);
  assert.match(run.out(), /SAMPLE DATA: .*stand-in/);
  const record = await ask(run, `decisions/${work.json.decisionId}`);
  assert.deepEqual([record.status, record.json.decision.outcome], [200, "allow"]);
  ok("the phone signs in, its work gets allow, and the server has that decision under the same number");

  const other = randomUUID().toUpperCase();
  assert.equal((await ask(run, "sessions/start", question(run.device), { device: other })).status, 403);
  // Another device in the network that holds the token: every kind of question, also without a number.
  const elsewhere = { from: "127.0.0.1" };
  for (const named of [{}, { device: other }, { device: phone }]) {
    for (const [path, body] of [["sessions/start", question(run.device)], ["authorize", question(run.device)], [`decisions/${work.json.decisionId}`], ["decisions"]]) {
      assert.equal((await ask(run, path, body, { ...named, ...elsewhere })).status, 403, `${path} from another address`);
    }
  }
  assert.equal((await ask(run, "authorize", question(run.device))).status, 200, "the phone of this run was shut out");
  for (const unknown of [other, phone]) assert.equal((await ask(run, "authorize", question(unknown))).status, 404);
  assert.equal((await ask(run, "authorize", question(run.device, "badge:12345678"))).status, 404);
  ok("a second phone, an unknown device and an unknown person get nothing");

  assert.match((await get(https, { ...trusted, ca: undefined })).error ?? "", /UNABLE_TO_VERIFY|SELF_SIGNED|UNABLE_TO_GET_ISSUER/);
  ok("without the authority it is refused");

  assert.equal((await get(https, { ...trusted, servername: "other.local" })).error, "ERR_TLS_CERT_ALTNAME_INVALID");
  ok("a wrong name is refused");

  const plain = await get(http, { port: run.port, path: "/api/healthz" });
  assert.ok(plain.error, `plain http was answered: ${JSON.stringify(plain)}`);
  ok("plain http is refused");

  assert.equal(await connects("127.0.0.1", run.port), false, "front answers on loopback too");
  assert.equal(await connects(ADDRESS, run.apiPort()), false, "server answers on the network");
  if (existsSync("/proc/net/tcp")) {
    assert.deepEqual(listeners(run.port), [hex(ADDRESS)]);
    assert.deepEqual(listeners(run.apiPort()), [hex("127.0.0.1")]);
  }
  ok("front on the one address, server on loopback, nothing on all addresses");

  const leaf = new X509Certificate(readFileSync(join(run.dir, "server.pem")));
  const root = new X509Certificate(ca);
  const days = (c) => (Date.parse(c.validTo) - Date.parse(c.validFrom)) / 86_400_000;
  assert.ok(leaf.verify(root.publicKey));
  assert.ok(days(leaf) <= 3 && days(root) <= 3, "valid for longer than a few days");
  for (const c of [leaf, root]) assert.ok(c.publicKey.asymmetricKeyDetails.modulusLength >= 2048);
  assert.equal(leaf.subjectAltName, `DNS:${NAME}, IP Address:${ADDRESS}`);
  assert.deepEqual(leaf.keyUsage, ["1.3.6.1.5.5.7.3.1"]); // node's name for the EKU: serverAuth
  assert.equal(leaf.ca, false);
  assert.equal(root.ca, true);
  const text = spawnSync("openssl", ["x509", "-noout", "-text", "-in", join(run.dir, "server.pem")], { encoding: "utf8" }).stdout;
  assert.match(text, /Signature Algorithm: sha256WithRSAEncryption/);
  ok("certificates: 3 days, RSA 2048, SHA-256, DNS and IP names, serverAuth");

  const profile = readFileSync(run.profile, "utf8");
  const data = [...profile.matchAll(/<data>([\s\S]*?)<\/data>/g)];
  assert.equal(data.length, 1);
  assert.deepEqual(Buffer.from(data[0][1], "base64"), root.raw);
  assert.deepEqual([...profile.matchAll(/com\.apple\.[\w.]+/g)].map(String), ["com.apple.security.root"]);
  assert.doesNotMatch(profile, /PRIVATE KEY/);
  ok("the profile holds the authority's certificate and nothing else");

  assert.equal(statSync(run.dir).mode & 0o777, 0o700);
  for (const f of readdirSync(run.dir)) assert.equal(statSync(join(run.dir, f)).mode & 0o777, 0o600, f);
  assert.equal(existsSync(join(run.dir, "ca.key")), false, "the authority's key is still there");
  assert.ok(run.dir.startsWith(realpathSync(tmp)));
  assert.ok(!run.dir.startsWith(repo));
  assert.ok(!run.out().includes(token), "the token was printed");
  ok("private folder outside the tree, files 600, no authority key, token not printed");

  process.kill(-run.child.pid, "SIGINT"); // what Ctrl-C does: the whole group
  assert.equal(await run.exit, 130);
  await gone(run, "Ctrl-C");
  ok("Ctrl-C: nothing listens, keys, token and profile gone");

  const second = await start({ SG_PHONE_ANSWER: "deny" });
  const denied = await ask(second, "sessions/start", question(second.device), { device: phone });
  assert.deepEqual([denied.status, denied.json.decision.outcome], [200, "deny"]);
  ok("SG_PHONE_ANSWER=deny: the same phone and person are denied");
  second.child.kill("SIGTERM"); // the script alone: it has to stop its own children
  assert.equal(await second.exit, 143);
  await gone(second, "TERM");
  ok("TERM to the script alone: the same");

  const third = await start({ SG_PHONE_MINUTES: "0.05" });
  assert.equal(await third.exit, 0);
  await gone(third, "time limit");
  ok("the time limit stops it the same way");

  // On a Mac an empty address is no fault: the script looks for the Mac's own.
  for (const bad of ["0.0.0.0", "127.0.0.1", "8.8.8.8", ...(process.platform === "darwin" ? [] : [""])]) {
    const r = spawnSync("bash", [script], { env: env({ SG_PHONE_ADDRESS: bad }), encoding: "utf8", timeout: 10_000 });
    assert.equal(r.status, 1, `address "${bad}" was not refused`);
    assert.match(r.stderr, /(not a|no) local network/, `address "${bad}" got past the check`);
    assert.deepEqual(readdirSync(tmp), []);
  }
  ok(`all addresses, loopback${process.platform === "darwin" ? " and a public address" : ", a public address and no address"} are refused`);

  // An `rm` that cannot remove the folder.
  const held = mkdtempSync(join(os.tmpdir(), "iphone-way-rm-"));
  writeFileSync(join(held, "rm"), '#!/bin/sh\n[ "$1" = "-rf" ] && exit 1\nexec /bin/rm "$@"\n', { mode: 0o700 });
  const stuck = await start({ PATH: `${held}:${process.env.PATH}` });
  stuck.child.kill("SIGTERM");
  assert.equal(await stuck.exit, 1);
  assert.match(stuck.out(), /FAIL: could not remove .*delete it by hand/);
  assert.doesNotMatch(stuck.out(), /removed from this Mac/);
  assert.equal(await connects(ADDRESS, stuck.port), false);
  for (const d of [held, stuck.dir]) rmSync(d, { recursive: true });
  ok("a folder that cannot be removed is named, and the run ends with 1");

  const orphaned = await start();
  orphaned.child.kill("SIGKILL"); // the script alone, with no chance to clean up
  await orphaned.exit;
  await gone(orphaned, "script killed outright");
  ok("the script killed outright: the front stops everything and removes the folder");

  // The front killed with it: nobody is left to remove the folder, and the guide says so.
  const killed = await start();
  await ask(killed, "sessions/start", question(killed.device), { device: phone });
  process.kill(-killed.child.pid, "SIGKILL");
  await killed.exit;
  for (let i = 0; i < 50 && (await connects("127.0.0.1", killed.apiPort())); i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await connects("127.0.0.1", killed.apiPort()), false, "the server outlived a killed script");
  ok("script and front killed outright: the server ends by itself");

  console.log(`iphone-way: ${passed} checks passed`);
} finally {
  for (const child of running) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  for (const d of [tmp, bin]) rmSync(d, { recursive: true, force: true });
}
