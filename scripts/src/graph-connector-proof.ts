// Read-only Microsoft Graph connector proof — fully OFFLINE and deterministic.
//
// Drives the real connector against a deterministic in-memory Graph (the mock
// transport that serves genuine Graph-shaped responses, including `@odata.nextLink`
// pagination and a 401 for a bad token). It proves:
//   • normalization — every vendor enum maps to the SignalGrid posture vocabulary,
//   • pagination — a small page size forces multi-page reads that recombine,
//   • identity/device join — devices link to their owner by userId OR by UPN,
//   • read-only enforcement — a non-GET request is refused at the guard,
//   • auth-failure handling — a bad token surfaces a typed auth_failed error,
//   • gating — live calls are OFF unless tier is beta/prod AND live-integrations
//     are explicitly enabled AND a token is present.
//
// No network, no live tenant — runs in the standard CI job.
import { readFile } from "node:fs/promises";
import { mock } from "node:test";
import * as graphExports from "@workspace/integrations/graph";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  GraphConnectorError,
  GraphPostureConnector,
  createFixtureGraphPostureConnector,
  createMockGraphTransport,
  evaluateConditionalAccess,
  normalizeSignInConditionalAccess,
  guardReadOnly,
  parseMinimumOsVersions,
  resolveGraphPostureConnector,
  toEstateSubjects,
  type GraphHttpResponse,
  type GraphManagedDeviceRaw,
  type GraphPostureSignal,
  type GraphRequest,
  type GraphRiskyUserRaw,
  type GraphUserRaw,
} from "@workspace/integrations/graph";
import { checkLiveGateIsolated } from "./lib/live-gate.js";

interface Fixture {
  accessToken: string;
  users: GraphUserRaw[];
  devices: GraphManagedDeviceRaw[];
  riskyUsers: GraphRiskyUserRaw[];
  expectedNormalized: Record<string, Partial<GraphPostureSignal>>;
}

const fixturePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../fixtures/microsoft-graph/graph-raw-responses.json",
);
const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as Fixture;

const OBSERVED_AT = "2026-07-19T12:00:00.000Z";
const BASE_URL = "https://graph.microsoft.com/v1.0";

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean): void => {
  if (ok) {
    passed += 1;
    console.log(`  ok — ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL — ${name}`);
  }
};

console.log("Read-only Microsoft Graph connector proof");
console.log(`fixture=${fixture.users.length} users, ${fixture.devices.length} devices`);

// ── normalization + pagination (page size 2 forces multi-page reads) ───────────
const transport = createMockGraphTransport({
  users: fixture.users,
  devices: fixture.devices,
  riskyUsers: fixture.riskyUsers,
  expectedToken: fixture.accessToken,
  pageSize: 2,
  baseUrl: BASE_URL,
});
const connector = new GraphPostureConnector(
  { accessToken: fixture.accessToken, baseUrl: BASE_URL, pageLimit: 50 },
  transport,
);

const users = await connector.listUsers();
check(`pagination reassembles all ${fixture.users.length} users`, users.length === fixture.users.length);
const devices = await connector.listManagedDevices();
check(`pagination reassembles all ${fixture.devices.length} devices`, devices.length === fixture.devices.length);

// Default pagination limits: the old 50-page cap refused a 5,001-user directory
// and made a 5,001-entry risk list unknown. A larger incomplete read still refuses.
{
  const directory: GraphUserRaw[] = Array.from({ length: 50_001 }, (_, i) => ({
    id: `default-user-${i + 1}`,
    accountEnabled: true,
  }));
  const defaultConnector = (users: GraphUserRaw[], devices: GraphManagedDeviceRaw[] = [], riskyUsers: GraphRiskyUserRaw[] = []) =>
    new GraphPostureConnector(
      { accessToken: fixture.accessToken, baseUrl: BASE_URL },
      createMockGraphTransport({
        users, devices, riskyUsers,
        expectedToken: fixture.accessToken,
        pageSize: 100,
        baseUrl: BASE_URL,
      }),
    );

  const complete = await defaultConnector(directory.slice(0, 5_001)).listUsers().catch(() => null);
  check(
    "default pageLimit: 5,001 users at 100/page read in full with the last user present",
    complete?.length === 5_001 && complete[5_000]?.id === "default-user-5001",
  );

  let cappedError: GraphConnectorError | null = null;
  try {
    await defaultConnector(directory).listUsers();
  } catch (err) {
    cappedError = err instanceof GraphConnectorError ? err : null;
  }
  check(
    "default pageLimit: 50,001 users at 100/page are refused as incomplete_read",
    cappedError?.code === "incomplete_read" && cappedError.message.includes("pageLimit"),
  );

  // Only the risk list needs 51 pages here: a capped USER read must not mask the
  // independent risk-read failure, which would otherwise grade this user unknown.
  const riskyUsers: GraphRiskyUserRaw[] = directory.slice(0, 5_001).map((u, i) => ({
    id: u.id,
    riskLevel: i === 5_000 ? "high" : "low",
    riskState: "atRisk",
  }));
  const riskSignals = await defaultConnector(
    [{ id: "default-user-5001", accountEnabled: true }],
    [{ id: "default-risk-device", userId: "default-user-5001" }],
    riskyUsers,
  ).fetchPosture(OBSERVED_AT).catch(() => null);
  check(
    "default pageLimit: last of 5,001 flagged users at 100/page keeps high risk, not unknown",
    riskSignals?.length === 1 && riskSignals[0]?.subjectId === "default-user-5001" && riskSignals[0]?.userRisk === "high",
  );
}

const signals = await connector.fetchPosture(OBSERVED_AT);
check("one posture signal emitted per device", signals.length === fixture.devices.length);

const byDevice = new Map(signals.map((s) => [s.deviceId, s]));
for (const [deviceId, expected] of Object.entries(fixture.expectedNormalized)) {
  const actual = byDevice.get(deviceId);
  const fieldsOk =
    !!actual &&
    (Object.keys(expected) as Array<keyof GraphPostureSignal>).every(
      (k) => actual[k] === expected[k],
    );
  check(`normalized ${deviceId} matches expected posture`, fieldsOk);
}
check(
  "provenance is deterministic (sourceSystem + observedAt + correlationId)",
  signals.every(
    (s) => s.sourceSystem === "microsoft-graph" && s.observedAt === OBSERVED_AT && s.correlationId === `${s.subjectId}:${s.deviceId}`,
  ),
);
check(
  "device joined to its owner by UPN when userId is absent (device-1005 → user-0001)",
  byDevice.get("device-1005")?.subjectId === "user-0001",
);

// ── user risk comes from Identity Protection, not from /users ─────────────────
// user-0002 is ABSENT from the risky-user list: Graph's contract is "not flagged",
// so it grades `none` — but ONLY because the risk read succeeded (asserted below by
// taking the scope away). user-0001 is listed remediated with riskLevel none.
check(
  "risk: a user absent from /identityProtection/riskyUsers grades none when the risk read succeeded",
  byDevice.get("device-1002")?.userRisk === "none" && fixture.riskyUsers.every((r) => r.id !== "user-0002"),
);
check("risk: a user Identity Protection flags high grades high", byDevice.get("device-1003")?.userRisk === "high");
const noScopeConnector = new GraphPostureConnector(
  { accessToken: fixture.accessToken, baseUrl: BASE_URL },
  createMockGraphTransport({ users: fixture.users, devices: fixture.devices, expectedToken: fixture.accessToken, baseUrl: BASE_URL }),
);
const noScopeSignals = await noScopeConnector.fetchPosture(OBSERVED_AT);
check(
  "risk: when the tenant has not granted IdentityRiskyUser.Read.All (403), EVERY subject grades unknown — never none",
  noScopeSignals.length === fixture.devices.length && noScopeSignals.every((s) => s.userRisk === "unknown"),
);
check(
  "risk: …and the two inventory reads still succeed independently of the failed risk read",
  noScopeSignals.every((s) => s.deviceComplianceState !== undefined && s.identityStatus !== undefined),
);

// ── read-only enforcement ──────────────────────────────────────────────────────
let readOnlyEnforced = false;
try {
  guardReadOnly("POST");
} catch (err) {
  readOnlyEnforced = err instanceof GraphConnectorError && err.code === "read_only_violation";
}
check("a non-GET request is refused by the read-only guard", readOnlyEnforced);

// A transport that records every method it sees proves the connector only GETs.
const seenMethods = new Set<string>();
const recordingTransport = (req: GraphRequest) => {
  seenMethods.add(req.method);
  return transport(req);
};
const recordingConnector = new GraphPostureConnector(
  { accessToken: fixture.accessToken, baseUrl: BASE_URL },
  recordingTransport,
);
await recordingConnector.fetchPosture(OBSERVED_AT);
check("connector issues GET requests only", seenMethods.size === 1 && seenMethods.has("GET"));

