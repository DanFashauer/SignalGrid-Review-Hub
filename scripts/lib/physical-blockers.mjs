// DR-067: what stays with the owner is only what a session cannot physically do or grant. One leaf module so the
// objective loop (which emits `physical`), the raised-hands page (which groups by it) and the hand gates agree.
//
// The vocabulary is CLOSED: a parked row's blocker counts as physical only when it names one of these whole words
// (case-insensitive); free text is never read for intent. A blocker that names none is the brain's, which is the
// page's default for an owner-addressed item. The words are the record's own: a lab, a host (VM, hosting), a pilot,
// a credential (secret, token, password), hardware, the owner's own Terminal, a paid provider or budget (Premium).
export const PHYSICAL_BLOCKER_WORDS = Object.freeze(["lab", "sandbox", "host", "hosts", "hosting", "vm", "pilot", "pilots", "credential", "credentials", "secret", "secrets", "token", "password", "hardware", "terminal", "budget", "paid", "premium"]);
const RE = new RegExp(`(?<![A-Za-z0-9_-])(?:${PHYSICAL_BLOCKER_WORDS.join("|")})(?![A-Za-z0-9_-])`, "i");

/** Criterion escalations the record itself keeps with the owner: DR-067 ruling 1 ("the attestation remains the owner's
 *  to write ... his statement about the world"). A closed id list, not a reading of the ask text. */
export const OWNER_STATEMENT_ESCALATIONS = Object.freeze(["owner-real-in-hand"]);

/** `kind` is the marker kind ("lab" | "owner"). BLOCKED ON LAB is a lab grant by its own marker kind. */
export function blockerIsPhysical(kind, blocker) {
  if (kind === "lab") return true;
  return kind === "owner" && typeof blocker === "string" && RE.test(blocker);
}

/**
 * Is this owner escalation physical? The field it carries wins (true or anything else: the reader names a malformed
 * one). A state derived before the field existed has none, so it is derived from what the state itself records: the
 * parked row's marker kind and blocker, or the closed statement ids. Anything else is not physical (the brain's).
 * @returns {true | undefined | unknown} true, undefined (not physical), or the carried malformed value
 */
export function escalationPhysical(e, awaiting = []) {
  if (e && Object.hasOwn(e, "physical")) return e.physical;
  const id = String(e?.id ?? "");
  if (OWNER_STATEMENT_ESCALATIONS.includes(id)) return true;
  const m = /^awaiting-owner-row-(.+)$/.exec(id);
  if (!m) return undefined;
  const row = (Array.isArray(awaiting) ? awaiting : []).find((a) => String(a?.rowId) === m[1]);
  return row && blockerIsPhysical(row.kind, row.blocker) ? true : undefined;
}
