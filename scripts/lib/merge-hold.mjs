// THE SHARED MERGE HOLD. One branch, lane/merge-hold, records whether mainline is
// frozen. Its tip commit's subject starts with HOLD (frozen) or RELEASE (open); a
// hold is released by pushing a RELEASE commit on top, never by deleting the ref,
// so the branch history is the audit log of every window. SIGNALGRID_MERGE_HOLD=1
// holds locally. Fail-closed: a ref that cannot be read, or a subject that is
// neither word, counts as HELD. Only a readable, absent ref or a RELEASE tip opens it.
//
// THE LEASE (#2637). #2481 was left with no RELEASE and a hold with no end freezes
// mainline for good. A HOLD therefore carries `HOLD until <ISO-8601 with zone>`, at
// most MERGE_HOLD_LEASE_MS after the HOLD commit's committer time. ONLY that explicit,
// well-formed `until` can expire: a hold past it reads OPEN, but as `expired: true`
// (NOT a release) with a `raiseHand` request naming the Mac lane, so the lapse is
// never mistaken for a RELEASE. A HOLD with NO `until` (every real hold today:
// `HOLD automatic Mac window #2690 ...`, with windows measured up to 179 minutes)
// NEVER opens by lease: it stays `held: true` forever, and once its commit time + the
// lease has passed it additionally reads `stale: true` with the same `raiseHand`
// signal. A stale hold raises a hand; it never opens. The function stays pure: the
// wall clock is the caller's `now` (epoch ms, read at the edge) and the commit time
// comes from `commitTimeOf(sha)` (epoch ms or null). Every doubt keeps it held:
// unparseable or impossible `until`, `until` beyond the lease or before the commit,
// unreadable or out-of-range commit time, a commit time after `now`, a bad `now`.
// An UNREADABLE ref stays held with no expiry: with the tip unread there is no
// trustworthy commit time to measure a lease from (a deliberate deviation from #2637).
export const MERGE_HOLD_REF = "refs/heads/lane/merge-hold";
export const MERGE_HOLD_LEASE_MS = 90 * 60 * 1000;
const MAX_MS = 8.64e15; // the Date range; beyond it a number is not a time
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const usable = (n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= MAX_MS;
const iso = (ms) => (usable(ms) ? new Date(ms).toISOString() : "an out-of-range time");
// Parse an `until` to epoch ms, or NaN. The date fields are checked by round-trip so
// 2027-02-29 fails closed instead of rolling over to March.
function parseUntil(text) {
  const m = ISO.exec(text);
  if (!m) return NaN;
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map((v) => (v === undefined ? 0 : Number(v)));
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d) return NaN;
  if (h > 23 || mi > 59 || se > 59) return NaN;
  const off = /^[+-](\d{2}):(\d{2})$/.exec(m[7]);
  if (off && (Number(off[1]) > 23 || Number(off[2]) > 59)) return NaN;
  const ms = Date.parse(text);
  return usable(ms) ? ms : NaN;
}

function holdLease({ subject, sha, now, commitTimeOf }) {
  const tag = `${MERGE_HOLD_REF} @ ${sha.slice(0, 8)}`;
  const held = (why) => ({ held: true, why: `${tag} holds mainline: ${subject} (${why})` });
  if (!usable(now)) return held("no usable clock; lease unverifiable, counts as held");
  const c = typeof commitTimeOf === "function" ? commitTimeOf(sha) : null;
  if (!usable(c)) return held("commit time unreadable; lease unverifiable, counts as held");
  if (c > now) return held(`commit time ${iso(c)} is in the future; counts as held`);
  const hand = (blocked) => ({
    who: "mac lane",
    doing: `reading ${MERGE_HOLD_REF}`,
    blocked,
    need: `the Mac lane to push RELEASE (or a fresh HOLD until <ISO>) on ${MERGE_HOLD_REF}`,
  });
  if (!/^HOLD until(?=\s|$)/.test(subject)) {
    const lapse = c + MERGE_HOLD_LEASE_MS;
    if (now <= lapse) return held("no `until`: held until a RELEASE, never by lease");
    return {
      held: true, stale: true,
      why: `${tag} is a STALE HOLD, still HELD: no \`until\`, so it never expires; ${MERGE_HOLD_LEASE_MS / 60000} minutes from its commit passed at ${iso(lapse)}, now ${iso(now)}; waiting for RELEASE or the owner: ${subject}`,
      raiseHand: hand(`the HOLD at ${sha} has no \`until\` and has run past ${MERGE_HOLD_LEASE_MS / 60000} minutes (${iso(lapse)}) with no RELEASE pushed`),
    };
  }
  const m = /^HOLD until (\S+)/.exec(subject);
  const ms = m ? parseUntil(m[1]) : NaN;
  if (!Number.isFinite(ms)) return held("`until` is missing, impossible, or not an ISO-8601 timestamp with zone; counts as held");
  if (ms < c) return held("`until` is before the HOLD commit; counts as held");
  if (ms - c > MERGE_HOLD_LEASE_MS) return held(`\`until\` is more than ${MERGE_HOLD_LEASE_MS / 60000} minutes after the commit; counts as held`);
  if (now <= ms) return held(`lease live until ${iso(ms)}`);
  return {
    held: false, expired: true,
    why: `${tag} is an EXPIRED HOLD (not a RELEASE): explicit lease ended ${iso(ms)}, now ${iso(now)}: ${subject}`,
    raiseHand: hand(`the HOLD at ${sha} lapsed at ${iso(ms)} with no RELEASE pushed`),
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
