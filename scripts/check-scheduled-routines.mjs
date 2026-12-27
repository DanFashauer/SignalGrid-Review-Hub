#!/usr/bin/env node
// Scheduled-routine registry gate (ai-ops next-work; NIST AI RMF's "explicitly
// defined human roles for AI oversight", made executable). Every always-on
// agent lane must be DECLARED — cadence, the human who authorized it, its
// write scope, its escalation boundary, and where its firing evidence lands —
// and the declaration must cohere with the evidence.
//
// WHAT THIS HONESTLY DOES NOT DO: read the live account scheduler. It gates
// the committed declaration (docs/agent/scheduled-routines.json) and the
// heartbeat artifacts (artifacts/agent-heartbeats/); the registry records the
// date it was transcribed from the live scheduler, and re-transcription is a
// manual act by the operating session.
//
// The reported/fatal split follows check-sim-requests and check-lane-messages:
//   FATAL   — incoherence: a routine with no authorizer, no write scope, or an
//             undeclared-missing heartbeat path; a heartbeat file with no
//             registry entry; an org-roster `producedByRoutine` naming an id
//             the registry lacks.
//   REPORTED, exit 0 — a heartbeat older than the declared cadence tolerance,
//             or a declared routine that has not yet written its first
//             heartbeat: the lanes are not always awake, but silence is never
//             silent.
//
// THREE RULES ADDED 2026-09-06, each because the gate printed a green headline
// over a lane that was not running:
//
//   1. UNDECLARED RETIREMENT (FATAL). `live-sync-loop-keeper` was declared
//      ALWAYS-ON on 2026-07-27 and produced zero firing evidence for its whole
//      41-day life — `git log --all -- artifacts/agent-heartbeats/live-sync-loop-keeper.json`
//      returned nothing — while this gate reported it, and exited 0. A lane that
//      has NEVER ONCE fired is not an asleep lane; it is a retirement nobody
//      declared, and "asleep" is the reading that let it sit. So: never fired,
//      no `status`, and authorized more than NEVER_FIRED_FATAL_HOURS ago is
//      FATAL. Two honest escapes, both of which say the true thing out loud:
//        · `status: "retired"` — the trigger is off (nightly-build-agent's shape).
//        · `status: "awaiting-activation"` — declared, authorized, and not yet
//          installed. It needs `awaitingReason` and `awaitingSince`, is REPORTED
//          rather than fatal, and goes FATAL once `awaitingSince` is more than
//          AWAITING_FATAL_DAYS old: "waiting" is a state with a shelf life, and
//          a permanent one is the same undeclared retirement wearing a label.
//          It also needs `fallbackAtBound` from its first day (lesson L24), so
//          a silent owner cannot turn the bound into a red on every later run:
//          {action: "retire-with-evidence", by, reason} is APPLIED at the bound
//          (the row is treated as retired from that instant; a row with a null
//          heartbeatPath cannot take this one, because the GitLab review reads
//          no branch evidence for a new row), or
//          {action: "extend", signedBy, signedOn, until} carries it to `until`,
//          signed by the row's own authorizedBy. Applied fallbacks are REPORTED.
//      A routine whose FIRST fire is still inside its cadence tolerance is
//      untouched by all of this — that case is young, not absent.
//      `status: "active"` is NOT an escape: a declaration is not evidence, and a
//      row that asserts it is running while nothing has ever run is the exact
//      claim this rule exists to disbelieve.
//
//   2. LAUNCHD TRIGGER PARITY (FATAL). Two fields — `trigger` and `binding` —
//      were read by nothing. For the four `trig_*` account triggers that is
//      unavoidable and the header above says so. But `mac-lane-tick`'s trigger
//      names a launchd label AND the installer that creates it, and both halves
//      are in this tree: for any `trigger` beginning `launchd:`, the label must
//      equal `LABEL=` in the installer the trigger names, and `cron` must imply
//      exactly the installer's `INTERVAL_SECONDS`. Deliberately NOT extended to
//      `trig_*`: this tree cannot read the account scheduler, and a gate that
//      reports a permanent expected condition is one everyone learns to scroll
//      past. A parse that finds neither field is FATAL, not skipped — "could not
//      read the installer" is not "the installer agrees".
//
//   3. TOLERANCE vs CADENCE (FATAL). `mac-lane-steward-duty-cycle` moved from a
//      4-hourly to an hourly cron on 2026-09-05 and kept its 4h tolerance, so
//      three consecutive missed fires were silent — on the very routine whose
//      job is escalating another routine's absence. The bound:
//
//          cadenceToleranceHours <= max(3 x cron interval, 3h)
//
//      THREE MISSED FIRES is the multiple: two is inside the ordinary jitter of
//      a laptop that closed its lid, four is a working day of silence. The 3h
//      FLOOR is there because a sub-hourly cadence would otherwise demand a
//      tolerance no real host can hold — `mac-lane-tick` runs every 5 minutes
//      on a Mac that sleeps, and a sub-hour bound on it would report a lane that is
//      simply lunch-hour asleep. A flaky gate gets switched off, so the floor is
//      part of the rule rather than an exception to it. Hourly cron: 3h passes,
//      4h fails. A cron shape this gate cannot parse is FATAL — an unreadable
//      cadence cannot bound anything, and skipping it is the fail-open direction.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainModule } from "./lib/is-main.mjs";
import { clockVerdictsBlock } from "./lib/clock-gate-scope.mjs";

const REGISTRY = "docs/agent/scheduled-routines.json";
const HEARTBEATS_DIR = "artifacts/agent-heartbeats";
const ROSTER = "docs/agent/org-roster.json";
const OUTSIDE_GITLAB_REVIEW = Symbol("original GitHub retirement audit");
const DECISION_RECORDS = "docs/DECISION_RECORDS.md";

/** The one repository a retired lane's historical evidence, and so a retirement-audit closure, may name: the
 *  project's original GitHub repository. A closure is bound to this exact repository, never to a host —
 *  any other repository, on github.com or elsewhere, must be audited, not closed. Widening it is a reviewed
 *  code change, not a registry edit. */
const HISTORICAL_GITHUB_REPOSITORY = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)DanFashauer\/SignalGrid-Review-Hub(?:\.git)?$/i;
const CLOSURE_KEYS = ["reason", "decisionRecord", "closedOn"];
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Pure: why a retired row's `retiredEvidence.neverFiredNote` cannot stand ([] = it stands). The note is a
 *  dated line ("YYYY-MM-DD: <40+ characters>") a reviewer wrote after checking that the row never fired, or
 *  that it fired and never committed a heartbeat (the note must say which). It
 *  only quiets the "retired, no heartbeat" report; a heartbeat at the declared path still overrules it, and
 *  a heartbeat after retiredAt is still FATAL through the retired-heartbeat rule. #586 */
export function neverFiredNoteProblems(name, r, retiredAt, heartbeats, now = Date.now()) {
  const note = r.retiredEvidence?.neverFiredNote;
  if (note === undefined) return [];
  const why = (text) => `${name}: retiredEvidence.neverFiredNote refused — ${text}`;
  if (r.status !== "retired") return [why("only a retired routine can be acknowledged as never having fired")];
  if (typeof r.heartbeatPath !== "string" || !r.heartbeatPath) return [why("the row declares no heartbeat path, so there is nothing for \"never fired\" to be checked against")];
  if (heartbeats[r.heartbeatPath] !== undefined) return [why(`a heartbeat exists at ${r.heartbeatPath}, so the routine did fire`)];
  const m = typeof note === "string" ? /^(\d{4}-\d{2}-\d{2}): (.+)$/.exec(note) : null;
  if (!m || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`)) || utcDay(Date.parse(`${m[1]}T00:00:00Z`)) !== m[1]) return [why('it must read "YYYY-MM-DD: <what was checked>" with a real date')];
  if (m[2].trim().length < 40) return [why("its text is too short for a reviewer to weigh (40+ characters)")];
  if (!Number.isFinite(retiredAt) || m[1] < utcDay(retiredAt)) return [why(`its date ${m[1]} must be on or after the row's retiredAt — a note cannot predate the retirement it records`)];
  if (m[1] > utcDay(now)) return [why(`its date ${m[1]} is in the future`)];
  return [];
}

/** Findings that stop `retiredEvidence.auditClosure` from being accepted; empty means it stands.
 *  The closure cites a decision record stating that the evidence repository could not be reached, so the audit
 *  it replaces cannot be performed. The record is a proposal that takes effect only by the owner's merge; this
 *  gate reads the merged tree and never treats a closure as evidence of silence. */
function auditClosureProblems(name, r, retiredAt, readFile) {
  const c = r.retiredEvidence.auditClosure;
  const bad = [];
  const why = (m) => bad.push(`${name}: retiredEvidence.auditClosure refused — ${m}`);
  if (c === null || typeof c !== "object" || Array.isArray(c)) { why("it must be an object {reason, decisionRecord, closedOn}"); return bad; }
  const extra = Object.keys(c).filter((k) => !CLOSURE_KEYS.includes(k));
  if (extra.length) why(`unknown field(s) ${extra.join(", ")}`);
  if (c.reason !== "forge-terminated") why('reason must be exactly "forge-terminated"');
  // Round-tripping is the format check and the calendar check at once: 2026-02-31 and 2026-12-04T00:00Z both fail it.
  const closedOn = Date.parse(c.closedOn);
  if (!Number.isFinite(closedOn) || utcDay(closedOn) !== c.closedOn) why("closedOn must be a real YYYY-MM-DD date");
  else if (c.closedOn > utcDay(Date.now())) why(`closedOn ${c.closedOn} is in the future`);
  else if (!Number.isFinite(retiredAt) || c.closedOn < utcDay(retiredAt)) why(`closedOn ${c.closedOn} must be on or after the row's retiredAt — an audit cannot be closed before the retirement it audits`);
  const url = r.retiredEvidence.repositoryUrl;
  if (typeof url !== "string" || HISTORICAL_GITHUB_REPOSITORY.exec(url)?.[0] !== url) why("retiredEvidence.repositoryUrl must name the original GitHub DanFashauer/SignalGrid-Review-Hub repository — evidence on any other repository, GitLab and the rest of github.com included, must be audited, not closed");
  if (!/^DR-\d{3}$/.test(c.decisionRecord ?? "")) { why("decisionRecord must name a record like DR-068"); return bad; }
  let text;
  try { text = readFile(DECISION_RECORDS); } catch (e) { why(`could not read ${DECISION_RECORDS} (${e.message}) — a closure whose record cannot be read is not cited`); return bad; }
  const record = String(text).split(/\n## (?=DR-\d+)/).slice(1).find((chunk) => chunk.startsWith(`${c.decisionRecord} `) || chunk.startsWith(`${c.decisionRecord}\u2014`));
  if (!record) { why(`${c.decisionRecord} is not a record in ${DECISION_RECORDS}`); return bad; }
  const lines = record.split(/\r?\n/);
  // A mention is not a decision: the record must carry this exact line for this routine.
  if (!lines.includes(`Closes-retirement-audit: ${name}`)) why(`${c.decisionRecord} carries no line "Closes-retirement-audit: ${name}", so it does not close this routine's audit`);
  // No "accepted" status is demanded: a proposed record is accepted by the owner's merge of the tree this gate reads.
  const status = lines.find((line) => line.startsWith("**Status"));
  if (status === undefined) why(`${c.decisionRecord} has no **Status line, so it cannot be read as still standing`);
  else if (/rejected|struck|superseded/i.test(status)) why(`${c.decisionRecord} is marked rejected, struck or superseded in its status line`);
  return bad;
}

/** A heartbeat may run a few minutes ahead of this clock (two hosts); further is a broken clock. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Never fired for longer than this, with no status, is an undeclared retirement (rule 1). */
export const NEVER_FIRED_FATAL_HOURS = 168; // seven days

/** `awaiting-activation` older than this stops being a wait and becomes a retirement (rule 1). */
export const AWAITING_FATAL_DAYS = 30;

/** cadenceToleranceHours ceiling = max(MULTIPLE x interval, FLOOR) — see rule 3 above. */
export const TOLERANCE_MULTIPLE = 3;
export const TOLERANCE_FLOOR_HOURS = 3;

/** An ACTIVE routine whose heartbeat is older than this many tolerances is FATAL unless staleHold covers it. */
export const STALE_FATAL_MULTIPLE = 3;

/** The statuses this registry knows. `active` is a declaration, never an escape from rule 1. */
export const KNOWN_STATUSES = ["active", "retired", "awaiting-activation"];

/** Why an awaiting row's `fallbackAtBound` says nothing usable, or null when it does. */
export function fallbackProblem(r) {
  const f = r.fallbackAtBound;
  const day = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s ?? "") ? Date.parse(s) : NaN);
  if (f?.action === "retire-with-evidence") {
    return f.by && typeof f.reason === "string" && f.reason.length >= 40 ? null : "a retire-with-evidence fallback needs `by` and a `reason` of 40+ characters";
  }
  if (f?.action === "extend") {
    // An unparseable day is NaN, and every comparison with NaN is false: refused.
    return f.signedBy && f.signedBy === r.authorizedBy && day(f.signedOn) <= Date.now() && day(f.until) > day(f.signedOn)
      ? null : "an extend fallback needs `signedBy` equal to the row's authorizedBy, a past `signedOn` and a later `until` (YYYY-MM-DD)";
  }
  return 'it must be {action: "retire-with-evidence"} or {action: "extend"}';
}

