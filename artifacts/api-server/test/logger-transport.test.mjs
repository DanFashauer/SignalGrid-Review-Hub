import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import test from "node:test";

// pino's non-production transport (pino-pretty in a worker) runs on thread-stream,
// which this package pins directly. Without NODE_ENV=production the logger starts
// that worker; this test fails if thread-stream cannot be loaded or the worker never
// writes the line.
const require = createRequire(import.meta.url);

test("thread-stream resolves and is the pinned major", async () => {
  const ThreadStream = (await import("thread-stream")).default;
  assert.equal(typeof ThreadStream, "function", "thread-stream must export its class");
  const { version } = require("thread-stream/package.json");
  assert.equal(version.split(".")[0], "4", `expected thread-stream 4.x, got ${version}`);
});

test("logger transport thread starts and writes a line", () => {
  const marker = `transport-thread-probe-${process.pid}`;
  const env = { ...process.env, LOG_LEVEL: "info" };
  delete env.NODE_ENV; // non-production, so the transport worker is used
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { logger } = await import(${JSON.stringify(new URL("../src/lib/logger.ts", import.meta.url).href)});
       logger.info(${JSON.stringify(marker)});
       await new Promise((r) => setTimeout(r, 1500));`,
    ],
    { env, encoding: "utf8", timeout: 20000, cwd: new URL("..", import.meta.url) },
  );
  const out = `${child.stdout}${child.stderr}`;
  assert.equal(child.status, 0, `logger child failed: ${out}`);
  assert.ok(out.includes(marker), `transport thread wrote no line containing the marker; output: ${out}`);
  assert.match(out, /INFO/, "pino-pretty output should carry the level");
});
