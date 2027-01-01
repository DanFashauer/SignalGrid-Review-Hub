/// <reference lib="dom" />
// The page.evaluate bodies run in the BROWSER, hence the file-scoped DOM lib.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { createFixtureIdp } from "../../fixture-idp.mjs";
import { guardEgress } from "./egress-guard";

/**
 * "Sign in with your company account": the console built with sign-in settings, in a
 * real browser, against the real built api-server on its gateway profile, which takes
 * only tokens of the configured identity provider.
 *
 * The provider is a stand-in of this file. It signs real RS256 tokens, on another origin
 * than the console, and gives one only for the right client, address, code and verifier.
 * It asks for no password and shows no page, so this says nothing about a real company's
 * provider, its settings or its sign-in page.
 *
 * The three servers and the build are this file's own, on free ports.
 */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const APP = path.join(repoRoot, "artifacts/signalgrid-app");
const VITE = path.join(APP, "node_modules/vite/bin/vite.js");
const CLIENT = "signalgrid-console";
const SCOPE = "openid api://signalgrid/console offline_access";

guardEgress(test);
// A trace or a screenshot would keep the code and the token in a file.
test.use({ trace: "off", screenshot: "off", video: "off", actionTimeout: 10_000 });
test.describe.configure({ mode: "serial" });

const children: ChildProcess[] = [];
let idpServer: http.Server;
let CONSOLE = "";
let API = "";

/** What the stand-in provider does next, and what it saw. */
const provider = {
  answer: "good" as "good" | "denied" | "unmapped-role" | "short" | "token-down",
  codes: new Map<string, { challenge: string; redirectUri: string; kind: string }>(),
  sentOut: [] as URLSearchParams[],
  exchanges: [] as { body: URLSearchParams; refused: string | null; cookie: string | undefined; address: string | undefined }[],
  tokens: [] as string[],
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Only what a program needs to start: a setting of this computer must not reach these servers. */
const env = (more: Record<string, string>): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
  ...more,
});

