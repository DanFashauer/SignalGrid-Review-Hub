// verify-all.test.mjs: which signalgrid-mcp copy verify:all accepts (#425).
// Runs the real scripts/verify-all.mjs in a scratch checkout whose gates, host lease and Python
// are stubs that write one line each, so the test sees what ran without running the suite.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const realScripts = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONTRACT = "lib/integrations/src/integrations/macos-posture/contract/posture-report.contract.json";
const IN_TREE = "native/macos/signalgrid-mcp";

function put(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

// A signalgrid-mcp copy with one tool, whose own Python records the contract it was given.
function putMcp(dir, log) {
  put(join(dir, "pyproject.toml"), "");
  put(join(dir, "tests/test_posture_contract.py"), "");
  put(join(dir, "src/signalgrid_mcp/tools/one.py"), "@mcp.tool\ndef one(): ...\n");
  const python = join(dir, ".venv/bin/python");
  put(python, `#!/bin/sh\necho "pytest $PWD contract=$SIGNALGRID_CONTRACT_PATH" >> "${log}"\n`);
  chmodSync(python, 0o755);
}

function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "verify-all-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "checkout");
  const log = join(base, "ran.log");
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const f of ["verify-all.mjs", "check-launch-proof-bindings.mjs"]) cpSync(join(realScripts, f), join(root, "scripts", f));
  cpSync(join(realScripts, "lib"), join(root, "scripts/lib"), { recursive: true });
  const record = (name) => `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(log)}, "${name}\\n");\n`;
  put(join(root, "scripts/preflight.mjs"), record("preflight"));
  put(join(root, "scripts/verify-breadth.mjs"), record("breadth"));
  // The real lease is held by the preflight that runs this test, and a second one would refuse.
  put(join(root, "scripts/lib/cloud-qualification-lease.mjs"),
    `${record("lease")}export const ensureCloudQualificationLease = () => {};\nexport const qualificationStdio = () => "inherit";\n`);
  put(join(root, CONTRACT), "{}");
  put(join(root, "docs/API_ACCESS_AND_CONNECTORS.md"), "**1 tools**\n");
  putMcp(join(root, IN_TREE), log);
  const run = (mcpPath) => {
    const env = { ...process.env };
    delete env.SIGNALGRID_MCP_PATH;
    if (mcpPath !== undefined) env.SIGNALGRID_MCP_PATH = mcpPath;
    const r = spawnSync(process.execPath, [join(root, "scripts/verify-all.mjs"), "--require-mcp"], { cwd: root, env, encoding: "utf8" });
    return { status: r.status, out: r.stdout + r.stderr, ran: existsSync(log) ? readFileSync(log, "utf8") : "" };
  };
  return { base, root, log, run };
}

function assertRefused(r) {
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /SIGNALGRID_MCP_PATH is set to '.*', which is outside this checkout/);
  assert.doesNotMatch(r.ran, /preflight|breadth|pytest/);
}

const assertInTreeRan = ({ root }, r) => {
  assert.equal(r.status, 0, r.out);
  assert.match(r.ran, /^preflight$/m);
  assert.ok(r.ran.includes(`pytest ${join(root, IN_TREE)} contract=${join(root, CONTRACT)}\n`), r.ran);
};

test("no SIGNALGRID_MCP_PATH: the in-tree copy runs against this checkout's contract", (t) => {
  const f = fixture(t);
  assertInTreeRan(f, f.run());
});

for (const [name, path] of [["absolute", (f) => join(f.root, IN_TREE)], ["relative", () => IN_TREE]]) {
  test(`an explicit ${name} path inside the checkout is accepted`, (t) => {
    const f = fixture(t);
    assertInTreeRan(f, f.run(path(f)));
  });
}

test("a valid copy outside the checkout is refused before any gate runs", (t) => {
  const f = fixture(t);
  // The name starts like the checkout's own, so a plain prefix comparison would let it in.
  const outside = join(f.base, "checkout-other", IN_TREE);
  putMcp(outside, f.log);
  assertRefused(f.run(outside));
});

test("a link inside the checkout that leads outside is refused", (t) => {
  const f = fixture(t);
  const outside = join(f.base, "elsewhere");
  putMcp(outside, f.log);
  symlinkSync(outside, join(f.root, "linked-mcp"));
  assertRefused(f.run(join(f.root, "linked-mcp")));
});

test("a path outside the checkout that does not exist is refused", (t) => {
  const f = fixture(t);
  assertRefused(f.run(join(f.base, "missing")));
});

test("a path inside the checkout that holds no signalgrid-mcp still fails", (t) => {
  const f = fixture(t);
  const r = f.run(join(f.root, "docs"));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /not a signalgrid-mcp/);
  assert.doesNotMatch(r.ran, /pytest/);
});
