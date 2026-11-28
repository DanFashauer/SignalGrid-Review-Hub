import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { guardEgress } from "./egress-guard";

const documentUrl = `http://localhost:${process.env.E2E_REVIEW_PORT ?? 4611}/evidence-coverage.html`;
type Hook = (fixtures: { context: BrowserContext; page: Page }) => Promise<void>;

test("an exact-document guard rejects other local paths, ports, popup requests and WebSockets", async ({ browser }) => {
  const probes = [
    { kind: "fetch", url: new URL("__off-document", documentUrl).href },
    { kind: "fetch", url: `http://localhost:${process.env.E2E_API_PORT ?? 4613}/__off-document` },
    { kind: "popup", url: new URL("__popup-document", documentUrl).href },
    { kind: "websocket", url: documentUrl.replace(/^http:/, "ws:") },
  ];
  for (const probe of probes) {
    let before!: Hook, after!: Hook;
    const harness = {
      use: (options: unknown) => expect(options).toEqual({ serviceWorkers: "block" }),
      beforeEach: (hook: Hook) => { before = hook; },
      afterEach: (hook: Hook) => { after = hook; },
    } as unknown as typeof test;
    guardEgress(harness, [], { documentUrl });
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await before({ context, page });
      const response = await page.goto(documentUrl);
      expect(response!.status()).toBe(200);
      await after({ context, page }); // The unchanged document itself is permitted.
      if (probe.kind === "fetch") {
        await page.evaluate(async (url) => { await fetch(url).catch(() => {}); }, probe.url);
      } else if (probe.kind === "popup") {
        const opened = page.waitForEvent("popup");
        await page.evaluate(() => { window.open("about:blank"); });
        const popup = await opened;
        await popup.goto(probe.url).catch(() => {});
      } else {
        await page.evaluate((url) => new Promise<void>((done) => {
          const socket = new WebSocket(url);
          socket.onopen = () => { socket.close(); done(); };
          socket.onerror = () => done(); socket.onclose = () => done();
        }), probe.url);
      }
      let caught: unknown;
      try { await after({ context, page }); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toContain("the page attempted requests");
      expect((caught as Error).message).toContain(probe.url);
    } finally { await context.close(); }
  }
});

test("a standalone-document grant refuses non-loopback, non-HTTP and credential-bearing URLs", () => {
  for (const url of ["http://example.invalid/page", "file:///fixture.html", "https://localhost/page", "http://fixture:fixture@localhost/page"]) {
    expect(() => guardEgress(test, [], { documentUrl: url })).toThrow("exact loopback HTTP URL");
  }
});