function run(args: string[], cwd: string, more: Record<string, string>) {
  const child = spawn(process.execPath, args, { cwd, env: env(more), stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let output = "";
  child.stdout?.on("data", (chunk) => (output += chunk));
  child.stderr?.on("data", (chunk) => (output += chunk));
  return { ended: new Promise<number | null>((resolve) => child.once("close", resolve)), output: () => output };
}

async function answers(url: string, server: ReturnType<typeof run>) {
  await expect.poll(() => fetch(url).then((r) => r.status, () => 0), { timeout: 30_000, message: server.output().slice(-2_000) }).toBe(200);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const [idpPort, apiPort, consolePort] = [await freePort(), await freePort(), await freePort()];
  const ISSUER = `http://localhost:${idpPort}`;
  CONSOLE = `http://localhost:${consolePort}`;
  API = `http://localhost:${apiPort}/api`;

  const idp = createFixtureIdp({ issuer: ISSUER, audience: "signalgrid-e2e" });
  idpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", ISSUER);
    if (url.pathname === "/authorize") {
      provider.sentOut.push(url.searchParams);
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      if (redirectUri !== `${CONSOLE}/sign-in` || url.searchParams.get("client_id") !== CLIENT) return void res.writeHead(400).end("not registered");
      const back = new URL(redirectUri);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      if (provider.answer === "denied") {
        back.searchParams.set("error", "access_denied");
        back.searchParams.set("error_description", "text-of-the-provider");
      } else {
        const code = randomBytes(16).toString("hex");
        provider.codes.set(code, { challenge: url.searchParams.get("code_challenge") ?? "", redirectUri, kind: provider.answer });
        back.searchParams.set("code", code);
      }
      return void res.writeHead(302, { location: back.href, "cache-control": "no-store" }).end();
    }
    if (url.pathname === "/token") {
      const cors = { "access-control-allow-origin": CONSOLE, "content-type": "application/json", "cache-control": "no-store" };
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = new URLSearchParams(raw);
      const code = body.get("code") ?? "";
      const known = provider.codes.get(code);
      provider.codes.delete(code);
      const refused =
        req.method !== "POST" ? "method"
        : !known ? "code"
        : body.get("grant_type") !== "authorization_code" ? "grant type"
        : body.get("client_id") !== CLIENT ? "client"
        : body.get("redirect_uri") !== known.redirectUri ? "address"
        : createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url") !== known.challenge ? "verifier"
        : null;
      provider.exchanges.push({ body, refused, cookie: req.headers.cookie, address: req.headers.referer });
      if (refused || !known) return void res.writeHead(400, cors).end(JSON.stringify({ error: "invalid_grant" }));
      if (known.kind === "token-down") return void res.writeHead(503, cors).end("{}");
      const token = idp.mint(known.kind === "unmapped-role" ? "unmapped-role" : "valid");
      provider.tokens.push(token);
      return void res.writeHead(200, cors).end(
        JSON.stringify({ access_token: token, token_type: "Bearer", expires_in: known.kind === "short" ? 4 : 600, id_token: "not-used", refresh_token: "never-asked-for" }),
      );
    }
    idp.handler(req, res);
  });
  await new Promise<void>((resolve) => idpServer.listen(idpPort, "127.0.0.1", resolve));

  const settings = {
    PORT: String(consolePort),
    API_PROXY_TARGET: `http://localhost:${apiPort}`,
    VITE_SIGNALGRID_PRODUCT_PROFILE: "shared-device-gateway",
    VITE_OIDC_AUTHORIZATION_ENDPOINT: `${ISSUER}/authorize`,
    VITE_OIDC_TOKEN_ENDPOINT: `${ISSUER}/token`,
    VITE_OIDC_CLIENT_ID: CLIENT,
    VITE_OIDC_SCOPE: SCOPE,
  };
  // A mode of its own: Vite lets one build and one preview of an app run in each mode.
  const how = ["--config", "vite.config.ts", "--outDir", "dist/company", "--mode", "company"];
  const build = run([VITE, "build", ...how], APP, settings);
  const api = run(["artifacts/api-server/dist/index.mjs"], repoRoot, {
    PORT: String(apiPort),
    SIGNALGRID_TIER: "dev",
    SIGNALGRID_LIVE_INTEGRATIONS: "false",
    SIGNALGRID_PRODUCT_PROFILE: "shared-device-gateway",
    SIGNALGRID_CORE: "estate",
    SIGNALGRID_ESTATE_TENANT: "e2e-company",
    SIGNALGRID_ESTATE_OWNER_TOKEN: randomBytes(24).toString("hex"),
    SIGNALGRID_ESTATE_OPERATOR_TOKEN: randomBytes(24).toString("hex"),
    OIDC_ISSUER: ISSUER,
    OIDC_AUDIENCE: "signalgrid-e2e",
    OIDC_JWKS_URI: `${ISSUER}/jwks`,
    OIDC_TENANT_MAP: JSON.stringify({ "ci-tenant": "tenant_e2e-company" }),
    OIDC_ROLE_MAP: JSON.stringify({ "ci-role": "operator" }),
  });
  expect(await build.ended, build.output().slice(-2_000)).toBe(0);
  await answers(`${API}/healthz`, api);
  await answers(`${CONSOLE}/`, run([VITE, "preview", ...how], APP, settings));
});

test.afterAll(async () => {
  for (const child of children) child.kill("SIGTERM");
  idpServer?.closeAllConnections();
  await new Promise((resolve) => (idpServer ? idpServer.close(resolve) : resolve(null)));
});

test.beforeEach(() => {
  provider.answer = "good";
  provider.sentOut.length = provider.exchanges.length = provider.tokens.length = 0;
});

const button = (page: Page) => page.getByRole("button", { name: "Sign in with your company account" });
const disconnect = (page: Page) => page.getByRole("button", { name: "Disconnect" });
const problem = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });

async function signIn(page: Page, address = "/") {
  await page.goto(`${CONSOLE}${address}`);
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Enter");
}

/** Everywhere a page can leave a string behind, searched inside the page. */
const placesHolding = (page: Page, secrets: string[]) =>
  page.evaluate((wanted) => {
    const places: Record<string, string> = {
      localStorage: JSON.stringify(Object.entries(localStorage)),
      sessionStorage: JSON.stringify(Object.entries(sessionStorage)),
      cookies: document.cookie,
      address: location.href,
      "history state": JSON.stringify(history.state) ?? "",
      page: document.documentElement.outerHTML,
    };
    return Object.keys(places).filter((name) => wanted.some((secret) => places[name].includes(secret)));
  }, secrets);

