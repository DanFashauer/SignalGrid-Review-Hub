// Tests for the signalgrid CLI skeleton (#210, slice 1 of #62).
//
// main() is called directly, with globalThis.fetch replaced by a counter, so
// "nothing was sent" is asserted rather than assumed. The launcher is also run
// as a real process once, because a bin that cannot start is the one failure
// main() can never show.
//
// Run: pnpm --filter @workspace/signalgrid-cli run test

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli.ts";
import { CliError, EXIT, readConfig } from "../src/client.ts";

const here = dirname(fileURLToPath(import.meta.url));

async function withFetchCounter<T>(fn: () => Promise<T>): Promise<{ result: T; calls: number }> {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("the CLI skeleton must not send a request");
  }) as typeof fetch;
  try {
    return { result: await fn(), calls };
  } finally {
    globalThis.fetch = real;
  }
}

test("help prints usage, exit 0", async () => {
  const { result: r, calls } = await withFetchCounter(() => main(["--help"], {}));
  assert.equal(r.exit, EXIT.ok);
  for (const c of ["decide", "explain", "signals", "audit", "connectors"]) {
    assert.match(r.stdout, new RegExp(`signalgrid ${c}\\b`), `help names ${c}`);
  }
  assert.equal(r.stderr, "");
  assert.equal(calls, 0);
});

test("help --json is one parseable object naming the commands", async () => {
  const r = await main(["--help", "--json"], {});
  assert.equal(r.exit, EXIT.ok);
  const body = JSON.parse(r.stdout) as { ok: boolean; commands: { name: string }[] };
  assert.equal(body.ok, true);
  assert.deepEqual(body.commands.map((c) => c.name), ["decide", "explain", "signals", "audit", "connectors"]);
});

test("unknown command exits nonzero", async () => {
  const env = { SIGNALGRID_BASE_URL: "http://127.0.0.1:8080/api", SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" };
  const { result: r, calls } = await withFetchCounter(() => main(["bogus"], env));
  assert.equal(r.exit, EXIT.usage);
  assert.notEqual(r.exit, 0);
  assert.match(r.stderr, /unknown command "bogus"/);
  assert.equal(r.stdout, "");
  assert.equal(calls, 0, "no HTTP request is sent");
});

test("an inherited key is not a command", async () => {
  const r = await main(["constructor"], {});
  assert.equal(r.exit, EXIT.usage);
  assert.match(r.stderr, /unknown command/);
});

test("no command is a usage error, not help", async () => {
  const r = await main([], {});
  assert.equal(r.exit, EXIT.usage);
  assert.match(r.stderr, /no command given/);
});

test("an unknown option is a usage error, in JSON mode too", async () => {
  const r = await main(["audit", "--bogus", "--json"], {});
  assert.equal(r.exit, EXIT.usage);
  const body = JSON.parse(r.stdout) as { ok: boolean; error: { code: string; exit: number } };
  assert.equal(body.ok, false);
  assert.equal(body.error.code, "usage");
  assert.equal(body.error.exit, EXIT.usage);
});

test("unbuilt write operations refuse and send nothing", async () => {
  const env = { SIGNALGRID_BASE_URL: "http://127.0.0.1:8080/api", SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" };
  for (const args of [["decide"], ["connectors", "sync", "conn_fixture"]]) {
    const { result: r, calls } = await withFetchCounter(() => main(args, env));
    assert.notEqual(r.exit, EXIT.ok, `${args.join(" ")} must not exit 0`);
    assert.match(r.stderr, /nothing was sent/);
    assert.equal(calls, 0);
  }
});

test("one leading -- separator is dropped", async () => {
  const r = await main(["--", "--help"], {});
  assert.equal(r.exit, EXIT.ok);
});

test("readConfig refuses missing values and names them", () => {
  assert.throws(
    () => readConfig({}),
    (e: unknown) => e instanceof CliError && e.code === "config_missing" && e.exit === EXIT.usage &&
      /SIGNALGRID_BASE_URL, SIGNALGRID_TENANT, SIGNALGRID_TOKEN/.test(e.message),
  );
});

test("readConfig refuses a remote host and a non-URL", () => {
  const base = { SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" };
  assert.throws(() => readConfig({ ...base, SIGNALGRID_BASE_URL: "https://example.com/api" }), (e: unknown) => e instanceof CliError && e.code === "config_invalid");
  assert.throws(() => readConfig({ ...base, SIGNALGRID_BASE_URL: "not a url" }), (e: unknown) => e instanceof CliError && e.code === "config_invalid");
});

test("readConfig strips userinfo from the display form", () => {
  const cfg = readConfig({ SIGNALGRID_BASE_URL: "http://user:pw@localhost:8080/api/", SIGNALGRID_TENANT: "t", SIGNALGRID_TOKEN: "x" });
  assert.equal(cfg.display, "http://localhost:8080/api");
  assert.equal(cfg.baseUrl, "http://user:pw@localhost:8080/api");
  assert.doesNotMatch(cfg.display, /pw/);
});

test("the launcher starts and prints help", () => {
  const r = spawnSync(process.execPath, [resolve(here, "../bin/signalgrid.mjs"), "--help"], { encoding: "utf8", timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /signalgrid connectors/);
});