// ── auth-failure handling ──────────────────────────────────────────────────────
const badConnector = new GraphPostureConnector(
  { accessToken: "wrong-token", baseUrl: BASE_URL },
  transport,
);
const health = await badConnector.healthCheck();
check("health check reports unhealthy on a bad token", health.healthy === false && health.status === 401);
let authError: GraphConnectorError | null = null;
try {
  await badConnector.listUsers();
} catch (err) {
  authError = err instanceof GraphConnectorError ? err : null;
}
check("a bad token surfaces a typed auth_failed error", authError?.code === "auth_failed" && authError.status === 401);

const goodHealth = await connector.healthCheck();
check("health check reports healthy with a valid token", goodHealth.healthy === true && goodHealth.status === 200);

// ── The live-call gate, each condition ISOLATED ──────────────────────────────
//
// This replaced a four-step cumulative ladder (dev → prod → prod+flag → prod+flag+token).
// Each rung added one variable, so at every step the conditions BELOW the one under test
// were also failing and only the last was genuinely exercised. See lib/live-gate.ts —
// the same defect was found and fixed across twenty-one other families; graph was missed
// there because it is not in the grant-safety population, which is exactly how a
// population gap hides one more instance.
//
// It matters most here. `graph` is the read-only Microsoft connector a design partner
// would point at their OWN tenant, so the tier check is what stops their credentials
// being used from a dev or alpha tier.
checkLiveGateIsolated({
  check,
  family: "graph",
  resolve: (env) => resolveGraphPostureConnector(env),
  full: {
    SIGNALGRID_TIER: "prod",
    SIGNALGRID_LIVE_INTEGRATIONS: "true",
    GRAPH_ACCESS_TOKEN: "a-real-token",
  },
});

// ── An agent NAME may not stand in for a management STATE ─────────────────────
//
// `normalizeManagement` used to read `if (state === "" && agent !== "") return
// "managed"` — any non-empty string earned the affirmative. Graph's own vocabulary
// makes that unsound: `eas` is ActiveSync only and `msSense` is the Defender
// sensor, and BOTH mean the device is not MDM-managed. A typo qualified equally.
// Downstream, `posture-composition` grades "managed" as compliant/none and
// "unknown" as step_up, so one arbitrary string moved a device from challenge to
// allow — on one of only two families that address a real tenant.
//
// The four sibling normalizers in that file all fall through to "unknown" on
// silence. These cases pin the one that did not, in BOTH directions: a
// non-enrolling agent must not grant, and a genuine MDM agent must still be
// recognised, so the fix cannot be "always unknown".
{
  const AGENT_CASES: ReadonlyArray<readonly [string, string, string]> = [
    ["eas", "unknown", "ActiveSync only — explicitly NOT MDM-managed"],
    ["msSense", "unknown", "Defender sensor — explicitly NOT MDM-managed"],
    ["zzz-typo", "unknown", "an unrecognised string may not earn an affirmative"],
    ["", "unknown", "no state and no agent is the sibling behaviour"],
    ["mdm", "managed", "a genuine MDM agent IS still recognised"],
    ["intuneClient", "managed", "and so is its sibling enrolling agent"],
  ];

  const craftedDevices = AGENT_CASES.map(([agent], i) => ({
    id: `device-agent-${i}`,
    userId: "user-0001",
    userPrincipalName: "ward.nurse@example.test",
    deviceName: `agent-case-${i}`,
    complianceState: "compliant",
    // managementState DELIBERATELY ABSENT — that is the case under test.
    managementAgent: agent,
    deviceRegistrationState: "registered",
    lastSyncDateTime: "2026-07-19T11:30:00Z",
    operatingSystem: "iPadOS",
    osVersion: "17.5",
  }));

  const agentConnector = new GraphPostureConnector(
    { accessToken: fixture.accessToken, baseUrl: BASE_URL, pageLimit: 50 },
    createMockGraphTransport({
      users: fixture.users,
      devices: craftedDevices,
      riskyUsers: fixture.riskyUsers,
      expectedToken: fixture.accessToken,
      pageSize: 10,
      baseUrl: BASE_URL,
    }),
  );
  const agentSignals = await agentConnector.fetchPosture(OBSERVED_AT);

  check(
    "agent-name cases: one posture signal per crafted device",
    agentSignals.length === AGENT_CASES.length,
  );

  AGENT_CASES.forEach(([agent, expected, why], i) => {
    const got = (agentSignals[i] as { deviceManagementState?: string } | undefined)
      ?.deviceManagementState;
    check(
      `managementState absent + agent "${agent || "(none)"}" -> ${expected} (${why})`,
      got === expected,
    );
  });
}


// ── Posture-connector guards, each ISOLATED (wave 7 of the brace-less sweep) ───
//
// `graph/posture-connector.ts` is the connector pointed at a design partner's real tenant, and
// the mutation sweep had never reached it. Each case below fails when its ONE guard alone is
// turned into `if (false)`: a collection with no `value` array, a read that stops with pages
// remaining, and a device whose management state is retire-pending.
{
  const jsonResponse = (body: unknown) => async (): Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }> => ({
    status: 200,
    ok: true,
    json: async () => body,
  });
  const codeOf = async (run: () => Promise<unknown>): Promise<string | null> => {
    try {
      await run();
      return null;
    } catch (err) {
      return err instanceof GraphConnectorError ? err.code : `other:${String(err)}`;
    }
  };

  // 1. A 200 whose body carries no `value` array is a bad_response, not an empty inventory.
  const noValue = new GraphPostureConnector({ accessToken: fixture.accessToken, baseUrl: BASE_URL }, jsonResponse({ unexpected: true }));
  check(
    "a 200 collection with no `value` array is refused as bad_response, never read as empty",
    (await codeOf(() => noValue.listUsers())) === "bad_response",
  );

  // 2. A cursor still in hand at the page cap is incomplete_read; an exactly-complete read is not.
  const pagedTransport = (pages: number) => {
    let n = 0;
    return async (): Promise<{ status: number; ok: boolean; json: () => Promise<unknown> }> => {
      n += 1;
      const next = n < pages ? { "@odata.nextLink": `${BASE_URL}/users?page=${n + 1}` } : {};
      return { status: 200, ok: true, json: async () => ({ value: [{ id: `u-${n}` }], ...next }) };
    };
  };
  const capped = new GraphPostureConnector({ accessToken: fixture.accessToken, baseUrl: BASE_URL, pageLimit: 2 }, pagedTransport(5));
  check(
    "a read that hits the page cap with a next cursor remaining is refused as incomplete_read",
    (await codeOf(() => capped.listUsers())) === "incomplete_read",
  );
  const exact = new GraphPostureConnector({ accessToken: fixture.accessToken, baseUrl: BASE_URL, pageLimit: 2 }, pagedTransport(2));
  const exactRows = await exact.listUsers().catch(() => null);
  check(
    "a read that ends exactly on the page cap with no cursor remaining is complete (the refusal is not over-broad)",
    exactRows !== null && exactRows.length === 2,
  );

  // 3. retirePending is its own management state, in both spellings, regardless of the agent.
  const RETIRE_CASES: ReadonlyArray<readonly [string, string]> = [["retirePending", "camel"], ["retire_pending", "snake"]];
  const retireDevices = RETIRE_CASES.map(([state], i) => ({
    id: `device-retire-${i}`,
    userId: "user-0001",
    userPrincipalName: "ward.nurse@example.test",
    deviceName: `retire-case-${i}`,
    complianceState: "compliant",
    managementState: state,
    managementAgent: "",
    deviceRegistrationState: "registered",
    lastSyncDateTime: "2026-07-19T11:30:00Z",
    operatingSystem: "iPadOS",
    osVersion: "17.5",
  }));
  const retireConnector = new GraphPostureConnector(
    { accessToken: fixture.accessToken, baseUrl: BASE_URL, pageLimit: 50 },
    createMockGraphTransport({
      users: fixture.users,
      devices: retireDevices,
      riskyUsers: fixture.riskyUsers,
      expectedToken: fixture.accessToken,
      pageSize: 10,
      baseUrl: BASE_URL,
    }),
  );
  const retireSignals = await retireConnector.fetchPosture(OBSERVED_AT);
  RETIRE_CASES.forEach(([state, label], i) => {
    const got = (retireSignals[i] as { deviceManagementState?: string } | undefined)?.deviceManagementState;
    check(`managementState ${state} (${label}) with no agent -> retire_pending`, got === "retire_pending");
  });
}


