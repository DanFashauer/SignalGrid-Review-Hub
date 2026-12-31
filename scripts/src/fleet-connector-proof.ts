// Proof: the Fleet (open-source, osquery-based MDM) posture connector
// (@workspace/fleet-connector).
//
//   • maps Fleet host reports to the core's decision dimensions (managed,
//     compliance, baseline, freshness) + supervision-aware `enforceable`;
//   • fail-closed — a weak posture (unmanaged, unsupervised, encryption off, OS
//     below floor, screen lock off, stale/missing check-in) can only RAISE
//     assurance (auto → step-up), never lower it;
//   • deterministic — normalization is pure over an injected observation time;
//   • the summary is one-glance correct.
//
// Run: pnpm --filter @workspace/scripts run proof:fleet-connector

import {
  normalizeFleetReport,
  normalizeFleetReports,
  fleetSummary,
  DEMO_FLEET_REPORTS,
  FLEET_OBSERVED_AT,
  FleetClient,
  fleetOutcome,
  toHostReport,
  toFleetEstateSubjects,
  type FleetEstateAssignment,
  type FleetHostReport,
  type FleetRequest,
  type FleetResponse,
} from "@workspace/fleet-connector";
import { SignalGridCore, fixedClock } from "@workspace/signalgrid-core";

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => { ok ? (passed += 1) : failures.push(name); };

// A reported sighting must name an actual instant, independently of host TZ.
const timestampHost: FleetHostReport = {
  hostRef: "clock-contract", mdmEnrolled: true, supervised: true,
  diskEncryption: "on", screenLock: "on", osMajor: 27, osFloor: 26,
  lastSeenAt: "2026-03-02T10:00:00Z",
};
const clockReference = "2026-03-02T12:00:00Z";
for (const seenAt of ["2026-03-02T10:00:00", "2026-03-02", "2026-02-30T10:00:00Z"]) {
  const result = normalizeFleetReport({ ...timestampHost, lastSeenAt: seenAt }, clockReference);
  check(`unreadable sighting ${seenAt} is unknown`, result.postureFreshness === "unknown");
  check(`unreadable sighting ${seenAt} raises assurance`, result.assurance === "raise_step_up");
}
for (const seenAt of ["2026-03-02T10:00:00Z", "2026-03-02T12:00:00+02:00"]) {
  const result = normalizeFleetReport({ ...timestampHost, lastSeenAt: seenAt }, clockReference);
  check(`zoned sighting ${seenAt} remains fresh`, result.postureFreshness === "fresh");
  check(`zoned sighting ${seenAt} preserves ordinary assurance`, result.assurance === "standard");
}
check("an offset-less reference does not establish freshness",
  normalizeFleetReport(timestampHost, "2026-03-02T12:00:00").postureFreshness === "unknown");

const signals = normalizeFleetReports(DEMO_FLEET_REPORTS, FLEET_OBSERVED_AT);
const byRef = (ref: string) => signals.find((s) => s.hostRef === ref)!;

// ── healthy host: everything maps to the trusting values, no raise ────────────
const healthy = byRef("ipad-ward-01");
check("enrolled → managed", healthy.deviceManaged === true);
check("supervised → enforceable", healthy.enforceable === true);
check("encrypted+lock+floor → compliant", healthy.deviceCompliance === "compliant");
check("encrypted → baseline aligned", healthy.baselineCompliance === "aligned");
check("fresh check-in → freshness fresh", healthy.postureFreshness === "fresh");
check("healthy posture → assurance standard (no raise)", healthy.assurance === "standard");

// ── disk encryption off → non-compliant + drift + raise ───────────────────────
check("disk off → non_compliant", byRef("ipad-ward-02").deviceCompliance === "non_compliant");
check("disk off → baseline drifted", byRef("ipad-ward-02").baselineCompliance === "drifted");
check("disk off → raise step-up", byRef("ipad-ward-02").assurance === "raise_step_up");