/**
 * Pure: the interval a 5-field cron implies, in hours, or null when this gate cannot
 * read the shape. Null is FATAL at the call site, never a skip — a cadence nobody can
 * read cannot bound a tolerance, and "unparseable" reading as "fine" is fail-open.
 *
 * Handles the shapes this registry actually uses and refuses the rest by design:
 *   `*\/30 * * * *` -> 0.5   `24 * * * *` -> 1   `0 13 * * *` -> 24   `0 9 * * 1` -> 168
 */
export function cronIntervalHours(cron) {
  if (typeof cron !== "string") return null;
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [min, hour, dom, mon, dow] = f;
  const step = (field) => (/^\*\/(\d+)$/.test(field) ? Number(/^\*\/(\d+)$/.exec(field)[1]) : null);
  const fixed = (field) => /^\d+$/.test(field);
  const minStep = step(min);
  const hourStep = step(hour);
  if (min === "*" && hour === "*") return 1 / 60;
  if (minStep !== null && hour === "*") return minStep > 0 ? minStep / 60 : null;
  if (fixed(min) && hour === "*") return 1;
  if (fixed(min) && hourStep !== null) return hourStep > 0 ? hourStep : null;
  if (fixed(min) && fixed(hour)) {
    if (dom === "*" && mon === "*" && dow === "*") return 24;
    if (dom === "*" && mon === "*" && /^[0-7](-[0-7])?$/.test(dow)) return 168;
    return null;
  }
  return null;
}

/** Pure: the widest tolerance a cadence of `intervalHours` may declare. */
export function toleranceCeilingHours(intervalHours) {
  return Math.max(TOLERANCE_MULTIPLE * intervalHours, TOLERANCE_FLOOR_HOURS);
}