// THE MOCK TRANSPORT'S REFUSALS AND THE ESTATE MAPPING (wave 9 joined `graph/mock-transport.ts` and
// `graph/estate.ts` to this target). Three guards survived `if (false)` with this proof green:
//   * the mock's non-GET refusal (405) — the connector only ever sends GET, so it was never driven;
//   * the mock's 403 for a tenant that has not granted IdentityRiskyUser.Read.All — the "403 -> every
//     subject grades unknown" check above is real, but without this guard `page(undefined, ...)`
//     throws inside the mock and the connector fails closed to the same unknown, so the check could
//     not tell the mock was serving a 403 at all;
//   * `toEstateSubjects`'s ownerless skip — an ownerless device must be SKIPPED AND COUNTED, never
//     given a shared synthetic identity (the mapping's own header). No check here fed it a null owner.
{
  const mock = createMockGraphTransport({ users: fixture.users, devices: fixture.devices, expectedToken: fixture.accessToken, baseUrl: BASE_URL });
  const auth = { authorization: `Bearer ${fixture.accessToken}` };
  const post = await mock({ method: "POST", url: `${BASE_URL}/users`, headers: auth } as never);
  check("mock transport: a non-GET request with a valid token is refused 405, not served", post.status === 405 && post.ok === false);
  const risky = await mock({ method: "GET", url: `${BASE_URL}/identityProtection/riskyUsers`, headers: auth });
  check("mock transport: riskyUsers absent from the tenant is a 403 Authorization_RequestDenied, not a thrown error or an empty 200",
    risky.status === 403 && JSON.stringify(await risky.json()) === JSON.stringify({ error: { code: "Authorization_RequestDenied" } }));
  const usersOk = await mock({ method: "GET", url: `${BASE_URL}/users`, headers: auth });
  check("mock transport: NON-VACUITY — a valid-token GET to /users IS served (200)", usersOk.status === 200 && usersOk.ok === true);

  const template = noScopeSignals[0]!;
  const owned = { ...template, subjectId: "user-owned", deviceId: "dev-owned" };
  const ownerless = { ...template, subjectId: null, deviceId: "dev-ownerless" };
  const mapped = toEstateSubjects([owned, ownerless, { ...ownerless, deviceId: "dev-ownerless-2" }]);
  check("estate: an ownerless device is SKIPPED and COUNTED, never given an invented subject",
    mapped.skippedOwnerless === 2 && mapped.subjects.length === 1 && mapped.subjects[0]!.identity.externalRef === "user-owned");
  check("estate: NON-VACUITY — a fully-owned read maps every device and skips none",
    (() => { const m = toEstateSubjects([owned]); return m.skippedOwnerless === 0 && m.subjects.length === 1; })());
  check("estate: no mapped subject carries the literal \"null\" or a shared synthetic identity",
    mapped.subjects.every((sub) => sub.identity.externalRef !== "null" && sub.identity.externalRef !== "unknown"));
  const listedTwice = (a: object, b: object) => toEstateSubjects([{ ...owned, ...a }, { ...owned, ...b }]).subjects[0]!;
  check("estate: a device listed twice is non-compliant when one row says so",
    listedTwice({ deviceComplianceState: "compliant" }, { deviceComplianceState: "non_compliant" }).posture.compliance === "non_compliant");
  check("estate: a device listed once keeps its own sync time as reported, also an unreadable one",
    toEstateSubjects([{ ...owned, deviceLastSeenAt: "not a time" }]).subjects[0]!.posture.lastSyncAt === "not a time");
  check("estate: a device listed twice has no sync time when one of the two cannot be read",
    listedTwice({ deviceLastSeenAt: OBSERVED_AT }, { deviceLastSeenAt: "not a time" }).posture.lastSyncAt === null);
  check("estate: a device listed twice is personal when one row says so",
    listedTwice({ ownership: "corporate" }, { ownership: "personal" }).device.ownerType === "personal");
  const profiled = (name: string) => toEstateSubjects([{ ...owned, ownership: "corporate", enrollmentProfileName: name }], { sharedEnrollmentProfiles: ["ward"] }).subjects[0]!.device.ownerType;
  check("estate: only a declared enrollment profile makes a corporate device shared", profiled("ward") === "shared" && profiled("office") === "corporate");
}

// ENTRA SIGN-IN CONDITIONAL ACCESS (#253, fixture only). Graph v1.0 signIn: conditionalAccessStatus,
// appliedConditionalAccessPolicies[].result / enforcedGrantControls, createdDateTime, deviceDetail.deviceId.
// Only ENFORCED results count (report-only is tallied separately and never enforcement); strength is affirmed
// only by an enforced-success policy naming an exact grant control; a malformed or stale read never grades `none`.
{
  interface CaCase { name: string; signIn: unknown; expect: Record<string, unknown>; action: string; reasonCode: string; }
  const caFx = JSON.parse(await readFile(resolve(dirname(fixturePath), "signins.json"), "utf8")) as { nowIso: string; maxAgeMs: number; signIns: CaCase[] };
  const caNow = Date.parse(caFx.nowIso);
  for (const c of caFx.signIns) {
    const sig = normalizeSignInConditionalAccess(c.signIn);
    check(`CA ${c.name}: normalized ${JSON.stringify(c.expect)}`,
      Object.entries(c.expect).every(([k, v]) => (sig as unknown as Record<string, unknown>)[k] === v));
    const v = evaluateConditionalAccess(sig, caNow, { maxAgeMs: caFx.maxAgeMs });
    check(`CA ${c.name}: ${c.action} / ${c.reasonCode}`, v.recommendedAction === c.action && v.reasonCode === c.reasonCode);
  }
  check("CA: exactly one fixture sign-in grades none, and no malformed or stale one does",
    caFx.signIns.filter((c) => evaluateConditionalAccess(normalizeSignInConditionalAccess(c.signIn), caNow, { maxAgeMs: caFx.maxAgeMs }).recommendedAction === "none").length === 1);
  const good = caFx.signIns[0]!.signIn;
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
    check(`CA: a garbled maxAgeMs (${String(bad)}) grades a fresh success STALE, never none`,
      evaluateConditionalAccess(normalizeSignInConditionalAccess(good), caNow, { maxAgeMs: bad }).reasonCode === "CA_STALE");
  }
  check("CA: non-object / array / null sign-ins are malformed and step up",
    [null, undefined, "x", 7, []].every((r) => {
      const s = normalizeSignInConditionalAccess(r);
      return s.integrity === "malformed" && evaluateConditionalAccess(s, caNow, { maxAgeMs: caFx.maxAgeMs }).recommendedAction === "step_up";
    }));
  check("CA: a garbled posed clock (NaN) never grades none", evaluateConditionalAccess(normalizeSignInConditionalAccess(good), Number.NaN, { maxAgeMs: caFx.maxAgeMs }).recommendedAction !== "none");
  check("CA: normalization is deterministic", JSON.stringify(normalizeSignInConditionalAccess(good)) === JSON.stringify(normalizeSignInConditionalAccess(good)));
}

// INTUNE OWNERSHIP / ENROLLMENT (#255). managedDevice v1.0 `managedDeviceOwnerType` (unknown | company | personal),
// `deviceEnrollmentType`, `enrollmentProfileName` (empty string = none assigned). None is a non-default list
// property on Microsoft Learn, so the default list read (no $select) carries them. Fail-closed: only the exact
// `company` reads corporate; anything else, garbled or absent reads unknown, never corporate.
{
  const planted: GraphManagedDeviceRaw[] = [
    { id: "own-company", userId: "u1", managedDeviceOwnerType: "company", deviceEnrollmentType: "windowsAutoEnrollment", enrollmentProfileName: "Shared ward profile" },
    { id: "own-personal", userId: "u1", managedDeviceOwnerType: "personal", deviceEnrollmentType: "userEnrollment", enrollmentProfileName: "" },
    { id: "own-unknown", userId: "u1", managedDeviceOwnerType: "unknown", deviceEnrollmentType: "unknown", enrollmentProfileName: "   " },
    { id: "own-garbled-case", userId: "u1", managedDeviceOwnerType: "Company" },
    { id: "own-garbled-space", userId: "u1", managedDeviceOwnerType: "company " },
    { id: "own-garbled-number", userId: "u1", managedDeviceOwnerType: 1 as unknown as string, deviceEnrollmentType: 7 as unknown as string, enrollmentProfileName: 9 as unknown as string },
    { id: "own-garbled-corporate", userId: "u1", managedDeviceOwnerType: "corporate" },
    { id: "own-absent", userId: "u1" },
  ];
  const ownConnector = new GraphPostureConnector(
    { accessToken: "t", baseUrl: BASE_URL },
    createMockGraphTransport({ users: [{ id: "u1", accountEnabled: true }], devices: planted, expectedToken: "t", baseUrl: BASE_URL }),
  );
  const got = new Map((await ownConnector.fetchPosture(OBSERVED_AT)).map((x) => [x.deviceId, x]));
  const own = (id: string) => got.get(id)!;
  check("ownership: company -> corporate, with enrollment type and profile name carried",
    own("own-company").ownership === "corporate" && own("own-company").enrollmentType === "windowsAutoEnrollment" && own("own-company").enrollmentProfileName === "Shared ward profile");
  check("ownership: personal -> personal; an empty profile name (none assigned) -> null",
    own("own-personal").ownership === "personal" && own("own-personal").enrollmentProfileName === null);
  check("ownership: unknown -> unknown; a blank profile name -> null", own("own-unknown").ownership === "unknown" && own("own-unknown").enrollmentProfileName === null);
  for (const id of ["own-garbled-case", "own-garbled-space", "own-garbled-number", "own-garbled-corporate", "own-absent"]) {
    check(`ownership: planted garbled/absent owner type (${id}) reads unknown, never corporate`, own(id).ownership === "unknown");
  }
  check("ownership: non-string enrollment type / profile name and absent ones read null",
    own("own-garbled-number").enrollmentType === null && own("own-garbled-number").enrollmentProfileName === null &&
    own("own-absent").enrollmentType === null && own("own-absent").enrollmentProfileName === null);
  check("ownership: the default list URL carries no $select (the fields arrive by default), so the read set is unchanged",
    (await (async () => { const urls: string[] = []; await new GraphPostureConnector({ accessToken: "t", baseUrl: BASE_URL },
      async (r) => { urls.push(r.url); return createMockGraphTransport({ users: [], devices: [], expectedToken: "t", baseUrl: BASE_URL })(r); }).listManagedDevices(); return urls; })())
      .every((u) => !u.includes("$select")));
  const fx = new Map((await createFixtureGraphPostureConnector().fetchPosture(OBSERVED_AT)).map((x) => [x.deviceId, x]));
  check("ownership: the fixture devices carry the new fields (company, personal and a null profile all present)",
    [...fx.values()].some((x) => x.ownership === "corporate") && [...fx.values()].some((x) => x.ownership === "personal") &&
    [...fx.values()].some((x) => x.enrollmentProfileName === null) && [...fx.values()].some((x) => typeof x.enrollmentProfileName === "string"));
}

