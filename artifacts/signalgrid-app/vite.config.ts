import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { resolveSignInSettings } from "./src/lib/signInSettings.ts";
import { resolveV1Profile } from "./src/lib/v1.ts";

const rawPort = process.env.PORT;
const port = rawPort ? Number(rawPort) : 5173;

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH ?? "/";

// Where the app's `/api/*` calls are proxied in local dev + `vite preview`.
// Defaults to the api-server's default port; override with API_PROXY_TARGET.
// (For a hosted static build pointing at a remote api-server, set
// VITE_API_BASE_URL at build time instead — see src/main.tsx.)
const apiProxyTarget = process.env.API_PROXY_TARGET ?? "http://localhost:8080";
const apiProxy = {
  "/api": { target: apiProxyTarget, changeOrigin: true },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, "VITE_");
  const reviewDemo = resolveV1Profile(env.VITE_SIGNALGRID_PRODUCT_PROFILE) === "review-demo";
  // Stops the build on half a set of sign-in settings, or on a set the console would never use.
  if (resolveSignInSettings(env) && reviewDemo) {
    throw new Error("VITE_OIDC_* is for the console of a real server: set VITE_SIGNALGRID_PRODUCT_PROFILE=shared-device-gateway too, or leave them out.");
  }
  return {
  base: basePath,
  define: {
    // A constant, so a build for any other profile drops the demo keys from the bundle.
    __REVIEW_DEMO_BUILD__: JSON.stringify(reviewDemo),
  },
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(import.meta.dirname, "..", "..", "attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // Split heavy, stable vendor code into cacheable chunks so the app
        // shell is small and a code change does not bust the vendor cache.
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/scheduler/")) return "react-vendor";
          if (id.includes("recharts") || id.includes("/d3-") || id.includes("/victory-")) return "charts";
          if (id.includes("@radix-ui")) return "radix";
          if (id.includes("framer-motion")) return "motion";
          if (id.includes("@tanstack")) return "query";
        },
      },
    },
  },
  server: {
    port,
    strictPort: true,
    host: "127.0.0.1",
    proxy: apiProxy,
    fs: {
      strict: true,
    },
  },
  preview: {
    port,
    host: "127.0.0.1",
    proxy: apiProxy,
  },
  };
});
