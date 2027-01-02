import { requireHttps } from "./oidcSignIn.ts";

/** Where the company signs people in, and as what this console asks. Fixed when the console is built. */
export interface SignInSettings {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  scope: string;
}

const NAMES = {
  authorizationEndpoint: "VITE_OIDC_AUTHORIZATION_ENDPOINT",
  tokenEndpoint: "VITE_OIDC_TOKEN_ENDPOINT",
  clientId: "VITE_OIDC_CLIENT_ID",
  scope: "VITE_OIDC_SCOPE",
} as const;

/**
 * All four settings, or null when none is set. Anything between stops the build
 * (`vite.config.ts` calls this), so no console opens on a sign-in that cannot work.
 */
export function resolveSignInSettings(env: Record<string, unknown>): SignInSettings | null {
  const found = Object.entries(NAMES).map(([key, name]) => {
    const value = env[name];
    return [key, name, typeof value === "string" ? value.trim() : ""] as const;
  });
  const missing = found.filter(([, , value]) => !value).map(([, name]) => name);
  if (missing.length === found.length) return null;
  if (missing.length > 0) throw new Error(`Company sign-in needs all of its settings. Missing or empty: ${missing.join(", ")}.`);
  const settings = Object.fromEntries(found.map(([key, , value]) => [key, value])) as unknown as SignInSettings;
  for (const key of ["authorizationEndpoint", "tokenEndpoint"] as const) {
    try {
      requireHttps(settings[key]);
    } catch {
      throw new Error(`${NAMES[key]} must be an https address.`);
    }
  }
  return settings;
}

/** This build's settings. */
export const signInSettings = (): SignInSettings | null => resolveSignInSettings(import.meta.env ?? {});