// ENCRYPTION AND OS SUPPORT. managedDevice v1.0 `isEncrypted` is a Boolean; `operatingSystem` and `osVersion` are free
// Strings, and OS support is the operator's declared line, never a Graph fact. Fail-closed: a value that is not exactly
// readable, or has no declared line, is absent from the mapped posture, and no reading but `true` counts as encrypted.
{
  const read = async (raw: Record<string, unknown>, riskyUsers: unknown[] | undefined = []): Promise<GraphPostureSignal> =>
    (await new GraphPostureConnector({ accessToken: "t", baseUrl: BASE_URL }, createMockGraphTransport({
      users: [{ id: "u1", accountEnabled: true }], devices: [{ id: "d1", userId: "u1", jailBroken: "False", ...raw } as GraphManagedDeviceRaw],
      riskyUsers: riskyUsers as GraphRiskyUserRaw[] | undefined, expectedToken: "t", baseUrl: BASE_URL,
    })).fetchPosture(OBSERVED_AT))[0]!;
  const minimums = parseMinimumOsVersions("ios=18.9,Android=14,macOS=10.15.3");
  const posture = (signal: GraphPostureSignal, minimumOsVersions = minimums ?? undefined) =>
    toEstateSubjects([signal], { minimumOsVersions }).subjects[0]!.posture;

  for (const [value, signal, mapped] of [
    [true, true, true], [false, false, undefined], [undefined, null, undefined], [null, null, undefined],
    ["true", null, undefined], [1, null, undefined], [{}, null, undefined],
  ] as const) {
    const s = await read({ isEncrypted: value, managedDeviceOwnerType: "company" });
    check(`encryption: isEncrypted ${JSON.stringify(value) ?? "missing"} reads ${signal} and maps to ${mapped ?? "absent"}`,
      s.encrypted === signal && posture(s).encrypted === mapped && "encrypted" in posture(s) === (mapped !== undefined));
  }
  for (const [operatingSystem, osVersion, want] of [
    ["iOS", "18.9", true], ["iOS", "18.10", true], ["IOS", "18.9.0", true], ["iOS", "19", true], ["iOS", "18.9.1", true],
    ["iOS", "18.8.9", false], ["iOS", "9.99", false], ["iOS", "18", false],
    ["Android", "14.0", true], ["Android", "14", true], ["android", "13.9", false],
    ["macOS", "10.15.3 (19D2064)", true], ["macOS", "10.15.2 (19C57)", false], ["macOS", "10.15.3 (", undefined],
    ["iPadOS", "26.0", undefined], ["Windows", "10.0.22631.3235", undefined], ["iOS ", "18.9", undefined], ["", "18.9", undefined],
    [undefined, "18.9", undefined], [7, "18.9", undefined], ["iOS", undefined, undefined], ["iOS", "", undefined], ["iOS", 19, undefined],
    ["iOS", "19 beta", undefined], ["iOS", "18.9.1a", undefined], ["iOS", "v19", undefined], ["iOS", "19.", undefined], ["iOS", "19..1", undefined],
    ["iOS", "-19", undefined], ["iOS", " 19", undefined], ["iOS", "19\n", undefined], ["iOS", "1e9", undefined], ["iOS", "9".repeat(400), undefined], ["iOS", "19.0.0.0.0.0.0", undefined],
  ] as const) {
    const p = posture(await read({ operatingSystem, osVersion, complianceState: "compliant" }));
    check(`OS support: ${JSON.stringify(operatingSystem) ?? "no system"} ${JSON.stringify(osVersion)?.slice(0, 20) ?? "no version"} maps to ${want ?? "absent"}`,
      p.osSupported === want && "osSupported" in p === (want !== undefined));
  }
  for (const [value, signal] of [
    ["False", false], ["false", false], ["FALSE", false], ["True", true], ["Unknown", null], ["", null], ["False ", null], ["No", null],
    [undefined, null], [null, null], [false, null], [0, null],
  ] as const) {
    const s = await read({ jailBroken: value, operatingSystem: "iOS", osVersion: "26.0" });
    check(`jailbreak: ${JSON.stringify(value) ?? "missing"} reads ${signal} and ${signal === false ? "keeps" : "withholds"} OS support`,
      s.jailBroken === signal && posture(s).osSupported === (signal === false ? true : undefined));
  }
  for (const [riskyUsers, risk] of [
    [[], "none"], [[{ id: "u2", riskLevel: "high", riskState: "atRisk" }], "none"],
    [[{ id: "u1", riskLevel: "none", riskState: "remediated" }], "none"], [[{ id: "u1", riskLevel: "low", riskState: "atRisk" }], "low"],
    [[{ id: "u1", riskLevel: "medium", riskState: "atRisk" }], "medium"], [[{ id: "u1", riskLevel: "high", riskState: "atRisk" }], "high"],
    [[{ id: "u1", riskLevel: "none", riskState: "confirmedCompromised" }], "high"],
    [[{ id: "u1", riskLevel: "hidden", riskState: "atRisk" }], "unknown"], [[{ id: "u1", riskLevel: "unknownFutureValue", riskState: "atRisk" }], "unknown"],
    [[{ id: "u1", riskState: "atRisk" }], "unknown"], [[{ id: "u1", riskLevel: "low", riskState: "unknownFutureValue" }], "unknown"], [[{ id: "u1", riskLevel: "none" }], "unknown"],
    [[{ id: "u1", riskLevel: "high", riskState: "atRisk" }, { id: "u1", riskLevel: "none", riskState: "none" }], "unknown"],
  ] as const) {
    const s = await read({ isEncrypted: true, managedDeviceOwnerType: "company" }, [...riskyUsers]);
    const passes = risk === "none" || risk === "low";
    check(`user risk: ${JSON.stringify(riskyUsers)} reads ${risk}, leaves the person ${passes ? "enabled" : "unknown"} and the device's encryption alone`,
      s.userRisk === risk && toEstateSubjects([s]).subjects[0]!.identity.state === (passes ? "enabled" : "unknown") && posture(s).encrypted === true);
  }
  // Only a macOS release build is dropped; every other suffix leaves the version unread.
  for (const [operatingSystem, osVersion, want] of [
    ["iOS", "18.9 (22A5282m)", undefined], ["iOS", "19.0 (beta)", undefined], ["iOS", "19.0 (23A341)", undefined], ["Android", "14 (UP1A)", undefined],
    ["macOS", "10.15.3 (19D2064a)", undefined], ["macOS", "10.15.3 (beta)", undefined], ["macOS", "10.15.3 (19D2064) (19D2064)", undefined],
    ["macOS", "10.15.4 (19E266)", true],
  ] as const) {
    const p = posture(await read({ operatingSystem, osVersion }));
    check(`OS support: the suffix in ${operatingSystem} ${osVersion} maps to ${want ?? "absent"}`, p.osSupported === want && "osSupported" in p === (want !== undefined));
  }
  // A risk row that names nobody may be about anybody: everybody's risk reads unknown, a row of their own or not.
  const highRow = { riskLevel: "high", riskState: "atRisk" };
  for (const id of [undefined, null, 7, "", " ", " u1", {}]) {
    const own = { id: "u1", riskLevel: "low", riskState: "atRisk" };
    const [alone, first, last] = [await read({}, [{ ...highRow, id }]), await read({}, [{ ...highRow, id }, own]), await read({}, [own, { ...highRow, id }])];
    check(`user risk: a high-risk row with id ${JSON.stringify(id) ?? "missing"} makes everybody's risk unknown, never none or low`,
      [alone, first, last].every((s) => s.userRisk === "unknown"));
  }
  check("user risk: an id in other letter case is the same person", (await read({}, [{ ...highRow, id: "U1" }])).userRisk === "high");
  // The directory: whichever order its rows come in, a conflict keeps the strictest reading.
  const person = async (users: unknown[], device: Record<string, unknown> = { userId: "u1" }): Promise<string> => {
    const seen = await Promise.all([users, [...users].reverse()].map(async (rows) =>
      (await new GraphPostureConnector({ accessToken: "t", baseUrl: BASE_URL }, createMockGraphTransport({
        users: rows as GraphUserRaw[], devices: [{ id: "d1", ...device } as GraphManagedDeviceRaw], riskyUsers: [], expectedToken: "t", baseUrl: BASE_URL,
      })).fetchPosture(OBSERVED_AT))[0]!));
    return seen.map((s) => `${s.identityStatus}/${s.userRisk}`).join();
  };
  const on = { id: "u1", accountEnabled: true };
  const upn = { userPrincipalName: "a@example.test" };
  for (const [name, users, device, want] of [
    ["listed once", [on], undefined, "enabled/none"],
    ["listed twice, both enabled", [on, on], undefined, "enabled/none"],
    ["listed enabled and disabled", [on, { id: "u1", accountEnabled: false }], undefined, "disabled/none"],
    ["listed enabled and unstated", [on, { id: "u1" }], undefined, "unknown/none"],
    ["listed enabled, and disabled in other letter case", [on, { id: "U1", accountEnabled: false }], undefined, "disabled/none"],
    ["listed beside a disabled row without an id", [on, { accountEnabled: false }], undefined, "unknown/none"],
    ["found by a sign-in name that two people carry", [{ ...on, ...upn }, { id: "u2", accountEnabled: true, ...upn }], upn, "unknown/unknown"],
    ["found by a sign-in name that a disabled person also carries", [{ ...on, ...upn }, { id: "u2", accountEnabled: false, ...upn }], upn, "disabled/unknown"],
    ["whose id and sign-in name point at two people", [on, { id: "u2", accountEnabled: true, ...upn }], { userId: "u1", ...upn }, "unknown/unknown"],
    ["found by sign-in name and disabled in a second row of the same id", [{ ...on, ...upn }, { id: "u1", accountEnabled: false }], upn, "disabled/none"],
    ["nowhere in the directory", [{ id: "u2", accountEnabled: true }], undefined, "unknown/unknown"],
  ] as const) {
    const got = await person([...users], device);
    check(`directory: a person ${name} reads ${want} in either order (got ${got})`, got === `${want},${want}`);
  }
  const compliant = await read({ operatingSystem: "iOS", osVersion: "26.0", complianceState: "compliant", isEncrypted: true, managedDeviceOwnerType: "personal" });
  check("encryption: a device with a known owner, listed once, carries it", posture(compliant).encrypted === true);
  check("encryption: a device whose owner is unknown or unstated maps to absent",
    [{ ...compliant, ownership: "unknown" as const }, { ...compliant, ownership: undefined }].every((s) => !("encrypted" in posture(s))));
  check("encryption: a device listed twice maps to absent on every row, with or without a user on the other row",
    [compliant, { ...compliant, encrypted: false }, { ...compliant, subjectId: null }].every((other) =>
      toEstateSubjects([compliant, other]).subjects.every((s) => !("encrypted" in s.posture))));
  check("OS support: nothing declared leaves it absent, however new or compliant the device",
    !("osSupported" in toEstateSubjects([compliant]).subjects[0]!.posture));
  check("OS support: a signal without the optional fields maps both facts to absent",
    (() => { const { encrypted, operatingSystem, osVersion, ...bare } = compliant; void [encrypted, operatingSystem, osVersion];
      return !("osSupported" in posture(bare)) && !("encrypted" in posture(bare)); })());
  check("OS support: a declared list keeps every entry, names in lower case",
    JSON.stringify([...(parseMinimumOsVersions("ios=18.0,iPadOS=17,Android (AOSP)=14") ?? [])]) === '[["ios",[18,0]],["ipados",[17]],["android (aosp)",[14]]]');
  for (const bad of ["", " ", "ios", "ios=", "=18", "ios=18,", ",ios=18", "ios=18,,android=14", "ios=18;android=14", "ios=18, android=14", " ios=18", "ios =18", "ios= 18",
    "ios=18.x", "ios=18.", "ios=.18", "ios=-18", "ios=1e1", "ios=0", "ios=0.0", "ios=18,iOS=17", "ios==18", "ios=18=17", "ios=1234567890", "ios=>18"]) {
    check(`OS support: a malformed list ${JSON.stringify(bad)} is refused whole`, parseMinimumOsVersions(bad) === null);
  }
}