// ── screen lock off → non-compliant + raise ───────────────────────────────────
check("screen lock off → non_compliant", byRef("ipad-ward-03").deviceCompliance === "non_compliant");
check("screen lock off → raise step-up", byRef("ipad-ward-03").assurance === "raise_step_up");

// ── OS below floor → non-compliant + raise ────────────────────────────────────
check("OS below floor → non_compliant", byRef("ipad-ward-04").deviceCompliance === "non_compliant");
check("OS below floor → raise step-up", byRef("ipad-ward-04").assurance === "raise_step_up");

// ── UNSUPERVISED (the enforcement axis) → not enforceable + raise ─────────────
// A clean-posture host that is NOT supervised can't be kiosked/allowlisted/made
// non-removable, so trust it less for a sensitive action even though disk/OS/lock
// are fine.
const byod = byRef("ipad-byod-01");
check("unsupervised → not enforceable", byod.enforceable === false);
check("unsupervised (otherwise clean) → raise step-up", byod.assurance === "raise_step_up");
check("unsupervised is still MDM-managed", byod.deviceManaged === true);

// ── freshness mapping + raise ─────────────────────────────────────────────────
check("stale check-in → freshness stale", byRef("ipad-ward-05").postureFreshness === "stale");
check("stale → raise step-up", byRef("ipad-ward-05").assurance === "raise_step_up");
check("never-seen → freshness missing", byRef("ipad-ward-06").postureFreshness === "missing");
check("unknown disk → compliance unknown", byRef("ipad-ward-06").deviceCompliance === "unknown");
check("never-seen → raise step-up", byRef("ipad-ward-06").assurance === "raise_step_up");

// ── unenrolled → not managed + not enforceable + raise ────────────────────────
check("unenrolled → not managed", byRef("iphone-personal-01").deviceManaged === false);
check("unenrolled → not enforceable", byRef("iphone-personal-01").enforceable === false);
check("unenrolled → raise step-up", byRef("iphone-personal-01").assurance === "raise_step_up");

// ── SAFETY: a weak posture NEVER yields assurance 'standard' ───────────────────
check("SAFETY: only the fully-healthy+supervised host is assurance standard",
  signals.filter((s) => s.assurance === "standard").length === 1);

// ── fail-closed on a future-dated report (don't trust it) ─────────────────────
const future: FleetHostReport = { hostRef: "ipad-future", mdmEnrolled: true, supervised: true, diskEncryption: "on", screenLock: "on", osMajor: 26, osFloor: 26, lastSeenAt: "2099-01-01T00:00:00.000Z" };
const fs = normalizeFleetReport(future, FLEET_OBSERVED_AT);
check("future-dated check-in → freshness unknown (not fresh)", fs.postureFreshness === "unknown");
check("future-dated check-in → raise step-up (fail closed)", fs.assurance === "raise_step_up");

// ── NEGATIVE CONTROL: absence is not a pass ───────────────────────────────────
// A transport that cannot see screen lock (Fleet's host list, for one) leaves the
// field absent. Before the fix, such a host — encrypted, supervised, fresh —
// graded `compliant` on a check nobody made. A grant requires positive
// confirmation of EVERY input: absent screen lock ⇒ unknown + raise step-up.
const noLock: FleetHostReport = { hostRef: "ipad-nolock", mdmEnrolled: true, supervised: true, diskEncryption: "on", osMajor: 26, osFloor: 26, lastSeenAt: "2026-07-16T13:30:00.000Z" };
const nls = normalizeFleetReport(noLock, FLEET_OBSERVED_AT);
check("absent screen lock → compliance unknown (never compliant)", nls.deviceCompliance === "unknown");
check("absent screen lock → raise step-up", nls.assurance === "raise_step_up");

