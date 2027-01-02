/**
 * The gateway console's connection: one access token, typed by a person or given by
 * the company's sign-in (`companySignIn.ts`), held in this module's memory and nowhere
 * else. A reload forgets it.
 *
 * The console is open only after the server gave a good answer to one signed-in
 * read. Every other answer keeps it closed, with a fixed text that says which one it
 * was: no token, server text or exception goes into a message. Ending a session
 * aborts its requests, so an answer that arrives later belongs to no page. A typed
 * token is for setup and test.
 */
import { signInSettings } from "./signInSettings.ts";
import { setV1TokenSource, V1_BASE, V1NotSignedInError } from "./v1.ts";

export type ConnectionState =
  | { kind: "closed"; error: string | null }
  | { kind: "checking" }
  | { kind: "open"; session: number; tenant: string; role: string };

export const TIMEOUT_SECONDS = 10;

/** An access token, and when it runs out if that is known. */
export type Grant = { token: string; endsAt?: number };

/** What `connectWith` shows when no grant came. Its text is written here in the console, never by a server. */
export class NoGrantError extends Error {}

export const TOKEN_TEXT = {
  empty: "Enter an access token.",
  notAToken: "This is not an access token. Paste the token alone: no spaces, no line breaks and no word in front of it.",
  refused: "The server refused this token. Check that it is complete and has not expired.",
  unreachable: "The server could not be reached, so the token was not checked. Check the connection and try again.",
  timedOut: `The server did not answer within ${TIMEOUT_SECONDS} seconds, so the token was not checked. Try again.`,
  malformed: "The answer did not come from a SignalGrid server, or it could not be read. The token was not accepted.",
  ended: "The server no longer accepts this token. Enter a token to connect again.",
  unconfirmed: "The server refused a page and did not confirm the token again, so the console was closed. Enter a token to connect again.",
  noAnswer: "so the token was not checked. Try again.",
  noGrant: "No access token was given. Try again.",
};

export const COMPANY_TEXT: typeof TOKEN_TEXT = {
  ...TOKEN_TEXT,
  notAToken: "The sign-in service gave an answer that this console cannot use. Ask your administrator.",
  refused: "The server did not accept your sign-in. Your account may have no access to it. Ask your administrator.",
  unreachable: "The server could not be reached, so your sign-in was not checked. Check the connection and sign in again.",
  timedOut: `The server did not answer within ${TIMEOUT_SECONDS} seconds, so your sign-in was not checked. Sign in again.`,
  malformed: "The answer did not come from a SignalGrid server, or it could not be read. Your sign-in was not accepted.",
  ended: "Your sign-in has ended. Sign in again.",
  unconfirmed: "The server refused a page and did not confirm your sign-in again, so the console was closed. Sign in again.",
  noAnswer: "so your sign-in was not checked. Sign in again.",
  noGrant: "The sign-in could not be completed. Sign in again.",
};

type Answer = { ok: true; tenant: string; role: string } | { ok: false; refused: boolean; error: string };

const no = (error: string, refused = false): Answer => ({ ok: false, refused, error });
const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** The one signed-in read: who does the server say this token is? */
async function ask(token: string, ended: AbortSignal, timeoutMs: number, TEXT: typeof TOKEN_TEXT): Promise<Answer> {
  const stop = new AbortController();
  const abort = () => stop.abort();
  ended.addEventListener("abort", abort);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeoutMs);
  try {
    const res = await fetch(`${V1_BASE}/api/v1/context`, {
      headers: { authorization: `Bearer ${token}` },
      signal: stop.signal,
      cache: "no-store",
      redirect: "error",
    });
    if (res.status === 401 || res.status === 403) return no(TEXT.refused, true);
    if (res.status !== 200) return no(`The server answered with an error (HTTP ${res.status}), ${TEXT.noAnswer}`);
    const raw = await res.text();
    let body: { tenant?: { slug?: unknown }; principal?: { role?: unknown }; assurance?: unknown } | null;
    try {
      body = JSON.parse(raw);
    } catch {
      return no(TEXT.malformed);
    }
    const tenant = body?.tenant?.slug;
    const role = body?.principal?.role;
    const known = typeof body?.assurance === "object" && body.assurance !== null;
    return text(tenant) && text(role) && known ? { ok: true, tenant, role } : no(TEXT.malformed);
  } catch {
    return no(timedOut ? TEXT.timedOut : TEXT.unreachable);
  } finally {
    clearTimeout(timer);
    ended.removeEventListener("abort", abort);
  }
}

