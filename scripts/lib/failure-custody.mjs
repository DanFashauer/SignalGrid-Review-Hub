// Failure custody: one new attempt of the SAME work, or a hold (issue #297).
// Pure: no I/O, child processes, clock reads or input mutation. The caller supplies
// readback facts, including owner expiry evaluated using its injected time.

/**
 * @typedef {object} FailureRecord
 * @property {string} stage
 * @property {string} cause
 * @property {number|string|null} issue
 * @property {string|null} workId Null means no affected work was selected.
 * @property {number} attempt Nonnegative safe integer, with room for one increment.
 * @property {string} head Full 40-hex commit ID; anything else holds as head-unknown.
 * @property {unknown} custody
 * @property {unknown} evidence
 */

/**
 * @typedef {object} CustodyReadback
 * @property {"running"|"exited"|"expired"|"unknown"} ownerState
 * @property {"none"|"settled"|"unknown"} remoteEffects
 * @property {string} currentHead
 * @property {{name: string, available: boolean, privacyScope: "public"|"private", capacity: number}[]} destinations
 * @property {"public"|"private"} privacy
 * @property {"none"|"security"|"policy"|"publication"} refusal
 * @property {boolean} transient
 * @property {boolean} delivered
 */

const hold = (reason) => ({ decision: "hold", reason });
const nonempty = (value) => typeof value === "string" && value.trim().length > 0;
// Same full commit ID shape the GitLab readers verify (gitlab-git-read, claim writer):
// exactly 40 lowercase hex, never the all-zero ID. Abbreviated, padded, uppercase or
// placeholder markers are unresolved identity and hold.
const COMMIT_ID = /^(?!0{40}$)[0-9a-f]{40}$/;
const commitId = (value) => typeof value === "string" && COMMIT_ID.test(value);

/**
 * Readback, never failure text, establishes whether the work may move. Stage,
 * cause, custody and evidence describe the failure; they cannot override a hold.
 * Guards are ordered: unsettled facts and refusals precede destination selection.
 * The returned destination is its name; capacity is the available numeric slots.
 *
 * @param {FailureRecord} failure
 * @param {CustodyReadback} facts
 * @returns {{decision: "takeover", destination: string, attempt: number, workId: string, issue: number|string|null}|{decision: "hold", reason: string}}
 */
export function decideFailureCustody(failure, facts) {
  if (!["none", "settled"].includes(facts.remoteEffects)) return hold("remote-effects-unknown");
  if (facts.ownerState === "running") return hold("owner-running");
  if (!["exited", "expired"].includes(facts.ownerState)) return hold("owner-unknown");
  if (["security", "policy", "publication"].includes(facts.refusal)) return hold(`${facts.refusal}-refusal`);
  if (facts.refusal !== "none") return hold("refusal-unknown");
  if (!commitId(failure.head) || !commitId(facts.currentHead)) return hold("head-unknown");
  if (failure.head !== facts.currentHead) return hold("head-changed");
  if (facts.delivered === true) return hold("already-delivered");
  if (facts.delivered !== false) return hold("delivery-unknown");
  if (!nonempty(failure.workId)) return hold(facts.transient === true ? "no-replacement" : "no-work");
  if (!Number.isSafeInteger(failure.attempt) || failure.attempt < 0 || failure.attempt >= Number.MAX_SAFE_INTEGER) return hold("invalid-attempt");
  if (!["public", "private"].includes(facts.privacy)) return hold("privacy-unknown");

  const destination = Array.isArray(facts.destinations) ? facts.destinations.find((d) => d
    && nonempty(d.name) && d.available === true && Number.isFinite(d.capacity) && d.capacity > 0
    && ["public", "private"].includes(d.privacyScope)
    && (facts.privacy === "public" || d.privacyScope === "private")) : null;
  if (!destination) return hold("no-eligible-destination");
  return {
    decision: "takeover", destination: destination.name, attempt: failure.attempt + 1,
    workId: failure.workId, issue: failure.issue,
  };
}
