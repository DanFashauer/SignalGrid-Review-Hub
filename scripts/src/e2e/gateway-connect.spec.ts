/// <reference lib="dom" />
// The page.evaluate bodies run in the BROWSER, hence the file-scoped DOM lib.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { resolveGraphPostureConnector } from "@workspace/integrations/graph";
import { guardEgress } from "./egress-guard";

/**
 * "Connect to your server" — the console built for the gateway profile, against a
 * real api-server that runs the estate core (both booted by playwright.config.ts).
 *
 * What it does not show: a token from a company's identity provider, or a console
 * that talks to a server on another host. The server's devices and people are the
 * committed synthetic fixtures.
 *
 * The two tokens are made for the run. They are typed with keyboard.insertText and
 * compared inside the page, so a failing test has no token to print.
 */

// Must match PORTS.gateway and PORTS.estateApi in ../../playwright.config.ts.
const CONSOLE = `http://localhost:${Number(process.env.E2E_GATEWAY_PORT ?? 4618)}`;
const API = `http://localhost:${Number(process.env.E2E_ESTATE_API_PORT ?? 4617)}/api`;
const OWNER = process.env.E2E_ESTATE_OWNER_TOKEN ?? "";
const OPERATOR = process.env.E2E_ESTATE_OPERATOR_TOKEN ?? "";
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../artifacts/signalgrid-app/dist");

guardEgress(test);
// A trace or a screenshot would keep the token in a file.
test.use({ trace: "off", screenshot: "off", video: "off" });

const field = (page: Page) => page.getByLabel("Access token", { exact: true });
const problem = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });
const closed = (page: Page) => expect(page.getByRole("heading", { name: "Connect to your server" })).toBeVisible();
const opened = (page: Page) => expect(page.getByRole("button", { name: "Disconnect" })).toBeVisible();

async function enter(page: Page, token: string) {
  await closed(page);
  await expect(field(page)).toBeFocused();
  await page.keyboard.insertText(token);
  await page.keyboard.press("Enter");
}

