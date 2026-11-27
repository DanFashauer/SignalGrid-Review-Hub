// THE SHARED MERGE HOLD. One branch, lane/merge-hold, records whether mainline is
// frozen. Its tip commit's subject starts with HOLD (frozen) or RELEASE (open); a
// hold is released by pushing a RELEASE commit on top, never by deleting the ref,
// so the branch history is the audit log of every window. SIGNALGRID_MERGE_HOLD=1
// holds locally. Fail-closed: a ref that cannot be read, or a subject that is
// neither word, counts as HELD. Only a readable, absent ref or a RELEASE tip opens it.
//
// THE LEASE (#2637). #2481 was left with no RELEASE and a hold with no end freezes
// mainline for good. A HOLD therefore carries `HOLD until <ISO-8601 with zone>`, at
// most MERGE_HOLD_LEASE_MS after the HOLD commit's committer time. A hold that has
// run past its lease reads OPEN, but as `expired: true` (NOT a release) with a
// `raiseHand` request naming the Mac lane, so the lapse is never mistaken for a
// RELEASE. The function stays pure: the wall clock is the caller's `now` (epoch ms,
// read at the edge) and the commit time comes from `commitTimeOf(sha)` (epoch ms or
// null). The lease only ever OPENS on a fully readable, sane HOLD; every doubt keeps
// it held: no/unparseable `until`, `until` beyond the lease or before the commit,
// unreadable commit time, a commit time after `now`, a non-finite `now`.
// A HOLD with no `until` (legacy) gets the same cap measured from its commit time.
// An UNREADABLE ref stays held with no expiry: with the tip unread there is no
// trustworthy commit time to measure a lease from.
export const MERGE_HOLD_REF = "refs/heads/lane/merge-hold";
export const MERGE_HOLD_LEASE_MS = 90 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const iso = (ms) => new Date(ms).toISOString();

function holdLease({ subject, sha, now, commitTimeOf }) {
  const tag = `${MERGE_HOLD_REF} @ ${sha.slice(0, 8)}`;
  const held = (why) => ({ held: true, why: `${tag} holds mainline: ${subject} (${why})` });
  if (typeof now !== "number" || !Number.isFinite(now)) return held("no usable clock; lease unverifiable, counts as held");
  const c = typeof commitTimeOf === "function" ? commitTimeOf(sha) : null;
  if (typeof c !== "number" || !Number.isFinite(c)) return held("commit time unreadable; lease unverifiable, counts as held");
  if (c > now) return held(`commit time ${iso(c)} is in the future; counts as held`);
  let until = c + MERGE_HOLD_LEASE_MS, kind = "no `until` (legacy), lease capped from commit time";
  if (/^HOLD until(?=\s|$)/.test(subject)) {
    const m = /^HOLD until (\S+)/.exec(subject);
    const ms = m && ISO.test(m[1]) ? Date.parse(m[1]) : NaN;
    if (!Number.isFinite(ms)) return held("`until` is missing or not an ISO-8601 timestamp with zone; counts as held");
    if (ms < c) return held("`until` is before the HOLD commit; counts as held");
    if (ms - c > MERGE_HOLD_LEASE_MS) return held(`\`until\` is more than ${MERGE_HOLD_LEASE_MS / 60000} minutes after the commit; counts as held`);
    until = ms; kind = "`until` honoured";
  }
  if (now <= until) return held(`lease live until ${iso(until)}`);
  return {
    held: false, expired: true,
    why: `${tag} is an EXPIRED HOLD (not a RELEASE): lease ended ${iso(until)} (${kind}), now ${iso(now)}: ${subject}`,
    raiseHand: {
      who: "mac lane",
      doing: `reading ${MERGE_HOLD_REF}`,
      blocked: `the HOLD at ${sha} lapsed at ${iso(until)} with no RELEASE pushed`,
      need: `the Mac lane to push RELEASE (or a fresh HOLD until <ISO>) on ${MERGE_HOLD_REF}`,
    },
  };
}

export function mergeHoldState({ env, lsRemote, subjectOf, commitTimeOf, now }) {
  if (env.SIGNALGRID_MERGE_HOLD === "1") return { held: true, why: "SIGNALGRID_MERGE_HOLD=1 in this environment" };
  if (lsRemote.code !== 0) return { held: true, why: `${MERGE_HOLD_REF} could not be read (git ls-remote exit ${lsRemote.code}); unknown counts as held, with no lease because no commit time is known` };
  const sha = lsRemote.out.trim().split(/\s+/)[0] || "";
  if (!sha) return { held: false, why: `no ${MERGE_HOLD_REF} on origin` };
  if (!/^[0-9a-f]{40}$/.test(sha)) return { held: true, why: `${MERGE_HOLD_REF} answered an unreadable sha; unknown counts as held` };
  const subject = subjectOf(sha);
  if (subject === null) return { held: true, why: `${MERGE_HOLD_REF} @ ${sha} could not be fetched; unknown counts as held` };
  if (/^RELEASE\b/.test(subject)) return { held: false, why: `${MERGE_HOLD_REF} @ ${sha.slice(0, 8)} is released: ${subject}` };
  if (/^HOLD\b/.test(subject)) return holdLease({ subject, sha, now, commitTimeOf });
  return { held: true, why: `${MERGE_HOLD_REF} @ ${sha.slice(0, 8)} tip is neither HOLD nor RELEASE (${JSON.stringify(subject)}); counts as held` };
}