test("a person signs in with the company account and works in the console", async ({ page }) => {
  await signIn(page);
  await expect(disconnect(page)).toBeVisible();
  await expect(page.getByText("Signed in to e2e-company, role operator")).toBeVisible();
  expect(page.url()).toBe(`${CONSOLE}/`);

  const [out] = provider.sentOut;
  expect(out.get("response_type")).toBe("code");
  expect(out.get("code_challenge_method")).toBe("S256");
  expect(out.get("scope")).toBe("openid api://signalgrid/console");
  expect(provider.exchanges.map((e) => [e.refused, e.cookie])).toEqual([[null, undefined]]);
  const { body, address } = provider.exchanges[0];
  expect(address ?? "").not.toContain("code=");
  expect(body.get("code_verifier")).not.toBe(out.get("state"));

  // A page that reads from the server, with this token.
  const read = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/decisions");
  await page.getByRole("link", { name: "Sessions", exact: true }).click();
  expect((await read).status()).toBe(200);

  const secrets = [provider.tokens[0], body.get("code")!, body.get("code_verifier")!, out.get("state")!, "never-asked-for"];
  expect((await placesHolding(page, secrets)).length, "places that hold a secret").toBe(0);

  await page.reload();
  await expect(button(page)).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("the back button brings back neither the code nor an open console", async ({ page }) => {
  await signIn(page);
  await expect(disconnect(page)).toBeVisible();
  await disconnect(page).click();
  await expect(button(page)).toBeFocused();
  await page.goBack();
  await expect(button(page)).toBeVisible();
  expect(page.url()).not.toContain("code=");
  expect(provider.exchanges).toHaveLength(1);
});

test("a console opened at another address keeps closed there until the sign-in", async ({ page }) => {
  await page.goto(`${CONSOLE}/decisions?code=x&state=y`);
  await expect(button(page)).toBeVisible();
  await expect(problem(page)).toHaveCount(0);
  await expect(page.getByLabel("Access token", { exact: true })).toHaveCount(0);
  expect(provider.exchanges).toEqual([]);
});

const refusals = [
  ["denied", "The sign-in page did not let you in. Try again, or ask your administrator."],
  ["token-down", "The sign-in service gave no usable answer. Try again, or ask your administrator."],
  ["unmapped-role", "The server did not accept your sign-in. Your account may have no access to it. Ask your administrator."],
] as const;
for (const [answer, says] of refusals) {
  test(`stays closed, says why, and lets the person try again: ${answer}`, async ({ page }) => {
    provider.answer = answer;
    await signIn(page);
    await expect(problem(page)).toHaveText(says);
    await expect(page.getByRole("navigation")).toHaveCount(0);
    expect(page.url()).toBe(`${CONSOLE}/`);
    await expect(page.getByText("text-of-the-provider")).toHaveCount(0);
    provider.answer = "good";
    await expect(button(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(disconnect(page)).toBeVisible();
  });
}

test("an answer that this tab did not ask for opens nothing and is not exchanged", async ({ page }) => {
  await page.goto(`${CONSOLE}/sign-in?code=${"a".repeat(32)}&state=${"b".repeat(43)}`);
  await expect(problem(page)).toHaveText("This sign-in was not started in this tab, or it was used before. Sign in again.");
  expect(page.url()).toBe(`${CONSOLE}/`);
  expect(provider.exchanges).toEqual([]);
});

test("the console closes by itself when the sign-in runs out", async ({ page }) => {
  provider.answer = "short";
  await signIn(page);
  await expect(disconnect(page)).toBeVisible();
  await expect(problem(page)).toHaveText("Your sign-in has ended. Sign in again.");
  await expect(page.getByRole("navigation")).toHaveCount(0);
});

test("half a set of settings, or a set for the review-demo console, stops the build", async () => {
  const some = { VITE_OIDC_CLIENT_ID: CLIENT };
  const all = {
    ...some,
    VITE_OIDC_AUTHORIZATION_ENDPOINT: "https://idp.example.test/authorize",
    VITE_OIDC_TOKEN_ENDPOINT: "https://idp.example.test/token",
    VITE_OIDC_SCOPE: "openid",
  };
  const build = (name: string, more: Record<string, string>) =>
    run([VITE, "build", "--config", "vite.config.ts", "--outDir", `dist/${name}`, "--mode", name], APP, more);
  const half = build("company-half", { VITE_SIGNALGRID_PRODUCT_PROFILE: "shared-device-gateway", ...some });
  const demo = build("company-demo", all);
  expect(await half.ended).not.toBe(0);
  expect(half.output()).toContain("Missing or empty: VITE_OIDC_AUTHORIZATION_ENDPOINT, VITE_OIDC_TOKEN_ENDPOINT, VITE_OIDC_SCOPE.");
  expect(await demo.ended).not.toBe(0);
  expect(demo.output()).toContain("set VITE_SIGNALGRID_PRODUCT_PROFILE=shared-device-gateway too");
});
