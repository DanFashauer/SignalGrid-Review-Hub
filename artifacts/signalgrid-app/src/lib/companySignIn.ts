/**
 * "Sign in with your company account" for the gateway console: sends the browser to
 * the company's sign-in page, takes it back at one fixed address, and hands the access
 * token to the connection, which opens only if the server accepts it.
 *
 * The token stays in memory. The one-time values of a running sign-in wait in this
 * tab's sessionStorage and are gone once it comes back. A session held by the server
 * would be stronger and is not this.
 */
import { connection, NoGrantError, TIMEOUT_SECONDS } from "./connection.ts";
import { createOidcSignIn, OidcSignInError, type OidcDeps, type OidcRefusal } from "./oidcSignIn.ts";
import { signInSettings, type SignInSettings } from "./signInSettings.ts";

/** The address the sign-in comes back to, below the console's own. It is registered with the provider. */
export const CALLBACK = "sign-in";

const NOT_STARTED_HERE = "This sign-in was not started in this tab, or it was used before. Sign in again.";
const NO_USABLE_ANSWER = "The sign-in service gave no usable answer. Try again, or ask your administrator.";
const TEXT: Record<OidcRefusal, string> = {
  insecure_endpoint: NO_USABLE_ANSWER,
  state_mismatch: NOT_STARTED_HERE,
  provider_error: "The sign-in page did not let you in. Try again, or ask your administrator.",
  no_code: NO_USABLE_ANSWER,
  token_unreachable: "The sign-in service could not be reached. Check the connection and sign in again.",
  token_http: NO_USABLE_ANSWER,
  token_not_json: NO_USABLE_ANSWER,
  no_access_token: NO_USABLE_ANSWER,
  not_bearer: NO_USABLE_ANSWER,
  bad_expires_in: NO_USABLE_ANSWER,
};

export interface SignInPage {
  /** The console's own address, with a slash at the end. */
  home: string;
  /** The address the page was opened with. */
  address: () => string;
  replaceAddress: (url: string) => void;
  leaveTo: (url: string) => void;
}

export function createCompanySignIn(
  settings: SignInSettings,
  page: SignInPage,
  deps: OidcDeps,
  to: Pick<typeof connection, "connectWith" | "refuse">,
) {
  const redirectUri = page.home + CALLBACK;
  const oidc = createOidcSignIn({ ...settings, redirectUri }, deps);

  /** Leaves for the sign-in page. False: it could not, and the console says so. */
  async function begin(): Promise<boolean> {
    try {
      page.leaveTo(await oidc.start());
      return true;
    } catch {
      to.refuse("The sign-in could not be started in this browser. Open the console at its https address and allow it to store data.");
      return false;
    }
  }

  /** On the callback address: finishes the sign-in. On every other address: nothing. */
  async function comeBack(): Promise<void> {
    const address = page.address();
    if (address.split(/[?#]/, 1)[0] !== redirectUri) return;
    // First of all: the code leaves the address and the history.
    page.replaceAddress(page.home);
    await to.connectWith(async () => {
      try {
        await oidc.finish(address);
      } catch (error) {
        throw new NoGrantError(error instanceof OidcSignInError ? TEXT[error.code] : NO_USABLE_ANSWER);
      }
      const grant = oidc.grant();
      // From here on the connection alone holds the token.
      oidc.forget();
      if (!grant) throw new NoGrantError(NO_USABLE_ANSWER);
      return grant;
    });
  }

  return { begin, comeBack };
}

/** This build's company sign-in, or null when it has none. */
export const companySignIn = (() => {
  const settings = signInSettings();
  if (!settings || typeof window === "undefined") return null;
  return createCompanySignIn(
    settings,
    {
      home: new URL(import.meta.env.BASE_URL, window.location.origin).href,
      address: () => window.location.href,
      replaceAddress: (url) => window.history.replaceState(null, "", url),
      leaveTo: (url) => window.location.assign(url),
    },
    {
      // A wrapper: browsers refuse their own fetch when it is called as a method of something else.
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_SECONDS * 1000) }),
      now: () => Date.now(),
      randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
      // Read when it is used: a browser that forbids storage throws already here.
      storage: {
        getItem: (key) => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value),
        removeItem: (key) => window.sessionStorage.removeItem(key),
      },
    },
    connection,
  );
})();