// Renewal is opt-in: no resolver or environment behavior changes. Fake milliseconds
// and in-memory token sources exercise the exported wrapper without network/waits.
const createRenewingGraphTransport = graphExports.createRenewingGraphTransport;
check("renewal: wrapper is exported (DR-061 counterexample)", typeof createRenewingGraphTransport === "function");
if (typeof createRenewingGraphTransport === "function") {
  const response = (status = 200): GraphHttpResponse => ({ status, ok: status === 200, json: async () => ({ value: [] }) });
  const request = (): GraphRequest => ({ method: "GET", url: `${BASE_URL}/users`, headers: { authorization: "Bearer obsolete", Authorization: "Bearer obsolete-capitalized", accept: "application/json" } });
  const caught = async (run: () => Promise<unknown>): Promise<unknown> => {
    try { await run(); return null; } catch (err) { return err; }
  };
  const isAuthFailure = (err: unknown): boolean => err instanceof GraphConnectorError && err.code === "auth_failed";
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const token = (accessToken = "renewal-test-token", expiresInSeconds = 3600) => ({ accessToken, expiresInSeconds });

  // 1: the exact five-minute boundary, immutable caller headers, short lifetimes.
  {
    let now = 0, fetches = 0;
    const seen: GraphRequest[] = [];
    const renewing = createRenewingGraphTransport(async (req) => { seen.push(req); return response(); }, () => now,
      async () => token(`token-${++fetches}`));
    const original = request();
    await renewing(original);
    now = 3_299_999;
    await renewing(original);
    check("renewal: reuse until just before the five-minute margin", fetches === 1 && seen[1]?.headers.authorization === "Bearer token-1");
    now = 3_300_000;
    await renewing(original);
    check("renewal: fetch at exactly five minutes before expiry", fetches === 2 && seen[2]?.headers.authorization === "Bearer token-2");
    check("renewal: replace authorization without mutating the caller or losing other headers",
      original.headers.authorization === "Bearer obsolete" && seen.every((req) => req.headers.accept === "application/json" && !("Authorization" in req.headers)));
  }
  for (const lifetime of [120, 300]) {
    let now = 0, fetches = 0;
    const seen: string[] = [];
    const renewing = createRenewingGraphTransport(async (req) => { seen.push(req.headers.authorization!); return response(); }, () => now,
      async () => token(`short-${++fetches}`, lifetime));
    await Promise.all([renewing(request()), renewing(request()), renewing(request())]);
    check(`renewal: ${lifetime}s token serves one concurrent batch without a refresh loop`, fetches === 1 && seen.every((v) => v === "Bearer short-1"));
    now = lifetime * 1000 - 1;
    await renewing(request());
    check(`renewal: ${lifetime}s token is renewed for the next separate read`, fetches === 2 && seen.at(-1) === "Bearer short-2");
    now = lifetime * 2000;
    await renewing(request());
    check(`renewal: ${lifetime}s token is never cached at or past expiry`, fetches === 3 && seen.at(-1) === "Bearer short-3");
  }

  // 2: all three first reads wait on the same pending fetch; full paged posture
  // survives expiry during the read and preserves every device, not a partial list.
  {
    let now = 0, fetches = 0, reads = 0;
    const pending = deferred<ReturnType<typeof token>>();
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => now,
      () => { fetches += 1; return pending.promise; });
    const batch = Promise.all([renewing(request()), renewing(request()), renewing(request())]);
    await Promise.resolve();
    check("renewal: simultaneous cold reads share one pending fetch and send nothing early", fetches === 1 && reads === 0);
    pending.resolve(token());
    await batch;
    check("renewal: all waiting reads proceed after the shared fetch", reads === 3);
  }
  {
    let now = 0, fetches = 0, crossed = false;
    const mockGraph = createMockGraphTransport({ users: fixture.users, devices: fixture.devices, riskyUsers: fixture.riskyUsers,
      expectedToken: fixture.accessToken, pageSize: 2, baseUrl: BASE_URL });
    const renewing = createRenewingGraphTransport(async (req) => {
      const res = await mockGraph({ ...req, headers: { ...req.headers, authorization: `Bearer ${fixture.accessToken}` } });
      check("renewal: every paginated read carries the current token", req.headers.authorization === `Bearer page-${fetches}`);
      return { ...res, json: async () => {
        const body = await res.json();
        if (!crossed) { crossed = true; now = 3_600_000; }
        return body;
      } };
    }, () => now, async () => token(`page-${++fetches}`));
    const postures = await new GraphPostureConnector({ accessToken: "unused", baseUrl: BASE_URL }, renewing).fetchPosture(OBSERVED_AT);
    check("renewal: fetchPosture crosses expiry with one shared renewal and returns every device",
      fetches === 2 && postures.length === fixture.devices.length && fixture.devices.every((d) => postures.some((p) => p.deviceId === d.id)));
  }

  // 3: one retry, shared replacement, delayed rejection of an older generation.
  {
    let fetches = 0, reads = 0;
    const renewing = createRenewingGraphTransport(async (req) => {
      reads += 1;
      return response(req.headers.authorization === "Bearer retry-1" ? 401 : 200);
    }, () => 0, async () => token(`retry-${++fetches}`));
    const results = await Promise.all([renewing(request()), renewing(request()), renewing(request())]);
    check("renewal: simultaneous 401s share one replacement and retry each read once", fetches === 2 && reads === 6 && results.every((r) => r.status === 200));
  }
  {
    let fetches = 0, reads = 0;
    const terminal = response(401);
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return reads <= 2 ? terminal : response(); }, () => 0,
      async () => token(`terminal-${++fetches}`));
    const result = await renewing(request());
    check("renewal: a second 401 is returned unchanged with exactly two reads", result === terminal && reads === 2 && fetches === 2);
    await renewing(request());
    check("renewal: the token rejected by the second 401 is discarded", fetches === 3);
  }
  {
    let fetches = 0, primed = false;
    const first401 = deferred<GraphHttpResponse>(), late401 = deferred<GraphHttpResponse>();
    const arrived = deferred<void>();
    let oldReads = 0;
    const renewing = createRenewingGraphTransport(async (req) => {
      if (!primed) { primed = true; return response(); }
      if (oldReads < 2) {
        oldReads += 1;
        if (oldReads === 2) arrived.resolve();
        return oldReads === 1 ? first401.promise : late401.promise;
      }
      return response();
    }, () => 0, async () => { fetches += 1; return token("same-bearer-new-generation", fetches === 1 ? 3600 : 120); });
    await renewing(request());
    const first = renewing(request()), late = renewing(request());
    await arrived.promise;
    first401.resolve(response(401));
    await first;
    late401.resolve(response(401));
    const result = await late;
    check("renewal: a delayed old 401 uses a still-valid short-lived replacement without another fetch", result.status === 200 && fetches === 2);
  }

  // 4: forbidden is not expiration, and does not poison a usable token.
  {
    let fetches = 0;
    const forbidden = response(403);
    const renewing = createRenewingGraphTransport(async () => forbidden, () => 0, async () => { fetches += 1; return token(); });
    check("renewal: 403 is returned unchanged without fetching a replacement", await renewing(request()) === forbidden && fetches === 1);
    await renewing(request());
    check("renewal: 403 does not invalidate the token", fetches === 1);
  }

  // 5-7: strict token validation, no expired fallback, no cached failures or leaks.
  for (const invalid of [token(""), token("  "), token("leak-marker", 0), token("leak-marker", -1),
    token("leak-marker", NaN), token("leak-marker", Infinity), token("leak-marker", "3600" as never),
    token(7 as never), null, undefined]) {
    let reads = 0;
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => 0, async () => invalid as ReturnType<typeof token>);
    const err = await caught(() => renewing(request()));
    check(`renewal: invalid token result ${JSON.stringify(invalid)} fails closed before reading`, isAuthFailure(err) && reads === 0);
    check("renewal: invalid-result errors contain no token or original cause", err instanceof Error && !String(err).includes("leak-marker") && !("cause" in err));
  }
  {
    let now = 0, fetches = 0, reads = 0;
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => now, () => {
      fetches += 1;
      if (fetches === 2) throw new Error("private-fetch-error leak-marker");
      return Promise.resolve(token(`recover-${fetches}`));
    });
    await renewing(request());
    now = 3_600_000;
    const err = await caught(() => renewing(request()));
    check("renewal: failed fetch never sends a read with the expired token", isAuthFailure(err) && reads === 1);
    check("renewal: thrown fetch error is sanitized without cause or token", err instanceof Error && !String(err).includes("private-fetch-error") && !String(err).includes("leak-marker") && !("cause" in err));
    await renewing(request());
    check("renewal: a failed fetch is forgotten so the next read tries again", fetches === 3 && reads === 2);
  }
  {
    let fetches = 0, reads = 0;
    const pending = deferred<ReturnType<typeof token>>();
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => 0, () => {
      fetches += 1; return fetches === 1 ? pending.promise : Promise.resolve(token());
    });
    const batch = Promise.all([caught(() => renewing(request())), caught(() => renewing(request())), caught(() => renewing(request()))]);
    pending.reject(new Error("private-rejected-fetch"));
    const errors = await batch;
    check("renewal: concurrent callers share a sanitized rejected fetch without sending reads", fetches === 1 && reads === 0 && errors.every(isAuthFailure) && errors.every((e) => !String(e).includes("private-rejected-fetch")));
    await renewing(request());
    check("renewal: rejected shared fetch does not poison the next read", fetches === 2 && reads === 1);
  }

  {
    let now = 0, reads = 0;
    const delayed = deferred<ReturnType<typeof token>>();
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => now, () => delayed.promise);
    const first = caught(() => renewing(request()));
    await Promise.resolve();
    now = 120_000;
    delayed.resolve(token("expired-during-fetch", 120));
    check("renewal: acquisition time cannot extend a token already expired at completion", isAuthFailure(await first) && reads === 0);
  }
  for (const lifetime of [Number.MAX_VALUE, Number.MIN_VALUE]) {
    let reads = 0;
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => 1000, async () => token("invalid-computed-expiry", lifetime));
    check("renewal: overflowing or unrepresentable expiry fails closed", isAuthFailure(await caught(() => renewing(request()))) && reads === 0);
  }
  for (const limit of [0, -1, NaN, Infinity, 2_147_483_648]) {
    let fetches = 0, reads = 0;
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => 0, async () => { fetches += 1; return token(); }, limit);
    check(`renewal: invalid timeout ${String(limit)} fails closed before acquisition`, isAuthFailure(await caught(() => renewing(request()))) && fetches === 0 && reads === 0);
  }

  {
    const renewing = createRenewingGraphTransport(async (req) => { throw new Error(`inner failure: ${req.headers.authorization}`); },
      () => 0, async () => token("inner-leak-marker"));
    const err = await caught(() => renewing(request()));
    check("renewal: inner transport errors cannot expose the bearer header", err instanceof GraphConnectorError && err.code === "upstream_error" &&
      !String(err).includes("inner-leak-marker") && !("cause" in err));
  }

  // 8: runtime guard, including noncanonical/missing methods, before any token I/O.
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "get", "", undefined]) {
    let fetches = 0, reads = 0;
    const renewing = createRenewingGraphTransport(async () => { reads += 1; return response(); }, () => 0, async () => { fetches += 1; return token(); });
    const err = await caught(() => renewing({ ...request(), method } as GraphRequest));
    check(`renewal: method ${String(method)} is refused before fetching or reading`, err instanceof GraphConnectorError && err.code === "read_only_violation" && fetches === 0 && reads === 0);
  }

  // 9: injected limit, no actual wait; even a late success cannot replace recovery.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    for (const limit of [25, undefined]) {
      let fetches = 0, reads = 0;
      const hung = deferred<ReturnType<typeof token>>();
      const seen: string[] = [];
      const renewing = createRenewingGraphTransport(async (req) => { reads += 1; seen.push(req.headers.authorization!); return transport({ ...req, headers: { authorization: `Bearer ${fixture.accessToken}` } }); },
        () => 0, () => { fetches += 1; return fetches === 1 ? hung.promise : Promise.resolve(token("recovered")); }, limit);
      const first = caught(() => renewing(request()));
      let result: unknown = "pending";
      void first.then((err) => { result = err; });
      // Allow token acquisition to start, then drive the deadline deterministically.
      await Promise.resolve();
      mock.timers.tick((limit ?? 10_000) - 1);
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      check("renewal: pending token fetch does not fail or send a read before its deadline", result === "pending" && reads === 0 && fetches === 1);
      mock.timers.tick(1);
      // Drain settled promises; removing the timeout must fail, not hang this proof.
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      check(`renewal: unanswered token fetch fails auth_failed at the ${limit ?? "default 10000"}ms deadline`, isAuthFailure(result));
      if (result !== "pending") {
        const postures = await new GraphPostureConnector({ accessToken: "unused", baseUrl: BASE_URL }, renewing).fetchPosture(OBSERVED_AT);
        check("renewal: after timeout the next fetchPosture retries and returns every device", fetches === 2 && postures.length === fixture.devices.length);
        if (limit === undefined) hung.reject(new Error("late-rejected-fetch"));
        else hung.resolve(token("late-timeout-token"));
        await new Promise<void>((resolve) => setImmediate(resolve));
        await renewing(request());
        check(`renewal: late timed-out ${limit === undefined ? "rejection" : "success"} cannot overwrite recovery`, fetches === 2 && seen.every((v) => v === "Bearer recovered"));
      }
    }
  } finally { mock.timers.reset(); }
}