// A configured OS floor with NO observed OS version is the same fail-open shape as the
// absent screen lock: `belowFloor` is false only because the version is unseen, which
// must never read as compliant. Positive confirmation of the OS is required whenever a
// floor is enforced.
const noOs: FleetHostReport = { hostRef: "ipad-noos", mdmEnrolled: true, supervised: true, diskEncryption: "on", screenLock: "on", osFloor: 26, lastSeenAt: "2026-07-16T13:30:00.000Z" };
const nos = normalizeFleetReport(noOs, FLEET_OBSERVED_AT);
check("floor enforced but OS version unknown → compliance unknown (never compliant)", nos.deviceCompliance === "unknown");
check("floor enforced but OS version unknown → raise step-up", nos.assurance === "raise_step_up");

// ── determinism ───────────────────────────────────────────────────────────────
check("normalization is deterministic", JSON.stringify(normalizeFleetReports(DEMO_FLEET_REPORTS, FLEET_OBSERVED_AT)) === JSON.stringify(signals));

// ── summary ───────────────────────────────────────────────────────────────────
const sum = fleetSummary(signals, DEMO_FLEET_REPORTS);
check("summary counts 8 hosts", sum.hosts === 8);
check("summary counts 7 managed", sum.managed === 7);
check("summary counts 6 enforceable (supervised)", sum.enforceable === 6);
check("summary counts 5 disk-encrypted", sum.diskEncrypted === 5);
check("summary counts 3 non-compliant", sum.nonCompliant === 3);
check("summary raiseStepUp = all but the one healthy+supervised host", sum.raiseStepUp === 7);

// ── enforcement client (decision -> Fleet), stubbed transport ─────────────────
const stub = async (req: FleetRequest): Promise<FleetResponse> => {
  if (req.path === "/api/v1/fleet/hosts") {
    return { status: 200, json: { hosts: [
      { id: 42, uuid: "UUID-42", hostname: "ipad-ward-01", mdm: { enrollment_status: "On (automatic)" }, disk_encryption_enabled: true, os_version: "iOS 26.1", seen_time: FLEET_OBSERVED_AT },
      { id: 7, uuid: "UUID-7", hostname: "iphone-personal", mdm: { enrollment_status: "Off" }, disk_encryption_enabled: false, os_version: "iOS 24.0", seen_time: FLEET_OBSERVED_AT },
    ] } };
  }
  return { status: 200, json: {} };
};
const client = new FleetClient({ baseUrl: "https://fleet.example", token: "t", transport: stub, normalTeamId: 1, restrictedTeamId: 9, osFloor: 26 });

const hosts = await client.listHostPosture();
check("client maps Fleet hosts → reports", hosts.length === 2 && hosts[0].hostRef === "UUID-42");
check("config osFloor is stamped onto every fetched report", hosts.every((h) => h.osFloor === 26));
check("fetched host leaves screenLock ABSENT (not an asserted pass)", hosts[0].screenLock === undefined);
check("On (automatic) → managed + supervised", hosts[0].mdmEnrolled === true && hosts[0].supervised === true);
check("disk_encryption_enabled true → diskEncryption on", hosts[0].diskEncryption === "on");
check("os_version 'iOS 26.1' → osMajor 26", hosts[0].osMajor === 26);
check("'Off' enrollment → not managed, not supervised", hosts[1].mdmEnrolled === false && hosts[1].supervised === false);

// A 2xx with a malformed/version-skewed envelope must FAIL, not read as an empty
// fleet (review finding): `[]` is reserved for an explicit `hosts: []`; a missing
// or non-array `hosts` throws so a broken connector can never impersonate a
// genuine zero-host tenant and silently produce no posture signals.
const malformedClient = new FleetClient({ baseUrl: "https://fleet.example", token: "t", transport: async () => ({ status: 200, json: { message: "ok" } }), normalTeamId: 1, restrictedTeamId: 9 });
check("SAFETY: 2xx with `hosts` absent throws (never a silent empty fleet)",
  await malformedClient.listHostPosture().then(() => false, () => true));
