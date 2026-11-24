import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(resolve(repo, "scripts/package.json"));
const capture = resolve(repo, "artifacts/live-captures/keycloak-access-governance.json");
const digest = () => createHash("sha256").update(readFileSync(capture)).digest("hex");

test("Keycloak offline fixtures and security boundaries run without any live transport", () => {
  const before = digest();
  const child = spawnSync(process.execPath, [
    "--import", require.resolve("tsx"),
    "--import", resolve(repo, "scripts/lib/keycloak-offline-fence.mjs"),
    resolve(repo, "scripts/src/live-keycloak-access-governance-proof.ts"), "--offline-only",
  ], {
    cwd: repo,
    // Do not inherit credentials, NODE_OPTIONS, proxies or a caller's live flags.
    env: {
      PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "/tmp",
      KEYCLOAK_URL: "https://must-not-be-contacted.invalid",
      KEYCLOAK_ADMIN_USER: "synthetic-offline", KEYCLOAK_ADMIN_PASSWORD: "synthetic-offline",
      SIGNALGRID_KEYCLOAK_DISPOSABLE_REALM: "sg-access-gov",
    },
    encoding: "utf8", timeout: 30_000, maxBuffer: 256 * 1024,
  });
  assert.equal(child.error, undefined, String(child.error));
  assert.equal(child.signal, null, child.stderr);
  assert.equal(child.status, 0, child.stdout + child.stderr);
  assert.match(child.stdout, /offline summary=pass \(156\/156\)/);
  assert.doesNotMatch(child.stdout + child.stderr, /OFFLINE_KEYCLOAK_WIRE_REFUSED|✗/);
  assert.equal(digest(), before, "offline mode must preserve the original live capture");
});