// Client credentials remain opt-in. Synthetic credentials and injected transports only.
const createGraphClientCredentialTokenFetcher = graphExports.createGraphClientCredentialTokenFetcher;
check("client credentials: fetcher is exported (DR-061 counterexample)", typeof createGraphClientCredentialTokenFetcher === "function");
if (typeof createGraphClientCredentialTokenFetcher === "function") {
  const config = { tenantId: "tenant.example.test", clientId: "fixture-client", clientSecret: "fixture-secret +&=/%" };
  const good = { access_token: "fixture-issued-token", expires_in: 3600, token_type: "Bearer" };
  const response = (body: unknown, status = 200): GraphHttpResponse => ({ status, ok: status === 200, json: async () => body });
  const caught = async (run: () => Promise<unknown>): Promise<unknown> => {
    try { await run(); return null; } catch (err) { return err; }
  };
  const sanitized = (err: unknown): boolean => err instanceof GraphConnectorError && err.code === "auth_failed" &&
    err.message === "Graph token acquisition failed." && err.status === 0 && !("cause" in err) &&
    ![config.clientSecret, config.tenantId, good.access_token, "provider-private-text"].some((s) => String(err).includes(s));
  type TokenRequest = Parameters<Parameters<typeof createGraphClientCredentialTokenFetcher>[1]>[0];
  const seen: TokenRequest[] = [];
  const fetchToken = createGraphClientCredentialTokenFetcher(config, async (req) => { seen.push(req); return response(good); });
  check("client credentials: construction performs no I/O", seen.length === 0);
  const acquired = await fetchToken();
  const req = seen[0]!;
  const form = new URLSearchParams(req.body);
  check("client credentials: exactly one POST to fixed tenant token endpoint", seen.length === 1 && req.method === "POST" &&
    req.url === "https://login.microsoftonline.com/tenant.example.test/oauth2/v2.0/token");
  check("client credentials: form encodes one secret, client id, grant and Graph default scope",
    req.headers["content-type"] === "application/x-www-form-urlencoded" && [...form].length === 4 &&
    form.get("client_id") === config.clientId && form.get("client_secret") === config.clientSecret &&
    form.get("grant_type") === "client_credentials" && form.get("scope") === "https://graph.microsoft.com/.default" &&
    !req.url.includes(config.clientSecret) && !("authorization" in req.headers));
  check("client credentials: redirects forbidden; cancellation signal supplied", req.redirect === "error" && !req.signal.aborted);
  check("client credentials: result has renewal wrapper token shape", acquired.accessToken === good.access_token && acquired.expiresInSeconds === 3600);
  await fetchToken();
  check("client credentials: one POST per invocation, no token retained", seen.length === 2);
  for (const tenantId of ["00000000-0000-0000-0000-000000000001", "Fixture-Org.onmicrosoft.com"]) {
    let address = "";
    await createGraphClientCredentialTokenFetcher({ ...config, tenantId }, async (r) => { address = r.url; return response(good); })();
    check("client credentials: GUID/domain keeps fixed host and path", address === `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`);
  }
  for (const tenantId of ["", " ", "common", "../other", "tenant/other", "tenant%2fother", "tenant\\other", "https://evil.test", "evil.test@evil.test",
    "tenant.test?x=y", "tenant.test#fragment", "tenant.test:443", "tenant..test", "-tenant.test", "tenant-.test", ".tenant.test", "tenant.test.",
    "tenant_test.test", "tenant.test\n", "a".repeat(64) + ".test", "a.".repeat(127) + "test", null, 7]) {
    let calls = 0;
    const err = await caught(() => createGraphClientCredentialTokenFetcher({ ...config, tenantId: tenantId as string },
      async () => { calls += 1; return response(good); })());
    check("client credentials: malformed tenant refused before POST", sanitized(err) && calls === 0);
  }
  for (const fields of [{ clientId: "" }, { clientId: null }, { clientSecret: " " }, { clientSecret: undefined }]) {
    let calls = 0;
    const err = await caught(() => createGraphClientCredentialTokenFetcher({ ...config, ...fields } as typeof config,
      async () => { calls += 1; return response(good); })());
    check("client credentials: incomplete credentials fail before POST", sanitized(err) && calls === 0);
  }
  {
    let calls = 0, exact = false;
    const fetch = createGraphClientCredentialTokenFetcher({ ...config, clientSecretNext: "fixture-staged-unused", tokenUrl: "https://evil.test/token" } as typeof config,
      async (r) => { calls += 1; exact = r.url === req.url && new URLSearchParams(r.body).get("client_secret") === config.clientSecret;
        return response({ error_description: "provider-private-text" }, 401); });
    check("client credentials: fixed endpoint, one secret, no successor fallback", sanitized(await caught(fetch)) && calls === 1 && exact);
  }
  for (const status of [201, 204, 301, 302, 303, 307, 308, 400, 401, 403, 429, 500]) {
    let calls = 0, parsed = 0;
    const err = await caught(() => createGraphClientCredentialTokenFetcher(config, async () => {
      calls += 1;
      return { status, ok: status >= 200 && status < 300, json: async () => { parsed += 1; return { error: "provider-private-text" }; } };
    })());
    check(`client credentials: HTTP ${status} sanitized without parsing/retry`, sanitized(err) && calls === 1 && parsed === 0);
  }
  const invalidBodies: unknown[] = [null, undefined, [], "provider-private-text", {},
    ...[undefined, null, 7, "", "  "].map((access_token) => ({ ...good, access_token })),
    ...[undefined, null, "3600", 0, -1, NaN, Infinity].map((expires_in) => ({ ...good, expires_in })),
    ...[undefined, null, 7, "", "Basic", " Bearer"].map((token_type) => ({ ...good, token_type }))];
  for (const body of invalidBodies) {
    const err = await caught(() => createGraphClientCredentialTokenFetcher(config, async () => response(body))());
    check("client credentials: malformed response fails closed with fixed error", sanitized(err));
  }
  for (const token_type of ["bearer", "BEARER", "bEaReR"]) {
    const got = await createGraphClientCredentialTokenFetcher(config, async () => response({ ...good, token_type }))();
    check("client credentials: Bearer type is case insensitive", got.accessToken === good.access_token);
  }
  for (const mode of ["sync-throw", "reject", "bad-json"] as const) {
    const err = await caught(() => createGraphClientCredentialTokenFetcher(config, () => {
      const failure = new Error(`${config.clientSecret} ${config.tenantId} ${good.access_token} provider-private-text`);
      if (mode === "sync-throw") throw failure;
      if (mode === "reject") return Promise.reject(failure);
      return Promise.resolve({ status: 200, ok: true, json: async () => { throw failure; } });
    })());
    check(`client credentials: ${mode} hides credentials and provider text`, sanitized(err));
  }
  for (const limit of [0, -1, NaN, Infinity, 2_147_483_648]) {
    let calls = 0;
    const err = await caught(() => createGraphClientCredentialTokenFetcher(config, async () => { calls += 1; return response(good); }, limit)());
    check("client credentials: invalid time limit fails before POST", sanitized(err) && calls === 0);
  }
  // Deadline covers both a hung transport and a hung JSON body, even if abort is ignored.
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    for (const phase of ["transport", "body"] as const) {
      for (const limit of [25, undefined]) {
        let calls = 0, lateResolve!: (value: never) => void;
        const requests: TokenRequest[] = [];
        const hung = new Promise<never>((resolve) => { lateResolve = resolve; });
        const fetch = createGraphClientCredentialTokenFetcher(config, async (r) => {
          calls += 1; requests.push(r);
          if (calls > 1) return response(good);
          return phase === "transport" ? hung : { status: 200, ok: true, json: () => hung };
        }, limit);
        let outcome: unknown = "pending";
        void caught(fetch).then((e) => { outcome = e; });
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        mock.timers.tick((limit ?? 10_000) - 1);
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        check(`client credentials: ${phase} pending before deadline`, outcome === "pending" && calls === 1);
        mock.timers.tick(1);
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        check(`client credentials: ${phase} deadline fails auth_failed and aborts (${limit ?? 10_000}ms)`, sanitized(outcome) && requests[0]?.signal.aborted === true);
        if (outcome !== "pending") {
          const got = await fetch();
          check("client credentials: timeout forgotten; next invocation succeeds", calls === 2 && got.accessToken === good.access_token);
        }
        lateResolve((phase === "transport" ? response(good) : good) as never);
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        check("client credentials: late success cannot change timed-out result", sanitized(outcome));
      }
    }
  } finally { mock.timers.reset(); }
  {
    let calls = 0, now = 0, crossed = false;
    const fetch = createGraphClientCredentialTokenFetcher(config, async () => {
      calls += 1;
      return calls === 1 ? response({}, 401) : response({ ...good, access_token: fixture.accessToken });
    });
    check("client credentials: refused fetch fails closed", sanitized(await caught(fetch)));
    const renewing = createRenewingGraphTransport(async (r) => {
      const res = await transport(r);
      return { ...res, json: async () => { const body = await res.json(); if (!crossed) { crossed = true; now = 3_600_000; } return body; } };
    }, () => now, fetch);
    const postures = await new GraphPostureConnector({ accessToken: "unused", baseUrl: BASE_URL }, renewing).fetchPosture(OBSERVED_AT);
    check("client credentials: recovery and expiry return every device via renewal", calls === 3 && postures.length === fixture.devices.length &&
      fixture.devices.every((d) => postures.some((p) => p.deviceId === d.id)));
  }
}

