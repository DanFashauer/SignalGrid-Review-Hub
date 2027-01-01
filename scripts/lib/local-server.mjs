// Start our own api-server on this computer only, for a walk. The settings are the
// caller's: nothing is inherited but PATH and HOME, so a DATABASE_URL or a token of the
// machine cannot turn a walk into another test.
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ownProcess } from "./own-process.mjs";

const API = path.resolve(import.meta.dirname, "../../artifacts/api-server");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export const freePort = () => new Promise((done, no) => { const s = net.createServer().once("error", no).listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

// The server listens on every address. Loaded before it, this keeps it on this
// computer; any other way to listen stops it. It also ends when the walk is killed outright.
const ONLY_HERE = `import net from "node:net";
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, done, ...more) {
  if (typeof port !== "number" || typeof done !== "function" || more.length) throw new Error("the walk does not know this way to listen");
  return listen.call(this, { port, host: "127.0.0.1" }, done);
};
const parent = process.ppid;
setInterval(() => process.ppid !== parent && process.exit(1), 1000).unref();`;

/** The addresses other computers would use, where something answers on this port. */
export async function openAddresses(port) {
  const outside = Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal && a.family === "IPv4").map((a) => a.address);
  const answers = await Promise.all(outside.map((host) => new Promise((done) => {
    const c = net.connect({ port, host, timeout: 1000 }, () => { c.destroy(); done(host); });
    c.on("error", () => done(null)).on("timeout", () => { c.destroy(); done(null); });
  })));
  return answers.filter(Boolean);
}

/**
 * The built server with these settings, answering `/api/readyz` within `withinMs`. `entry`
 * defaults to the build. `own(stop)` is called the moment the process exists. A start that
 * fails in any way has stopped the process before it reports.
 */
export async function startApiServer({ env, port, entry = "dist/index.mjs", own = () => {}, withinMs = 30_000 }) {
  const secrets = Object.entries(env).filter(([k]) => /TOKEN|SECRET|DATABASE_URL/.test(k)).map(([, v]) => v);
  const child = ownProcess(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(ONLY_HERE)}`, entry], {
    cwd: API, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env, PORT: String(port) },
    hide: (text) => secrets.reduce((t, v) => t.replaceAll(v, "***"), text),
  });
  const stop = () => child.stop("SIGTERM", 10_000);
  try {
    own(stop);
    const until = Date.now() + withinMs;
    for (let left = withinMs; left > 0; left = until - Date.now()) {
      if (child.over) throw new Error(`the server ended at start:\n${child.log}`);
      // A server that takes the question and never answers must not outlast the limit.
      const r = await fetch(`http://127.0.0.1:${port}/api/readyz`, { signal: AbortSignal.timeout(Math.min(left, 10_000)) }).catch(() => null);
      if (r?.ok) {
        const open = await openAddresses(port);
        if (open.length === 0) return { port, pid: child.pid, stop, log: () => child.log };
        throw new Error(`the server answers the network at ${open.join(", ")}`);
      }
      await sleep(200);
    }
    throw new Error(`the server was not ready within ${withinMs / 1000} seconds:\n${child.log}`);
  } catch (e) {
    await stop();
    throw e;
  }
}
