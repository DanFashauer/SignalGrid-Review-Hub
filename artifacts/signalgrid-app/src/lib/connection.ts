/**
 * The gateway console's connection: one access token, typed by a person, held in
 * this module's memory and nowhere else. A reload forgets it.
 *
 * The console is open only after the server gave a good answer to one signed-in
 * read. Every other answer keeps it closed, with a fixed text that says which one it
 * was: no token, server text or exception goes into a message. Ending a session
 * aborts its requests, so an answer that arrives later belongs to no page. This is
 * for setup and test; it is not company sign-in (`oidcSignIn.ts`).
 */
import { setV1TokenSource, V1_BASE, V1NotSignedInError } from "./v1.ts";

export type ConnectionState =
  | { kind: "closed"; error: string | null }
  | { kind: "checking" }
  | { kind: "open"; session: number; tenant: string; role: string };

export const TIMEOUT_SECONDS = 10;

const TEXT = {
  empty: "Enter an access token.",
  notAToken: "This is not an access token. Paste the token alone: no spaces, no line breaks and no word in front of it.",
  refused: "The server refused this token. Check that it is complete and has not expired.",
  unreachable: "The server could not be reached, so the token was not checked. Check the connection and try again.",
  timedOut: `The server did not answer within ${TIMEOUT_SECONDS} seconds, so the token was not checked. Try again.`,
  malformed: "The answer did not come from a SignalGrid server, or it could not be read. The token was not accepted.",
  ended: "The server no longer accepts this token. Enter a token to connect again.",
  unconfirmed: "The server refused a page and did not confirm the token again, so the console was closed. Enter a token to connect again.",
} as const;

type Answer = { ok: true; tenant: string; role: string } | { ok: false; refused: boolean; error: string };

const no = (error: string, refused = false): Answer => ({ ok: false, refused, error });
const text = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** The one signed-in read: who does the server say this token is? */
async function ask(token: string, ended: AbortSignal, timeoutMs: number): Promise<Answer> {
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
    if (res.status !== 200) return no(`The server answered with an error (HTTP ${res.status}), so the token was not checked. Try again.`);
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

export function createConnection({ timeoutMs = TIMEOUT_SECONDS * 1000 } = {}) {
  let state: ConnectionState = { kind: "closed", error: null };
  let current: { token: string; stop: AbortController } | null = null;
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
    ended?.stop.abort(new V1NotSignedInError());
    show({ kind: "closed", error });
  }

  async function connect(typed: string): Promise<void> {
    const token = typed.trim();
    if (!token) return close(TEXT.empty);
    // Checked here because a header takes nothing else, and the browser's own error would repeat it.
    if (!/^[\x21-\x7e]+$/.test(token)) return close(TEXT.notAToken);

    close(null);
    const mine = { token, stop: new AbortController() };
    current = mine;
    show({ kind: "checking" });
    const answer = await ask(token, mine.stop.signal, timeoutMs);
    if (current !== mine) return;
    if (!answer.ok) return close(answer.error);

    let asking = false;
    async function refused(status: 401 | 403): Promise<void> {
      if (current !== mine) return;
      if (status === 401) return close(TEXT.ended);
      // A 403 can also mean "this role may not read this page". Only a token the server
      // still knows keeps the console open; no answer closes it.
      if (asking) return;
      asking = true;
      const again = await ask(token, mine.stop.signal, timeoutMs);
      asking = false;
      if (current === mine && !again.ok) close(again.refused ? TEXT.ended : TEXT.unconfirmed);
    }
    setV1TokenSource(() => (current === mine ? token : null), { signal: mine.stop.signal, refused });
    show({ kind: "open", session: ++sessions, tenant: answer.tenant, role: answer.role });
  }

  return {
    connect,
    disconnect: () => close(null),
    getState: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The console's one connection. Nothing is registered until someone connects. */
export const connection = createConnection();
