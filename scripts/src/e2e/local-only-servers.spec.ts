import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * The web apps' dev and preview servers are for the person at this computer. They must answer on
 * the loopback address and nowhere else: whoever needs one on a network passes `--host` by hand.
 * This starts each real dev server through its own package script, because a `--host` in the
 * script overrides the config file and reading either one alone would miss that.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const APPS = [
  { name: "signalgrid-review", preview: Number(process.env.E2E_REVIEW_PORT ?? 4611) },
  { name: "signalgrid-web", preview: Number(process.env.E2E_WEB_PORT ?? 4612) },
  { name: "signalgrid-app", preview: Number(process.env.E2E_ADMIN_PORT ?? 4614) },
  { name: "signalgrid-desktop", preview: Number(process.env.E2E_DESKTOP_PORT ?? 4615) },
  { name: "signalgrid-mobile-pwa", preview: Number(process.env.E2E_PWA_PORT ?? 4616) },
];

const networkAddresses = Object.values(os.networkInterfaces())
  .flatMap((list) => list ?? [])
  .filter((entry) => !entry.internal && entry.family === "IPv4")
  .map((entry) => entry.address);

const answers = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port, timeout: 2_000 });
    const end = (open: boolean) => { socket.destroy(); resolve(open); };
    socket.once("connect", () => end(true));
    socket.once("timeout", () => end(false));
    socket.once("error", () => end(false));
  });

/** fetch() cannot set Host, so the request goes through node:http. */
const statusFor = (port: number, host: string) =>
  new Promise<number>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/", headers: { host, accept: "text/html" } }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    }).once("error", reject);
  });

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

for (const app of APPS) {
  test(`${app.name}: the preview server answers on this computer only`, async () => {
    expect(await answers("127.0.0.1", app.preview)).toBe(true);
    for (const address of networkAddresses) expect(await answers(address, app.preview), address).toBe(false);
    expect(await statusFor(app.preview, "elsewhere.example")).toBe(403);
  });

  test(`${app.name}: the dev server answers on this computer only`, async () => {
    const port = await freePort();
    const child = spawn("pnpm", ["--filter", `@workspace/${app.name}`, "run", "dev"], {
      cwd: repoRoot, detached: true, env: { ...process.env, PORT: String(port), NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    try {
      await expect.poll(() => output, { timeout: 30_000 }).toContain("Local:");
      expect(await answers("127.0.0.1", port), output).toBe(true);
      // A server bound to every address prints a "Network:" line, also on a machine without one.
      expect(output).not.toContain("Network:");
      for (const address of networkAddresses) expect(await answers(address, port), address).toBe(false);
      // A foreign host name must not be served: that is how a web page elsewhere reaches a local server.
      expect(await statusFor(port, `127.0.0.1:${port}`)).toBe(200);
      expect(await statusFor(port, "elsewhere.example")).toBe(403);
    } finally {
      if (child.pid) process.kill(-child.pid, "SIGTERM");
    }
  });
}