const skewedClient = new FleetClient({ baseUrl: "https://fleet.example", token: "t", transport: async () => ({ status: 200, json: { hosts: "unexpected" } }), normalTeamId: 1, restrictedTeamId: 9 });
check("SAFETY: 2xx with non-array `hosts` throws (version skew fails loudly)",
  await skewedClient.listHostPosture().then(() => false, () => true));
const emptyClient = new FleetClient({ baseUrl: "https://fleet.example", token: "t", transport: async () => ({ status: 200, json: { hosts: [] } }), normalTeamId: 1, restrictedTeamId: 9 });
check("an EXPLICIT `hosts: []` still returns an empty list (genuine zero-host tenant)",
  (await emptyClient.listHostPosture()).length === 0);

// Actuation is deliberately ABSENT from this public package (review finding): an
// exported write path — even exercised only with stubs here — hands any injected
// fetch transport everything needed for a production host transfer. What the public
// repo proves is the READ (above) and the DERIVATION (below); the transfer itself
// lives in the private core, fed by `fleetOutcome`.
check("public FleetClient exposes NO actuation method (read-only by construction)",
  (client as unknown as Record<string, unknown>)["applyDecision"] === undefined);

// ── THE LOOP: normalized posture DRIVES the decision that is actuated ──────────
// Adversarial-review finding (Codex): earlier this proof normalized posture, then
// actuated HAND-PICKED outcomes — so it would stay green even if the posture had no
// effect on enforcement. `fleetOutcome` closes that gap: the outcome fed to
// applyDecision is DERIVED from the normalized signal, and the actuation is asserted
// against the posture rather than a literal. Now an unmanaged/non-compliant host that
// stopped affecting the decision would fail here.
const outcomeByRef = (ref: string) => fleetOutcome(byRef(ref));
check("healthy+supervised posture derives allow", outcomeByRef("ipad-ward-01") === "allow");
// Affirmatively non-compliant / unmanaged posture must derive restrict and tighten.
for (const [ref, why] of [["ipad-ward-02", "disk off"], ["ipad-ward-03", "lock off"], ["ipad-ward-04", "OS below floor"], ["iphone-personal-01", "unenrolled"]] as const) {
  check(`${why} posture derives restrict`, outcomeByRef(ref) === "restrict");
}
// Weak-but-managed posture (unsupervised, stale, never-seen/unknown) derives step_up.
for (const [ref, why] of [["ipad-byod-01", "unsupervised"], ["ipad-ward-05", "stale"], ["ipad-ward-06", "never-seen/unknown"]] as const) {
  check(`${why} posture derives step_up`, outcomeByRef(ref) === "step_up");
}
// The derived decision tracks posture 1:1: exactly the one healthy+supervised host
// relaxes, matching the assurance-standard count — a broken normalizer can no longer pass.
check("exactly ONE host in the fleet derives allow (matches the assurance-standard count)",
  signals.filter((s) => fleetOutcome(s) === "allow").length === 1);
// NEGATIVE CONTROL: a non-compliant host must NEVER derive allow, or the loop would
// silently un-restrict a device the posture condemned.
check("SAFETY: no non-compliant host ever derives allow",
  signals.filter((s) => s.deviceCompliance === "non_compliant").every((s) => fleetOutcome(s) !== "allow"));
// NEGATIVE CONTROL (adversarial-review finding): fleetOutcome must require POSITIVE
// health on every field, never trust the derived `assurance` hint alone. An
// independently-constructed / deserialized signal can carry `assurance: "standard"`
// while another field is ambiguous — that must NOT reach allow.
const inconsistentUnknownCompliance = { hostRef: "x", deviceManaged: true, deviceCompliance: "unknown" as const, baselineCompliance: "aligned" as const, postureFreshness: "fresh" as const, enforceable: true, assurance: "standard" as const, rationale: "", sourceReference: "" };
check("SAFETY: standard-assurance hint with UNKNOWN compliance does NOT derive allow", fleetOutcome(inconsistentUnknownCompliance) !== "allow");
const inconsistentStale = { ...inconsistentUnknownCompliance, deviceCompliance: "compliant" as const, postureFreshness: "stale" as const };
check("SAFETY: standard-assurance hint with a STALE check-in does NOT derive allow", fleetOutcome(inconsistentStale) !== "allow");
const inconsistentUnenforceable = { ...inconsistentUnknownCompliance, deviceCompliance: "compliant" as const, enforceable: false };
check("SAFETY: standard-assurance hint on an UNENFORCEABLE host does NOT derive allow", fleetOutcome(inconsistentUnenforceable) !== "allow");
const fullyHealthy = { ...inconsistentUnknownCompliance, deviceCompliance: "compliant" as const };
check("a positively-confirmed-healthy signal still derives allow (allow path stays reachable)", fleetOutcome(fullyHealthy) === "allow");


