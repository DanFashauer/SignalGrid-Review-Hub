import path from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { createServer } from "vite";
import { Router } from "wouter";

/**
 * For tests only: draw one page to HTML text, with no browser and no API.
 * `prepare` fills the query cache first, so a test can set up loaded, failed or
 * refresh-failed data. Effects and clicks do not run.
 */
export async function renderPage(page: string, prepare: (client: QueryClient) => void | Promise<void>): Promise<string> {
  const root = path.resolve(import.meta.dirname, "../..");
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": path.join(root, "src") } },
    oxc: { jsx: { runtime: "automatic" } },
  });
  try {
    const module = await server.ssrLoadModule(`/src/pages/${page}`);
    const Page = (module.default ?? Object.values(module)[0]) as ComponentType;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, gcTime: Infinity } } });
    await prepare(client);
    return renderToString(
      createElement(QueryClientProvider, { client }, createElement(Router, { ssrPath: "/", children: createElement(Page) })),
    );
  } finally {
    await server.close();
  }
}
