import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

/**
 * Browser-level E2E for the SignalGrid web surfaces — the first layer in this
 * repo that verifies what a human SEES, not what a module exports. The proof
 * scripts already pin the core, the API contract, and the connectors; what
 * none of them could catch is a page that builds green and renders wrong (or
 * renders copy the core no longer honours). These tests close that gap.
 *
 * Every server is localhost and every fixture is the deterministic demo seed,
 * so a red run is a real regression, never an environment coin-flip. Each app
 * is built from the current tree and served the way production serves it —
 * `vite preview` over the built bundle for the static apps, `node
 * dist/index.mjs` for the api-server — so a green run pins the built
 * artifact, not the dev server.
 *
 * Browsers: uses the preinstalled Chromium via PLAYWRIGHT_BROWSERS_PATH
 * (never run `playwright install` in this environment). If default
 * resolution ever fails, point E2E_CHROMIUM_PATH at the browser binary
 * (e.g. /opt/pw-browsers/chromium).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

// Fixed, uncommon localhost ports so a stray dev server (5173, 8080) can never
// be mistaken for the app under test. Overridable if something squats on them.
// The specs derive the same values from the same env vars — keep them in sync.
const PORTS = {
  review: Number(process.env.E2E_REVIEW_PORT ?? 4611),
  web: Number(process.env.E2E_WEB_PORT ?? 4612),
  api: Number(process.env.E2E_API_PORT ?? 4613),
  admin: Number(process.env.E2E_ADMIN_PORT ?? 4614),
  desktop: Number(process.env.E2E_DESKTOP_PORT ?? 4615),
  pwa: Number(process.env.E2E_PWA_PORT ?? 4616),
  estateApi: Number(process.env.E2E_ESTATE_API_PORT ?? 4617),
  gateway: Number(process.env.E2E_GATEWAY_PORT ?? 4618),
};

// The estate server's tokens, new for every run and never printed. The workers load this
// file again but inherit this environment, so gateway-connect.spec.ts reads the same two.
process.env.E2E_ESTATE_OWNER_TOKEN ??= randomBytes(24).toString("hex");
process.env.E2E_ESTATE_OPERATOR_TOKEN ??= randomBytes(24).toString("hex");

// Browser resolution, in order: explicit override → the runner's preinstalled
// Chromium symlink → Playwright's own registry lookup. The preinstalled
// browser tree can lag the Playwright package's expected revision (it does on
// this runner: revision 1194 vs expected 1234), and downloading browsers here
// is forbidden — so when the stable symlink exists, use it directly instead
// of letting the registry demand a download that must never happen.
const PREINSTALLED_CHROMIUM = "/opt/pw-browsers/chromium";
const chromiumPath =
  process.env.E2E_CHROMIUM_PATH ??
  (fs.existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined);

// Reuse a server already on the port only in ordinary local development. CI never reuses, and
// neither does a QUALIFICATION run (preflight sets E2E_FRESH_SERVERS=1): a server another tree
// started must make the run fail on the busy port, never stand in for this tree's build, whether
// the port was picked freshly or pinned by the caller.
export const REUSE_SERVERS = !process.env.CI && !process.env.E2E_FRESH_SERVERS;

// Playwright gives a server every setting of the computer it runs on. A real system's address
// and key among them would make a test server read that system, or write to that database. The
// server knows well over a hundred settings, so this names what a program needs to start and
// takes everything else away (undefined does that); a list of the dangerous ones would miss some.
const NEEDED_TO_START = new Set(["PATH", "HOME", "TMPDIR", "SHELL", "USER", "LANG"]);
export const madeUpDataOnly = (computer: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.keys(computer).filter((name) => !NEEDED_TO_START.has(name)).map((name) => [name, undefined])),
  SIGNALGRID_TIER: "dev",
  SIGNALGRID_LIVE_INTEGRATIONS: "false",
});
const MADE_UP_DATA_ONLY = madeUpDataOnly(process.env);

export default defineConfig({
  testDir: "./src/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // Zero retries on purpose: the fixtures are deterministic, so a retry could
  // only launder a real regression into a "flake".
  retries: 0,
  workers: 3,
  reporter: [
    ["list"],
    ["json", { outputFile: process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? "test-results/e2e-report.json" }],
  ],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    trace: "retain-on-failure",
    ...(chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {}),
  },
  webServer: [
    {
      // Operator/review console: static SPA, no backend — the decision core
      // runs in the browser, which is exactly what these tests must witness.
      command:
        "pnpm --filter @workspace/signalgrid-review run build && node -e \"require('node:fs').copyFileSync('docs/evidence-coverage.html', 'artifacts/signalgrid-review/dist/public/evidence-coverage.html')\" && pnpm --filter @workspace/signalgrid-review run serve",
      cwd: repoRoot,
      env: { PORT: String(PORTS.review) },
      url: `http://localhost:${PORTS.review}/`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // Public website: static SPA (fonts self-hosted, no backend).
      command:
        "pnpm --filter @workspace/signalgrid-web run build && pnpm --filter @workspace/signalgrid-web run serve",
      cwd: repoRoot,
      env: { PORT: String(PORTS.web) },
      url: `http://localhost:${PORTS.web}/`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // api-server: the real built server (dist/index.mjs), in-memory demo
      // core — no DATABASE_URL, no live vendor calls, public-safe keys only.
      command:
        "pnpm --filter @workspace/api-server run build && pnpm --filter @workspace/api-server run start",
      cwd: repoRoot,
      // WebAuthn RP id / origin so the step-up ceremony verifies: the browser
      // page runs at the admin console's origin (PORTS.admin) and its /api/* is
      // proxied here, so clientDataJSON.origin is the console origin. rpId
      // "localhost" is a valid registrable suffix of localhost:<port>.
      env: {
        ...MADE_UP_DATA_ONLY,
        PORT: String(PORTS.api),
        WEBAUTHN_RP_ID: "localhost",
        WEBAUTHN_ORIGIN: `http://localhost:${PORTS.admin}`,
      },
      url: `http://localhost:${PORTS.api}/api/healthz`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // Admin console, wired to the LIVE api-server above: `vite preview`
      // proxies /api/* to API_PROXY_TARGET (see the app's vite.config.ts), so
      // the browser → proxy → express → decision-core path is the real one.
      command:
        "pnpm --filter @workspace/signalgrid-app run build && pnpm --filter @workspace/signalgrid-app run serve",
      cwd: repoRoot,
      env: {
        PORT: String(PORTS.admin),
        API_PROXY_TARGET: `http://localhost:${PORTS.api}`,
      },
      url: `http://localhost:${PORTS.admin}/`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // Desktop client, wired to the same live api-server through the preview
      // proxy. Same generated api-client as the admin console, different shell —
      // so a client-wiring regression shows up here even if the admin app is fine.
      command:
        "pnpm --filter @workspace/signalgrid-desktop run build && pnpm --filter @workspace/signalgrid-desktop run serve",
      cwd: repoRoot,
      env: {
        PORT: String(PORTS.desktop),
        API_PROXY_TARGET: `http://localhost:${PORTS.api}`,
      },
      url: `http://localhost:${PORTS.desktop}/`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // Mobile PWA — the field surface. Tab-driven (no URL routes), lazy-loaded
      // views, so its data path is genuinely distinct from the other two.
      command:
        "pnpm --filter @workspace/signalgrid-mobile-pwa run build && pnpm --filter @workspace/signalgrid-mobile-pwa run serve",
      cwd: repoRoot,
      env: {
        PORT: String(PORTS.pwa),
        API_PROXY_TARGET: `http://localhost:${PORTS.api}`,
      },
      url: `http://localhost:${PORTS.pwa}/`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // The same built api-server (servers start in order, so it exists by now) around a
      // deployment's own tenant instead of the demo seed. It decides on the committed
      // synthetic posture fixtures. The product profile stays the default: on the gateway
      // profile the server takes only tokens from an identity provider, and none runs here.
      command: "pnpm --filter @workspace/api-server run start",
      cwd: repoRoot,
      env: {
        ...MADE_UP_DATA_ONLY,
        PORT: String(PORTS.estateApi),
        SIGNALGRID_CORE: "estate",
        SIGNALGRID_ESTATE_TENANT: "e2e-estate",
        SIGNALGRID_ESTATE_OWNER_TOKEN: process.env.E2E_ESTATE_OWNER_TOKEN,
        SIGNALGRID_ESTATE_OPERATOR_TOKEN: process.env.E2E_ESTATE_OPERATOR_TOKEN,
      },
      url: `http://localhost:${PORTS.estateApi}/api/healthz`,
      // Never reused: a server from another run has other tokens.
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // Admin console built for the gateway profile, in its own folder: the review-demo
      // build above is still being served from dist/public. Vite refuses a second preview of
      // one app in one mode, so this one is served under a mode name of its own.
      command:
        "pnpm --filter @workspace/signalgrid-app run build --outDir dist/gateway && pnpm --filter @workspace/signalgrid-app run serve --outDir dist/gateway --mode gateway",
      cwd: repoRoot,
      env: {
        PORT: String(PORTS.gateway),
        API_PROXY_TARGET: `http://localhost:${PORTS.estateApi}`,
        VITE_SIGNALGRID_PRODUCT_PROFILE: "shared-device-gateway",
      },
      url: `http://localhost:${PORTS.gateway}/`,
      reuseExistingServer: REUSE_SERVERS,
      timeout: 180_000,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
