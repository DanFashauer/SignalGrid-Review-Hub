// The https front of iphone-way.sh: one local network address in, loopback out.
// It accepts only this run's token, and presents the server's sample operator
// key itself, so the phone never holds one.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const [dir, address, port, apiPort, minutes] = process.argv.slice(2);
const UPSTREAM_KEY = "sgk_demo_northwind_operator";
const digest = (s) => createHash("sha256").update(s).digest();
const wanted = digest(`Bearer ${readFileSync(`${dir}/token`, "utf8").trim()}`);

const fail = (why) => {
  console.error(`iphone-way: ${why}`);
  process.exit(1);
};

const answers = (host) =>
  new Promise((done) => {
    const socket = net.connect({ host, port: Number(apiPort), timeout: 1000 });
    const end = (ok) => (socket.destroy(), done(ok));
    socket.on("connect", () => end(true)).on("error", () => end(false)).on("timeout", () => end(false));
  });

let up = false;
for (let i = 0; i < 75 && !up; i++) {
  up = await answers("127.0.0.1");
  if (!up) await new Promise((r) => setTimeout(r, 200));
}
if (!up) fail("the server did not answer on loopback");
if (await answers(address)) fail("the server answers on the network address by itself; stopping");

const server = https.createServer(
  { key: readFileSync(`${dir}/server.key`), cert: readFileSync(`${dir}/server.pem`), minVersion: "TLSv1.2" },
  (req, res) => {
    const health = req.method === "GET" && req.url === "/api/healthz";
    if (!health && !timingSafeEqual(digest(req.headers.authorization ?? ""), wanted)) {
      res.writeHead(401).end();
      return;
    }
    if (!req.url.startsWith("/api/")) {
      res.writeHead(404).end();
      return;
    }
    const headers = { ...req.headers, host: `127.0.0.1:${apiPort}` };
    if (!health) headers.authorization = `Bearer ${UPSTREAM_KEY}`;
    const out = http.request({ host: "127.0.0.1", port: apiPort, method: req.method, path: req.url, headers }, (up_) => {
      res.writeHead(up_.statusCode, up_.headers);
      up_.pipe(res);
    });
    out.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    req.pipe(out);
  },
);
server.on("error", (err) => fail(`cannot listen on ${address}:${port} (${err.code})`));
server.listen(Number(port), address, () => writeFileSync(`${dir}/ready`, ""));

const limit = Number(minutes) * 60_000;
if (!(limit > 0 && limit <= 24 * 60 * 60_000)) fail("SG_PHONE_MINUTES must be between 0 and 1440");
setTimeout(() => process.exit(0), limit);
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.exit(1), 1000).unref();