/** Pure: the launchd label and the installer path a `launchd:` trigger names. */
export function parseLaunchdTrigger(trigger) {
  const label = /^launchd:([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(trigger ?? "")?.[1];
  const installer = /installed by ([A-Za-z0-9._/-]+\.sh)/.exec(trigger ?? "")?.[1];
  return { label, installer };
}

/** Pure: `LABEL=` and `INTERVAL_SECONDS=` as the installer shell script declares them. */
export function parseInstaller(text) {
  const l = /^LABEL=(?:"([^"]*)"|'([^']*)'|(\S+))\s*$/m.exec(text ?? "");
  const i = /^INTERVAL_SECONDS=(\d+)\s*$/m.exec(text ?? "");
  return {
    label: l ? (l[1] ?? l[2] ?? l[3]) : undefined,
    intervalSeconds: i ? Number(i[1]) : undefined,
  };
}

export function auditScheduledRoutines(registry, heartbeats, rosterText, listHeads = listRetiredHeads, readInstaller = defaultReadInstaller, listForgeHeads = listCurrentForgeHeads) {
  const fatal = [];
  const reported = [];
  // The fatal findings whose ONLY cause is the wall clock passing a bound on another lane's routine
  // (30 days awaiting, 168h never fired). scopeClockFindings() reports them on a pull request.
  const clockFatal = [];
  // Retirement audits closed by a decision record (original repository unreachable), never verified silent.
  const closedAudits = [];
  // Retired rows with no heartbeat whose dated neverFiredNote stands: printed by name, not REPORTED (#586).
  const acknowledgedNeverFired = [];
  const routines = registry?.routines;
  if (!Array.isArray(routines)) return { fatal: [`${REGISTRY} carries no routines array`], reported, clockFatal, closedAudits, acknowledgedNeverFired };
  if (!registry.transcribedFrom) {
    fatal.push("the registry does not record when it was transcribed from the live scheduler — an undated transcription is a guess");
  }
  const ids = new Set();
  for (const declared of routines) {
    let r = declared;
    const name = r.id ?? "<no id>";
    if (!r.id) fatal.push("a routine has no id");
    else if (ids.has(r.id)) fatal.push(`duplicate routine id ${r.id}`);
    else ids.add(r.id);
    if (!r.cron) fatal.push(`${name}: no cadence declared`);
    if (!r.authorizedBy) fatal.push(`${name}: no authorizing human — consent is never inferred, and a lane nobody authorized does not run`);
    if (!r.authorizationEvidence) fatal.push(`${name}: authorization has no evidence basis`);
    if (!r.writeScope) fatal.push(`${name}: no write scope — an agent lane with unstated write access is unbounded by definition`);
    if (!r.escalationBoundary) fatal.push(`${name}: no escalation boundary`);
    // A retired routine is a DECLARED shape, not a deleted row: the trigger is
    // disabled on the account, and the registry keeps the row with the date,
    // the human who retired it and the reason, so the history of what ran
    // against this repository never has a hole in it. A retired routine is
    // exempt from cadence reporting (it is supposed to be silent) — but a
    // heartbeat newer than its retirement date means the trigger fired anyway,
    // and that is FATAL: a disabled lane that still runs is worse than one that
    // was never declared.
    if (r.status !== undefined && !KNOWN_STATUSES.includes(r.status)) {
      fatal.push(`${name}: status "${r.status}" is not a shape this registry knows (${KNOWN_STATUSES.join(" | ")})`);
    }
    const awaiting = r.status === "awaiting-activation";
    // The fallback is judged on day 0 and applied at the bound, without a registry edit.
    // A retirement applied here goes through every retired-row rule below.
    const boundAt = Date.parse(r.awaitingSince ?? "") + AWAITING_FATAL_DAYS * 86_400_000;
    const boundIso = Number.isFinite(boundAt) ? new Date(boundAt).toISOString().replace(/\.\d{3}Z$/, "Z") : null;
    const unusable = awaiting ? fallbackProblem(r) : null;
    if (unusable) {
      fatal.push(`${name}: awaiting-activation with no usable fallbackAtBound — ${unusable}. Say what happens when the wait runs out before it does`);
    } else if (awaiting && r.fallbackAtBound.action === "retire-with-evidence") {
      // auditGitLabScheduledRegistry reads branch evidence for one historical row only, so this retirement
      // would turn red at the bound, which is what a fallback exists to prevent.
      if (r.heartbeatPath === null) {
        fatal.push(`${name}: a retire fallback cannot stand on a heartbeat-less row — use an extend fallback or declare a heartbeatPath`);
      }
      if (boundAt < Date.now()) {
        reported.push(`fallback applied: ${name} retire-with-evidence at ${boundIso}`);
        r = { ...r, status: "retired", retiredAt: boundIso, retiredBy: r.fallbackAtBound.by, retiredReason: r.fallbackAtBound.reason };
      }
    }
    const retired = r.status === "retired";
    let retiredAt = NaN;
    if (retired) {
      retiredAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(r.retiredAt ?? "") ? Date.parse(r.retiredAt) : NaN;
      if (Number.isNaN(retiredAt)) fatal.push(`${name}: retired with no ISO retiredAt instant (YYYY-MM-DDTHH:MMZ) — an undated retirement cannot be checked against a later fire, and a date without a time would need slack a sub-daily cadence could fire inside`);
      else if (retiredAt > Date.now()) fatal.push(`${name}: retiredAt ${r.retiredAt} is in the future — a retirement that has not happened yet is not a retirement`);
      if (!r.retiredBy) fatal.push(`${name}: retired with no retiring party named`);
      if (!r.retiredReason || r.retiredReason.length < 40) fatal.push(`${name}: retired with no reason a reviewer can weigh (40+ characters)`);
      // A row that never wrote heartbeats cannot be caught firing through a
      // heartbeat, so it must name the evidence its own write scope leaves
      // (a branch glob on origin) and this gate looks there. A lister that
      // cannot answer is fatal: "could not look" is not "nothing there".
      if (r.heartbeatPath === null) {
        const glob = r.retiredEvidence?.branchGlob;
        if (r.retiredEvidence?.auditClosure !== undefined) {
          // Closed by decision record: the original repository cannot be listed, so listHeads is NOT consulted,
          // valid or not — an invalid closure is fatal, never a fallback to "could not look".
          const problems = auditClosureProblems(name, r, retiredAt, readInstaller);
          if (!glob) problems.push(`${name}: retired with a null heartbeat and no retiredEvidence.branchGlob — a closure does not remove the need to name the evidence the audit would have read`);
          if (problems.length) fatal.push(...problems);
          else {
            // The disabled account trigger could be re-enabled and would then write this glob to the CURRENT
            // forge, so a closed audit still lists it there, and could-not-look stays fatal.
            let heads = null;
            try {
              const listed = listForgeHeads(glob, r.retiredEvidence.repositoryUrl, name);
              if (listed !== OUTSIDE_GITLAB_REVIEW && !Array.isArray(listed)) throw new Error("invalid branch listing");
              heads = listed;
            } catch (e) {
              fatal.push(`${name}: could not list current-forge heads for ${glob} (${e.message}) — a closed retirement audit still refuses to call the lane silent on the live forge when it could not look`);
            }
            if (Array.isArray(heads) && heads.length > 0) {
              fatal.push(`${name}: retirement audit closed, but the current forge carries ${heads.length} head(s) matching ${glob}: ${heads.join(", ")} — either the retired trigger fired again or the namespace was reused; delete them or un-retire the row`);
            } else if (heads !== null) {
              const dr = r.retiredEvidence.auditClosure.decisionRecord;
              closedAudits.push({ name, decisionRecord: dr });
              reported.push(`${name}: retirement audit closed by ${dr}: original forge terminated, post-retirement silence was never verified`);
            }
          }
        } else if (!glob) {
          fatal.push(`${name}: retired with a null heartbeat and no retiredEvidence.branchGlob — with no heartbeat, the branches its write scope names are the only place a post-retirement fire could show, and this row names none`);
        } else {
          let heads;
          try {
            heads = listHeads(glob, r.retiredEvidence.repositoryUrl, name);
            if (heads !== OUTSIDE_GITLAB_REVIEW && !Array.isArray(heads)) throw new Error("invalid branch listing");
          } catch (e) {
            fatal.push(`${name}: could not list origin heads for ${glob} (${e.message}) — this gate refuses to call a retired lane silent when it could not look`);
          }
          if (Array.isArray(heads) && heads.length > 0) {
            fatal.push(`${name}: declared retired at ${r.retiredAt} but origin still carries ${heads.length} head(s) matching ${glob}: ${heads.join(", ")} — either the lane fired after retirement or its branches were never cleaned; delete them or un-retire the row`);
          }
        }
      }
    }
    fatal.push(...neverFiredNoteProblems(name, r, retiredAt, heartbeats));
    if (r.retiredEvidence?.auditClosure !== undefined && (!retired || r.heartbeatPath !== null)) {
      fatal.push(`${name}: retiredEvidence.auditClosure refused — only a retired routine with a null heartbeat can close its branch-evidence retirement audit (a routine that wrote heartbeats is audited through them)`);
    }
    // `awaiting-activation` is the honest escape from rule 1, and it earns that by
    // saying WHY and SINCE WHEN. A day-precision awaitingSince is enough (unlike
    // retiredAt, which must be an instant because a later fire is compared against
    // it); this one is only ever read as an age against a 30-day bound.
    let awaitingDays = NaN;
    if (awaiting) {
      if (!r.awaitingReason || r.awaitingReason.length < 40) {
        fatal.push(`${name}: awaiting-activation with no awaitingReason a reviewer can weigh (40+ characters) — "waiting" with no stated blocker is indistinguishable from a routine nobody looked at`);
      }
      const since = Date.parse(r.awaitingSince ?? "");
      if (!Number.isFinite(since)) {
        fatal.push(`${name}: awaiting-activation with no parseable awaitingSince — an undated wait can never age out, which is the whole point of the bound`);
      } else if (since > Date.now() + FUTURE_SKEW_MS) {
        fatal.push(`${name}: awaitingSince ${r.awaitingSince} is in the FUTURE — a wait that has not started yet is not a wait`);
      } else {
        awaitingDays = (Date.now() - since) / 86_400_000;
        const f = !unusable && r.fallbackAtBound?.action === "extend" ? r.fallbackAtBound : null;
        if (awaitingDays > AWAITING_FATAL_DAYS && retired) {
          // Retired by its own fallback; already reported above.
        } else if (awaitingDays > AWAITING_FATAL_DAYS && f && Date.parse(f.until) > Date.now()) {
          reported.push(`fallback applied: ${name} extend at ${boundIso} (signed by ${f.signedBy} on ${f.signedOn}, until ${f.until})`);
        } else if (awaitingDays > AWAITING_FATAL_DAYS) {
          const msg = `${name}: awaiting-activation since ${r.awaitingSince} — ${awaitingDays.toFixed(1)} days, past the ${AWAITING_FATAL_DAYS}-day bound.${f ? ` The extension signed by ${f.signedBy} ran out on ${f.until}.` : ""} A wait this long is an undeclared retirement wearing a label: install it, or retire the row with evidence.`;
          fatal.push(msg);
          clockFatal.push(msg);
        } else {
          reported.push(`${name}: awaiting-activation since ${r.awaitingSince} (${awaitingDays.toFixed(1)}d of ${AWAITING_FATAL_DAYS}) — ${r.awaitingReason}`);
        }
      }
    }

    // ── Rule 3: the tolerance must be bounded by the cadence it claims to watch ──
    // Skipped only where there is nothing to compare: a retired row (silent by
    // design, and nightly-build-agent declares `cadenceToleranceHours: null`).
    if (!retired && Number.isFinite(r.cadenceToleranceHours) && r.cadenceToleranceHours > 0) {
      const interval = cronIntervalHours(r.cron);
      if (interval === null) {
        fatal.push(`${name}: cron "${r.cron}" is a shape this gate cannot parse, so its ${r.cadenceToleranceHours}h tolerance is bounded by nothing — an unreadable cadence reading as acceptable is the fail-open direction. Teach cronIntervalHours the shape, or state a cadence it knows.`);
      } else {
        const ceiling = toleranceCeilingHours(interval);
        if (r.cadenceToleranceHours > ceiling) {
          fatal.push(`${name}: cron "${r.cron}" fires every ${interval < 1 ? `${Math.round(interval * 60)}min` : `${interval}h`}, but cadenceToleranceHours is ${r.cadenceToleranceHours} — above the ${ceiling}h ceiling (max(${TOLERANCE_MULTIPLE}x interval, ${TOLERANCE_FLOOR_HOURS}h)). ${Math.floor(r.cadenceToleranceHours / interval)} consecutive missed fires would be silent. Move the tolerance with the cadence.`);
        }
      }
    }

    // ── Rule 2: a launchd trigger names two things this tree can read ────────────
    if (typeof r.trigger === "string" && r.trigger.startsWith("launchd:")) {
      const { label, installer } = parseLaunchdTrigger(r.trigger);
      if (!label) {
        fatal.push(`${name}: trigger begins "launchd:" but names no label — nothing to hold the installer against`);
      } else if (!installer) {
        fatal.push(`${name}: launchd trigger ${label} names no installer script ("installed by scripts/<path>.sh") — the label is then a claim about a machine this tree cannot check`);
      } else {
        let text;
        try {
          text = readInstaller(installer);
        } catch (e) {
          fatal.push(`${name}: launchd trigger names ${installer}, which this gate could not read (${e.message}) — could not look is not agrees`);
        }
        if (typeof text === "string") {
          const got = parseInstaller(text);
          if (got.label === undefined) {
            fatal.push(`${name}: ${installer} declares no LABEL= this gate can parse — the field was renamed and the parity check is guarding nothing`);
          } else if (got.label !== label) {
            fatal.push(`${name}: trigger declares launchd label "${label}" but ${installer} installs "${got.label}" — the registry names a job that is not the one being installed`);
          }
          if (got.intervalSeconds === undefined) {
            fatal.push(`${name}: ${installer} declares no INTERVAL_SECONDS= this gate can parse — the cadence half of the parity check is guarding nothing`);
          } else {
            const interval = cronIntervalHours(r.cron);
            if (interval === null) {
              fatal.push(`${name}: cron "${r.cron}" cannot be read, so it cannot be compared against ${installer}'s INTERVAL_SECONDS=${got.intervalSeconds}`);
            } else if (Math.round(interval * 3600) !== got.intervalSeconds) {
              fatal.push(`${name}: cron "${r.cron}" implies ${Math.round(interval * 3600)}s but ${installer} installs INTERVAL_SECONDS=${got.intervalSeconds} — the registry's cadence and the machine's cadence disagree`);
            }
          }
        }
      }
    }

    if (r.heartbeatPath === undefined) {
      fatal.push(`${name}: heartbeat path is silently absent — declare a path, or null WITH a reason`);
    } else if (r.heartbeatPath === null) {
      if (!r.heartbeatPathReason) fatal.push(`${name}: heartbeat path is null with no reason — an undocumented gap is a gap twice over`);
    } else {
      const hb = heartbeats[r.heartbeatPath];
      if (hb === undefined) {
        // A routine that has NEVER fired was permanently exempt from the only
        // clock in this gate: cadenceToleranceHours was consulted only in the
        // else branch, and the absent case was described as young ("the next
        // fire writes the first") rather than measured. The Mac tick (tolerance
        // 3h) sat absent for a day with a human carrying the escalation the gate
        // could not raise (artifacts/lane-messages read, 2026-09-06). The clock
        // for a routine with no heartbeat is its authorization instant — the
        // same skip-on-absent shape the sibling at the tolerance check already
        // names. Staleness stays REPORTED; an unreadable baseline is FATAL.
        if (retired && r.retiredEvidence?.neverFiredNote !== undefined && neverFiredNoteProblems(name, r, retiredAt, heartbeats).length === 0) {
          acknowledgedNeverFired.push(name);
        } else if (retired) {
          reported.push(`${name}: retired, no heartbeat at ${r.heartbeatPath} — consistent with never having fired`);
        } else if (awaiting) {
          reported.push(`${name}: awaiting activation, no heartbeat at ${r.heartbeatPath} — consistent with a trigger that is not installed yet`);
        } else if (!(Number.isFinite(r.cadenceToleranceHours) && r.cadenceToleranceHours > 0)) {
          fatal.push(`${name}: active routine with no heartbeat and no positive cadenceToleranceHours — without a bound, "never fired" can never become "overdue"`);
        } else {
          const since = Date.parse(r.authorizedOn ?? "");
          if (!Number.isFinite(since)) {
            fatal.push(`${name}: no heartbeat at ${r.heartbeatPath} and no parseable authorizedOn — with neither instant, "not yet" is unmeasurable and would read as fresh forever`);
          } else {
            const ageH = (Date.now() - since) / 3_600_000;
            if (ageH > NEVER_FIRED_FATAL_HOURS && ageH > r.cadenceToleranceHours) {
              // Rule 1. Both bounds must be passed: the 168h absolute floor AND the
              // routine's own tolerance, so a first fire still inside its declared
              // window is never called an undeclared retirement.
              clockFatal.push(
                `${name}: UNDECLARED RETIREMENT — authorized ${(ageH / 24).toFixed(1)} days ago (${r.authorizedOn}) and has NEVER fired: ` +
                  `no heartbeat has ever existed at ${r.heartbeatPath}. Past ${NEVER_FIRED_FATAL_HOURS}h this is not an asleep lane, it is a ` +
                  `retirement nobody declared, and the registry calls it ALWAYS-ON. Declare the truth: "status": "retired" with ` +
                  `retiredAt/retiredBy/retiredReason, or "status": "awaiting-activation" with awaitingReason and awaitingSince — ` +
                  `or make the trigger fire and let it write its first heartbeat.`,
              );
              fatal.push(clockFatal[clockFatal.length - 1]);
            } else if (ageH > r.cadenceToleranceHours) {
              reported.push(`${name}: NEVER fired — authorized ${ageH.toFixed(1)}h ago, tolerance ${r.cadenceToleranceHours}h, no heartbeat at ${r.heartbeatPath} (REPORTED, never silent: the lane is not running)`);
            } else {
              reported.push(`${name}: no heartbeat written yet at ${r.heartbeatPath} — authorized ${ageH.toFixed(1)}h ago, inside its ${r.cadenceToleranceHours}h tolerance (the next fire writes the first)`);
            }
          }
        }
      } else {
        let parsed;
        try {
          parsed = JSON.parse(hb);
        } catch {
          fatal.push(`${name}: heartbeat at ${r.heartbeatPath} does not parse`);
        }
        if (parsed) {
          const at = Date.parse(parsed.firedAt ?? "");
          if (Number.isNaN(at)) {
            fatal.push(`${name}: heartbeat carries no parseable firedAt — 'ran at some point' is not evidence`);
          } else if (at > Date.now() + FUTURE_SKEW_MS) {
            // A future firedAt yielded a NEGATIVE age below, which is never
            // "beyond tolerance" — a clock-skewed or hand-edited heartbeat read as
            // fresh forever (ninth audit round, 2026-09-06). The file already refused a
            // future retiredAt; the same rule now holds the instant that matters.
            fatal.push(`${name}: heartbeat firedAt ${parsed.firedAt} is in the FUTURE — a clock that cannot be trusted cannot prove freshness`);
          } else if (awaiting) {
            // Symmetric with the retired rule: the declaration says this lane has
            // never started, and a heartbeat is evidence that it has. The good news
            // still has to be recorded — drop the status rather than leave the row
            // asserting a wait that ended.
            fatal.push(`${name}: declared awaiting-activation but its heartbeat fired at ${parsed.firedAt} — the lane IS running; remove the awaiting-activation status (a stale "not yet" is a false statement about a live lane)`);
          } else if (retired) {
            // Fail-closed spelling: an unparseable retirement instant does not
            // skip the comparison (that would be the skip-on-unknown shape), it
            // fails it — on top of the "no ISO retiredAt" fatal already raised.
            if (!Number.isFinite(retiredAt) || at > retiredAt) {
              fatal.push(`${name}: declared retired at ${r.retiredAt} but its heartbeat fired at ${parsed.firedAt} — the trigger is still running, or the retirement instant is unreadable; disable it on the account or un-retire the row`);
            }
          } else if (!(Number.isFinite(r.cadenceToleranceHours) && r.cadenceToleranceHours > 0)) {
            // Skipping the staleness check when the tolerance is absent made a new
            // active routine permanently exempt from the only clock in this gate.
            // Staleness itself stays REPORTED; the missing bound is FATAL.
            fatal.push(`${name}: active routine with a heartbeat but no positive cadenceToleranceHours — without a bound its staleness can never be measured`);
          } else {
            const ageH = (Date.now() - at) / 3_600_000;
            if (ageH > r.cadenceToleranceHours) {
              reported.push(`${name}: heartbeat is ${ageH.toFixed(1)}h old, beyond its ${r.cadenceToleranceHours}h tolerance — the lane may be asleep (REPORTED, never silent)`);
            }
            // Past STALE_FATAL_MULTIPLE x tolerance an ACTIVE lane is not "asleep", it is dead and still
            // declared always-on: FATAL, unless a dated, expiring staleHold names the blocker.
            if (ageH > STALE_FATAL_MULTIPLE * r.cadenceToleranceHours) {
              const h = r.staleHold;
              const day = Date.parse(h?.expires ?? "");
              const held = h && h.reason && h.issue && Number.isFinite(day) && utcDay(day) === h.expires && h.expires >= utcDay(Date.now());
              if (held) reported.push(`${name}: stale ${ageH.toFixed(1)}h, HELD until ${h.expires} (${h.issue}): ${h.reason}`);
              else {
                clockFatal.push(
                  `${name}: ACTIVE but heartbeat is ${ageH.toFixed(1)}h old, past ${STALE_FATAL_MULTIPLE}x its ${r.cadenceToleranceHours}h tolerance — retire the row (status "retired" with retiredAt/retiredBy/retiredReason), ` +
                    `re-bind it to a runner that writes the heartbeat, or declare staleHold {reason, issue, expires: YYYY-MM-DD}${h ? " (the one declared is expired or malformed)" : ""}`,
                );
                fatal.push(clockFatal[clockFatal.length - 1]);
              }
            }
          }
        }
      }
    }
  }
  // Every heartbeat must belong to a declared routine — an undeclared lane
  // leaving evidence is the exact thing this registry exists to prevent.
  for (const path of Object.keys(heartbeats)) {
    const owned = routines.some((r) => r.heartbeatPath === path);
    if (!owned) fatal.push(`heartbeat ${path} belongs to NO declared routine — an undeclared always-on lane is running`);
  }
  // Roster cross-check: a roster row attributing output to a routine id the
  // registry lacks is a phantom attribution.
  if (rosterText) {
    for (const m of rosterText.matchAll(/"producedByRoutine":\s*"([a-z0-9-]+)"/g)) {
      if (!ids.has(m[1])) fatal.push(`org-roster attributes output to routine "${m[1]}", which the registry does not declare`);
    }
  }
  return { fatal, reported, clockFatal, closedAudits, acknowledgedNeverFired };
}

/** Registry review for the current GitLab candidate. The original GitHub audit runs separately. */
export function auditGitLabScheduledRegistry(registry, heartbeats, rosterText, readInstaller, env) {
  const outstandingAudits = [];
  const unlistedForgeGlobs = [];
  const bound = (glob, repositoryUrl, name) => {
    if (name !== "nightly-build-agent" || repositoryUrl !== "https://github.com/DanFashauer/SignalGrid-Review-Hub.git"
        || glob !== "claude/build-agent-*") throw new Error("unrecognized historical evidence binding for GitLab review");
  };
  const listHeads = (glob, repositoryUrl, name) => {
    bound(glob, repositoryUrl, name);
    outstandingAudits.push(name);
    return OUTSIDE_GITLAB_REVIEW;
  };
  // A closed audit must be the same name + URL + glob tuple. This review reads committed blobs only and
  // cannot list the forge, so the current-forge glob listing stays with the strict audit and is named here.
  const listForgeHeads = (glob, repositoryUrl, name) => {
    bound(glob, repositoryUrl, name);
    unlistedForgeGlobs.push(`${name}: current-forge ${glob} branch listing remains outside GitLab review (the strict audit runs it)`);
    return OUTSIDE_GITLAB_REVIEW;
  };
  const audited = auditScheduledRoutines(registry, heartbeats, rosterText, listHeads, readInstaller, listForgeHeads);
  const closedAudits = audited.closedAudits;
  const verdict = scopeClockFindings(audited, env);
  if (outstandingAudits.length + closedAudits.length !== 1) verdict.fatal.push("expected one separately tracked GitHub retirement audit");
  const reported = [...verdict.reported, ...outstandingAudits.map(name => `${name}: original GitHub retirement remains outside GitLab review`), ...unlistedForgeGlobs];
  return { ...verdict, outstandingAudits, closedAudits, reported };
}

/** Pure. On a pull_request event (clockVerdictsBlock false) the clock-only fatal findings move to
 *  `reported`, marked so; every other finding — and all of them on mainline/schedule — stays fatal. */
export function scopeClockFindings({ fatal, reported, clockFatal = [], acknowledgedNeverFired = [] }, env) {
  if (clockVerdictsBlock(env)) return { fatal, reported, acknowledgedNeverFired };
  const clock = new Set(clockFatal);
  return {
    acknowledgedNeverFired,
    fatal: fatal.filter((f) => !clock.has(f)),
    reported: [...reported, ...fatal.filter((f) => clock.has(f)).map((f) => `(clock bound — fatal on mainline push and schedule, reported here) ${f}`)],
  };
}

/** Installer text from the repo tree; throws when the named script is not there to read. */
function defaultReadInstaller(rel) {
  return readFileSync(rel, "utf8");
}

/** The GitLab project as origin (#140). The GitHub repository is suspended, so a plain run from a GitLab
 *  checkout takes the GitLab registry review (the same one the MR job runs) and names the GitHub retirement
 *  audit as outstanding. Any other origin, or an unreadable one, keeps the GitHub path, which fails closed. */
const GITLAB_ORIGIN = /^(?:https:\/\/gitlab\.com\/|git@gitlab\.com:|ssh:\/\/git@gitlab\.com\/)DanFashauer\/signalgrid-review-hub(?:\.git)?$/i;
export function isGitLabOrigin(stdout) {
  const urls = String(stdout ?? "").replace(/\r?\n$/, "").split(/\r?\n/);
  return urls.length === 1 && GITLAB_ORIGIN.test(urls[0]);
}
function originIsGitLab(cwd, runGit = spawnSync) {
  const r = runGit("git", ["remote", "get-url", "--all", "origin"], { cwd, encoding: "utf8", timeout: 60_000 });
  return !r.error && r.status === 0 && isGitLabOrigin(r.stdout);
}

/** On a GitLab origin, can the recorded GitHub evidence of every retired lane still open to audit be listed right
 *  now? Yes: the strict audit runs there too. No, for any reason: the GitLab registry review runs, which REPORTS
 *  the audit as outstanding, so a GitHub outage never reads as silence. */
export function retiredEvidenceListable(registry, listHeads = listRetiredHeads) {
  const open = (registry.routines ?? []).filter((r) => r.status === "retired" && r.heartbeatPath === null && r.retiredEvidence?.auditClosure === undefined);
  try { return open.length > 0 && open.every((r) => Array.isArray(listHeads(r.retiredEvidence?.branchGlob, r.retiredEvidence?.repositoryUrl))); } catch { return false; }
}

/** Historical evidence comes from the recorded GitHub repository, even after origin changes. */
function listRetiredHeads(glob, repositoryUrl) {
  return defaultListHeads(glob, repositoryUrl);
}

function defaultListHeads(glob, repositoryUrl, runGit = spawnSync) {
  let url = repositoryUrl;
  if (url === undefined) {
    // Registries that predate the explicit binding still require the original GitHub origin.
    const origin = runGit("git", ["remote", "get-url", "--all", "origin"], { encoding: "utf8", timeout: 60_000 });
    if (origin.error || origin.status !== 0) throw new Error("could not read origin fetch URL");
    const urls = origin.stdout.replace(/\r?\n$/, "").split(/\r?\n/);
    if (urls.length !== 1) throw new Error("origin must name exactly one GitHub DanFashauer/SignalGrid-Review-Hub fetch URL for retired-lane evidence");
    url = urls[0];
  }
  const match = typeof url === "string" && HISTORICAL_GITHUB_REPOSITORY.exec(url);
  if (match?.[0] !== url) throw new Error("retired-lane evidence must name the original GitHub DanFashauer/SignalGrid-Review-Hub repository");
  // Reject URL rewrites before attempting to inspect historical branches.
  const resolved = runGit("git", ["ls-remote", "--get-url", url], { encoding: "utf8", timeout: 60_000 });
  if (resolved.error || resolved.status !== 0) throw new Error("could not resolve retired-lane evidence URL");
  if (resolved.stdout.replace(/\r?\n$/, "") !== url) throw new Error("retired-lane evidence URL is redirected by Git configuration");
  // Bind this operation to the checked effective URL, rather than a movable remote alias.
  return lsRemoteHeads(url, glob, runGit);
}

/** A closed audit's glob on the forge this checkout delivers to: origin, wherever it points now. */
function listCurrentForgeHeads(glob, _repositoryUrl, _name, runGit = spawnSync) {
  return lsRemoteHeads("origin", glob, runGit);
}

function lsRemoteHeads(remote, glob, runGit) {
  const r = runGit("git", ["ls-remote", "--heads", remote, `refs/heads/${glob}`], { encoding: "utf8", timeout: 60_000 });
  if (r.error) throw new Error("git ls-remote could not start");
  if (r.status !== 0) throw new Error(`git ls-remote exited ${r.status}`);
  if (r.stdout === "") return [];
  return r.stdout.replace(/\r?\n$/, "").split(/\r?\n/).map(line => {
    const match = /^(?!0{40}\t)[0-9a-f]{40}\trefs\/heads\/([^\x00-\x20\x7f]+)$/.exec(line);
    if (!match) throw new Error("invalid retired-lane branch listing");
    return match[1];
  });
}

// Exported for scripts/raised-hands.mjs, so it reads from a ROOT, never the caller's cwd.
// Keys stay repo-relative: heartbeatPath in the registry is compared against them.
export function load(root = process.env.SIGNALGRID_LANE_REPO ? resolve(process.env.SIGNALGRID_LANE_REPO) : resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const registry = JSON.parse(readFileSync(join(root, REGISTRY), "utf8"));
  const heartbeats = {};
  if (existsSync(join(root, HEARTBEATS_DIR))) {
    for (const f of readdirSync(join(root, HEARTBEATS_DIR))) {
      if (f.endsWith(".json")) heartbeats[join(HEARTBEATS_DIR, f)] = readFileSync(join(root, HEARTBEATS_DIR, f), "utf8");
    }
  }
  const rosterText = existsSync(join(root, ROSTER)) ? readFileSync(join(root, ROSTER), "utf8") : "";
  return { registry, heartbeats, rosterText };
}

function selfTest() {
  const checks = [];
  const good = {
    transcribedFrom: "live scheduler, 2026-08-21",
    routines: [
      { id: "a", cron: "0 1 * * *", authorizedBy: "Owner", authorizationEvidence: "e", writeScope: "w", escalationBoundary: "b", heartbeatPath: "artifacts/agent-heartbeats/a.json", cadenceToleranceHours: 50 },
      { id: "b", cron: "0 2 * * *", authorizedBy: "Owner", authorizationEvidence: "e", writeScope: "w", escalationBoundary: "b", heartbeatPath: null, heartbeatPathReason: "branch-scoped writer" },
    ],
  };
  const freshHb = { "artifacts/agent-heartbeats/a.json": JSON.stringify({ firedAt: new Date().toISOString(), result: "quiet" }) };
  let r = auditScheduledRoutines(good, freshHb, "");
  checks.push(["a coherent registry with a fresh heartbeat passes clean", r.fatal.length === 0 && r.reported.length === 0]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], authorizedBy: null }] }, freshHb, "");
  checks.push(["a routine with no authorizer is FATAL — consent is never inferred", r.fatal.some((x) => x.includes("no authorizing human"))]);
  const futureHb = { "artifacts/agent-heartbeats/a.json": JSON.stringify({ firedAt: new Date(Date.now() + 3_600_000).toISOString(), result: "quiet" }) };
  r = auditScheduledRoutines(good, futureHb, "");
  checks.push(["a heartbeat fired in the FUTURE is FATAL — a negative age must not read as fresh", r.fatal.some((x) => x.includes("in the FUTURE"))]);
  const staleHb400 = { "artifacts/agent-heartbeats/a.json": JSON.stringify({ firedAt: new Date(Date.now() - 400 * 3_600_000).toISOString(), result: "quiet" }) };
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cadenceToleranceHours: undefined }, good.routines[1]] }, staleHb400, "");
  checks.push(["an active routine with NO cadence tolerance is FATAL — it was silently exempt from the staleness clock", r.fatal.some((x) => x.includes("no positive cadenceToleranceHours"))]);
  const hbAge = (h) => ({ "artifacts/agent-heartbeats/a.json": JSON.stringify({ firedAt: new Date(Date.now() - h * 3_600_000).toISOString(), result: "quiet" }) });
  r = auditScheduledRoutines(good, hbAge(100), "");
  checks.push(["between 1x and 3x its tolerance, staleness is REPORTED, not fatal (the control that keeps the gate honest)", r.fatal.length === 0 && r.reported.some((x) => x.includes("beyond its"))]);
  // staleHold: a dated, expiring, issue-citing exception to the 3x-tolerance fatal; the day arithmetic is UTC.
  const dayFromNow = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
  const hold = (over = {}) => ({ reason: "blocked by a port in progress", issue: "GitLab #167 G5", expires: dayFromNow(3), ...over });
  const withHold = (h) => ({ ...good, routines: [{ ...good.routines[0], staleHold: h }, good.routines[1]] });
  r = auditScheduledRoutines(good, hbAge(400), "");
  checks.push(["an ACTIVE routine past 3x its tolerance is FATAL (and a clock finding)", r.fatal.some((x) => x.includes("ACTIVE but heartbeat") && r.clockFatal.includes(x))]);
  r = auditScheduledRoutines(withHold(hold()), hbAge(400), "");
  checks.push(["…an unexpired staleHold turns it into a REPORTED hold, exit 0", r.fatal.length === 0 && r.reported.some((x) => x.includes("HELD until"))]);
  r = auditScheduledRoutines(withHold(hold({ expires: dayFromNow(-1) })), hbAge(400), "");
  checks.push(["…an EXPIRED staleHold is FATAL again", r.fatal.some((x) => x.includes("expired or malformed"))]);
  r = auditScheduledRoutines(withHold(hold({ expires: "next week" })), hbAge(400), "");
  checks.push(["…a malformed staleHold date is FATAL", r.fatal.some((x) => x.includes("expired or malformed"))]);
  r = auditScheduledRoutines(withHold(hold({ issue: "" })), hbAge(400), "");
  checks.push(["…a staleHold that cites no issue is FATAL", r.fatal.some((x) => x.includes("ACTIVE but heartbeat"))]);
  r = auditScheduledRoutines(withHold(hold()), hbAge(100), "");
  checks.push(["…a staleHold on a lane inside 3x is inert (no hold report, no fatal)", r.fatal.length === 0 && !r.reported.some((x) => x.includes("HELD"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], status: "retired", retiredAt: "2026-12-13T00:00Z", retiredBy: "Owner", retiredReason: "GitHub suspended; GitLab has no twin; retired 2026-12-13" }, good.routines[1]] }, hbAge(400), "");
  checks.push(["a RETIRED routine with a long-dead heartbeat passes (retired means silent by design)", r.fatal.length === 0]);
  r = auditScheduledRoutines(good, { ...freshHb, "artifacts/agent-heartbeats/ghost.json": JSON.stringify({ firedAt: new Date().toISOString() }) }, "");
  checks.push(["a heartbeat with no registry entry is FATAL — an undeclared lane is running", r.fatal.some((x) => x.includes("ghost"))]);
  r = auditScheduledRoutines(good, freshHb, '{"producedByRoutine": "unknown-routine"}');
  checks.push(["a roster attribution to an unknown routine id is FATAL", r.fatal.some((x) => x.includes("unknown-routine"))]);
  r = auditScheduledRoutines({ transcribedFrom: "x", routines: [] }, {}, "");
  checks.push(["an empty registry with no heartbeats is clean", r.fatal.length === 0 && r.reported.length === 0]);
  // Never fired: the routine's authorization instant is its clock.
  const dayAgo = new Date(Date.now() - 26 * 3_600_000).toISOString().slice(0, 10);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cadenceToleranceHours: 3, authorizedOn: dayAgo }, good.routines[1]] }, {}, "");
  checks.push(["a routine authorized 26h ago with a 3h tolerance and NO heartbeat is REPORTED as never fired — not 'not yet'", r.fatal.length === 0 && r.reported.some((x) => x.includes("NEVER fired"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cadenceToleranceHours: 50, authorizedOn: new Date().toISOString().slice(0, 10) }, good.routines[1]] }, {}, "");
  checks.push(["…one authorized today inside a 50h tolerance is still 'the next fire writes the first' (the honest young case)", r.fatal.length === 0 && r.reported.some((x) => x.includes("inside its 50h tolerance")) && !r.reported.some((x) => x.includes("NEVER fired"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cadenceToleranceHours: 3, authorizedOn: undefined }, good.routines[1]] }, {}, "");
  checks.push(["…and one with no heartbeat AND no authorizedOn is FATAL — with neither instant it would read as fresh forever", r.fatal.some((x) => x.includes("no parseable authorizedOn"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[1], heartbeatPathReason: undefined }] }, {}, "");
  checks.push(["a null heartbeat path WITHOUT a reason is FATAL", r.fatal.some((x) => x.includes("no reason"))]);
  const retiredGood = { ...good.routines[0], id: "c", status: "retired", retiredAt: "2026-09-01T12:00Z", retiredBy: "Owner", retiredReason: "designed before the lane could open pull requests itself; it fired and left nothing behind", heartbeatPath: "artifacts/agent-heartbeats/c.json" };
  const noHeads = () => [];
  const oldHb = { "artifacts/agent-heartbeats/c.json": JSON.stringify({ firedAt: "2026-08-30T14:00:00Z", result: "quiet" }) };
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredGood] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["a retired routine with a date, a human and a reason, whose last heartbeat predates the retirement, is clean", r.fatal.length === 0]);
  checks.push(["…and it is NOT reported stale — retired means silent by design", !r.reported.some((x) => x.startsWith("c:"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredGood] }, { ...freshHb, "artifacts/agent-heartbeats/c.json": JSON.stringify({ firedAt: new Date().toISOString(), result: "acted" }) }, "", noHeads);
  checks.push(["a retired routine whose heartbeat fired AFTER retirement is FATAL — the trigger is still running", r.fatal.some((x) => x.includes("still running"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredGood] }, { ...freshHb, "artifacts/agent-heartbeats/c.json": JSON.stringify({ firedAt: "2026-09-01T12:00:01Z", result: "acted" }) }, "", noHeads);
  checks.push(["…and one that fired ONE SECOND after the retirement instant is FATAL too — there is no slack for a later fire to hide in", r.fatal.some((x) => x.includes("still running"))]);
  {
    // #586: a dated neverFiredNote quiets only the "retired, no heartbeat" report, and only while it stands.
    const note = "2026-12-21: git log --all -- the heartbeat path lists no commit; the trigger never wrote one";
    const acked = (row, hb = freshHb) => auditScheduledRoutines({ ...good, routines: [...good.routines, row] }, hb, "", noHeads);
    const plain = acked(retiredGood);
    checks.push(["NEVER-FIRED: a retired row with no heartbeat and no note is still REPORTED", plain.fatal.length === 0 && plain.reported.some((x) => x.startsWith("c: retired, no heartbeat"))]);
    r = acked({ ...retiredGood, retiredEvidence: { neverFiredNote: note } });
    checks.push(["NEVER-FIRED: …with a dated note it is clean, not REPORTED, and named as acknowledged", r.fatal.length === 0 && !r.reported.some((x) => x.startsWith("c:")) && r.acknowledgedNeverFired.length === 1 && r.acknowledgedNeverFired[0] === "c"]);
    r = acked({ ...retiredGood, retiredEvidence: { neverFiredNote: note } }, { ...freshHb, ...oldHb });
    checks.push(["NEVER-FIRED: a note on a row whose heartbeat EXISTS is FATAL — it did fire", r.fatal.some((x) => x.includes("neverFiredNote refused") && x.includes("did fire")) && r.acknowledgedNeverFired.length === 0]);
    r = acked({ ...retiredGood, retiredEvidence: { neverFiredNote: note } }, { ...freshHb, "artifacts/agent-heartbeats/c.json": JSON.stringify({ firedAt: new Date().toISOString(), result: "acted" }) });
    checks.push(["NEVER-FIRED: …and a heartbeat after retirement is still FATAL as still running, note or not", r.fatal.some((x) => x.includes("still running")) && r.acknowledgedNeverFired.length === 0]);
    r = acked({ ...good.routines[0], id: "c", heartbeatPath: "artifacts/agent-heartbeats/c.json", retiredEvidence: { neverFiredNote: note } });
    checks.push(["NEVER-FIRED: a note on an ACTIVE row is FATAL", r.fatal.some((x) => x.includes("neverFiredNote refused") && x.includes("only a retired routine")) && r.acknowledgedNeverFired.length === 0]);
    for (const [bad, label, needle] of [
      ["no date at all, just a long enough sentence about the heartbeat path", "an undated note", "YYYY-MM-DD"],
      ["2026-02-30: git log --all -- the heartbeat path lists no commit at all", "an impossible date", "YYYY-MM-DD"],
      ["2026-12-21: checked", "a note too short to weigh", "too short"],
      ["2026-08-01: git log --all -- the heartbeat path lists no commit at all", "a note dated before retiredAt", "predate"],
      ["2999-01-01: git log --all -- the heartbeat path lists no commit at all", "a future-dated note", "future"],
    ]) {
      r = acked({ ...retiredGood, retiredEvidence: { neverFiredNote: bad } });
      checks.push([`NEVER-FIRED: ${label} is FATAL and the row stays REPORTED`, r.fatal.some((x) => x.includes("neverFiredNote refused") && x.includes(needle)) && r.reported.some((x) => x.startsWith("c: retired, no heartbeat")) && r.acknowledgedNeverFired.length === 0]);
    }
  }
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredGood] }, { ...freshHb, "artifacts/agent-heartbeats/c.json": JSON.stringify({ firedAt: "2026-09-01T11:59:59Z", result: "quiet" }) }, "", noHeads);
  checks.push(["…while one that fired one second BEFORE it is clean — the comparison is the instant itself", !r.fatal.some((x) => x.includes("still running"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredGood, retiredAt: undefined }] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["retired without an ISO instant is FATAL", r.fatal.some((x) => x.includes("no ISO retiredAt"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredGood, retiredAt: "2026-09-01" }] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["a date without a time is FATAL — no slack for a sub-daily cadence to fire inside", r.fatal.some((x) => x.includes("no ISO retiredAt"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredGood, retiredBy: undefined }] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["retired with no retiring party is FATAL", r.fatal.some((x) => x.includes("no retiring party"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredGood, retiredAt: "2999-01-01T00:00Z" }] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["retired on a future date is FATAL", r.fatal.some((x) => x.includes("in the future"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredGood, retiredReason: "gone" }] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["retired with a reason too short to weigh is FATAL", r.fatal.some((x) => x.includes("reason a reviewer can weigh"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredGood, status: "paused" }] }, { ...freshHb, ...oldHb }, "", noHeads);
  checks.push(["an unknown status is FATAL, not read as active", r.fatal.some((x) => x.includes("not a shape"))]);
  const retiredNull = { ...retiredGood, heartbeatPath: null, heartbeatPathReason: "branch-scoped writer", retiredEvidence: { branchGlob: "claude/build-agent-*" } };
  // Exercise the real default lister with offline command replies, not a replacement lister.
  const originAudit = (origin, {
    originStatus = 0, resolved = origin, resolvedStatus = 0, headsStatus = 0, heads = "", recordedRepository,
  } = {}) => {
    const row = recordedRepository === undefined ? retiredNull : {
      ...retiredNull, retiredEvidence: { ...retiredNull.retiredEvidence, repositoryUrl: recordedRepository },
    };
    const calls = [];
    const list = (glob, repositoryUrl) => defaultListHeads(glob, repositoryUrl, (command, args) => {
      calls.push([command, ...args]);
      if (args[0] === "remote") return { status: originStatus, stdout: `${origin}\n`, stderr: "FIXTURE_PRIVATE_REMOTE" };
      if (args[1] === "--get-url") return { status: resolvedStatus, stdout: `${resolved}\n`, stderr: "FIXTURE_PRIVATE_REMOTE" };
      return { status: headsStatus, stdout: heads, stderr: "FIXTURE_PRIVATE_TRANSPORT" };
    });
    return { result: auditScheduledRoutines({ ...good, routines: [...good.routines, row] }, freshHb, "", list), calls };
  };
  {
    const historical = "https://github.com/DanFashauer/SignalGrid-Review-Hub.git";
    const gitlab = "https://gitlab.com/fixture/review-hub.git";
    const bound = originAudit(gitlab, { recordedRepository: historical, resolved: historical });
    checks.push(["the explicitly bound historical GitHub audit is independent of the active GitLab remote",
      bound.result.fatal.length === 0 && JSON.stringify(bound.calls) === JSON.stringify([
        ["git", "ls-remote", "--get-url", historical],
        ["git", "ls-remote", "--heads", historical, "refs/heads/claude/build-agent-*"],
      ])]);
    const redirected = originAudit(gitlab, { recordedRepository: historical, resolved: gitlab });
    checks.push(["an explicitly bound historical check still refuses a redirect to the active GitLab remote",
      redirected.result.fatal.some(x => x.includes("redirected")) && redirected.calls.length === 1]);
    const unavailable = originAudit(gitlab, { recordedRepository: historical, resolved: historical, headsStatus: 128 });
    checks.push(["unavailable canonical GitHub history is distinct from a clean historical check",
      unavailable.result.fatal.some(x => x.includes("git ls-remote exited 128")) && unavailable.calls.length === 2]);
    const foreign = originAudit(historical, { recordedRepository: gitlab });
    checks.push(["an explicitly recorded GitLab URL cannot become historical GitHub evidence",
      foreign.result.fatal.length === 1 && foreign.calls.length === 0]);
  }
  for (const origin of [
    "https://github.com/DanFashauer/SignalGrid-Review-Hub.git",
    "https://github.com/DanFashauer/SignalGrid-Review-Hub",
    "git@github.com:DanFashauer/SignalGrid-Review-Hub.git",
    "ssh://git@github.com/DanFashauer/SignalGrid-Review-Hub.git",
  ]) {
    const got = originAudit(origin);
    checks.push([`the retired GitHub lane accepts its canonical origin ${origin}`, got.result.fatal.length === 0]);
    checks.push([`the retired lister binds the resolved URL instead of rereading origin (${origin})`, JSON.stringify(got.calls) === JSON.stringify([
      ["git", "remote", "get-url", "--all", "origin"],
      ["git", "ls-remote", "--get-url", origin],
      ["git", "ls-remote", "--heads", origin, "refs/heads/claude/build-agent-*"],
    ])]);
  }
  for (const origin of [
    "git@gitlab.com:fixture/SignalGrid-Review-Hub.git",
    "https://github.com/fixture/SignalGrid-Review-Hub.git",
    "https://github.com/DanFashauer/other.git",
    "https://github.com/DanFashauer/SignalGrid-Review-Hub.git\nhttps://gitlab.com/fixture/repo.git",
    "https://github.com.evil.invalid/DanFashauer/SignalGrid-Review-Hub.git",
    "https://FIXTURE_PRIVATE_REMOTE@github.com/DanFashauer/SignalGrid-Review-Hub.git",
    "https://github.com/DanFashauer/SignalGrid-Review-Hub.git?query=fixture",
    "",
  ]) {
    const got = originAudit(origin);
    checks.push(["an unrelated, ambiguous or credential-bearing origin cannot supply empty retired GitHub evidence", got.result.fatal.some((x) => x.includes("could not list")) && got.calls.every((x) => x[1] !== "ls-remote")]);
    checks.push(["a refused origin never exposes its URL or transport diagnostic", !JSON.stringify(got.result).includes("FIXTURE_PRIVATE_REMOTE")]);
  }
  {
    const got = originAudit("", { originStatus: 2 });
    checks.push(["an unreadable origin remains fatal without asking another remote", got.result.fatal.some((x) => x.includes("could not list")) && got.calls.length === 1]);
  }
  {
    const got = originAudit("git@github.com:DanFashauer/SignalGrid-Review-Hub.git", { resolved: "https://FIXTURE_PRIVATE_REMOTE@gitlab.com/fixture/repo.git" });
    checks.push(["a second insteadOf rewrite cannot turn checked GitHub evidence into GitLab evidence", got.result.fatal.some((x) => x.includes("could not list")) && got.calls.every((x) => x[1] !== "ls-remote" || x[2] === "--get-url") && !JSON.stringify(got.result).includes("FIXTURE_PRIVATE_REMOTE")]);
    const unreadable = originAudit("git@github.com:DanFashauer/SignalGrid-Review-Hub.git", { resolvedStatus: 2 });
    checks.push(["an unreadable final URL resolution is fatal before any remote listing", unreadable.result.fatal.some((x) => x.includes("could not list")) && unreadable.calls.every((x) => x[1] !== "ls-remote" || x[2] === "--get-url")]);
  }
  {
    const got = originAudit("git@github.com:DanFashauer/SignalGrid-Review-Hub.git", { headsStatus: 1 });
    checks.push(["an unreadable selected GitHub remains fatal with redacted transport diagnostics", got.result.fatal.some((x) => x.includes("could not list")) && !JSON.stringify(got.result).includes("FIXTURE_PRIVATE_TRANSPORT")]);
    const present = originAudit("git@github.com:DanFashauer/SignalGrid-Review-Hub.git", { heads: `${"a".repeat(40)}\trefs/heads/claude/build-agent-late\n` });
    checks.push(["the selected GitHub's matching branch still makes retirement fatal", present.result.fatal.some((x) => x.includes("still carries"))]);
    const malformed = originAudit("git@github.com:DanFashauer/SignalGrid-Review-Hub.git", { heads: "FIXTURE_PRIVATE_TRANSPORT\n" });
    checks.push(["unparseable output cannot establish silence or expose raw diagnostics", malformed.result.fatal.some((x) => x.includes("could not list")) && !JSON.stringify(malformed.result).includes("FIXTURE_PRIVATE_TRANSPORT")]);
  }
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredNull] }, freshHb, "", noHeads);
  checks.push(["a retired null-heartbeat routine whose branch glob has NO heads on origin is clean", r.fatal.length === 0]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredNull] }, freshHb, "", () => ["claude/build-agent-late"]);
  checks.push(["…and one whose glob still has a head on origin is FATAL — the branch is the only evidence it can leave", r.fatal.some((x) => x.includes("still carries"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredNull] }, freshHb, "", () => { throw new Error("no network"); });
  checks.push(["a lister that cannot ask origin is FATAL — could not look is not nothing there", r.fatal.some((x) => x.includes("could not list"))]);
  r = auditScheduledRoutines({ ...good, routines: [...good.routines, { ...retiredNull, retiredEvidence: undefined }] }, freshHb, "", noHeads);
  checks.push(["a retired null-heartbeat routine that names no evidence is FATAL", r.fatal.some((x) => x.includes("no retiredEvidence"))]);

  // ── Retirement-audit closure: the evidence forge was terminated (DR cited, never "verified silent") ──
  {
    const gh = "https://github.com/DanFashauer/SignalGrid-Review-Hub.git";
    const closure = { reason: "forge-terminated", decisionRecord: "DR-900", closedOn: "2026-12-04" };
    const closedRow = (over = {}, closureOver = {}) => ({ ...retiredNull, id: "closure-fixture", ...over,
      retiredEvidence: { ...retiredNull.retiredEvidence, repositoryUrl: gh, auditClosure: { ...closure, ...closureOver }, ...(over.retiredEvidence ?? {}) } });
    const records = (body) => (file) => {
      if (file !== "docs/DECISION_RECORDS.md") throw new Error("unexpected read");
      return `# Decision records\n\n## DR-899 \u2014 an unrelated record\n\n**Status: PROPOSED.**\n\nclosure-fixture\n\nCloses-retirement-audit: closure-fixture\n\n## DR-900 \u2014 close the audit (PROPOSED)\n\n${body}\n\n## DR-901 \u2014 next\n\nbody\n`;
    };
    const standing = "**Status: PROPOSED \u2014 awaits the owner.**";
    const closes = "Closes-retirement-audit: closure-fixture\nCloses-retirement-audit: nightly-build-agent";
    const names = records(`${standing}\n\nThe routine closure-fixture was retired; its forge could not be reached.\n\n${closes}`);
    const unreachable = () => { throw new Error("git ls-remote exited 128"); };
    const run = (row, read = names, lister = noHeads, forge = noHeads) => auditScheduledRoutines({ ...good, routines: [...good.routines, row] }, freshHb, "", lister, read, forge);
    r = run(closedRow(), names, unreachable);
    checks.push(["CLOSURE: a valid forge-terminated closure citing a record that names the routine passes where the lister cannot look", r.fatal.length === 0 && r.closedAudits.length === 1 && r.closedAudits[0].decisionRecord === "DR-900"]);
    checks.push(["…and it is REPORTED on every run as closed-by-record with silence never verified — never silent or verified",
      r.reported.includes("closure-fixture: retirement audit closed by DR-900: original forge terminated, post-retirement silence was never verified")]);
    r = run(closedRow(), names, () => { throw new Error("closed audit must not consult the lister"); });
    checks.push(["…the lister is not consulted for a closed audit (the forge is gone; there is nothing to ask)", r.fatal.length === 0]);
    r = run(closedRow(), () => { throw new Error("ENOENT"); });
    checks.push(["CLOSURE WITHOUT A READABLE DECISION-RECORD FILE is FATAL — an uncited closure is not a closure", r.fatal.some((x) => x.includes("auditClosure refused") && x.includes("could not read")) && r.closedAudits.length === 0]);
    r = run(closedRow({}, { decisionRecord: "DR-777" }));
    checks.push(["CLOSURE CITING A RECORD THAT DOES NOT EXIST is FATAL", r.fatal.some((x) => x.includes("DR-777 is not a record"))]);
    r = run(closedRow(), records(`${standing}\n\nA record about something else entirely.`));
    checks.push(["CLOSURE CITING A RECORD THAT DOES NOT NAME THE ROUTINE is FATAL (a closure line in a neighbouring record does not count)", r.fatal.some((x) => x.includes('carries no line "Closes-retirement-audit: closure-fixture"')) && r.closedAudits.length === 0]);
    // DR-032's shape: the record mentions the routine, and decides something else.
    for (const body of ["The retired routine closure-fixture is mentioned here, as DR-032 mentions nightly-build-agent.", "Closes-retirement-audit: closure-fixture-two", "  Closes-retirement-audit: closure-fixture", "This record says Closes-retirement-audit: closure-fixture in passing."]) {
      r = run(closedRow(), records(`${standing}\n\n${body}`));
      checks.push([`CLOSURE CITING A RECORD THAT ONLY MENTIONS THE ROUTINE (${body.slice(0, 40)}) is FATAL — a mention is not a closure statement`, r.fatal.length === 1 && r.fatal[0].includes("carries no line") && r.closedAudits.length === 0]);
    }
    for (const status of ["**Status: REJECTED by the owner, 2026-12-05.**", "**Status: struck 2026-12-05.**", "**Status: PROPOSED \u2014 superseded by DR-901.**"]) {
      r = run(closedRow(), records(`${status}\n\n${closes}`));
      checks.push([`CLOSURE CITING A RECORD WHOSE STATUS LINE READS ${status} is FATAL`, r.fatal.length === 1 && r.fatal[0].includes("marked rejected, struck or superseded") && r.closedAudits.length === 0]);
    }
    r = run(closedRow(), records(closes));
    checks.push(["CLOSURE CITING A RECORD WITH NO STATUS LINE is FATAL — an unreadable status is not a standing one", r.fatal.length === 1 && r.fatal[0].includes("has no **Status line") && r.closedAudits.length === 0]);
    r = run(closedRow(), records(`${standing}\n\n${closes}\n\n**Reversal.** The owner reverses this by removing the closure; the record is struck here with the date.`));
    checks.push(["…while a PROPOSED record that only describes its own reversal still stands — the status line is what is read, and no accepted status is demanded", r.fatal.length === 0 && r.closedAudits.length === 1]);
    for (const bad of [{ decisionRecord: "068" }, { decisionRecord: undefined }, { reason: "lane-silent" }, { reason: undefined }, { closedOn: "yesterday" }, { closedOn: "2999-01-01" }]) {
      r = run(closedRow({}, bad), names);
      checks.push([`a malformed closure (${JSON.stringify(bad)}) is FATAL`, r.fatal.some((x) => x.includes("auditClosure refused")) && r.closedAudits.length === 0]);
    }
    // Without the DR-nnn shape check this value would find DR-900 by its heading prefix.
    r = run(closedRow({}, { decisionRecord: "DR-900 \u2014 close the audit" }), names);
    checks.push(["a decisionRecord that is a heading prefix rather than DR-nnn is FATAL", r.fatal.length === 1 && r.fatal[0].includes("decisionRecord must name a record like DR-068") && r.closedAudits.length === 0]);
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    r = run(closedRow({}, { closedOn: today }), names);
    checks.push(["a closure dated the current UTC day stands", r.fatal.length === 0 && r.closedAudits.length === 1]);
    r = run(closedRow({}, { closedOn: tomorrow }), names);
    checks.push(["a closure dated TOMORROW (UTC) is FATAL — there is no slack beyond the current day", r.fatal.length === 1 && r.fatal[0].includes("is in the future") && r.closedAudits.length === 0]);
    for (const closedOn of ["2026-02-31", "2026-13-01", "2026-12-04T00:00:00Z", "2026-12-4", "12/04/2026", "Dec 4 2026", 20261204, ["2026-12-04"]]) {
      r = run(closedRow({}, { closedOn }), names);
      checks.push([`a closedOn that is not a real YYYY-MM-DD calendar date (${JSON.stringify(closedOn)}) is FATAL`, r.fatal.length === 1 && r.fatal[0].includes("closedOn must be a real YYYY-MM-DD date") && r.closedAudits.length === 0]);
    }
    r = run(closedRow({}, { closedOn: "2026-08-31" }), names);
    checks.push(["a closure dated BEFORE the row's retiredAt is FATAL — an audit cannot close before the retirement it audits", r.fatal.length === 1 && r.fatal[0].includes("must be on or after the row's retiredAt") && r.closedAudits.length === 0]);
    r = run(closedRow({}, { closedOn: "2026-09-01" }), names);
    checks.push(["…and one dated the retirement day itself stands", r.fatal.length === 0 && r.closedAudits.length === 1]);
    r = run(closedRow({ retiredAt: "2026-09-01" }), names);
    checks.push(["…and with an unreadable retiredAt the closure date cannot be placed, so it is refused too", r.fatal.some((x) => x.includes("must be on or after the row's retiredAt")) && r.closedAudits.length === 0]);
    r = run(closedRow({ retiredEvidence: { auditClosure: { ...closure, extra: "x" } } }), names);
    checks.push(["a closure carrying an unknown field is FATAL — the shape is closed", r.fatal.some((x) => x.includes("unknown field"))]);
    r = run({ ...closedRow(), status: "active", retiredAt: undefined, retiredBy: undefined, retiredReason: undefined, cadenceToleranceHours: 50 }, names);
    checks.push(["CLOSURE ON AN ACTIVE ROUTINE is FATAL", r.fatal.some((x) => x.includes("only a retired routine")) && r.closedAudits.length === 0]);
    r = run({ ...closedRow(), heartbeatPath: "artifacts/agent-heartbeats/c.json" }, names);
    checks.push(["closure on a retired routine that wrote heartbeats is FATAL — those are audited through the heartbeats", r.fatal.some((x) => x.includes("only a retired routine with a null heartbeat"))]);
    for (const url of ["https://gitlab.com/DanFashauer/signalgrid-review-hub.git", "git@gitlab.com:DanFashauer/signalgrid-review-hub.git", "https://gitlab.example.com/a/b.git", undefined, "not a url"]) {
      r = run(closedRow({ retiredEvidence: { repositoryUrl: url } }), names);
      checks.push([`CLOSURE ON A LIVE-FORGE OR UNREADABLE EVIDENCE URL (${url}) is FATAL`, r.fatal.some((x) => x.includes("auditClosure refused")) && r.closedAudits.length === 0]);
    }
    // The closure is bound to the one historical repository, not to the github.com host.
    const elsewhere = ["https://github.com/DanFashauer/other.git", "https://github.com/fixture/SignalGrid-Review-Hub.git", "git@github.com:fixture/anything.git",
      "https://github.com.example/DanFashauer/SignalGrid-Review-Hub.git", "https://github.com/DanFashauer/SignalGrid-Review-Hub.git/extra", "https://github.com/DanFashauer/SignalGrid-Review-Hub.git\n"];
    for (const url of elsewhere) {
      r = run(closedRow({ retiredEvidence: { repositoryUrl: url } }), names, () => { throw new Error("closed audit must not consult the lister"); }, () => { throw new Error("a refused closure must not list the forge"); });
      checks.push([`CLOSURE ON ANOTHER GITHUB REPOSITORY OR A LOOK-ALIKE HOST (${JSON.stringify(url)}) is FATAL and is never listed`, r.fatal.length === 1 && r.fatal[0].includes("must name the original GitHub DanFashauer/SignalGrid-Review-Hub repository") && r.closedAudits.length === 0]);
    }
    for (const url of ["https://github.com/DanFashauer/SignalGrid-Review-Hub", "git@github.com:DanFashauer/SignalGrid-Review-Hub.git", "ssh://git@github.com/DanFashauer/SignalGrid-Review-Hub.git"]) {
      r = run(closedRow({ retiredEvidence: { repositoryUrl: url } }), names);
      checks.push([`…while the same spellings of the historical repository the lister accepts (${url}) may be closed`, r.fatal.length === 0 && r.closedAudits.length === 1]);
    }
    // A closed audit still lists its glob on the CURRENT forge: the disabled trigger could be re-enabled and would write there.
    r = run(closedRow(), names, noHeads, () => ["claude/build-agent-late"]);
    checks.push(["A CLOSED AUDIT WHOSE GLOB HAS A HEAD ON THE CURRENT FORGE is FATAL and is not recorded as closed", r.fatal.length === 1 && r.fatal[0].includes("the current forge carries 1 head(s) matching claude/build-agent-*: claude/build-agent-late") && r.closedAudits.length === 0 && !r.reported.some((x) => x.includes("retirement audit closed"))]);
    for (const forge of [() => { throw new Error("no network"); }, () => undefined, () => "claude/build-agent-late"]) {
      r = run(closedRow(), names, noHeads, forge);
      checks.push(["…and a current-forge listing that cannot look, or answers with no list, is FATAL — a closure does not turn could-not-look into nothing-there", r.fatal.length === 1 && r.fatal[0].includes("could not list current-forge heads for claude/build-agent-*") && r.closedAudits.length === 0]);
    }
    {
      const forgeCalls = [];
      const viaOrigin = (stdout, status = 0) => (glob, url, id) => listCurrentForgeHeads(glob, url, id, (command, args) => { forgeCalls.push([command, ...args]); return { status, stdout, stderr: "FIXTURE_PRIVATE_TRANSPORT" }; });
      r = run(closedRow(), names, noHeads, viaOrigin(""));
      checks.push(["the default current-forge lister asks origin for exactly the closed audit's glob, and an empty answer is clean", r.fatal.length === 0 && r.closedAudits.length === 1 && JSON.stringify(forgeCalls) === JSON.stringify([["git", "ls-remote", "--heads", "origin", "refs/heads/claude/build-agent-*"]])]);
      r = run(closedRow(), names, noHeads, viaOrigin(`${"a".repeat(40)}\trefs/heads/claude/build-agent-late\n`));
      checks.push(["…a matching head it returns is FATAL", r.fatal.length === 1 && r.fatal[0].includes("claude/build-agent-late")]);
      r = run(closedRow(), names, noHeads, viaOrigin("", 128));
      checks.push(["…and an unreachable origin is FATAL with redacted transport diagnostics", r.fatal.length === 1 && r.fatal[0].includes("git ls-remote exited 128") && !JSON.stringify(r).includes("FIXTURE_PRIVATE_TRANSPORT")]);
    }
    r = run(closedRow({ retiredEvidence: { branchGlob: undefined } }), names);
    checks.push(["a closure that drops the evidence glob is FATAL — the record must still say what would have been read", r.fatal.some((x) => x.includes("no retiredEvidence.branchGlob"))]);
    r = run({ ...retiredNull, retiredEvidence: { ...retiredNull.retiredEvidence, repositoryUrl: gh } }, names, unreachable);
    checks.push(["AN UNREACHABLE REMOTE WITHOUT A CLOSURE STILL FAILS exactly as before — could not look is not nothing there", r.fatal.length === 1 && r.fatal[0].includes("could not list origin heads") && r.closedAudits.length === 0]);
    const nonClosed = auditScheduledRoutines({ ...good, routines: [...good.routines, retiredNull] }, freshHb, "", noHeads, names);
    checks.push(["a routine with no closure is unaffected: no closedAudits, no closure line", nonClosed.closedAudits.length === 0 && !nonClosed.reported.some((x) => x.includes("retirement audit closed"))]);
    // The GitLab-side wrapper: a closure replaces, never adds to, the one tracked outside audit.
    const gl = (row, read = names) => auditGitLabScheduledRegistry({ ...good, routines: [...good.routines, row] }, freshHb, "", read, { GITLAB_CI: "true", CI_PIPELINE_SOURCE: "merge_request_event" });
    const tracked = (over = {}, closureOver = {}) => closedRow({ id: "nightly-build-agent", ...over }, closureOver);
    const glClosed = gl(tracked());
    checks.push(["GITLAB REVIEW: a valid closure leaves no outstanding GitHub audit and carries the REPORTED line", glClosed.fatal.length === 0 && glClosed.outstandingAudits.length === 0 && glClosed.closedAudits[0]?.decisionRecord === "DR-900" && glClosed.reported.some((x) => x.includes("closed by DR-900: original forge terminated, post-retirement silence was never verified")) && !glClosed.reported.some((x) => x.includes("original GitHub retirement remains outside GitLab review"))]);
    checks.push(["…and it says out loud that this review did not list the glob on the current forge", glClosed.reported.includes("nightly-build-agent: current-forge claude/build-agent-* branch listing remains outside GitLab review (the strict audit runs it)")]);
    const glOpen = gl({ ...retiredNull, id: "nightly-build-agent", retiredEvidence: { ...retiredNull.retiredEvidence, repositoryUrl: gh } });
    checks.push(["…without a closure it still names the outstanding audit exactly as before", glOpen.fatal.length === 0 && glOpen.outstandingAudits.length === 1 && glOpen.reported.some((x) => x.includes("remains outside GitLab review"))]);
    const glBad = gl(tracked({}, { decisionRecord: "DR-777" }));
    checks.push(["…and an invalid closure is FATAL in the GitLab review too", glBad.fatal.some((x) => x.includes("auditClosure refused"))]);
    for (const url of elsewhere) {
      const got = gl(tracked({ retiredEvidence: { repositoryUrl: url } }));
      checks.push([`GITLAB REVIEW: a closure on another GitHub repository or a look-alike host (${JSON.stringify(url)}) is FATAL`, got.fatal.some((x) => x.includes("must name the original GitHub DanFashauer/SignalGrid-Review-Hub repository")) && got.closedAudits.length === 0]);
    }
    // Closures the strict gate accepts, which are still not the one tuple this review tracks.
    for (const [what, row] of [["another routine name", closedRow()], ["another spelling of the URL", tracked({ retiredEvidence: { repositoryUrl: "git@github.com:DanFashauer/SignalGrid-Review-Hub.git" } })], ["another branch glob", tracked({ retiredEvidence: { branchGlob: "claude/other-*" } })]]) {
      const strict = run(row);
      const got = gl(row);
      checks.push([`GITLAB REVIEW: a closed audit with ${what} is not the tracked name + URL + glob tuple and is FATAL`, strict.fatal.length === 0 && got.fatal.some((x) => x.includes("unrecognized historical evidence binding for GitLab review")) && got.closedAudits.length === 0]);
    }
    const count = "expected one separately tracked GitHub retirement audit";
    const glMany = (...rows) => auditGitLabScheduledRegistry({ ...good, routines: [...good.routines, ...rows] }, freshHb, "", names, { GITLAB_CI: "true", CI_PIPELINE_SOURCE: "merge_request_event" });
    const glTwoClosed = glMany(tracked(), tracked());
    checks.push(["GITLAB REVIEW: TWO closed audits are FATAL — exactly one audit is tracked", glTwoClosed.closedAudits.length === 2 && glTwoClosed.fatal.includes(count)]);
    const glBoth = glMany(tracked(), { ...retiredNull, id: "nightly-build-agent", retiredEvidence: { ...retiredNull.retiredEvidence, repositoryUrl: gh } });
    checks.push(["GITLAB REVIEW: one closed audit PLUS one outstanding audit is FATAL — a closure replaces the audit, never adds to it", glBoth.closedAudits.length === 1 && glBoth.outstandingAudits.length === 1 && glBoth.fatal.includes(count)]);
    const glNone = glMany();
    checks.push(["GITLAB REVIEW: no tracked audit at all is FATAL", glNone.fatal.includes(count)]);
    checks.push(["…and exactly one closed audit does not raise the count finding", !glClosed.fatal.includes(count)]);
  }

  // ── Rule 1: undeclared retirement, and the two honest escapes ─────────────────
  const noStatusNeverFired = (days, tol = 3) => ({
    ...good,
    routines: [{ ...good.routines[0], cadenceToleranceHours: tol, authorizedOn: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10) }, good.routines[1]],
  });
  r = auditScheduledRoutines(noStatusNeverFired(41), {}, "");
  checks.push(["A ROUTINE THAT HAS NEVER FIRED IN 41 DAYS, WITH NO STATUS, IS FATAL — the live-sync-loop-keeper shape", r.fatal.some((x) => x.includes("UNDECLARED RETIREMENT"))]);
  r = auditScheduledRoutines(noStatusNeverFired(6), {}, "");
  checks.push(["…but at 6 days it is still only REPORTED — the 168h bound is a bound, not a mood", r.fatal.length === 0 && r.reported.some((x) => x.includes("NEVER fired"))]);
  // A WEEKLY cron is the only cadence whose tolerance may legitimately exceed the
  // 168h floor (ceiling 504h under rule 3), so it is the honest way to test that
  // rule 1 defers to a first fire still inside its own window.
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cron: "0 9 * * 1", cadenceToleranceHours: 400, authorizedOn: new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10) }, good.routines[1]] }, {}, "");
  checks.push(["…and one whose FIRST FIRE IS STILL INSIDE ITS TOLERANCE is untouched past 168h — young is not absent", r.fatal.length === 0 && !r.reported.some((x) => x.includes("NEVER fired"))]);
  r = auditScheduledRoutines({ ...noStatusNeverFired(41), routines: [{ ...noStatusNeverFired(41).routines[0], status: "active" }, good.routines[1]] }, {}, "");
  checks.push(['…and `status: "active"` is NOT an escape — a declaration is not evidence', r.fatal.some((x) => x.includes("UNDECLARED RETIREMENT"))]);
  const retiredEscape = { ...noStatusNeverFired(41).routines[0], status: "retired", retiredAt: "2026-09-01T12:00Z", retiredBy: "Owner", retiredReason: "the trigger fired daily for 41 days and never once reached the tree, because a fresh session has no push path" };
  r = auditScheduledRoutines({ ...good, routines: [retiredEscape, good.routines[1]] }, {}, "", noHeads);
  checks.push(["ESCAPE ONE: the same routine marked retired with evidence is clean", r.fatal.length === 0]);
  const awaiting = { ...noStatusNeverFired(41).routines[0], status: "awaiting-activation", awaitingReason: "the launchd agent is not installed on the owner's Mac yet; escalated once, awaiting one command", awaitingSince: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10), fallbackAtBound: { action: "extend", signedBy: "Owner", signedOn: "2020-01-01", until: "2020-02-01" } };
  r = auditScheduledRoutines({ ...good, routines: [awaiting, good.routines[1]] }, {}, "");
  checks.push(["ESCAPE TWO: awaiting-activation with a reason and a date is REPORTED, never fatal", r.fatal.length === 0 && r.reported.some((x) => x.includes("awaiting-activation since"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...awaiting, awaitingSince: new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 10) }, good.routines[1]] }, {}, "");
  checks.push([`…and FATAL once awaitingSince is past ${AWAITING_FATAL_DAYS} days — a permanent wait is the same undeclared retirement`, r.fatal.some((x) => x.includes(`past the ${AWAITING_FATAL_DAYS}-day bound`))]);
  {
    // Gate audit 2026-11-23: that clock-only finding blocks on mainline/schedule and is REPORTED on a PR.
    const onPr = scopeClockFindings(r, { CI: "true", GITHUB_EVENT_NAME: "pull_request" });
    const onPush = scopeClockFindings(r, { CI: "true", GITHUB_EVENT_NAME: "push" });
    const noEvent = scopeClockFindings(r, { CI: "true" });
    checks.push(["…on a pull_request that clock bound is REPORTED, not fatal (another lane's routine is not this PR's defect)", !onPr.fatal.some((x) => x.includes("-day bound")) && onPr.reported.some((x) => x.includes("-day bound") && x.includes("fatal on mainline push and schedule"))]);
    checks.push(["…on a push to mainline it stays FATAL", onPush.fatal.some((x) => x.includes("-day bound"))]);
    checks.push(["…and in CI with no event name it stays FATAL (unknown tightens)", noEvent.fatal.some((x) => x.includes("-day bound"))]);
    const incoherent = { fatal: ["a coherence finding", ...r.fatal], reported: [], clockFatal: r.clockFatal };
    checks.push(["…a NON-clock finding stays fatal on a pull_request too", scopeClockFindings(incoherent, { CI: "true", GITHUB_EVENT_NAME: "pull_request" }).fatal.includes("a coherence finding")]);
  }
  {
    // L24: every waiting row names, on the day it is written, what the gate does at the bound.
    const retire = { action: "retire-with-evidence", by: "Owner", reason: "the wait ran out with no trigger installed, so the lane is retired as written here" };
    const extend = (over = {}) => ({ action: "extend", signedBy: "Owner", signedOn: dayFromNow(-2), until: dayFromNow(10), ...over });
    const wait = (days, fallbackAtBound, over = {}, hb = {}) => auditScheduledRoutines({ ...good, routines: [{ ...awaiting, awaitingSince: dayFromNow(-days), fallbackAtBound, ...over }, good.routines[1]] }, hb, "", noHeads);
    const unusable = (x) => x.fatal.some((f) => f.includes("no usable fallbackAtBound"));
    r = wait(31, retire);
    checks.push(["A retire fallback is APPLIED at the bound: no fatal, and the report names the instant", r.fatal.length === 0 && r.reported.includes(`fallback applied: a retire-with-evidence at ${dayFromNow(-1)}T00:00:00Z`)]);
    r = wait(0, undefined);
    checks.push(["a waiting row with NO fallback is FATAL on day 0, and not as a clock finding", unusable(r) && r.clockFatal.length === 0]);
    for (const [what, f] of [["an unknown action", { action: "warn" }], ["a retirement with a short reason", { ...retire, reason: "later" }], ["a retirement naming nobody", { ...retire, by: "" }], ["an extension signed by someone else", extend({ signedBy: "Lane" })], ["an extension signed in the future", extend({ signedOn: dayFromNow(2) })], ["an extension ending before it was signed", extend({ until: dayFromNow(-3) })], ["an undated extension", extend({ until: undefined })]]) {
      checks.push([`…and ${what} is FATAL on day 0`, unusable(wait(0, f))]);
    }
    r = wait(31, extend());
    checks.push(["an owner-signed extension in force carries the row past the bound, REPORTED", r.fatal.length === 0 && r.reported.some((x) => x.startsWith("fallback applied: a extend at "))]);
    r = wait(31, extend({ until: dayFromNow(-1) }));
    checks.push(["…and an EXPIRED extension is FATAL and named", r.fatal.some((x) => x.includes("-day bound") && x.includes(`extension signed by Owner ran out on ${dayFromNow(-1)}`)) && r.clockFatal.length === 1]);
    r = wait(31, retire, { heartbeatPath: "artifacts/agent-heartbeats/a.json" }, freshHb);
    checks.push(["…and a heartbeat on a row retired by fallback is still FATAL", r.fatal.some((x) => x.includes("the lane IS running"))]);
    r = wait(0, retire, { heartbeatPath: null, heartbeatPathReason: "branch-scoped writer" });
    checks.push(["a retire fallback on a heartbeat-less row is FATAL on day 0", r.fatal.some((x) => x.includes("cannot stand on a heartbeat-less row"))]);
    r = wait(0, retire, { heartbeatPath: null, heartbeatPathReason: "branch-scoped writer", retiredEvidence: { branchGlob: "claude/build-agent-*" } });
    checks.push(["…even when it names a branch glob", r.fatal.some((x) => x.includes("cannot stand on a heartbeat-less row"))]);
    const warned = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--warn"], { encoding: "utf8" });
    checks.push(["no call site can soften the gate: an unknown argument exits 1", warned.status === 1 && warned.stderr.includes("unknown argument")]);
  }
  r = auditScheduledRoutines({ ...good, routines: [{ ...awaiting, awaitingReason: "not installed" }, good.routines[1]] }, {}, "");
  checks.push(["…awaiting-activation with a reason too short to weigh is FATAL", r.fatal.some((x) => x.includes("awaitingReason a reviewer can weigh"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...awaiting, awaitingSince: undefined }, good.routines[1]] }, {}, "");
  checks.push(["…and with no awaitingSince it is FATAL — an undated wait can never age out", r.fatal.some((x) => x.includes("no parseable awaitingSince"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...awaiting, awaitingSince: "2999-01-01" }, good.routines[1]] }, {}, "");
  checks.push(["…and an awaitingSince in the FUTURE is FATAL", r.fatal.some((x) => x.includes("in the FUTURE"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...awaiting, heartbeatPath: "artifacts/agent-heartbeats/a.json" }, good.routines[1]] }, freshHb, "");
  checks.push(["…and one declared awaiting-activation whose heartbeat HAS fired is FATAL — the wait ended and the row still claims it", r.fatal.some((x) => x.includes("the lane IS running"))]);

  // ── Rule 3: tolerance bounded by the cadence ──────────────────────────────────
  checks.push([
    "cron intervals parse: */30 -> 0.5h, hourly -> 1h, daily -> 24h, weekly -> 168h, every-minute -> 1min",
    cronIntervalHours("*/30 * * * *") === 0.5 && cronIntervalHours("24 * * * *") === 1 &&
      cronIntervalHours("0 13 * * *") === 24 && cronIntervalHours("0 9 * * 1") === 168 &&
      cronIntervalHours("*/6 * * *") === null && cronIntervalHours("* * * * *") === 1 / 60 &&
      cronIntervalHours("0 */4 * * *") === 4,
  ]);
  checks.push([
    "…and a shape this gate cannot read returns null, never a guess",
    cronIntervalHours("@daily") === null && cronIntervalHours("H/5 * * * *") === null && cronIntervalHours(undefined) === null,
  ]);
  checks.push([
    `the ceiling is max(${TOLERANCE_MULTIPLE}x interval, ${TOLERANCE_FLOOR_HOURS}h): hourly -> 3h, 30-min -> 3h (the floor), daily -> 72h`,
    toleranceCeilingHours(1) === 3 && toleranceCeilingHours(0.5) === 3 && toleranceCeilingHours(24) === 72,
  ]);
  const hourly = (tol) => ({ ...good, routines: [{ ...good.routines[0], cron: "24 * * * *", cadenceToleranceHours: tol }, good.routines[1]] });
  r = auditScheduledRoutines(hourly(4), freshHb, "");
  checks.push(["A 4h TOLERANCE ON AN HOURLY CRON IS FATAL — three missed fires were silent on the steward itself", r.fatal.some((x) => x.includes("above the 3h ceiling"))]);
  r = auditScheduledRoutines(hourly(3), freshHb, "");
  checks.push(["…and 3h on the same hourly cron passes — the bound is the bound, in both directions", r.fatal.length === 0]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cron: "*/30 * * * *", cadenceToleranceHours: 3 }, good.routines[1]] }, freshHb, "");
  checks.push(["…and a 30-minute cadence may declare 3h — the floor exists so a sleeping Mac is not a flaky gate", r.fatal.length === 0]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cron: "@hourly" }, good.routines[1]] }, freshHb, "");
  checks.push(["…and an UNPARSEABLE cron with a tolerance is FATAL, not skipped — unreadable must not read as fine", r.fatal.some((x) => x.includes("cannot parse"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], cron: "0 13 * * *", cadenceToleranceHours: 50 }, good.routines[1]] }, freshHb, "");
  checks.push(["…a daily cron with a 50h tolerance passes (72h ceiling) — the live registry's own shape", r.fatal.length === 0]);

  // ── Rule 2: launchd trigger parity ────────────────────────────────────────────
  const INSTALLER = 'LABEL="com.signalgrid.lane-tick"\nINTERVAL_SECONDS=1800\n';
  const tick = { ...good.routines[0], id: "t", cron: "*/30 * * * *", cadenceToleranceHours: 3, trigger: "launchd:com.signalgrid.lane-tick (installed by scripts/mac/install-launchd.sh on the owner's Mac)", heartbeatPath: "artifacts/agent-heartbeats/a.json" };
  const readOK = () => INSTALLER;
  checks.push([
    "the trigger parser reads the label and the installer it names",
    parseLaunchdTrigger(tick.trigger).label === "com.signalgrid.lane-tick" && parseLaunchdTrigger(tick.trigger).installer === "scripts/mac/install-launchd.sh",
  ]);
  checks.push([
    "the installer parser reads LABEL= and INTERVAL_SECONDS=",
    parseInstaller(INSTALLER).label === "com.signalgrid.lane-tick" && parseInstaller(INSTALLER).intervalSeconds === 1800,
  ]);
  checks.push(["…and finds neither in a script that declares neither — undefined, never a default", parseInstaller("set -u\n").label === undefined && parseInstaller("set -u\n").intervalSeconds === undefined]);
  r = auditScheduledRoutines({ ...good, routines: [tick, good.routines[1]] }, freshHb, "", noHeads, readOK);
  checks.push(["a launchd trigger whose label and interval both match its installer is clean", r.fatal.length === 0]);
  r = auditScheduledRoutines({ ...good, routines: [tick, good.routines[1]] }, freshHb, "", noHeads, () => 'LABEL="com.signalgrid.lane-tock"\nINTERVAL_SECONDS=1800\n');
  checks.push(["A RELABELLED INSTALLER IS FATAL — the registry would name a job nobody installs", r.fatal.some((x) => x.includes("installs \"com.signalgrid.lane-tock\""))]);
  r = auditScheduledRoutines({ ...good, routines: [tick, good.routines[1]] }, freshHb, "", noHeads, () => 'LABEL="com.signalgrid.lane-tick"\nINTERVAL_SECONDS=3600\n');
  checks.push(["A CHANGED INTERVAL_SECONDS IS FATAL — */30 does not mean 3600s", r.fatal.some((x) => x.includes("implies 1800s but"))]);
  r = auditScheduledRoutines({ ...good, routines: [tick, good.routines[1]] }, freshHb, "", noHeads, () => "set -u\n");
  checks.push(["…an installer declaring neither field is FATAL twice — a parity check that parsed nothing is guarding nothing", r.fatal.filter((x) => x.includes("guarding nothing")).length === 2]);
  r = auditScheduledRoutines({ ...good, routines: [tick, good.routines[1]] }, freshHb, "", noHeads, () => { throw new Error("ENOENT"); });
  checks.push(["…and an installer this gate cannot read is FATAL — could not look is not agrees", r.fatal.some((x) => x.includes("could not read"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...tick, trigger: "launchd:com.signalgrid.lane-tick" }, good.routines[1]] }, freshHb, "", noHeads, readOK);
  checks.push(["…a launchd trigger naming no installer is FATAL — an unverifiable label", r.fatal.some((x) => x.includes("names no installer"))]);
  r = auditScheduledRoutines({ ...good, routines: [{ ...good.routines[0], trigger: "trig_01XqdtQrmMEtUXTS7pCDr8GS" }, good.routines[1]] }, freshHb, "", noHeads, () => { throw new Error("must not be called"); });
  checks.push(["…and a trig_* account trigger is deliberately NOT checked — this tree cannot read the account scheduler", r.fatal.length === 0]);

  // ── The live registry, read as the gate reads it ──────────────────────────────
  checks.push([
    "the live registry parses and declares at least three routines — a self-test over an empty registry proves nothing",
    (() => {
      try {
        const live = JSON.parse(readFileSync(REGISTRY, "utf8"));
        return Array.isArray(live.routines) && live.routines.length >= 3 &&
          live.routines.every((x) => typeof x.cron === "string") &&
          live.routines.filter((x) => x.status !== "retired").every((x) => cronIntervalHours(x.cron) !== null);
      } catch { return false; }
    })(),
  ]);
  checks.push([
    "…and the launchd trigger it declares resolves to an installer this gate can actually parse (the live floor for rule 2)",
    (() => {
      try {
        const live = JSON.parse(readFileSync(REGISTRY, "utf8"));
        const rows = live.routines.filter((x) => typeof x.trigger === "string" && x.trigger.startsWith("launchd:"));
        if (rows.length === 0) return false;
        return rows.every((x) => {
          const { installer } = parseLaunchdTrigger(x.trigger);
          const got = parseInstaller(readFileSync(installer, "utf8"));
          return got.label !== undefined && got.intervalSeconds !== undefined;
        });
      } catch { return false; }
    })(),
  ]);

  {
    // The live closure against the live decision records: DR-068 states it, DR-032 only mentions the routine.
    const live = JSON.parse(readFileSync(REGISTRY, "utf8"));
    const row = live.routines.find((x) => x.id === "nightly-build-agent");
    const records = readFileSync(DECISION_RECORDS, "utf8");
    // The live row carries no closure since GitHub came back (2026-12-22); the shape DR-068 allowed is added here.
    const cite = (decisionRecord, text = records) => auditScheduledRoutines({ ...live, routines: [{ ...row, retiredEvidence: { ...row.retiredEvidence, auditClosure: { reason: "forge-terminated", closedOn: "2026-12-04", decisionRecord } } }] }, {}, "", noHeads, () => text, noHeads);
    r = cite("DR-068");
    checks.push(["a nightly-build-agent closure citing the live DR-068 stands, and is reported as never verified", r.fatal.length === 0 && r.closedAudits.length === 1 && r.reported.some((x) => x.includes("silence was never verified"))]);
    const bare = (list) => auditScheduledRoutines({ ...live, routines: [row] }, {}, "", list, () => records, () => { throw new Error("the current-forge lister must not be used"); });
    r = bare(noHeads);
    checks.push(["the live nightly-build-agent row is audited, not closed: an empty GitHub listing leaves nothing to report", row.retiredEvidence.auditClosure === undefined && r.fatal.length === 0 && r.reported.length === 0 && r.closedAudits.length === 0]);
    checks.push(["\u2026a branch in its namespace is FATAL", bare(() => ["claude/build-agent-x"]).fatal.length === 1]);
    checks.push(["\u2026and a listing that fails is FATAL, never silence", bare(() => { throw new Error("offline"); }).fatal.length === 1]);
    checks.push(["on a GitLab origin the strict audit runs only when GitHub can be listed", retiredEvidenceListable({ routines: [row] }, noHeads) === true && retiredEvidenceListable({ routines: [row] }, () => { throw new Error("offline"); }) === false && retiredEvidenceListable({ routines: [row] }, () => undefined) === false && retiredEvidenceListable({ routines: [] }, noHeads) === false && retiredEvidenceListable({}, noHeads) === false]);
    r = cite("DR-032");
    checks.push(["…citing the live DR-032, which mentions the routine and closes nothing, is FATAL", /(?<![\w-])nightly-build-agent(?![\w-])/.test(records.split(/\n## (?=DR-\d+)/).find((x) => x.startsWith("DR-032 ")) ?? "") && r.fatal.some((x) => x.includes('DR-032 carries no line "Closes-retirement-audit: nightly-build-agent"')) && r.closedAudits.length === 0]);
    r = cite("DR-068", records.replace("**Status: PROPOSED \u2014 awaits the owner. Only the owner can accept it.**", "**Status: REJECTED by the owner.**"));
    checks.push(["…and the live DR-068 with its status rewritten to rejected is FATAL", r.fatal.length === 1 && r.fatal[0].includes("DR-068 is marked rejected, struck or superseded") && r.closedAudits.length === 0]);
  }
  checks.push(["a single GitLab project origin (ssh or https) takes the GitLab registry review (#140)",
    isGitLabOrigin("git@gitlab.com:DanFashauer/signalgrid-review-hub.git\n") && isGitLabOrigin("https://gitlab.com/DanFashauer/signalgrid-review-hub")]);
  checks.push(["…a GitHub, look-alike, doubled or empty origin keeps the fail-closed GitHub path",
    !isGitLabOrigin("https://github.com/DanFashauer/SignalGrid-Review-Hub.git") &&
    !isGitLabOrigin("https://gitlab.com.example.net/DanFashauer/signalgrid-review-hub.git") &&
    !isGitLabOrigin("https://gitlab.com/DanFashauer/signalgrid-review-hub-fork.git") &&
    !isGitLabOrigin("git@gitlab.com:DanFashauer/signalgrid-review-hub.git\nhttps://github.com/DanFashauer/SignalGrid-Review-Hub.git\n") &&
    !isGitLabOrigin("") && !isGitLabOrigin(undefined)]);

  const failed = checks.filter(([, ok]) => !ok);
  for (const [name, ok] of checks) console.log(`  ${ok ? "ok" : "FAIL"} — self-test: ${name}`);
  console.log(`\nself-test ${failed.length === 0 ? "passed" : "FAILED"} (${checks.length - failed.length}/${checks.length})`);
  return failed.length === 0 ? 0 : 1;
}

if (isMainModule(process.argv[1], import.meta.url)) {
  // No warn or soft form exists: a call site that passes one fails instead of being obeyed or ignored.
  const unknown = process.argv.slice(2).filter((a) => a !== "--self-test");
  if (unknown.length > 0) {
    console.error(`Scheduled-routine check: unknown argument ${unknown.join(" ")}`);
    process.exit(1);
  }
  if (process.argv.includes("--self-test")) process.exit(selfTest());
  const root = process.env.SIGNALGRID_LANE_REPO ? resolve(process.env.SIGNALGRID_LANE_REPO) : resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const { registry, heartbeats, rosterText } = load(root);
  const { fatal, reported, acknowledgedNeverFired = [] } = originIsGitLab(root) && !retiredEvidenceListable(registry)
    ? auditGitLabScheduledRegistry(registry, heartbeats, rosterText, defaultReadInstaller, process.env)
    : scopeClockFindings(auditScheduledRoutines(registry, heartbeats, rosterText), process.env);
  console.log(`Scheduled-routine registry — ${registry.routines?.length ?? 0} declared lane(s), ${Object.keys(heartbeats).length} heartbeat(s)`);
  for (const r of reported) console.log(`  · REPORTED: ${r}`);
  if (acknowledgedNeverFired.length > 0) console.log(`  · retired with no heartbeat ever committed, per each row's dated retiredEvidence.neverFiredNote: ${acknowledgedNeverFired.join(", ")}`);
  if (fatal.length > 0) {
    console.error(`Scheduled-routine check FAILED: ${fatal.length} incoherence(s).`);
    for (const f of fatal) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
  console.log("Scheduled-routine check passed — every always-on lane is declared, authorized, scoped, and evidenced (or its gap is stated).");
}
