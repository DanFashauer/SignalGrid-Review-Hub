// Proof: a customer estate can boot a decision core, and it fails closed.
//
// The launch profile's `non-demo-core-constructor` gap said the served API had
// exactly one way to build a core — `SignalGridCore.demo()`, a seeded fixture
// world on a fixed clock — so a deployment demonstrated IN a customer
// environment without deciding ABOUT the customer's estate. This proves the
// second constructor, `SignalGridCore.fromEstate`, end to end over the committed
// Graph fixture dataset: read posture through the read-only connector, map it to
// estate subjects, build the core, decide.
//
// Claims:
//   1. Subjects come from the posture read. A device the source reported with no
//      resolvable owner is skipped and COUNTED; a subject the source never
//      reported is `not_found` to `evaluate`, never guessed.
//   2. The fixture devices carry no encryption fact and no OS version is declared, so
//      the core holds neither, and `allow` never fires for any of them: every verdict
//      is step_up, restrict or deny. A disabled identity and an unknown-compliance device
//      are never allowed; a disabled identity is denied or restricted outright.
//   3. Not a demo core: `demoApiKeys()` refuses (403), `isDemo()` is false, and
//      a demo-shaped or short principal token is refused at build time.
//   4. `signalSource()` answers from the connector the core HOLDS: "live" when the
//      connector mode is live, "fixtures" when it is fixture — the same posture
//      either way, and the mode never loosens a verdict.
//   5. Deterministic: two builds on the same clock and the same read produce the
//      same decision ids and the same verdicts.
//   6. Ownership is read, never assumed: a company device no longer gets
//      CRITICAL_WORKFLOW_UNTRUSTED_DEVICE (and is still never allowed); personal
//      and unknown stay denied; `shared` needs a corporate device AND an exact,
//      operator-declared enrollment profile name.
//   7. A Graph-read device can be allowed only when it is healthy and fresh, its
//      owner is known, Graph says it is encrypted, AND its version meets the line the operator
//      declared for its system. Without either fact it steps up, on every workflow tier;
//      so does a standard workflow when the owner is unknown. Neither fact counts for a
//      user whose risk is not read as none or low, or a device not reported "not jailbroken".
//
// --self-test plants loosenings in the Graph→estate mapping (`plantLoosening`) and
// passes only if each one fails the check that is there for it (`CATCHES`):
//   - unknown compliance read as compliant: claim 2.
//   - unknown ownership read as corporate: claim 6.
import { CoreError, SignalGridCore, fixedClock, type EstateSpec, type EstateSubject } from "@workspace/signalgrid-core";
import type { MemoryStore, OwnerType } from "@workspace/signalgrid-core";
import { evaluatePolicy, type DecisionEvidence, type PolicyRuleSpec } from "@workspace/signalgrid-core";
import type { NormalizedSignal } from "@workspace/signalgrid-core";
import { FIXTURE_GRAPH_DEVICES, FIXTURE_GRAPH_TOKEN, FIXTURE_GRAPH_USERS, GraphPostureConnector, createMockGraphTransport } from "@workspace/integrations/graph";
import {
  createFixtureGraphPostureConnector,
  parseMinimumOsVersions,
  toEstateSubjects,
  type GraphManagedDeviceRaw,
  type GraphPostureSignal,
} from "@workspace/integrations/graph";