// ── `typeof NaN === "number"` (2026-09-05) ────────────────────────────────────
// Both OS-floor guards used `typeof x === "number"` as "observed", so a NaN major or
// floor read as observed, both guards went quiet, and the host graded COMPLIANT on an
// OS nobody had read. `Number.isFinite` now decides what counts as observed.
const fc = await import("@workspace/fleet-connector");
const healthyReport = DEMO_FLEET_REPORTS.find((r) => r.hostRef === "ipad-ward-01")!;
const nanMajor = fc.normalizeFleetReports([{ ...healthyReport, osMajor: NaN, osFloor: 26 }], FLEET_OBSERVED_AT)[0];
check("SAFETY: a NaN osMajor under a configured floor is UNKNOWN compliance, never compliant", nanMajor.deviceCompliance === "unknown" && fleetOutcome(nanMajor) !== "allow");
const nanFloor = fc.normalizeFleetReports([{ ...healthyReport, osMajor: 10, osFloor: NaN }], FLEET_OBSERVED_AT)[0];
const noFloor = fc.normalizeFleetReports([{ ...healthyReport, osMajor: 10, osFloor: undefined }], FLEET_OBSERVED_AT)[0];
check("a NaN osFloor is a floor that cannot be stated, and behaves exactly like an ABSENT one (not enforced) — never a floor of NaN that every major clears",
  nanFloor.deviceCompliance === noFloor.deviceCompliance && fleetOutcome(nanFloor) === fleetOutcome(noFloor));
check("positive control: the same host with a finite major at the floor still derives allow", fleetOutcome(fc.normalizeFleetReports([{ ...healthyReport, osMajor: 26, osFloor: 26 }], FLEET_OBSERVED_AT)[0]) === "allow");
// Absent evidence, NAMED: the summary now counts hosts whose compliance was never verified.
const summary = fc.fleetSummary(signals, DEMO_FLEET_REPORTS);
const compliantCount = signals.filter((s) => s.deviceCompliance === "compliant").length;
check(`the fleet summary names the unverified hosts: compliant + nonCompliant + complianceUnknown = hosts (${compliantCount}+${summary.nonCompliant}+${summary.complianceUnknown}=${summary.hosts})`,
  compliantCount + summary.nonCompliant + summary.complianceUnknown === summary.hosts && summary.complianceUnknown > 0);

// Pure estate mapping: no owner is guessed and source facts are not renewed.
const estateReports: FleetHostReport[] = [
  { ...healthyReport, hostRef: "fleet-assigned", sourceReference: "fixture:fleet:assigned" },
  { ...healthyReport, hostRef: "fleet-no-lock", screenLock: undefined },
  { ...healthyReport, hostRef: "fleet-no-checkin", lastSeenAt: null },
  { ...healthyReport, hostRef: "fleet-unassigned" },
];
const estateAssignments: FleetEstateAssignment[] = [
  { hostRef: "fleet-assigned", subjectId: "fleet-person", identityEnabled: true },
  { hostRef: "fleet-no-lock", subjectId: "fleet-unknown-account" },
  { hostRef: "fleet-no-checkin", subjectId: "fleet-disabled-account", identityEnabled: false },
  { hostRef: "fleet-absent", subjectId: "fleet-absent-person", identityEnabled: true },
];
const inputsBefore = JSON.stringify([estateReports, estateAssignments]);
const estate = toFleetEstateSubjects(estateReports, FLEET_OBSERVED_AT, estateAssignments);
check("estate maps only explicit assignments to reported hosts", estate.subjects.length === 3 &&
  estate.subjects.every((s) => estateAssignments.some((a) => a.hostRef === s.device.externalRef && a.subjectId === s.identity.externalRef)));