// The same settings through the resolver: a live deployment renews its own token.
{
  const env = {
    SIGNALGRID_TIER: "prod", SIGNALGRID_LIVE_INTEGRATIONS: "true",
    GRAPH_TENANT_ID: "tenant.example.test", GRAPH_CLIENT_ID: "fixture-client", GRAPH_CLIENT_SECRET: "fixture-secret",
  };
  const jwt = (claims: unknown): string => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.unsigned`;
  const READ_ROLES = ["User.Read.All", "DeviceManagementManagedDevices.Read.All", "IdentityRiskyUser.Read.All"];
  const start = (token: string, overrides: NodeJS.ProcessEnv = {}) => {
    const seen = { now: 0, signIns: 0, reads: 0 };
    const graph = createMockGraphTransport({ users: fixture.users, devices: fixture.devices, riskyUsers: fixture.riskyUsers,
      expectedToken: token, pageSize: 2, baseUrl: BASE_URL });
    const resolution = resolveGraphPostureConnector({ ...env, ...overrides }, (req) => { seen.reads += 1; return graph(req); }, {
      now: () => seen.now,
      tokenTransport: async () => {
        seen.signIns += 1;
        return { status: 200, ok: true, json: async () => ({ access_token: token, expires_in: 3600, token_type: "Bearer" }) };
      },
    });
    return { seen, resolution };
  };
  const refusal = (overrides: NodeJS.ProcessEnv): string => {
    try { start("unused", overrides); return ""; } catch (err) { return err instanceof GraphConnectorError ? err.message : "other"; }
  };

  const { seen, resolution } = start(jwt({ roles: READ_ROLES }));
  check("client credentials: the live gate opens without a fixed token, and nothing is sent before the first read",
    resolution.mode === "live" && seen.signIns === 0 && seen.reads === 0);
  check("client credentials: the connector names the setting, never its value",
    resolution.mode === "live" && resolution.credentialRef === "env:GRAPH_CLIENT_SECRET");
  const first = await resolution.connector.fetchPosture(OBSERVED_AT);
  const again = await resolution.connector.fetchPosture(OBSERVED_AT);
  check("client credentials: two reads inside the lifetime use one sign-in and return every device",
    seen.signIns === 1 && first.length === fixture.devices.length && again.length === fixture.devices.length);
  seen.now = 2 * 3_600_000;
  const later = await resolution.connector.fetchPosture(OBSERVED_AT);
  check("client credentials: a read two hours later signs in again and returns every device",
    seen.signIns === 2 && later.length === fixture.devices.length);

  const plain = start(jwt({ roles: READ_ROLES, wids: ["0997a1d0-0d1d-4acb-b408-d5ca73121e90"] }));
  check("client credentials: the entry Microsoft adds for an application without a directory role is accepted",
    (await plain.resolution.connector.fetchPosture(OBSERVED_AT)).length === fixture.devices.length);
  for (const claims of [...["User.ReadWrite.All", "Mail.Send", "Sites.Selected", "BitlockerKey.Read.All", "DeviceLocalCredential.Read.All"]
    .map((extra) => ({ roles: [...READ_ROLES, extra] })), { roles: [] }, {}, { roles: "User.Read.All" }, { roles: [null] },
    { roles: READ_ROLES, wids: ["62e90394-69f5-4237-9190-012177145e10"] }, { roles: READ_ROLES, wids: "x" }, { roles: READ_ROLES, scp: "User.ReadWrite.All" }]) {
    const over = start(jwt(claims));
    let said = "";
    try { await over.resolution.connector.fetchPosture(OBSERVED_AT); } catch (err) { said = err instanceof GraphConnectorError ? err.message : "other"; }
    check(`client credentials: a token with ${JSON.stringify(claims)} is refused before any read, and says why`, said.includes("only the three read permissions") && over.seen.reads === 0);
  }
  for (const token of ["opaque", "a.b.c", `e30.${Buffer.from("null").toString("base64url")}.x`]) {
    const over = start(token);
    let code = "";
    try { await over.resolution.connector.fetchPosture(OBSERVED_AT); } catch (err) { code = err instanceof GraphConnectorError ? err.code : "other"; }
    check("client credentials: a token whose permissions cannot be read is refused before any read", code === "auth_failed" && over.seen.reads === 0);
  }

  for (const name of ["GRAPH_TENANT_ID", "GRAPH_CLIENT_ID", "GRAPH_CLIENT_SECRET"]) {
    for (const value of [undefined, " "]) {
      const said = refusal({ [name]: value });
      check(`client credentials: ${name} left ${value === undefined ? "out" : "blank"} refuses instead of starting on demo data, and is named`,
        said.includes(name) && !said.includes("fixture-"));
    }
  }
  check("client credentials: a half-filled set is refused on a dev tier and with live integrations off too",
    refusal({ GRAPH_CLIENT_ID: "", SIGNALGRID_TIER: "dev" }) !== "" && refusal({ GRAPH_CLIENT_ID: "", SIGNALGRID_LIVE_INTEGRATIONS: "false" }) !== "");
  const broken = refusal({ GRAPH_TENANT_ID: "", GRAPH_CLIENT_ID: "", GRAPH_CLIENT_SECRET: "", GRAPH_ACCESS_TOKEN: "made\nup" });
  check("a fixed token with a line break is refused without being shown", broken.includes("GRAPH_ACCESS_TOKEN") && !broken.includes("made"));
  check("client credentials: a fixed token beside them is refused", refusal({ GRAPH_ACCESS_TOKEN: "t" }).includes("keep one"));
  for (const GRAPH_BASE_URL of ["https://graph.microsoft.us/v1.0", "http://graph.microsoft.com/v1.0", "https://graph.microsoft.com.evil.test/v1.0",
    "https://graph.microsoft.com@evil.test/v1.0", "http://127.0.0.1:9"]) {
    check(`client credentials: GRAPH_BASE_URL ${GRAPH_BASE_URL} is refused`, refusal({ GRAPH_BASE_URL }).includes("GRAPH_BASE_URL"));
  }
  check("client credentials: Microsoft's own host is accepted", refusal({ GRAPH_BASE_URL: BASE_URL }) === "");
  const dev = start("unused", { SIGNALGRID_TIER: "dev" });
  await dev.resolution.connector.fetchPosture(OBSERVED_AT);
  check("client credentials: a dev tier stays on demo data and sends nothing", dev.resolution.mode === "fixture" && dev.seen.signIns === 0 && dev.seen.reads === 0);
}

const total = passed + failures.length;
console.log(`summary=${failures.length === 0 ? "pass" : "fail"} (${passed}/${total})`);
if (failures.length > 0) {
  console.error("Failed checks:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exitCode = 1;
}