const SELF_TEST = process.argv.includes("--self-test");
const CLOCK_ISO = "2026-06-16T12:00:00.000Z";
let checks = 0;
let failed = 0;
const failedNames: string[] = [];
const UNKNOWN_COMPLIANCE_CHECK = "an unknown-compliance device is never allowed (the policy's own rule decides between step_up and restrict)";
const UNTRUSTED_OWNER_CHECK = "a personal or unknown-owned device stays denied on a critical workflow";
/** The checks that must fail under --self-test, one for each planted loosening. */
const CATCHES = [
  UNKNOWN_COMPLIANCE_CHECK,
  UNTRUSTED_OWNER_CHECK,
];
function ok(name: string, cond: boolean, detail = ""): void {
  checks += 1;
  if (cond) {
    console.log(`  ok — ${name}`);
  } else {
    failed += 1;
    failedNames.push(name);
    console.log(`  FAIL — ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const OWNER = "estate-owner-token-0123456789abcdef";
const OPERATOR = "estate-operator-token-0123456789abcdef";

function spec(subjects: EstateSubject[], mode: "fixture" | "live"): EstateSpec {
  return {
    tenant: { id: "tenant_proof-estate", slug: "proof-estate", name: "Proof estate" },
    principals: [
      { role: "owner", token: OWNER, subjectId: "user_proof_owner" },
      { role: "operator", token: OPERATOR, subjectId: "user_proof_operator" },
    ],
    connector: {
      mode,
      sourceDescription: "the committed Graph fixture dataset",
      permissionScope: "DeviceManagementManagedDevices.Read.All (read-only)",
      credentialRef: "fixture:no-credential",
    },
    workflows: [
      { key: "shared-device-session", name: "Shared device session", riskTier: "standard" },
      { key: "med-admin", name: "Medication administration", riskTier: "critical" },
    ],
    subjects,
  };
}

async function main(): Promise<void> {
  const connector = createFixtureGraphPostureConnector();
  const signals = await connector.fetchPosture(CLOCK_ISO);
  const mapped = SELF_TEST ? plantLoosening(signals) : toEstateSubjects(signals);

  // 1. subjects from the read; ownerless counted; unknown subject not_found
  const ownerless = signals.filter((s) => s.subjectId === null).length;
  ok("every ownerless device is counted, none becomes a subject", mapped.skippedOwnerless === ownerless && mapped.subjects.length === signals.length - ownerless,
    `skipped=${mapped.skippedOwnerless} ownerless=${ownerless} subjects=${mapped.subjects.length} signals=${signals.length}`);
  ok("the fixture read produced subjects to decide about", mapped.subjects.length > 0);

  const core = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), spec(mapped.subjects, "fixture"));
  let notFound = false;
  try {
    core.evaluate(OPERATOR, { identityRef: "nobody-the-source-reported", deviceRef: mapped.subjects[0]!.device.externalRef, workflowKey: "shared-device-session" });
  } catch (err) {
    notFound = err instanceof CoreError && err.status === 404;
  }
  ok("a subject the source never reported is not_found, not guessed", notFound);

  // 2. no allow without encryption/OS facts; disabled and unknown fail closed hard
  const verdicts = new Map<string, string>();
  for (const subject of mapped.subjects) {
    const result = core.evaluate(OPERATOR, {
      identityRef: subject.identity.externalRef,
      deviceRef: subject.device.externalRef,
      workflowKey: "shared-device-session",
    });
    verdicts.set(subject.device.externalRef, result.outcome);
  }
  const allowed = [...verdicts.entries()].filter(([, v]) => v === "allow").map(([k]) => k);
  ok("no estate subject is allowed while encryption and OS support are unread", allowed.length === 0, `allowed=${allowed.join(",")}`);
  const disabled = mapped.subjects.filter((s) => s.identity.state === "disabled");
  ok("a disabled identity is denied or restricted, never merely stepped up", disabled.length > 0 && disabled.every((s) => ["deny", "restrict"].includes(verdicts.get(s.device.externalRef)!)),
    disabled.map((s) => `${s.device.externalRef}=${verdicts.get(s.device.externalRef)}`).join(" "));
  const unknownCompliance = mapped.subjects.filter((s) => s.posture.compliance === "unknown");
  ok(UNKNOWN_COMPLIANCE_CHECK, unknownCompliance.length > 0 && unknownCompliance.every((s) => verdicts.get(s.device.externalRef) !== "allow"),
    unknownCompliance.map((s) => `${s.device.externalRef}=${verdicts.get(s.device.externalRef)}`).join(" "));
  const nonCompliantFromGrace = signals.filter((s) => s.deviceComplianceState === "in_grace_period" && s.subjectId !== null);
  ok("in_grace_period never maps to compliant", nonCompliantFromGrace.every((s) => mapped.subjects.find((m) => m.device.externalRef === s.deviceId)?.posture.compliance === "non_compliant"));

  // 3. not a demo core
  let demoRefused = false;
  try {
    core.demoApiKeys();
  } catch (err) {
    demoRefused = err instanceof CoreError && err.status === 403;
  }
  ok("demoApiKeys() refuses on an estate core", demoRefused && core.isDemo() === false);
  let shortRefused = false;
  try {
    SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(mapped.subjects, "fixture"), principals: [{ role: "owner", token: "short", subjectId: "u" }] });
  } catch (err) {
    shortRefused = err instanceof CoreError && err.status === 400;
  }
  ok("a short principal token is refused at build", shortRefused);
  let demoShapedRefused = false;
  try {
    SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(mapped.subjects, "fixture"), principals: [{ role: "owner", token: "sgk_demo_northwind_owner_padded_out", subjectId: "u" }] });
  } catch (err) {
    demoShapedRefused = err instanceof CoreError && err.status === 400;
  }
  ok("a demo-shaped principal token is refused at build", demoShapedRefused);

  // 4. signalSource derives from the held connector; mode never loosens
  const live = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), spec(mapped.subjects, "live"));
  ok("signalSource() is fixtures for a fixture connector and live for a live one", core.signalSource() === "fixtures" && live.signalSource() === "live");
  const liveVerdicts = mapped.subjects.map((s) => live.evaluate(OPERATOR, { identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, workflowKey: "shared-device-session" }).outcome);
  ok("a live-mode connector yields the same verdicts as fixture mode on the same posture", liveVerdicts.every((v, i) => v === verdicts.get(mapped.subjects[i]!.device.externalRef)));

  // 5. determinism
  const once = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), spec(mapped.subjects, "fixture"));
  const again = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), spec(mapped.subjects, "fixture"));
  const first = mapped.subjects.map((s) => once.evaluate(OPERATOR, { identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, workflowKey: "shared-device-session" }).decisionId);
  const second = mapped.subjects.map((s) => again.evaluate(OPERATOR, { identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, workflowKey: "shared-device-session" }).decisionId);
  ok("two builds on the same clock and read mint the same decision ids", first.every((id, i) => id === second[i]));

  // 6. ownership: read from the record, never assumed
  const critical = (ownership: string) =>
    signals
      .filter((s) => s.subjectId !== null && s.ownership === ownership)
      .map((s) => core.evaluate(OPERATOR, { identityRef: s.subjectId!, deviceRef: s.deviceId, workflowKey: "med-admin" }));
  const corporate = critical("corporate");
  ok("a company device is not denied as untrusted on a critical workflow, and is still never allowed",
    corporate.length > 0 && corporate.every((r) => !r.reasonCodes.includes("CRITICAL_WORKFLOW_UNTRUSTED_DEVICE") && r.outcome !== "allow"),
    corporate.map((r) => `${r.outcome}:${r.reasonCodes.join("+")}`).join(" "));
  const personal = critical("personal");
  const unknownOwner = critical("unknown");
  ok(UNTRUSTED_OWNER_CHECK,
    personal.length > 0 && unknownOwner.length > 0 && [...personal, ...unknownOwner].every((r) => r.outcome === "deny" && r.reasonCodes.includes("CRITICAL_WORKFLOW_UNTRUSTED_DEVICE")),
    [...personal, ...unknownOwner].map((r) => `${r.outcome}:${r.reasonCodes.join("+")}`).join(" "));

  // Nothing else may hold these verdicts down: fresh posture, and the estate declares it has no shift source.
  const [seed] = toEstateSubjects([signals.find((s) => s.ownership === "corporate" && s.subjectId !== null)!]).subjects;
  const fresh = (ownerType: "corporate" | "shared"): EstateSubject => ({
    identity: { ...seed!.identity, state: "enabled" },
    device: { ...seed!.device, ownerType },
    posture: { ...seed!.posture, identityEnabled: true, managed: true, compliance: "compliant", lastSyncAt: CLOCK_ISO },
  });
  for (const ownerType of ["corporate", "shared"] as const) {
    for (const turned of ["personal", "unknown"] as const) {
      const subject = fresh(ownerType);
      const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec([subject], "fixture"), shiftContextSource: "none" });
      const request = { identityRef: subject.identity.externalRef, deviceRef: subject.device.externalRef, workflowKey: "med-admin" };
      const before = estate.evaluate(OPERATOR, request);
      estate.refreshEstatePosture([{ ...subject.posture, identityRef: request.identityRef, deviceRef: request.deviceRef, ownerType: turned }]);
      const after = estate.evaluate(OPERATOR, request);
      const show = (r: typeof before) => `${r.outcome}:${r.reasonCodes.join("+")}`;
      ok(`a fresh ${ownerType} device steps up with no other cause, and is never allowed`, before.outcome === "step_up" && before.reasonCodes.join() === "NO_RULE_MATCHED_DEFAULT_STEP_UP", show(before));
      ok(`a ${ownerType} device that refreshes as ${turned} is denied on a critical workflow`, after.outcome === "deny" && after.reasonCodes.includes("CRITICAL_WORKFLOW_UNTRUSTED_DEVICE"), show(after));
    }
  }

  // A refresh that applies no record for a device takes its owner back too: not listed, listed without a user
  // (toEstateSubjects skips it), or listed with a user this estate does not hold.
  const gone = fresh("corporate");
  const other: EstateSubject = {
    ...gone,
    identity: { ...gone.identity, externalRef: "synthetic-other-user" },
    device: { ...gone.device, externalRef: "synthetic-other-device" },
  };
  const row = (s: EstateSubject, ownerType: "corporate" | "personal", identityRef = s.identity.externalRef) =>
    ({ ...s.posture, identityRef, deviceRef: s.device.externalRef, ownerType });
  const noUser = toEstateSubjects([{ ...signals.find((s) => s.ownership === "corporate" && s.subjectId !== null)!, ownership: "personal", subjectId: null }]);
  for (const [name, records] of [
    ["is no longer listed", [row(other, "corporate")]],
    ["is listed as personal without a user", [row(other, "corporate"), ...noUser.subjects.map((s) => row(s, "personal"))]],
    ["is listed as personal with a user this estate does not hold", [row(other, "corporate"), row(gone, "personal", "synthetic-unknown-user")]],
    ["is missing from an empty refresh", []],
  ] as const) {
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec([gone, other], "fixture"), shiftContextSource: "none" });
    const ask = (s: EstateSubject) => estate.evaluate(OPERATOR, { identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, workflowKey: "med-admin" });
    const before = ask(gone);
    // A device this connector never reported on, put in by another source.
    const { store } = estate as unknown as { store: MemoryStore };
    const tenantId = spec([], "fixture").tenant.id;
    const foreign = { ...store.findDeviceByRef(tenantId, gone.device.externalRef)!, id: "synthetic-foreign", externalRef: "synthetic-foreign" };
    store.putDevice(foreign);
    estate.refreshEstatePosture([...records]);
    const after = ask(gone);
    ok(`a device only another source reported on keeps its owner when one ${name}`, store.findDeviceByRef(tenantId, foreign.externalRef)?.ownerType === "corporate");
    ok(`a company device that ${name} is denied on a critical workflow`,
      before.outcome === "step_up" && after.outcome === "deny" && after.reasonCodes.includes("CRITICAL_WORKFLOW_UNTRUSTED_DEVICE"),
      `${before.outcome} -> ${after.outcome}:${after.reasonCodes.join("+")}`);
    if (records.length > 0) ok(`the other device keeps its owner when one ${name}`, ask(other).outcome === "step_up", ask(other).outcome);
  }

  // A silent source may take trust away, never a known reason to refuse: the customer added a rule against one kind of owner.
  for (const owner of ["personal", "shared", "corporate"] as const) {
    const device: EstateSubject = { ...gone, device: { ...gone.device, ownerType: owner } };
    const listed = (ownerType: OwnerType) => ({ ...row(device, "corporate"), ownerType });
    const changed = owner === "personal" ? "corporate" : "personal";
    for (const [name, reads, denied] of [
      ["is no longer listed", [[row(other, "corporate")]], true],
      ["is missing from an empty refresh", [[]], true],
      ["is listed without a readable owner", [[listed("unknown")]], true],
      ["is listed twice without a readable owner, then not at all", [[listed("unknown")], [listed("unknown")], [row(other, "corporate")]], true],
      [`is listed as ${changed}`, [[listed(changed)]], false],
      [`is listed as ${changed}, then without a readable owner`, [[listed(changed)], [listed("unknown")]], false],
    ] as const) {
      const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec([device, other], "fixture"), shiftContextSource: "none" });
      const policy = estate.listPolicies(OWNER)[0]!;
      const active = estate.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
      const rule = { id: "no-such-owner", description: "Not on this owner's devices.", match: [{ field: "ownerType", in: [owner] }], outcome: "deny", reasonCode: "OWNER_DENIED", severity: "high" };
      estate.activatePolicyVersion(OWNER, policy.id, estate.createPolicyDraft(OWNER, policy.id, [...active.rules, rule]).id);
      const ask = () => {
        const { outcome, reasonCodes } = estate.evaluate(OPERATOR, { identityRef: device.identity.externalRef, deviceRef: device.device.externalRef, workflowKey: "shared-device-session" });
        return `${outcome}:${reasonCodes.includes("OWNER_DENIED")}`;
      };
      const before = ask();
      for (const records of reads) estate.refreshEstatePosture([...records]);
      const after = ask();
      ok(`a customer's rule against ${owner} devices ${denied ? "still fires" : "no longer fires"} when one ${name}`,
        before === "deny:true" && (denied ? after === "deny:true" : after.endsWith(":false") && !after.startsWith("allow")), `${before} -> ${after}`);
    }
  }

  const sharedIds = (input: readonly GraphPostureSignal[], sharedEnrollmentProfiles?: readonly string[]) =>
    toEstateSubjects(input, { sharedEnrollmentProfiles }).subjects.filter((s) => s.device.ownerType === "shared").map((s) => s.device.externalRef);
  const declared = sharedIds(signals, ["Shared ward profile"]);
  ok("only a company device on a declared enrollment profile reads as shared", declared.join() === "synthetic-device-001,synthetic-device-002", declared.join());
  ok("no declaration, an empty one, or a near-miss name never reads as shared",
    sharedIds(signals).length + sharedIds(signals, []).length + sharedIds(signals, ["", "shared ward profile", "Shared ward"]).length === 0);
  const base = signals.find((s) => s.ownership === "corporate" && s.subjectId !== null)!;
  const hostile = (["personal", "unknown", undefined] as const).map((ownership) => ({ ...base, ownership, enrollmentProfileName: "Shared ward profile" }));
  ok("a declared profile on a personal, unknown or unstated owner never reads as shared", sharedIds(hostile, ["Shared ward profile"]).length === 0);
  ok("a missing profile name never reads as shared", sharedIds([{ ...base, enrollmentProfileName: null }, { ...base, enrollmentProfileName: undefined }], ["Shared ward profile"]).length === 0);

  // 7. raw Graph record -> connector -> mapping -> core: allow needs encryption and a version at the declared line
  const decide = async (raw: Record<string, unknown>, declaredOs = "ios=18.0,android=14", again?: Record<string, unknown>, riskyUsers: { id: string; riskLevel: string; riskState: string }[] | null = []) => {
    const healthy = {
      id: "d1", userId: "u1", complianceState: "compliant", managementState: "managed", lastSyncDateTime: CLOCK_ISO,
      managedDeviceOwnerType: "company", isEncrypted: true, operatingSystem: "iOS", osVersion: "18.0", jailBroken: "False",
    };
    const devices = [{ ...healthy, ...raw }, ...(again ? [{ ...healthy, ...again }] : [])] as GraphManagedDeviceRaw[];
    const graph = new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: [{ id: "u1", accountEnabled: true }], devices, riskyUsers: riskyUsers ?? undefined, expectedToken: "t" }));
    const { subjects } = toEstateSubjects(await graph.fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions(declaredOs) ?? undefined });
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(subjects, "fixture"), shiftContextSource: "none" });
    return ["shared-device-session", "med-admin"].map((workflowKey) => estate.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey }).outcome).join();
  };
  for (const [name, raw] of [
    ["at the declared version", {}],
    ["above it, compared as numbers", { osVersion: "18.10" }],
    ["on another declared system", { operatingSystem: "Android", osVersion: "14.0" }],
  ] as const) {
    const got = await decide(raw);
    ok(`a healthy, encrypted company device ${name} is allowed`, got === "allow,allow", got);
  }
  for (const [name, raw, declaredOs, again, risky] of [
    ["reported unencrypted", { isEncrypted: false }],
    ["with no encryption fact", { isEncrypted: undefined }],
    ["with encryption as the text \"true\"", { isEncrypted: "true" }],
    ["below the declared version", { osVersion: "17.9" }],
    ["with no version", { osVersion: undefined }],
    ["with an unreadable version", { osVersion: "18.0 beta" }],
    ["on iPadOS when only iOS is declared", { operatingSystem: "iPadOS" }],
    ["with no declared version at all", {}, ""],
    ["listed again without encryption", {}, undefined, { isEncrypted: false }],
    ["reported jailbroken", { jailBroken: "True" }],
    ["with jailbreak state Unknown", { jailBroken: "Unknown" }],
    ["with an empty jailbreak state", { jailBroken: "" }],
    ["with no jailbreak state", { jailBroken: undefined }],
    ["for a high-risk user", {}, undefined, undefined, [{ id: "u1", riskLevel: "high", riskState: "atRisk" }]],
    ["for a medium-risk user", {}, undefined, undefined, [{ id: "u1", riskLevel: "medium", riskState: "atRisk" }]],
    ["for a user whose risk is hidden", {}, undefined, undefined, [{ id: "u1", riskLevel: "hidden", riskState: "none" }]],
    ["for a user confirmed compromised", {}, undefined, undefined, [{ id: "u1", riskLevel: "none", riskState: "confirmedCompromised" }]],
    ["when Graph refuses the risk read (403)", {}, undefined, undefined, null],
  ] as const) {
    const got = await decide(raw, declaredOs, again, risky && [...risky]);
    ok(`the same device ${name} steps up`, got === "step_up,step_up", got);
  }
  // 8. user risk belongs to the person, on any device: here u2 is flagged and asks on u1's healthy one
  const across = async (riskyUsers: { id: string; riskLevel: string; riskState: string }[] | undefined, asks: string, on: string) => {
    const device = (id: string, userId: string) => ({
      id, userId, complianceState: "compliant", managementState: "managed", lastSyncDateTime: CLOCK_ISO,
      managedDeviceOwnerType: "company", isEncrypted: true, operatingSystem: "iOS", osVersion: "18.0", jailBroken: "False",
    });
    const devices = [device("d1", "u1"), device("d2", "u2"), device("d3", "u2")] as GraphManagedDeviceRaw[];
    const users = [{ id: "u1", accountEnabled: true }, { id: "u2", accountEnabled: true }];
    const graph = new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users, devices, riskyUsers, expectedToken: "t" }));
    const { subjects } = toEstateSubjects(await graph.fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions("ios=18.0") ?? undefined });
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(subjects, "fixture"), shiftContextSource: "none" });
    const { outcome, reasonCodes } = estate.evaluate(OPERATOR, { identityRef: asks, deviceRef: on, workflowKey: "shared-device-session" });
    return `${outcome} ${reasonCodes.join()}`;
  };
  // 9. the same faults from the raw answer to the decision: a conflicting directory, a nameless risk row, a beta version
  const straight = async (users: unknown[], riskyUsers: unknown[], osVersion = "18.0", operatingSystem = "iOS") => {
    const devices = [{ id: "d1", userId: "u1", complianceState: "compliant", managementState: "managed", lastSyncDateTime: CLOCK_ISO,
      managedDeviceOwnerType: "company", isEncrypted: true, operatingSystem, osVersion, jailBroken: "False" }] as GraphManagedDeviceRaw[];
    const graph = new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users, devices, riskyUsers, expectedToken: "t" } as Parameters<typeof createMockGraphTransport>[0]));
    const { subjects } = toEstateSubjects(await graph.fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions("ios=18.0,macos=10.15.3") ?? undefined });
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(subjects, "fixture"), shiftContextSource: "none" });
    const { outcome, reasonCodes } = estate.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey: "shared-device-session" });
    return `${outcome} ${reasonCodes.join()}`;
  };
  // A device listed twice: one good row, one worse. The order of the rows never softens the answer.
  const twice = async (worse: Record<string, unknown>, worseFirst: boolean) => {
    const row = { id: "d1", userId: "u1", complianceState: "compliant", managementState: "managed", lastSyncDateTime: CLOCK_ISO,
      managedDeviceOwnerType: "company", isEncrypted: true, operatingSystem: "iOS", osVersion: "18.0", jailBroken: "False" };
    const devices = (worseFirst ? [{ ...row, ...worse }, row] : [row, { ...row, ...worse }]) as GraphManagedDeviceRaw[];
    const graph = new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: [{ id: "u1", accountEnabled: true }], devices, riskyUsers: [], expectedToken: "t" }));
    const { subjects } = toEstateSubjects(await graph.fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions("ios=18.0") ?? undefined });
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(subjects, "fixture"), shiftContextSource: "none" });
    const { outcome, reasonCodes } = estate.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey: "shared-device-session" });
    return `${outcome} ${reasonCodes.join()}`;
  };
  for (const [name, worse, want] of [
    ["unmanaged", { managementState: "unmanaged" }, "restrict DEVICE_UNMANAGED"],
    ["of unknown management", { managementState: undefined }, "restrict DEVICE_UNMANAGED"],
    ["never synced", { lastSyncDateTime: undefined }, "restrict POSTURE_MISSING"],
    ["with an unreadable sync time", { lastSyncDateTime: "x" }, "restrict POSTURE_MISSING"],
    ["synced a month ago", { lastSyncDateTime: "2026-05-01T08:00:00.000Z" }, null],
    ["non-compliant", { complianceState: "noncompliant" }, null],
    ["of unknown compliance", { complianceState: "unknown" }, null],
  ] as const) {
    const [first, last] = [await twice(worse, true), await twice(worse, false)];
    ok(`a device listed twice, once ${name}, gets the same answer in either order and no allow`,
      first === last && !first.startsWith("allow") && (want === null || first === want), `${first} | ${last}`);
  }
  // The same for what only one row says: its owner and its OS version. Every order of two and three rows, on every
  // workflow, at the start and after a refresh, gives one answer, and that answer is never softer than the worse row alone.
  const RANK = ["allow", "step_up", "restrict", "deny"];
  const plain = { id: "d1", userId: "u1", complianceState: "compliant", managementState: "managed", lastSyncDateTime: CLOCK_ISO,
    managedDeviceOwnerType: "company", isEncrypted: true, operatingSystem: "iOS", osVersion: "18.0", jailBroken: "False" };
  const answers = async (devices: Record<string, unknown>[], refresh: boolean, against?: PolicyRuleSpec["match"][number]) => {
    const graph = new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: [{ id: "u1", accountEnabled: true }], devices: devices as unknown as GraphManagedDeviceRaw[], riskyUsers: [], expectedToken: "t" }));
    const map = async (g: GraphPostureConnector) => toEstateSubjects(await g.fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions("ios=18.0") ?? undefined, sharedEnrollmentProfiles: ["ward"] }).subjects;
    const subjects = await map(graph);
    const start = refresh ? await map(new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: [{ id: "u1", accountEnabled: true }],
      devices: [{ ...plain, enrollmentProfileName: "" }] as unknown as GraphManagedDeviceRaw[], riskyUsers: [], expectedToken: "t" }))) : subjects;
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(start, "fixture"), shiftContextSource: "none" });
    if (refresh) estate.refreshEstatePosture(subjects.map((s) => ({ ...s.posture, identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, ownerType: s.device.ownerType, otherOwnerTypes: s.device.otherOwnerTypes, identityState: s.identity.state })));
    if (against !== undefined) {
      const policy = estate.listPolicies(OWNER)[0]!;
      const active = estate.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
      const rule = { id: "customer-rule", description: "A customer's own rule.", match: [against], outcome: "deny", reasonCode: "CUSTOMER_DENIED", severity: "high" };
      estate.activatePolicyVersion(OWNER, policy.id, estate.createPolicyDraft(OWNER, policy.id, [...active.rules, rule]).id);
    }
    return ["shared-device-session", "med-admin"].map((workflowKey) => estate.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey }).outcome);
  };
  const good = { ...plain, enrollmentProfileName: "" };
  for (const [name, change] of [
    ["as a personal device", { managedDeviceOwnerType: "personal" }],
    ["with an unreadable owner", { managedDeviceOwnerType: "" }],
    ["as a shared device", { enrollmentProfileName: "ward" }],
    ["with a profile name not reported", { enrollmentProfileName: undefined }],
    ["with an old version", { osVersion: "17.0" }],
    ["with an unreadable version", { osVersion: "x" }],
    ["as jailbroken", { jailBroken: "True" }],
  ] as const) {
    const worse = { ...good, ...change };
    for (const refresh of [false, true]) {
      const alone = await answers([worse], refresh);
      const orders = [[worse, good], [good, worse], [worse, good, good], [good, worse, good], [good, good, worse]];
      const got = await Promise.all(orders.map((rows) => answers(rows, refresh)));
      ok(`a device listed again ${name} gets one answer in every order${refresh ? " after a refresh" : ""}, never softer than that row alone and never allow`,
        got.every((g) => g.join() === got[0]!.join() && g.every((o, i) => o !== "allow" && RANK.indexOf(o) >= RANK.indexOf(alone[i]!))), `alone ${alone.join()} | ${got.map((g) => g.join()).join(" | ")}`);
    }
  }
  // Whatever one of the rows says, a customer's own rule against it still fires: each pair of rows is never milder than either row alone.
  const worlds: [string, Record<string, unknown>][] = [["company", good], ["personal", { ...good, managedDeviceOwnerType: "personal" }], ["shared", { ...good, enrollmentProfileName: "ward" }],
    ["no owner", { ...good, managedDeviceOwnerType: "" }], ["non-compliant", { ...good, complianceState: "noncompliant" }], ["compliance unread", { ...good, complianceState: "unknown" }],
    ["unmanaged", { ...good, managementState: "unmanaged" }], ["old version", { ...good, osVersion: "17.0" }], ["version unread", { ...good, osVersion: "x" }], ["not encrypted", { ...good, isEncrypted: false }]];
  const rules: [string, PolicyRuleSpec["match"][number] | undefined][] = [["the shipped rules alone", undefined],
    ...(["corporate", "personal", "shared", "unknown"] as const).map((o): [string, PolicyRuleSpec["match"][number]] => [`a customer's rule against ${o} owners`, { field: "ownerType", in: [o] }])];
  for (const [ruleName, against] of rules) {
    for (const refresh of [false, true]) {
      const alone = new Map(await Promise.all(worlds.map(async ([name, row]) => [name, await answers([row], refresh, against)] as const)));
      const milder: string[] = [];
      for (const [a, rowA] of worlds) for (const [b, rowB] of worlds) {
        const got = await answers([rowA, rowB], refresh, against);
        if (got.some((o, i) => RANK.indexOf(o) < Math.max(RANK.indexOf(alone.get(a)![i]!), RANK.indexOf(alone.get(b)![i]!)))) milder.push(`${a}+${b}: ${got.join()}`);
      }
      ok(`with ${ruleName}, a device listed twice is never answered milder than one of its rows alone${refresh ? ", after a refresh too" : ""}`, milder.length === 0, milder.slice(0, 6).join(" | "));
    }
  }
  // The same for every fact a row states: the shipped rules, then one customer deny rule at a time against each value of each fact.
  const hoursBefore = (hours: number) => new Date(Date.parse(CLOCK_ISO) - hours * 3_600_000).toISOString();
  const rowKinds: [string, Record<string, unknown>][] = [...worlds, ["compliance unread", { ...good, complianceState: undefined }], ["in grace", { ...good, complianceState: "inGracePeriod" }], ["management unread", { ...good, managementState: undefined }],
    ["check-in 2 days ago", { ...good, lastSyncDateTime: hoursBefore(48) }], ["check-in 2 months ago", { ...good, lastSyncDateTime: hoursBefore(24 * 60) }], ["never checked in", { ...good, lastSyncDateTime: undefined }],
    ["check-in in the future", { ...good, lastSyncDateTime: hoursBefore(-5) }], ["jailbroken", { ...good, jailBroken: "True" }], ["encryption unread", { ...good, isEncrypted: undefined }],
    ["person disabled", { ...good, person: { identityStatus: "disabled" } }], ["person not found", { ...good, person: { identityStatus: "unknown" } }], ["person at risk", { ...good, person: { userRisk: "high" } }],
    ["another, disabled person", { ...good, userId: "u2", person: { subjectId: "u2", identityStatus: "disabled" } }]];
  const each = (field: string, values: readonly unknown[], as: "in" | "equals") => values.map((value) => ({ field, [as]: as === "in" ? [value] : value }) as unknown as PolicyRuleSpec["match"][number]);
  const factRules = [...each("deviceCompliance", ["compliant", "non_compliant", "unknown"], "in"), ...each("postureFreshness", ["fresh", "stale", "expired", "missing", "unknown"], "in"),
    ...each("ownerType", ["corporate", "personal", "shared", "unknown"], "in"), ...["deviceManaged", "osSupported", "deviceEncrypted", "identityEnabled"].flatMap((field) => each(field, [true, false, "unknown"], "equals")),
    ...each("criticalSignalsPresent", [true, false], "equals")];
  const personOf = (row: Record<string, unknown>) => String(row.userId);
  // One decision for each person and workflow; every rule set then judges the evidence that decision was made on, with the evaluator that made it.
  const underEachRule = async (rows: Record<string, unknown>[], when: "start" | "refresh" | "30 hours later" | "80 hours later") => {
    let now = CLOCK_ISO;
    const read = async (devices: Record<string, unknown>[]) => toEstateSubjects((await new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: ["u1", "u2"].map((id) => ({ id, accountEnabled: true })),
      devices: devices as unknown as GraphManagedDeviceRaw[], riskyUsers: [], expectedToken: "t" })).fetchPosture(CLOCK_ISO)).map((signal, i) => ({ ...signal, ...(devices[i]!.person as Partial<GraphPostureSignal> | undefined) })), { minimumOsVersions: parseMinimumOsVersions("ios=18.0") ?? undefined, sharedEnrollmentProfiles: ["ward"] }).subjects;
    const subjects = await read(rows);
    const people = [...new Set(rows.map(personOf))];
    const estate = SignalGridCore.fromEstate({ now: () => new Date(now) }, { ...spec(when === "refresh" ? await read(people.map((userId) => ({ ...good, userId }))) : subjects, "fixture"), shiftContextSource: "none" });
    if (when === "refresh") estate.refreshEstatePosture(subjects.map((s) => ({ ...s.posture, identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, ownerType: s.device.ownerType, otherOwnerTypes: s.device.otherOwnerTypes, identityState: s.identity.state })));
    if (when === "30 hours later" || when === "80 hours later") now = hoursBefore(when === "30 hours later" ? -30 : -80);
    const policy = estate.listPolicies(OWNER)[0]!;
    const active = estate.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
    const versions = [undefined, ...factRules].map((against) => against === undefined ? active : { ...active, rules: [...active.rules, { id: "customer-rule", description: "A customer's own rule.", match: [against], outcome: "deny" as const, reasonCode: "CUSTOMER_DENIED", severity: "high" as const }] });
    return new Map(people.map((identityRef) => {
      const asked = ["shared-device-session", "med-admin"].map((workflowKey) => estate.evaluate(OPERATOR, { identityRef, deviceRef: "d1", workflowKey }));
      const answers = versions.map((version) => asked.map((decision) => RANK.indexOf(evaluatePolicy(version, estate.getSnapshot(OWNER, decision.evidenceSnapshotId).evidence).outcome)));
      if (asked.some((decision, w) => RANK.indexOf(decision.outcome) !== answers[0]![w])) throw new Error("the evidence does not give the answer the decision gave");
      return [identityRef, answers] as const;
    }));
  };
  for (const when of ["start", "refresh", "30 hours later", "80 hours later"] as const) {
    const alone = new Map(await Promise.all(rowKinds.map(async ([name, row]) => [name, (await underEachRule([row], when)).get(personOf(row))!] as const)));
    const milder: string[] = [];
    let compared = 0;
    for (const [a, rowA] of rowKinds) for (const [b, rowB] of rowKinds) {
      const pair = await underEachRule([rowA, rowB], when);
      for (const [name, row] of [[a, rowA], [b, rowB]] as const) pair.get(personOf(row))!.forEach((answer, r) => answer.forEach((o, w) => {
        compared += 1;
        if (o < alone.get(name)![r]![w]!) milder.push(`${a}+${b} under ${r === 0 ? "the shipped rules" : JSON.stringify(factRules[r - 1])}: ${RANK[o]}, ${name} alone ${RANK[alone.get(name)![r]![w]!]}`);
      }));
    }
    ok(`every pair of ${rowKinds.length} kinds of row, under the shipped rules and a customer's deny rule against each of ${factRules.length} values, is never milder than either row alone (${when}, ${compared} comparisons)`,
      compared === rowKinds.length ** 2 * (factRules.length + 1) * 4 && milder.length === 0, `${milder.length}: ${milder.slice(0, 5).join(" | ")}`);
    const later = rowKinds.find(([name]) => name === "check-in in the future")![1];
    const two = await Promise.all([[good, later], [later, good], [later]].map(async (rows) => (await underEachRule(rows, when)).get("u1")![0]!));
    ok(`a good row beside one whose check-in lies in the future is answered as strictly as that row alone, with the shipped rules (${when})`, two.every((answer) => answer.join() === two[2]!.join()), two.join(" | "));
  }
  // What earlier rows said ends with the listing that said it: listed once again and good, the device is trusted again.
  const readOnce = async (devices: Record<string, unknown>[]) => toEstateSubjects(await new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: [{ id: "u1", accountEnabled: true }],
    devices: devices as unknown as GraphManagedDeviceRaw[], riskyUsers: [], expectedToken: "t" })).fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions("ios=18.0") ?? undefined }).subjects;
  const relisted = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(await readOnce([good, { ...good, complianceState: "noncompliant" }]), "fixture"), shiftContextSource: "none" });
  const askAgain = () => relisted.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey: "shared-device-session" });
  const whileTwice = askAgain().outcome;
  relisted.refreshEstatePosture((await readOnce([good])).map((s) => ({ ...s.posture, identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, ownerType: s.device.ownerType, identityState: s.identity.state })));
  const listedOnce = askAgain();
  ok("listed once again, a device keeps nothing of what its earlier rows said", whileTwice !== "allow" && listedOnce.outcome === "allow" && relisted.getSnapshot(OWNER, listedOnce.evidenceSnapshotId).evidence.retainedAccusations === undefined, `${whileTwice} then ${listedOnce.outcome}`);
  // Only the source that read those rows ends them: another connector's refresh, which never reported on the device, leaves them.
  const twoSources = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(await readOnce([good, { ...good, complianceState: "noncompliant" }]), "fixture"), shiftContextSource: "none" });
  const inside = twoSources as unknown as { store: MemoryStore; estateConnector: { tenantId: string; id: string } };
  const saidBy = () => JSON.stringify(inside.store.findDeviceByRef(inside.estateConnector.tenantId, "d1")?.rowReadings);
  const own = inside.estateConnector;
  const saidBefore = saidBy();
  inside.store.putConnector({ ...inside.store.getConnector(own.tenantId, own.id)!, id: "another-source" });
  inside.estateConnector = { ...own, id: "another-source" };
  for (let run = 0; run < 2; run += 1) twoSources.refreshEstatePosture([]);
  const saidAfter = saidBy();
  inside.estateConnector = own;
  twoSources.refreshEstatePosture([]);
  ok("what a device's rows said outlasts a refresh of another source, and ends with an empty one of its own", saidBefore?.includes("non_compliant") === true && saidAfter === saidBefore && saidBy() === undefined, `${saidBefore} | ${saidAfter} | ${saidBy()}`);
  // A customer's rule against a GOOD reading: it keeps firing when the reading goes silent, whoever goes silent.
  const underRule = (estate: SignalGridCore, match: Record<string, unknown>[]) => {
    const policy = estate.listPolicies(OWNER)[0]!;
    const active = estate.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
    const { evidence } = estate.getSnapshot(OWNER, estate.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey: "shared-device-session" }).evidenceSnapshotId);
    return evaluatePolicy({ ...active, rules: [...active.rules, { id: "customer-rule", description: "A customer's own rule.", match: match as unknown as PolicyRuleSpec["match"], outcome: "deny", reasonCode: "CUSTOMER_DENIED", severity: "high" }] }, evidence).outcome;
  };
  const enabledPeople = async (devices: Record<string, unknown>[], risky: { id: string; riskLevel: string; riskState: string }[] = []) => toEstateSubjects(await new GraphPostureConnector({ accessToken: "t" }, createMockGraphTransport({ users: ["u1", "u2"].map((id) => ({ id, accountEnabled: true })),
    devices: devices as unknown as GraphManagedDeviceRaw[], riskyUsers: risky, expectedToken: "t" })).fetchPosture(CLOCK_ISO), { minimumOsVersions: parseMinimumOsVersions("ios=18.0") ?? undefined }).subjects;
  const recordsOf = (subjects: EstateSubject[]) => subjects.map((s) => ({ ...s.posture, identityRef: s.identity.externalRef, deviceRef: s.device.externalRef, ownerType: s.device.ownerType, otherOwnerTypes: s.device.otherOwnerTypes, identityState: s.identity.state }));
  const colleague = { ...good, id: "d2", userId: "u2" };
  const ifEnabled = [{ field: "identityEnabled", equals: true }];
  const leaving = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(await enabledPeople([good, colleague]), "fixture"), shiftContextSource: "none" });
  const whileNamed = underRule(leaving, ifEnabled);
  leaving.refreshEstatePosture(recordsOf(await enabledPeople([colleague])));
  const noLongerNamed = leaving.evaluate(OPERATOR, { identityRef: "u1", deviceRef: "d1", workflowKey: "shared-device-session" }).outcome;
  ok("a rule against an enabled person still denies one the source no longer names, and the shipped rules do not allow them", whileNamed === "deny" && underRule(leaving, ifEnabled) === "deny" && noLongerNamed !== "allow", `${whileNamed} then ${underRule(leaving, ifEnabled)}, shipped ${noLongerNamed}`);
  const atRisk = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(await enabledPeople([good], [{ id: "u1", riskLevel: "high", riskState: "atRisk" }]), "fixture"), shiftContextSource: "none" });
  ok("a rule against an enabled person still denies an enabled one at risk", underRule(atRisk, ifEnabled) === "deny", underRule(atRisk, ifEnabled));
  // The first source listed the device once; the second lists it twice. Neither ends, or replaces, what the other's rows said.
  const goodCorporate = [{ field: "ownerType", in: ["corporate"] }, { field: "deviceCompliance", in: ["compliant"] }];
  for (const [name, silent] of [["goes silent", []], ["lists it once", [good]], ["lists only a colleague", [colleague]]] as const) {
    const both = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec(await enabledPeople([good, colleague]), "fixture"), shiftContextSource: "none" });
    const core = both as unknown as { store: MemoryStore; estateConnector: { tenantId: string; id: string } };
    const first = core.estateConnector;
    core.store.putConnector({ ...core.store.getConnector(first.tenantId, first.id)!, id: "another-source" });
    core.estateConnector = { ...first, id: "another-source" };
    both.refreshEstatePosture(recordsOf(await enabledPeople([{ ...good, complianceState: "noncompliant" }, good])));
    const before = underRule(both, goodCorporate);
    core.estateConnector = first;
    both.refreshEstatePosture(recordsOf(await enabledPeople([...silent])));
    ok(`a rule against one row of a device listed twice still denies when the other source ${name}`, before === "deny" && underRule(both, goodCorporate) === "deny", `${before} then ${underRule(both, goodCorporate)}`);
  }
  const manyRows = await readOnce(Array.from({ length: 40 }, () => ({ ...good })));
  ok("the readings of one device are built once and shared by all its rows", manyRows.length === 40 && manyRows[0]!.posture.rows?.length === 40 && manyRows.every((s) => s.posture.rows === manyRows[0]!.posture.rows));
  const enabledRow = { id: "u1", accountEnabled: true };
  const disabledRow = { id: "u1", accountEnabled: false };
  for (const [name, answer, want] of [
    ["a person listed once", straight([enabledRow], []), "allow TRUST_ESTABLISHED"],
    ["a person listed enabled, then disabled", straight([enabledRow, disabledRow], []), "deny IDENTITY_DISABLED"],
    ["a person listed disabled, then enabled", straight([disabledRow, enabledRow], []), "deny IDENTITY_DISABLED"],
    ["a high-risk row without an id", straight([enabledRow], [{ riskLevel: "high", riskState: "atRisk" }]), "step_up IDENTITY_STATE_UNKNOWN"],
    ["a high-risk row with a number as id", straight([enabledRow], [{ id: 1, riskLevel: "high", riskState: "atRisk" }]), "step_up IDENTITY_STATE_UNKNOWN"],
    ["a person flagged high and none in two rows", straight([enabledRow], [{ id: "u1", riskLevel: "high", riskState: "atRisk" }, { id: "u1", riskLevel: "none", riskState: "none" }]), "step_up IDENTITY_STATE_UNKNOWN"],
    ["a macOS release build", straight([enabledRow], [], "10.15.3 (19D2064)", "macOS"), "allow TRUST_ESTABLISHED"],
  ] as const) {
    const got = await answer;
    ok(`${name}: ${want}`, got === want, got);
  }
  const beta = await straight([enabledRow], [], "18.0 (22A5282m)");
  ok("an iOS version with a suffix is not read as supported and does not allow", !beta.startsWith("allow"), beta);
  const flagged = (riskLevel: string) => [{ id: "u2", riskLevel, riskState: "atRisk" }];
  for (const [name, risky, want] of [
    ["with no risk", [], "allow TRUST_ESTABLISHED"],
    ["with low risk", flagged("low"), "allow TRUST_ESTABLISHED"],
    ["with medium risk", flagged("medium"), "step_up IDENTITY_STATE_UNKNOWN"],
    ["with high risk", flagged("high"), "step_up IDENTITY_STATE_UNKNOWN"],
    ["whose risk is hidden", flagged("hidden"), "step_up IDENTITY_STATE_UNKNOWN"],
  ] as const) {
    const got = await across([...risky], "u2", "d1");
    ok(`a person ${name} on a colleague's healthy device: ${want}`, got === want, got);
  }
  const refused = await across(undefined, "u2", "d1");
  ok("when the risk read is refused nobody is allowed on a colleague's device", refused === "step_up IDENTITY_STATE_UNKNOWN", refused);
  const bystander = await across(flagged("high"), "u1", "d1");
  ok("one person's risk does not touch the colleague on that same device", bystander === "allow TRUST_ESTABLISHED", bystander);
  const onTheirs = await across(flagged("high"), "u1", "d2");
  ok("nor the colleague who asks on the flagged person's own healthy device", onTheirs === "allow TRUST_ESTABLISHED", onTheirs);
  for (const [name, enrollmentProfileUnassigned, encrypted] of [["was not reported", false, false], ["is \"none assigned\"", true, true]] as const) {
    const signal: GraphPostureSignal = { ...base, ownership: "corporate", encrypted: true, enrollmentProfileName: null, enrollmentProfileUnassigned };
    const [mappedOne] = toEstateSubjects([signal], { sharedEnrollmentProfiles: ["Shared ward profile"] }).subjects;
    ok(`with a declared profile, encryption ${encrypted ? "counts" : "does not count"} when the profile name ${name}`, (mappedOne!.posture.encrypted === true) === encrypted, String(mappedOne!.posture.encrypted));
  }
  const noOwner = await decide({ managedDeviceOwnerType: undefined });
  ok("a healthy, encrypted device whose owner is unknown steps up on a standard workflow and is denied on a critical one", noOwner === "step_up,deny", noOwner);
  const lowRisk = await decide({}, undefined, undefined, [{ id: "u1", riskLevel: "low", riskState: "atRisk" }]);
  ok("a low-risk user keeps allow", lowRisk === "allow,allow", lowRisk);
  const personalDevice = await decide({ managedDeviceOwnerType: "personal" });
  ok("a healthy personal device is allowed on a standard workflow and denied on a critical one", personalDevice === "allow,deny", personalDevice);
  for (const [name, raw] of [
    ["non-compliant", { complianceState: "noncompliant" }],
    ["stale", { lastSyncDateTime: "2026-05-01T08:00:00.000Z" }],
  ] as const) {
    const got = await decide(raw);
    ok(`encryption and a supported version do not carry a ${name} device to allow on a critical workflow`, got.split(",")[1] !== "allow", got);
  }

  // The same rule from the raw Graph answer on: a declared shared device whose profile name the source stops reporting.
  const profile = "Shared ward profile";
  const read = async (extra: Record<string, unknown>, sharedEnrollmentProfiles: readonly string[]) => {
    const { enrollmentProfileName: _reported, ...raw } = FIXTURE_GRAPH_DEVICES.find((d) => d.enrollmentProfileName === profile)!;
    const transport = createMockGraphTransport({ users: [...FIXTURE_GRAPH_USERS], devices: [{ ...raw, ...extra } as typeof raw], riskyUsers: [], expectedToken: FIXTURE_GRAPH_TOKEN });
    const seen = await new GraphPostureConnector({ accessToken: FIXTURE_GRAPH_TOKEN }, transport).fetchPosture(CLOCK_ISO);
    return toEstateSubjects(seen, { sharedEnrollmentProfiles }).subjects[0]!;
  };
  const ownerRule = (match: PolicyRuleSpec["match"]): PolicyRuleSpec => ({ id: "no-shared", description: "Not on shared devices.", match, outcome: "deny", reasonCode: "OWNER_DENIED", severity: "high" });
  const sharedDevice = await read({ enrollmentProfileName: profile }, [profile]);
  for (const [name, extra, owner] of [
    ["is not reported", {}, "unknown"],
    ["is null", { enrollmentProfileName: null }, "unknown"],
    ["is only blanks", { enrollmentProfileName: "   " }, "unknown"],
    ["is not text", { enrollmentProfileName: 7 }, "unknown"],
    ["is empty, Graph's word for none assigned", { enrollmentProfileName: "" }, "corporate"],
    ["is another one", { enrollmentProfileName: "Office laptops" }, "corporate"],
    ["is still the declared one", { enrollmentProfileName: profile }, "shared"],
  ] as const) {
    const next = await read(extra, [profile]);
    ok(`with a declared profile, a company device whose profile name ${name} reads as ${owner}`, next.device.ownerType === owner, next.device.ownerType);
    ok(`with nothing declared, a company device whose profile name ${name} stays a company device`, (await read(extra, [])).device.ownerType === "corporate");
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec([sharedDevice], "fixture"), shiftContextSource: "none" });
    const policy = estate.listPolicies(OWNER)[0]!;
    const active = estate.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
    estate.activatePolicyVersion(OWNER, policy.id, estate.createPolicyDraft(OWNER, policy.id, [...active.rules, ownerRule([{ field: "ownerType", in: ["shared"] }])]).id);
    const request = { identityRef: sharedDevice.identity.externalRef, deviceRef: sharedDevice.device.externalRef, workflowKey: "shared-device-session" };
    const fires = () => estate.evaluate(OPERATOR, request).reasonCodes.includes("OWNER_DENIED");
    const before = fires();
    estate.refreshEstatePosture([{ ...next.posture, identityRef: request.identityRef, deviceRef: request.deviceRef, ownerType: next.device.ownerType }]);
    const after = fires();
    ok(`a customer's rule against shared devices ${owner === "corporate" ? "no longer fires" : "still fires"} when the profile name ${name}`, before && after === (owner !== "corporate"), `${before} -> ${after}`);
  }

  // A rule on the owner AND a signal still fires when only the pre-strict reading of that signal matches it.
  const both = [{ field: "ownerType", in: ["shared"] }, { field: "deviceCompliance", in: ["non_compliant"] }] as PolicyRuleSpec["match"];
  const version = { id: "v", tenantId: "t", policyId: "p", version: 1, status: "active" as const, rules: [ownerRule(both)], createdAt: CLOCK_ISO, digest: "d" };
  const evidence = { ownerType: "unknown", deviceCompliance: "compliant", preStrictReadings: { worlds: [{ deviceCompliance: "non_compliant" }] } } as unknown as DecisionEvidence;
  ok("a pre-strict reading is judged with the last known owner too", evaluatePolicy(version, { ...evidence, retainedAccusations: { ownerType: ["shared", "unknown"] } }).outcome === "deny");
  ok("a pre-strict reading without a last known owner invents none", evaluatePolicy(version, evidence).outcome !== "deny");
  // The same for every fact a row states, and where there are too many combinations to go through.
  for (const [field, said, now] of [["identityEnabled", true, "unknown"], ["deviceManaged", true, false], ["deviceCompliance", "compliant", "unknown"], ["deviceEncrypted", true, false], ["osSupported", true, "unknown"], ["postureFreshness", "fresh", "expired"]] as const) {
    for (const readings of [1, 5000]) {
      const judged = { [field]: now, dockChargeState: "unknown", retainedAccusations: { [field]: [said, now] }, preStrictReadings: { worlds: Array.from({ length: readings }, () => ({ dockChargeState: "charging" })) } } as unknown as DecisionEvidence;
      const match = [{ field, equals: said, in: [said] }, { field: "chargeState", in: ["charging"] }] as unknown as PolicyRuleSpec["match"];
      ok(`${readings} pre-strict reading(s) are judged with every ${field} the rows named`, evaluatePolicy({ ...version, rules: [ownerRule(match)] }, judged).outcome === "deny");
    }
  }
  // From the estate on: an enabled person the source can no longer read, beside a dock reading whose time names no zone.
  {
    const subject = { ...sharedDevice, identity: { ...sharedDevice.identity, state: "enabled" as const }, posture: { ...sharedDevice.posture, managed: true, compliance: "compliant" as const, lastSyncAt: CLOCK_ISO } };
    const estate = SignalGridCore.fromEstate(fixedClock(CLOCK_ISO), { ...spec([subject], "fixture"), shiftContextSource: "none" });
    const { store, estateConnector: source } = estate as unknown as { store: { listDevices(t: string): { id: string }[]; putSignal(s: NormalizedSignal): void }; estateConnector: { tenantId: string; id: string } };
    const device = store.listDevices(source.tenantId)[0]!;
    const put = (category: NormalizedSignal["category"], value: string | boolean, observedAt: string) =>
      store.putSignal({ id: `sig_${category}`, tenantId: source.tenantId, connectorId: source.id, subjectType: "device", subjectId: device.id, category, value, observedAt, freshness: "fresh", sourceReference: "proof" });
    put("device_encryption", true, CLOCK_ISO);
    put("os_support", true, CLOCK_ISO);
    put("charge_state", "charging", "2026-06-16T12:00:00");
    const policy = estate.listPolicies(OWNER)[0]!;
    const active = estate.listPolicyVersions(OWNER, policy.id).find((v) => v.id === policy.activeVersionId)!;
    estate.activatePolicyVersion(OWNER, policy.id, estate.createPolicyDraft(OWNER, policy.id, [...active.rules, ownerRule([{ field: "criticalSignalsPresent", equals: true }])]).id);
    const request = { identityRef: subject.identity.externalRef, deviceRef: subject.device.externalRef, workflowKey: "shared-device-session" };
    const before = estate.evaluate(OPERATOR, request).reasonCodes.includes("OWNER_DENIED");
    estate.refreshEstatePosture([{ ...subject.posture, identityRef: request.identityRef, deviceRef: request.deviceRef, ownerType: subject.device.ownerType, identityState: "unknown" }]);
    const after = estate.evaluate(OPERATOR, request).reasonCodes.includes("OWNER_DENIED");
    ok("a customer's rule keeps firing when an enabled person can no longer be read, beside a dock reading without a zone", before && after, `${before} -> ${after}`);
  }

  console.log(`\nestate-core proof: ${checks - failed}/${checks} checks passed (${mapped.subjects.length} subjects from ${signals.length} Graph signals, ${mapped.skippedOwnerless} ownerless skipped)`);
  // The line check-proof-counts.mjs reads to hold "(N checks)" in the docs against the proof.
  console.log(`summary=${failed === 0 ? "pass" : "fail"} (${checks - failed}/${checks})`);
  if (SELF_TEST) {
    const missed = CATCHES.filter((name) => !failedNames.includes(name));
    if (missed.length === 0) {
      console.log(`self-test: every planted loosening (${CATCHES.length}) was CAUGHT by its own check — the proof can fail.`);
      process.exit(0);
    }
    console.log(`self-test: a planted loosening was NOT caught — the proof cannot fail: ${missed.join("; ")}`);
    process.exit(1);
  }
  process.exit(failed > 0 ? 1 : 0);
}

/** Self-test mutations: the loosenings that the checks in `CATCHES` exist to catch. */
function plantLoosening(signals: readonly GraphPostureSignal[]): ReturnType<typeof toEstateSubjects> {
  const mapped = toEstateSubjects(signals);
  for (const subject of mapped.subjects) {
    if (subject.posture.compliance === "unknown") subject.posture.compliance = "compliant";
    if (subject.device.ownerType === "unknown") subject.device.ownerType = "corporate";
  }
  return mapped;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