check("estate separately counts unassigned hosts and assignments to missing hosts",
  estate.skippedUnassigned === 1 && estate.skippedUnknownHosts === 1);
check("an entirely unassigned fleet yields no subjects",
  toFleetEstateSubjects(estateReports, FLEET_OBSERVED_AT, []).subjects.length === 0 &&
  toFleetEstateSubjects(estateReports, FLEET_OBSERVED_AT, []).skippedUnassigned === estateReports.length);
check("an empty read counts every assignment as missing, without inventing hosts",
  toFleetEstateSubjects([], FLEET_OBSERVED_AT, estateAssignments).skippedUnknownHosts === estateAssignments.length &&
  toFleetEstateSubjects([], FLEET_OBSERVED_AT, estateAssignments).subjects.length === 0);
const mappedHealthy = estate.subjects.find((s) => s.device.externalRef === "fleet-assigned")!;
const mappedNoLock = estate.subjects.find((s) => s.device.externalRef === "fleet-no-lock")!;
const mappedNoCheckin = estate.subjects.find((s) => s.device.externalRef === "fleet-no-checkin")!;
check("an explicit enabled account stays enabled", mappedHealthy.identity.state === "enabled" && mappedHealthy.posture.identityEnabled);
check("an unobserved account stays unknown and is not enabled", mappedNoLock.identity.state === "unknown" && !mappedNoLock.posture.identityEnabled);
check("an explicitly disabled account stays disabled", mappedNoCheckin.identity.state === "disabled" && !mappedNoCheckin.posture.identityEnabled);
check("estate preserves the source check-in and reference", mappedHealthy.posture.lastSyncAt === estateReports[0].lastSeenAt &&
  mappedHealthy.posture.sourceReference === "fixture:fleet:assigned");
check("a missing check-in remains null", mappedNoCheckin.posture.lastSyncAt === null);
check("estate keeps unknown compliance unknown when screen lock was not read", mappedNoLock.posture.compliance === "unknown");
check("estate uses the normalizer's managed and compliance facts", mappedHealthy.posture.managed === true && mappedHealthy.posture.compliance === "compliant");
check("estate invents no device ownership, agent, encryption or OS-support evidence",
  estate.subjects.every((s) => s.device.ownerType === "unknown" && s.device.managementAgent === "unknown" &&
    s.posture.encrypted === undefined && s.posture.osSupported === undefined));
check("estate mapping neither mutates inputs nor depends on prior calls",
  JSON.stringify([estateReports, estateAssignments]) === inputsBefore &&
  JSON.stringify(toFleetEstateSubjects(estateReports, FLEET_OBSERVED_AT, estateAssignments)) === JSON.stringify(estate));
check("the same shared host can be bound to two explicitly named people",
  toFleetEstateSubjects([estateReports[0]], FLEET_OBSERVED_AT, [estateAssignments[0],
    { hostRef: "fleet-assigned", subjectId: "fleet-other-person" }]).subjects.length === 2);
for (const [name, reports, assignments] of [
  ["duplicate host reports", [estateReports[0], estateReports[0]], [estateAssignments[0]]],
  ["blank host reference", [{ ...estateReports[0], hostRef: " " }], []],
  ["blank person reference", [estateReports[0]], [{ ...estateAssignments[0], subjectId: " " }]],
  ["conflicting account states", [estateReports[0]], [estateAssignments[0], { ...estateAssignments[0], identityEnabled: false }]],
] as const) {
  let refused = false;
  try { toFleetEstateSubjects(reports, FLEET_OBSERVED_AT, assignments); } catch { refused = true; }
  check(`estate refuses ${name} instead of guessing`, refused);
}