export function createConnection({ timeoutMs = TIMEOUT_SECONDS * 1000, texts: TEXT = TOKEN_TEXT, now = Date.now } = {}) {
  let state: ConnectionState = { kind: "closed", error: null };
  let current: { stop: AbortController; timer?: ReturnType<typeof setTimeout> } | null = null;
  let sessions = 0;
  const listeners = new Set<() => void>();

  function show(next: ConnectionState): void {
    state = next;
    for (const listener of listeners) listener();
  }

  function close(error: string | null): void {
    const ended = current;
    current = null;
    // A source without a token: every /v1 call fails before it is sent.
    setV1TokenSource(() => null);
    clearTimeout(ended?.timer);
    ended?.stop.abort(new V1NotSignedInError());
    show({ kind: "closed", error });
  }

  async function connect(typed: string): Promise<void> {
    const token = typed.trim();
    if (!token) return close(TEXT.empty);
    return connectWith({ token });
  }

  /** Opens with a grant that is here already, or one that `get` is still fetching. */
  async function connectWith(get: Grant | (() => Promise<Grant>)): Promise<void> {
    close(null);
    const mine: NonNullable<typeof current> = { stop: new AbortController() };
    current = mine;
    show({ kind: "checking" });
    let grant: Grant;
    try {
      grant = typeof get === "function" ? await get() : get;
    } catch (error) {
      if (current === mine) close(error instanceof NoGrantError ? error.message : TEXT.noGrant);
      return;
    }
    if (current !== mine) return;
    const { token, endsAt } = grant;
    // Checked here because a header takes nothing else, and the browser's own error would repeat it.
    if (!/^[\x21-\x7e]+$/.test(token)) return close(TEXT.notAToken);
    // Written so that an unreadable time counts as run out.
    const runsOut = () => endsAt !== undefined && !(now() < endsAt);
    const answer = await ask(token, mine.stop.signal, timeoutMs, TEXT);
    if (current !== mine) return;
    if (!answer.ok) return close(answer.error);
    // A page left open shows nothing beyond the grant, even if it asks for nothing.
    (function watch() {
      if (current !== mine || endsAt === undefined) return;
      if (runsOut()) return close(TEXT.ended);
      mine.timer = setTimeout(watch, Math.min(endsAt - now(), 60_000));
    })();
    if (current !== mine) return;

    let asking = false;
    async function refused(status: 401 | 403): Promise<void> {
      if (current !== mine) return;
      if (status === 401) return close(TEXT.ended);
      // A 403 can also mean "this role may not read this page". Only a token the server
      // still knows keeps the console open; no answer closes it.
      if (asking) return;
      asking = true;
      const again = await ask(token, mine.stop.signal, timeoutMs, TEXT);
      asking = false;
      if (current === mine && !again.ok) close(again.refused ? TEXT.ended : TEXT.unconfirmed);
    }
    setV1TokenSource(() => (current === mine && !runsOut() ? token : null), { signal: mine.stop.signal, refused });
    show({ kind: "open", session: ++sessions, tenant: answer.tenant, role: answer.role });
  }

  return {
    connect,
    connectWith,
    /** Stays closed, and says why. */
    refuse: (error: string) => close(error),
    disconnect: () => close(null),
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The console's one connection. Nothing is registered until someone connects. */
export const connection = createConnection({ texts: signInSettings() ? COMPANY_TEXT : TOKEN_TEXT });
