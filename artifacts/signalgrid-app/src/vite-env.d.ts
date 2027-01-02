/// <reference types="vite/client" />

/** Set by vite.config.ts from VITE_SIGNALGRID_PRODUCT_PROFILE; read in src/lib/v1.ts. */
declare const __REVIEW_DEMO_BUILD__: boolean | undefined;

interface ImportMetaEnv {
  /**
   * The console's profile, fixed at build time. Unset is `review-demo`. Any other
   * value builds the console that opens on "Connect to your server" and holds no
   * demo keys.
   */
  readonly VITE_SIGNALGRID_PRODUCT_PROFILE?: string;
  /**
   * Optional api-server origin for hosted / static builds
   * (e.g. `https://signalgrid-api.example.com`). Leave unset in local dev —
   * Vite proxies `/api` to the api-server (see vite.config.ts). When set, the
   * generated API client calls this origin directly; the api-server must list
   * the app origin in `CORS_ALLOWED_ORIGINS`.
   */
  readonly VITE_API_BASE_URL?: string;
  /** Company sign-in of the gateway console: all four or none. See src/lib/signInSettings.ts. */
  readonly VITE_OIDC_AUTHORIZATION_ENDPOINT?: string;
  readonly VITE_OIDC_TOKEN_ENDPOINT?: string;
  readonly VITE_OIDC_CLIENT_ID?: string;
  readonly VITE_OIDC_SCOPE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
