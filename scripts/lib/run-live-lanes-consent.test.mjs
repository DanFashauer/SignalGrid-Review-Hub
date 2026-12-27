// The Fleet lane of scripts/run-live-lanes.sh may write to a Fleet server only with
// consent: the caller's exact FLEET_LAB_WRITE_OK=true, or a healthy disposable lab the
// runner created itself. The real script runs here; curl, pnpm, the container engine
// and sleep are stubs on PATH, so no server, container or network is involved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "run-live-lanes.sh");
const HOST = "22222222-3333-4444-5555-666666666666";

const STUBS = {
  // Answers the health probe, the login, the enroll secret and the host list.
  curl: `#!/bin/sh
echo "curl $*" >> "$STUB_LOG"
case "$*" in
  *healthz*) printf '%s' "$STUB_HEALTH" ;;
  *fleet/login*) echo '{"token":"lab-token"}' ;;
  *enroll_secret*) echo '{"spec":{"secrets":[{"secret":"s"}]}}' ;;
  *fleet/hosts*) echo '{"hosts":[{"uuid":"11111111-2222-3333-4444-555555555555"},{"uuid":"${HOST}","osquery_version":"5.17.0"}]}' ;;
esac
`,
  pnpm: `#!/bin/sh
echo "pnpm $* write=\${FLEET_LAB_WRITE_OK-unset} host=\${FLEET_HOST_UUID-unset}" >> "$STUB_LOG"
`,
  docker: `#!/bin/sh
echo "docker $*" >> "$STUB_LOG"
case "$*" in *inspect*) echo true ;; esac
exit 0
`,
  sleep: "#!/bin/sh\nexit 0\n",
};

function run(env) {
  const dir = mkdtempSync(join(tmpdir(), "sg-live-lanes-"));
  try {
    const bin = join(dir, "bin");
    const log = join(dir, "calls.log");
    mkdirSync(bin);
    for (const [name, body] of Object.entries(STUBS)) {
      writeFileSync(join(bin, name), body);
      chmodSync(join(bin, name), 0o755);
    }
    const result = spawnSync("bash", [script, "--only", "fleet"], {
      encoding: "utf8",
      timeout: 60_000,
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, TMPDIR: dir, STUB_LOG: log, STUB_HEALTH: "200", ...env },
    });
    assert.equal(result.error, undefined);
    const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
    return {
      output: `${result.stdout}${result.stderr}`,
      workflow: calls.filter((c) => c.startsWith("pnpm run proof:live-fleet-workflow")),
      calls,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const EXTERNAL = { FLEET_URL: "https://fleet.example.test", FLEET_TOKEN: "caller-token" };

test("an external Fleet without exact consent is read, and the writing proof is a named skip", () => {
  for (const consent of [{}, { FLEET_LAB_WRITE_OK: "" }, { FLEET_LAB_WRITE_OK: "false" }, { FLEET_LAB_WRITE_OK: "TRUE" }, { FLEET_LAB_WRITE_OK: "1" }]) {
    const r = run({ ...EXTERNAL, ...consent });
    const label = JSON.stringify(consent);
    assert.ok(r.calls.some((c) => c.split(" ").some((arg) => arg === `${EXTERNAL.FLEET_URL}/api/v1/fleet/hosts`)), `${label}: the host list was never read`);
    assert.deepEqual(r.workflow, [], `${label}: the writing proof ran without consent`);
    assert.match(r.output, /SKIP.*proof:live-fleet-workflow.*requires explicit FLEET_LAB_WRITE_OK=true/, label);
  }
});

test("an external Fleet with the caller's exact consent runs the writing proof on the host with an agent", () => {
  const r = run({ ...EXTERNAL, FLEET_LAB_WRITE_OK: "true" });
  assert.deepEqual(r.workflow, [`pnpm run proof:live-fleet-workflow write=true host=${HOST}`]);
});

test("a healthy lab the runner created gets write consent without a licence", () => {
  const r = run({});
  assert.deepEqual(r.workflow, [`pnpm run proof:live-fleet-workflow write=true host=${HOST}`], r.output);
});

test("a lab that never becomes healthy gets no consent and runs no proof", () => {
  const r = run({ STUB_HEALTH: "503", FLEET_LICENSE_KEY: "test-key" });
  assert.deepEqual(r.calls.filter((c) => c.startsWith("pnpm run")), [], r.output);
  assert.match(r.output, /SKIP.*proof:live-fleet-workflow/);
});
