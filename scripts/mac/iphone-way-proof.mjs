/**
 * iphone-way.sh with real sockets: https with the test authority works; no trust,
 * plain http and a wrong name are refused; nothing listens on all addresses; and
 * after Ctrl-C, TERM or the time limit nothing listens and the folder is gone.
 *
 *   node scripts/mac/iphone-way-proof.mjs      (builds the api-server first)
 *
 * Needs a local network (non-loopback) IPv4 address. No iPhone and no iOS here.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const script = join(here, "iphone-way.sh");
const NAME = "sg-test.local";
const ADDRESS = Object.values(os.networkInterfaces())
  .flat()
  .find((i) => i.family === "IPv4" && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|192\.0\.2\.)/.test(i.address))?.address;
assert.ok(ADDRESS, "this test needs a local network IPv4 address");

const build = spawnSync("pnpm", ["--filter", "@workspace/api-server", "run", "build"], { cwd: repo, encoding: "utf8" });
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
  return { child, exit: within(exit), port, apiPort: Number(/server on 127\.0\.0\.1:(\d+)/.exec(out)[1]), dir: dirname(profile), profile, out: () => out };
}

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
  assert.equal(await connects("127.0.0.1", run.apiPort), false, `${how}: server still listening`);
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

  const api = { ...trusted, path: "/api/v1/decisions" };
  assert.deepEqual(await get(https, { ...api, ...bearer(token) }), { status: 200 });
  assert.deepEqual(await get(https, api), { status: 401 });
  assert.deepEqual(await get(https, { ...api, ...bearer("sgk_demo_northwind_operator") }), { status: 401 });
  ok("only this run's token is accepted, not even the sample key behind it");

  assert.match((await get(https, { ...trusted, ca: undefined })).error ?? "", /UNABLE_TO_VERIFY|SELF_SIGNED|UNABLE_TO_GET_ISSUER/);
  ok("without the authority it is refused");

  assert.equal((await get(https, { ...trusted, servername: "other.local" })).error, "ERR_TLS_CERT_ALTNAME_INVALID");
  ok("a wrong name is refused");

  const plain = await get(http, { port: run.port, path: "/api/healthz" });
  assert.ok(plain.error, `plain http was answered: ${JSON.stringify(plain)}`);
  ok("plain http is refused");

  assert.equal(await connects("127.0.0.1", run.port), false, "front answers on loopback too");
  assert.equal(await connects(ADDRESS, run.apiPort), false, "server answers on the network");
  if (existsSync("/proc/net/tcp")) {
    assert.deepEqual(listeners(run.port), [hex(ADDRESS)]);
    assert.deepEqual(listeners(run.apiPort), [hex("127.0.0.1")]);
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

  const second = await start();
  second.child.kill("SIGTERM"); // the script alone: it has to stop its own children
  assert.equal(await second.exit, 143);
  await gone(second, "TERM");
  ok("TERM to the script alone: the same");

  const third = await start({ SG_PHONE_MINUTES: "0.05" });
  assert.equal(await third.exit, 0);
  await gone(third, "time limit");
  ok("the time limit stops it the same way");

  for (const bad of ["0.0.0.0", "127.0.0.1", "8.8.8.8", ""]) {
    const r = spawnSync("bash", [script], { env: env({ SG_PHONE_ADDRESS: bad }), encoding: "utf8", timeout: 10_000 });
    assert.equal(r.status, 1, `address "${bad}" was not refused`);
    assert.match(r.stderr, /(not a|no) local network/, `address "${bad}" got past the check`);
    assert.deepEqual(readdirSync(tmp), []);
  }
  ok("all addresses, loopback, a public address and no address are refused");

  console.log(`iphone-way: ${passed} checks passed`);
} finally {
  for (const child of running) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  rmSync(tmp, { recursive: true, force: true });
}