// Account state belongs to the person, even when an assigned host is absent.
// Filtering missing hosts before validating it must not hide a contradiction.
for (const [scope, otherHost] of [["present and absent hosts", "fleet-assigned"],
  ["only absent hosts", "fleet-also-absent"]] as const) {
  for (const [firstState, otherState] of [[true, false], [true, undefined], [false, undefined]] as const) {
    for (const reversed of [false, true]) {
      const assignments: FleetEstateAssignment[] = [
        { hostRef: otherHost, subjectId: "fleet-person", identityEnabled: firstState },
        { hostRef: "fleet-absent", subjectId: "fleet-person", identityEnabled: otherState },
      ];
      if (reversed) assignments.reverse();
      let refused = false;
      try { toFleetEstateSubjects([estateReports[0]], FLEET_OBSERVED_AT, assignments); }
      catch { refused = true; }
      check(`estate refuses ${firstState ? "enabled" : "disabled"}/${otherState === false ? "disabled" : "unknown"} conflict across ${scope}, reversed=${reversed}`, refused);
    }
  }
}
for (const enabled of [true, false, undefined]) {
  for (const reversed of [false, true]) {
    const assignments: FleetEstateAssignment[] = [
      { hostRef: "fleet-absent", subjectId: "fleet-person", identityEnabled: enabled },
      { hostRef: "fleet-assigned", subjectId: "fleet-person", identityEnabled: enabled },
    ];
    if (reversed) assignments.reverse();
    const consistent = toFleetEstateSubjects([estateReports[0]], FLEET_OBSERVED_AT, assignments);
    const expectedState = enabled === true ? "enabled" : enabled === false ? "disabled" : "unknown";
    check(`consistent ${expectedState} person preserves state and missing-host count, reversed=${reversed}`,
      consistent.subjects.length === 1 && consistent.skippedUnknownHosts === 1 &&
      consistent.skippedUnassigned === 0 &&
      consistent.subjects[0].identity.state === expectedState &&
      consistent.subjects[0].posture.identityEnabled === (enabled === true));
  }
}

// Build the actual estate core with an enabled person, to keep unknown account
// state from hiding a missing-compliance regression. The direct mapping check
// above also isolates compliance from the other evidence the mapper leaves absent.
const noLockSubjects = toFleetEstateSubjects([estateReports[1]], FLEET_OBSERVED_AT,
  [{ hostRef: "fleet-no-lock", subjectId: "fleet-person", identityEnabled: true }]).subjects;
const fleetOperator = "fixture-fleet-estate-operator-00000001";
const fleetCore = SignalGridCore.fromEstate(fixedClock(FLEET_OBSERVED_AT), {
  tenant: { id: "tenant-fleet-proof", slug: "fleet-proof", name: "Fleet proof fixture" },
  principals: [{ role: "owner", token: fleetOperator, subjectId: "fleet-proof-owner" }],
  connector: { mode: "fixture", sourceDescription: "Fleet proof fixture", permissionScope: "read-only fixture", credentialRef: "fixture:none" },
  subjects: noLockSubjects,
  shiftContextSource: "none",
});
const fleetDecision = fleetCore.evaluate(fleetOperator,
  { identityRef: "fleet-person", deviceRef: "fleet-no-lock", workflowKey: "shared-device-session" });
check("a mapped host with no screen-lock reading is never allowed by the estate core", fleetDecision.outcome !== "allow");

const total = passed + failures.length;
console.log(`Fleet-connector proof: ${passed}/${total} assertions passed`);
if (failures.length) {
  console.error("Failures:\n  - " + failures.join("\n  - "));
  process.exit(1);
}
console.log("Fleet host posture normalizes to decision dimensions, fail-closed (weak/unsupervised posture only raises assurance).");
