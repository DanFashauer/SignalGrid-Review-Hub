// The https front of iphone-way.sh: one local network address in, loopback out.
//
// It starts our server the way a customer would, reading people and devices from a
// stand-in for Microsoft Graph on this computer. The app makes up its own device number,
// so the server starts when the phone first asks: the stand-in then holds that phone and
// one made-up person, and nothing else. A second phone is refused.
//
// The phone holds this run's token only. The server's own token never leaves this process.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { graphData, startGraphStandIn } from "../lib/graph-stand-in.mjs";
import { freePort, startApiServer } from "../lib/local-server.mjs";

const [dir, address, port, minutes, answer] = process.argv.slice(2);
/** Who "Manual login" signs in, the way in for a phone without a badge reader. */
const PERSON = "badge:MANUAL-OVERRIDE";
const UUID = /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i;
const digest = (s) => createHash("sha256").update(s).digest();
const wanted = digest(`Bearer ${readFileSync(`${dir}/token`, "utf8").trim()}`);

let phone = null; // the device number of the one phone of this run
let starting = null;
let api = null;
let graph = null;
let ending = false;

async function end(code, why) {
  if (ending) return;
  ending = true;
  if (why) console.error(`iphone-way: ${why}`);
  await starting?.catch(() => {});
  await api?.stop();
  await graph?.stop();
  process.exit(code);
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.on(signal, () => void end(code));

async function startServer() {
  const token = randomBytes(32).toString("hex");
  graph = await startGraphStandIn({ token, data: graphData(Date.now(), { [answer]: { person: PERSON, device: phone } }) });
  const upstream = randomBytes(32).toString("hex");
  api = await startApiServer({
    port: await freePort(),
    env: {
      SIGNALGRID_TIER: "beta", // the live read needs beta or prod, the flag and a token
      SIGNALGRID_LIVE_INTEGRATIONS: "true",
      GRAPH_ACCESS_TOKEN: token,
      GRAPH_BASE_URL: graph.url,
      SIGNALGRID_CORE: "estate",
      SIGNALGRID_ESTATE_TENANT: "test-phone",
      SIGNALGRID_ESTATE_OWNER_TOKEN: randomBytes(32).toString("hex"),
      SIGNALGRID_ESTATE_OPERATOR_TOKEN: upstream,
      SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "none",
      SIGNALGRID_ESTATE_MIN_OS: "ios=18.0",
      SIGNALGRID_ESTATE_WORKFLOWS: "clinical-session=elevated", // what the app's work screen asks about
    },
  });
  console.log(`iphone-way: the phone asked; server on 127.0.0.1:${api.port} knows it and one made-up person`);
  return { port: api.port, upstream };
}

async function handle(req, res) {
  const say = (status, text) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ status: text }));
  if (req.method === "GET" && req.url === "/api/healthz") return say(200, phone ? "ok" : "waiting for the phone");
  if (!timingSafeEqual(digest(req.headers.authorization ?? ""), wanted)) return res.writeHead(401).end();
  if (!req.url.startsWith("/api/")) return res.writeHead(404).end();
  const device = req.headers["x-device-id"];
  if (device !== undefined && phone === null && UUID.test(device)) phone = device;
  if (phone === null) return say(409, "no device number yet");
  if (device !== undefined && device !== phone) return say(403, "this run is for another phone");
  const server = await (starting ??= startServer());
  const headers = { ...req.headers, host: `127.0.0.1:${server.port}`, authorization: `Bearer ${server.upstream}` };
  const out = http.request({ host: "127.0.0.1", port: server.port, method: req.method, path: req.url, headers }, (back) => {
    res.writeHead(back.statusCode, back.headers);
    back.pipe(res);
  });
  out.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
  req.pipe(out);
}

const front = https.createServer(
  { key: readFileSync(`${dir}/server.key`), cert: readFileSync(`${dir}/server.pem`), minVersion: "TLSv1.2" },
  (req, res) => handle(req, res).catch((e) => (res.destroy(), end(1, e.message))),
);
front.on("error", (err) => void end(1, `cannot listen on ${address}:${port} (${err.code})`));

const limit = Number(minutes) * 60_000;
if (!(limit > 0 && limit <= 24 * 60 * 60_000)) void end(1, "SG_PHONE_MINUTES must be between 0 and 1440");
else {
  front.listen(Number(port), address, () => writeFileSync(`${dir}/ready`, ""));
  setTimeout(() => void end(0), limit);
  const parent = process.ppid;
  setInterval(() => process.ppid !== parent && void end(1), 1000).unref();
}
