// The https front of iphone-way.sh: one local network address in, loopback out.
//
// It starts our server the way a customer would, reading people and devices from a
// stand-in for Microsoft Graph on this computer. This run makes up one device name; the
// stand-in holds it with one made-up person and nothing else, and the phone gets the same
// name when the app is started (start-app.sh), the way a management system would give it.
// The first phone that signs in is the phone of this run: its network address and its own
// number. The app's work questions carry no number, so the address is what every request
// with the token is held to. Another device is refused, with or without a number.
//
// The phone holds this run's token only. The server's own token never leaves this process.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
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

const DEVICE = `sample-phone-${randomBytes(4).toString("hex")}`;
let phone = null; // the one phone of this run: { number, address }
let server = null;
let api = null;
let graph = null;
let ending = false;

async function end(code, why) {
  if (ending) return;
  ending = true;
  if (why) console.error(`iphone-way: ${why}`);
  // Stopping has an end too: exiting also kills the server.
  setTimeout(() => { console.error("iphone-way: the server did not stop in time"); process.exit(1); }, 20_000);
  await api?.stop();
  await graph?.stop();
  process.exit(code);
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.on(signal, () => void end(code));

async function startServer() {
  const token = randomBytes(32).toString("hex");
  graph = await startGraphStandIn({ token, data: graphData(Date.now(), { [answer]: { person: PERSON, device: DEVICE } }) });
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
  console.log(`iphone-way: server on 127.0.0.1:${api.port}; a stand-in for Microsoft Graph gives it ${DEVICE} and one made-up person`);
  if (ending) await api.stop(); // broken off while it came up
  return { port: api.port, upstream };
}

async function handle(req, res) {
  const say = (status, text) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ status: text }));
  if (req.method === "GET" && req.url === "/api/healthz") return say(200, "ok");
  if (!timingSafeEqual(digest(req.headers.authorization ?? ""), wanted)) return res.writeHead(401).end();
  if (!req.url.startsWith("/api/")) return res.writeHead(404).end();
  const device = req.headers["x-device-id"];
  const address = req.socket.remoteAddress;
  if (device !== undefined && phone === null && UUID.test(device)) phone = { number: device, address };
  if (phone === null) return say(409, "no phone has asked yet");
  if (address !== phone.address || (device !== undefined && device !== phone.number)) return say(403, "this run is for another phone");
  const headers = { ...req.headers, host: `127.0.0.1:${server.port}`, authorization: `Bearer ${server.upstream}` };
  const out = http.request({ host: "127.0.0.1", port: server.port, method: req.method, path: req.url, headers, timeout: 30_000 }, (back) => {
    res.writeHead(back.statusCode, back.headers);
    back.pipe(res);
  });
  out.on("timeout", () => out.destroy(new Error("the server did not answer in time")));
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
  startServer().then((up) => {
    server = up;
    writeFileSync(`${dir}/device`, DEVICE);
    front.listen(Number(port), address, () => writeFileSync(`${dir}/ready`, ""));
  }).catch((e) => end(1, e.message));
  setTimeout(() => void end(0), limit);
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid === parent || ending) return;
    // The script was killed outright, so its own clean-up never ran. It is done here.
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      console.error(`iphone-way: FAIL: could not remove ${dir} (${e.code}). It holds this run's keys and token: delete it by hand.`);
    }
    void end(1);
  }, 1000).unref();
}