/** One decision, asked for the way a host app asks. */
async function authorize(): Promise<string> {
  const res = await fetch(`${API}/v1/authorize`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${OWNER}` },
    body: JSON.stringify({
      identityRef: "synthetic-user-001",
      deviceRef: "synthetic-device-001",
      workflowKey: "shared-device-session",
    }),
  });
  expect(res.status).toBe(200);
  const { decisionId } = (await res.json()) as { decisionId: string };
  expect(decisionId).toMatch(/^dec_/);
  return decisionId;
}

/** Everywhere a page can leave a string behind, searched inside the page. */
const placesHolding = (page: Page, token: string) =>
  page.evaluate(async (secret) => {
    const dump = (storage: Storage) => JSON.stringify(Object.entries(storage));
    const places: Record<string, string> = {
      localStorage: dump(localStorage),
      sessionStorage: dump(sessionStorage),
      cookies: document.cookie,
      address: location.href,
      "history state": JSON.stringify(history.state) ?? "",
      page: document.documentElement.outerHTML,
      fields: Array.from(document.querySelectorAll("input")).map((input) => input.value).join("\n"),
      databases: JSON.stringify(await indexedDB.databases()),
      caches: JSON.stringify(await caches.keys()),
      "service workers": JSON.stringify((await navigator.serviceWorker.getRegistrations()).map((r) => r.scope)),
      timings: performance.getEntries().map((entry) => entry.name).join("\n"),
    };
    // Nothing is expected in these at all, whatever the text.
    const empty = ["databases", "caches", "service workers"].filter((name) => places[name] !== "[]");
    return [...empty, ...Object.keys(places).filter((name) => places[name].includes(secret))];
  }, token);

test("no setting of this computer makes a test server read a real system", async () => {
  const inherited = {
    SIGNALGRID_TIER: "prod",
    SIGNALGRID_LIVE_INTEGRATIONS: "true",
    GRAPH_ACCESS_TOKEN: "made-up",
    DATABASE_URL: "postgres://made-up",
    REDIS_URL: "redis://made-up",
    A_SETTING_NOBODY_THOUGHT_OF: "made-up",
  };
  const source = (env: NodeJS.ProcessEnv) => resolveGraphPostureConnector(env, () => Promise.reject(new Error("asked"))).mode;
  expect(source(inherited), "with these settings alone the server would ask").toBe("live");

  // By its address: the config lies outside this project's rootDir, so tsc must not follow it.
  const config: { default: { webServer: { command: string; env: NodeJS.ProcessEnv }[] }; madeUpDataOnly: (computer: NodeJS.ProcessEnv) => NodeJS.ProcessEnv } = await import(new URL("../../playwright.config.ts", import.meta.url).href);
  const needed = { PATH: "/bin", HOME: "/home" };
  const left = Object.entries({ ...needed, ...inherited, ...config.madeUpDataOnly({ ...needed, ...inherited }) }).filter(([, value]) => value !== undefined);
  expect(Object.fromEntries(left)).toEqual({ ...needed, SIGNALGRID_TIER: "dev", SIGNALGRID_LIVE_INTEGRATIONS: "false" });
  const servers = config.default.webServer.filter((s) => s.command.includes("@workspace/api-server run start"));
  expect(servers).toHaveLength(2);
  for (const server of servers) {
    const env: NodeJS.ProcessEnv = { ...inherited, ...server.env };
    expect(source(env)).toBe("fixture");
    expect(env.SIGNALGRID_LIVE_INTEGRATIONS).toBe("false"); // the switch every other connector reads
    // This computer's own settings: each is taken away or set by the config, but for what a program needs to start.
    const kept = Object.keys(config.madeUpDataOnly(process.env)).filter((name) => !(name in server.env) && !/^(TEST|PLAYWRIGHT|PW)_/.test(name));
    expect(kept).toEqual([]);
  }
});

test("without a token no page opens, whatever the address, and nothing is asked", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/api/")) asked.push(new URL(r.url()).pathname); });
  for (const route of ["/", "/decisions", "/audit", "/status", "/settings", "/overview", "/app-workflows", "/no-such-page"]) {
    await page.goto(`${CONSOLE}${route}`);
    await closed(page);
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("link")).toHaveCount(0);
  }
  await expect(page.getByText("Access token for setup and test. This console was built without company sign-in.")).toBeVisible();
  expect(asked).toEqual([]);
});

test("the gateway build holds no demo key, and the review-demo build still does", () => {
  const holding = (folder: string) =>
    readdirSync(path.join(DIST, folder), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(js|html|css)$/.test(file))
      .filter((file) => /sgk_demo/.test(readFileSync(path.join(DIST, folder, file), "utf8")));
  expect(holding("gateway")).toEqual([]);
  expect(holding("public").length, "the same search finds them where they belong").toBeGreaterThan(0);
});

test("a wrong token is refused in plain words, announced, and the field is ready again", async ({ page }) => {
  await page.goto(CONSOLE);
  await enter(page, "not-a-token-this-server-knows");
  await expect(problem(page)).toHaveText("The server refused this token. Check that it is complete and has not expired.");
  await closed(page);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await expect(field(page)).toHaveAttribute("autocomplete", "off");
  await expect(field(page)).toHaveAccessibleDescription(/The server refused this token/);
});

test("no server, no answer, an error and a wrong answer each say so and stay closed", async ({ page }) => {
  await page.clock.install();
  await page.goto(CONSOLE);
  const context = "**/api/v1/context";

  await page.route(context, (route) => route.abort());
  await enter(page, OWNER);
  await expect(problem(page)).toContainText("could not be reached");

  await page.unroute(context);
  await page.route(context, (route) => route.fulfill({ status: 503, body: "" }));
  await enter(page, OWNER);
  await expect(problem(page)).toContainText("HTTP 503");

  await page.unroute(context);
  await page.route(context, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html>" }));
  await enter(page, OWNER);
  await expect(problem(page)).toContainText("did not come from a SignalGrid server");

  await page.unroute(context);
  await page.route(context, () => {});
  await enter(page, OWNER);
  await expect(page.getByRole("button", { name: "Checking…" })).toBeVisible();
  await page.clock.fastForward(10_000);
  await expect(problem(page)).toContainText("did not answer within 10 seconds");
  await closed(page);
});

test("one decision has the same whole number in the list, on its page and in the audit ledger", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: CONSOLE });
  const id = await authorize();
  await page.goto(CONSOLE);
  await enter(page, OWNER);
  await opened(page);
  await expect(page.getByText("Token accepted for e2e-estate, role owner")).toBeVisible();

  const row = page.getByRole("row").filter({ hasText: id });
  const number = row.getByText(id, { exact: true });
  await expect(number).toBeVisible();
  expect(await number.evaluate((el) => el.scrollWidth <= el.clientWidth), "the number is not cut off").toBe(true);
  await row.getByRole("button", { name: `Copy decision number ${id}` }).click();
  await expect(page.getByText("Decision number copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id);
  await expect(page.getByRole("heading", { name: "Decisions" }), "the copy button does not open the row").toBeVisible();

  await row.click();
  const title = page.getByRole("heading", { name: id, exact: true });
  await expect(title).toBeVisible();
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth), "the number is not cut off").toBe(true);
  await expect(page.getByText("digest verified")).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.getByRole("button", { name: `Copy decision number ${id}` }).press("Enter");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(id);

  await page.getByRole("link", { name: /audit ledger/ }).click();
  await expect(page.getByRole("cell", { name: `Evidence snapshot captured for decision ${id}.` })).toBeVisible();
});

test("the token is in no storage, address, page or log, and a reload forgets it", async ({ page, context }) => {
  const said: string[] = [];
  page.on("console", (message) => said.push(message.text()));
  page.on("pageerror", (error) => said.push(String(error)));
  const addresses: string[] = [];
  page.on("request", (r) => addresses.push(r.url()));

  await page.goto(CONSOLE);
  await enter(page, OWNER);
  await opened(page);
  await expect(page.getByRole("heading", { name: "Decisions" })).toBeVisible();
  for (const name of ["Policies", "Settings", "Sessions"]) await page.getByRole("link", { name, exact: true }).click();

  expect(await placesHolding(page, OWNER)).toEqual([]);
  expect(JSON.stringify(await context.storageState()).includes(OWNER)).toBe(false);
  expect(said.some((line) => line.includes(OWNER))).toBe(false);
  expect(addresses.some((url) => url.includes(OWNER))).toBe(false);

  await page.reload();
  await closed(page);
  await expect(field(page)).toHaveValue("");
});

test("Disconnect and leaving the page forget the token and what was read", async ({ page }) => {
  const id = await authorize();
  await page.goto(CONSOLE);
  await enter(page, OWNER);
  await page.getByRole("row").filter({ hasText: id }).click();
  await expect(page.getByRole("heading", { name: id })).toBeVisible();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await closed(page);
  await expect(page.getByText(id)).toHaveCount(0);
  expect(new URL(page.url()).pathname, "the address no longer names the decision").toBe("/");

  // The next session starts from nothing: while its own read is held, no old row shows.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/api/v1/decisions", async (route) => { await held; await route.continue(); });
  await enter(page, OWNER);
  await opened(page);
  await expect(page.getByRole("cell", { name: "Loading..." })).toBeVisible();
  await expect(page.getByText(id)).toHaveCount(0);
  release();
  await expect(page.getByRole("row").filter({ hasText: id })).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  await closed(page);
});

test("an answer to the old token that arrives after a new one is never shown", async ({ page }) => {
  const id = await authorize();
  let answerOld = async () => {};
  let first = true;
  await page.route("**/api/v1/decisions", async (route) => {
    if (!first) return route.continue();
    first = false;
    answerOld = async () => {
      const real = await route.fetch();
      const { decisions } = (await real.json()) as { decisions: Array<{ id: string }> };
      await route.fulfill({ json: { decisions: [{ ...decisions[0], id: "dec_from_the_old_token" }] } }).catch(() => {});
    };
  });
  await page.goto(CONSOLE);
  await enter(page, OWNER);
  await expect(page.getByRole("cell", { name: "Loading..." })).toBeVisible();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await enter(page, OPERATOR);
  await expect(page.getByText("Token accepted for e2e-estate, role operator")).toBeVisible();
  await answerOld();
  await expect(page.getByRole("row").filter({ hasText: id })).toBeVisible();
  await expect(page.getByText("dec_from_the_old_token")).toHaveCount(0);
});

test("a token the server stops accepting closes the pages; a page the role may not read does not", async ({ page }) => {
  await page.goto(CONSOLE);
  await enter(page, OPERATOR);
  await opened(page);
  // An operator may not read the audit ledger. The page says so and the console stays open.
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("link", { name: "Audit", exact: true }).click();
  await expect(page.getByRole("cell", { name: /not permitted to audit:read/ })).toBeVisible({ timeout: 20_000 });
  await opened(page);

  await page.route("**/api/v1/**", (route) => route.fulfill({ status: 401, json: { message: "revoked" } }));
  await page.getByRole("link", { name: "Policies", exact: true }).click();
  await closed(page);
  await expect(problem(page)).toHaveText("The server no longer accepts this token. Enter a token to connect again.");
});
