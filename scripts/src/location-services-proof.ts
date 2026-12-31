// Location-services proof — fully OFFLINE and deterministic.
//
// Drives the read-only location connector against a deterministic mock
// (normalization, pagination, read-only enforcement, auth failure, gating) and
// runs the pure location evaluator over a geofence state matrix — asserting each
// device resolves to the right posture, action, locatability, and privacy flag.
// No network, no real coordinates, no wall clock (time injected).
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LocationConnectorError,
  LocationServicesConnector,
  createMockLocationTransport,
  evaluateLocation,
  guardReadOnly,
  normalizeFix,
  resolveLocationServicesConnector,
  type LocationFixRaw,
  type LocationVerdict,
  type NormalizedLocationSignal,
  type LocationTransport,
} from "@workspace/integrations/location-services";
import { checkLiveGateIsolated, checkCollectionRefusals } from "./lib/live-gate.js";
import { enumerateGrantSafety, productOf } from "./lib/grant-safety.js";

interface Expected {
  geofenceState: string; hasPreciseCoordinates: boolean;
  posture: string; reasonCode: string; recommendedAction: string; locatable: boolean; usesPreciseLocation: boolean;
}
interface FixtureFix extends LocationFixRaw { expected: Expected; }
interface Fixture { accessToken: string; observedAt: string; fixes: FixtureFix[]; }

const fixturePath = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/location-services/fixes.json");
const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as Fixture;
const OBSERVED_AT = fixture.observedAt;
const NOW_MS = Date.parse(OBSERVED_AT);
const BASE_URL = "https://api.location.example/v1";

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean): void => {
  if (ok) { passed += 1; console.log(`  ok — ${name}`); }
  else { failures.push(name); console.log(`  FAIL — ${name}`); }
};

console.log("Location-services proof");
console.log(`fixes=${fixture.fixes.length} observedAt=${OBSERVED_AT}`);

const rawFixes: LocationFixRaw[] = fixture.fixes.map(({ expected, ...raw }) => raw);
const transport = createMockLocationTransport({ fixes: rawFixes, expectedToken: fixture.accessToken, pageSize: 2, baseUrl: BASE_URL });
const connector = new LocationServicesConnector({ accessToken: fixture.accessToken, baseUrl: BASE_URL, pageLimit: 50 }, transport);

const listed = await connector.listFixes();
check(`pagination reassembles all ${fixture.fixes.length} fixes`, listed.length === fixture.fixes.length);

const signals = await connector.fetchLocations(OBSERVED_AT);
const byDevice = new Map<string, NormalizedLocationSignal>(signals.map((s) => [s.deviceId, s]));

for (const f of fixture.fixes) {
  const sig = byDevice.get(f.deviceId);
  const normOk = !!sig && sig.geofenceState === f.expected.geofenceState && sig.hasPreciseCoordinates === f.expected.hasPreciseCoordinates;
  check(`normalize ${f.deviceId} → ${f.expected.geofenceState}${f.expected.hasPreciseCoordinates ? "/precise" : ""}`, normOk);
}
check(
  "provenance is deterministic (sourceSystem + observedAt)",
  signals.every((s) => s.sourceSystem === "location-services" && s.observedAt === OBSERVED_AT),
);

for (const f of fixture.fixes) {
  const sig = byDevice.get(f.deviceId)!;
  const v: LocationVerdict = evaluateLocation(sig, NOW_MS);
  const ok = v.posture === f.expected.posture && v.reasonCode === f.expected.reasonCode &&
    v.recommendedAction === f.expected.recommendedAction && v.locatable === f.expected.locatable &&
    v.usesPreciseLocation === f.expected.usesPreciseLocation;
  check(`evaluate ${f.deviceId} → ${f.expected.posture}/${f.expected.reasonCode}`, ok);
}

// Privacy: the verdict flags precise-coordinate use so a policy can require coarse-only.
check("precise-coordinate use is flagged for the off-site GPS device", byDevice.get("dev-offsite") ? evaluateLocation(byDevice.get("dev-offsite")!, NOW_MS).usesPreciseLocation === true : false);
check("coarse geofence-only device is not flagged as precise", evaluateLocation(byDevice.get("dev-onsite")!, NOW_MS).usesPreciseLocation === false);

// A once-on-premises fix, far in the future, is stale (time-driven).
check("a stale fix degrades to off_premises_stale", evaluateLocation(byDevice.get("dev-onsite")!, NOW_MS + 60 * 60 * 1000).reasonCode === "STALE_LOCATION_FIX");

// read-only enforcement
let readOnly = false;
try { guardReadOnly("DELETE"); } catch (err) { readOnly = err instanceof LocationConnectorError && err.code === "read_only_violation"; }
check("a non-GET request is refused by the read-only guard", readOnly);

// auth failure
const bad = new LocationServicesConnector({ accessToken: "nope", baseUrl: BASE_URL }, transport);
const badHealth = await bad.healthCheck();
check("health check reports unhealthy on a bad token", badHealth.healthy === false && badHealth.status === 401);
let authErr: LocationConnectorError | null = null;
try { await bad.listFixes(); } catch (err) { authErr = err instanceof LocationConnectorError ? err : null; }
check("a bad token surfaces a typed auth_failed error", authErr?.code === "auth_failed");

// gating
check("dev tier resolves to fixture mode", resolveLocationServicesConnector({ SIGNALGRID_TIER: "dev" }).mode === "fixture");
check("prod WITHOUT live flag stays fixture", resolveLocationServicesConnector({ SIGNALGRID_TIER: "prod" }).mode === "fixture");
check("prod + live + token resolves live", resolveLocationServicesConnector({ SIGNALGRID_TIER: "prod", SIGNALGRID_LIVE_INTEGRATIONS: "true", LOCATION_ACCESS_TOKEN: "t" }).mode === "live");


// ── Wedges #12/#13, caught by the shift-1 sweep — each an executed
// counterexample before the fix, each pinned here after it ──────────────────────

const NOW_ENUM = Date.parse("2026-07-20T12:00:00Z");
const FRESH_AT = "2026-07-20T11:55:00Z";
const STALE_AT = "2026-07-20T10:00:00Z";
const FUTURE_AT = "2026-07-20T14:00:00Z";
const mkSignal = (geofenceState: string, capturedAt: string | null): NormalizedLocationSignal =>
  normalizeFix({ deviceId: "d.enum", geofenceId: "g1", geofenceState, capturedAt: capturedAt ?? undefined }, "2026-07-20T11:59:00Z");

// #12: an inside-geofence fix with NO capture time (or an unparseable one) used
// to skip the stale guard — only provably-stale fixes were caught — and mint the
// on_premises/none grant. A membership of unverifiable currency is not "inside".
{
  const w = evaluateLocation(mkSignal("inside", null), NOW_ENUM);
  check("inside + a null capturedAt → monitor/UNVERIFIED_LOCATION_FRESHNESS, never on_premises (wedge #12)",
    w.recommendedAction === "monitor" && w.reasonCode === "UNVERIFIED_LOCATION_FRESHNESS" && w.locatable === false);
  // A PRESENT but unreadable capture time is graded stale, not unknown (deriveFreshness): it cannot show the fix
  // current, and in this family stale is the stronger call. It once read monitor here, below a provably-stale fix.
  const g = evaluateLocation(mkSignal("inside", "not-a-date"), NOW_ENUM);
  check("inside + an unparseable capturedAt → locate/STALE_LOCATION_FIX, never on_premises and never milder than stale (wedge #12)",
    g.recommendedAction === "locate" && g.reasonCode === "STALE_LOCATION_FIX");
}

// #13: a capture time claimed from the FUTURE (beyond clock-skew tolerance) is a
// contradiction; it used to read as the freshest possible fix and grant.
const future = evaluateLocation(mkSignal("inside", FUTURE_AT), NOW_ENUM);
check("inside + a future-dated capturedAt → monitor/UNVERIFIED_LOCATION_FRESHNESS, never on_premises (wedge #13)",
  future.recommendedAction === "monitor" && future.reasonCode === "UNVERIFIED_LOCATION_FRESHNESS");

// ── GRANT SAFETY, QUANTIFIED — the whole input space, not chosen fixtures ─────
//
// Owner-sequenced shift 1: a grant must be UNREACHABLE by any unknown, missing,
// stale, or contradictory input. Every combination of every axis is executed
// through the REAL normalizer + evaluator and the granting set is pinned by
// equality.
{
  const domains = {
    // "loitering" is an out-of-vocabulary vendor value; the normalizer must fold
    // it to unknown, so it doubles as the unknown member of the axis.
    geofenceState: ["inside", "outside", "loitering"],
    capturedAt: [FRESH_AT, STALE_AT, FUTURE_AT, "not-a-date", null],
  } as const;

  const swept = enumerateGrantSafety<NormalizedLocationSignal, LocationVerdict>({
    domains,
    build: (c) => mkSignal(c.geofenceState as string, c.capturedAt as string | null),
    evaluate: (s) => evaluateLocation(s, NOW_ENUM),
    actionOf: (v) => v.recommendedAction,
    // The ONLY granting state: a POSITIVELY-inside membership on a fix whose
    // capture time is reported, parseable, not from the future, and fresh.
    positivelyClean: (c) => c.geofenceState === "inside" && c.capturedAt === FRESH_AT,
    confirmedWhenNone: (v) =>
      v.reasonCode === "INSIDE_AUTHORIZED_GEOFENCE" && v.posture === "on_premises" && v.locatable === true,
  });
  check(`ENUMERATION: all ${swept.combos} combinations swept (= product of domains)`,
    swept.combos === productOf(domains) && swept.combos === 3 * 5);
  check("ENUMERATION: a grant is reachable ONLY by the fully-verified state — zero mismatches",
    swept.mismatches === 0);
  check("ENUMERATION: exactly ONE granting state (non-vacuous)", swept.noneCount === 1);

  // NEGATIVE CONTROL — the enumeration can fail: declare capture-time currency
  // irrelevant to being inside and the harness must object, because the
  // evaluator (correctly) refuses stale, unverifiable, and future-dated fixes.
  const wrongPredicate = enumerateGrantSafety<NormalizedLocationSignal, LocationVerdict>({
    domains,
    build: (c) => mkSignal(c.geofenceState as string, c.capturedAt as string | null),
    evaluate: (s) => evaluateLocation(s, NOW_ENUM),
    actionOf: (v) => v.recommendedAction,
    positivelyClean: (c) => c.geofenceState === "inside",
  });
  check("NEGATIVE CONTROL: declaring capture-time currency irrelevant is CAUGHT (mismatches > 0)",
    wrongPredicate.mismatches > 0 && typeof wrongPredicate.firstMismatch === "string");
}

// ── The live-call gate, each condition ISOLATED ──────────────────────────────
//
// Replaces / supplements a cumulative ladder in which each step added one variable, so
// the conditions below the one under test were also failing and only the last was
// genuinely exercised. See lib/live-gate.ts. The tier check is the control behind the
// written claim that dev and alpha never make live vendor calls.
checkLiveGateIsolated({
  check,
  family: "location-services",
  resolve: (env) => resolveLocationServicesConnector(env),
  full: {
    SIGNALGRID_TIER: "prod",
    SIGNALGRID_LIVE_INTEGRATIONS: "true",
    LOCATION_ACCESS_TOKEN: "t",
  },
});


// COLLECTION SHAPE and PAGE-CAP REFUSAL — both survived mutation until 2026-08-25.
// Shared helper, one statement of a rule nine families implement identically.
await checkCollectionRefusals({
  check,
  family: "location-services",
  listWith: (t, pageLimit) => () =>
    new LocationServicesConnector({ accessToken: "t", baseUrl: BASE_URL, pageLimit }, t as unknown as LocationTransport).listFixes(),
  codeOf: (e) => (e instanceof LocationConnectorError ? e.code : undefined),
});


// The BOUND (independent sweep + ECC, 2026-09-01): a garbled staleAfterMs must grade an
// ancient fix STALE_LOCATION_FIX/locate — the default bound's verdict — never the weaker
// UNVERIFIED_LOCATION_FRESHNESS/monitor (a posed 0 must not outscore no bound at all).
{
  const ancient = mkSignal("inside", "2019-01-01T00:00:00Z");
  const onDefault = evaluateLocation(ancient, NOW_MS);
  check("bound control: a 2019 fix is STALE_LOCATION_FIX/locate on the default bound", onDefault.reasonCode === "STALE_LOCATION_FIX" && onDefault.recommendedAction === "locate");
  for (const bad of [Number.POSITIVE_INFINITY, Number.NaN, 0]) {
    const v = evaluateLocation(ancient, NOW_MS, { staleAfterMs: bad });
    check(`a garbled staleAfterMs (${String(bad)}) grades the same fix STALE_LOCATION_FIX/locate — never the weaker unverified/monitor`, v.reasonCode === "STALE_LOCATION_FIX" && v.recommendedAction === "locate");
  }
}

// ── NAC ingest freshness (@workspace/location, the same deferred family) ──────────
// ingestRADIUS/ingestDHCP once stamped `observedAt: Date.now()` — the INGEST instant —
// so validateLocationSignal's age check compared now against now and could never
// fire: a replayed accounting record or lease from yesterday became a FRESH presence
// fact. The observation instant must be the event's own required timestamp, so the
// existing guard applies and a stale, replayed, or future-dated record is REFUSED.
// LOCATION_MODE is read at module load and defaults to "presence" while the ingest
// emits "coarse" (a mode mismatch that would mask the freshness verdict), so the env
// is set BEFORE the package is loaded — hence the dynamic import.
process.env.LOCATION_MODE = "coarse";
{
  type RADIUSAccounting = import("@workspace/location").radiusDhcp.RADIUSAccounting;
  type DHCPLease = import("@workspace/location").radiusDhcp.DHCPLease;
  const { radiusDhcp, config, store } = await import("@workspace/location");
  const maxAgeMs = config.LOCATION_MAX_AGE_SECONDS * 1000;
  const nowMs = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const radiusAt = (eventTimestamp: string, eventType: RADIUSAccounting["eventType"] = "Start"): RADIUSAccounting => ({
    eventType, callingStationId: "AA-BB-CC-DD-EE-01", tunnelPrivateGroupId: "vlan-42",
    framedIPAddress: "10.0.0.7", calledStationId: "corp-wifi:ap-3f", eventTimestamp,
  });
  const leaseAt = (timestamp: string, eventType: DHCPLease["eventType"] = "lease"): DHCPLease => ({
    eventType, macAddress: "aa:bb:cc:dd:ee:02", ipAddress: "10.0.0.8", circuitId: "BLDG7-F3", timestamp,
  });

  // Control: a record whose event instant is NOW is accepted, and observedAt IS that
  // instant — not an ingest-clock read that happens to be close to it.
  const freshTs = iso(nowMs);
  const fresh = await radiusDhcp.ingestRADIUS(radiusAt(freshTs));
  check("RADIUS ingest: a current Accounting-Start is accepted as coarse presence", fresh !== null && fresh.source === "nac-radius" && fresh.zoneId === "vlan-42");
  check("RADIUS ingest: observedAt is the EVENT timestamp, not the ingest clock", fresh !== null && fresh.observedAt === Date.parse(freshTs));

  // THE FINDING: a replayed / late-delivered record older than the max age must be
  // refused. Under ingest-clock stamping this was ACCEPTED as fresh presence.
  const replayed = await radiusDhcp.ingestRADIUS(radiusAt(iso(nowMs - maxAgeMs - 3_600_000)));
  check("RADIUS ingest: a replayed Accounting-Start from beyond the max age is REFUSED, never re-stamped fresh", replayed === null);
  // A future-dated instant beyond the skew tolerance is refused too.
  const future = await radiusDhcp.ingestRADIUS(radiusAt(iso(nowMs + 120_000)));
  check("RADIUS ingest: a future-dated Accounting-Start beyond the skew tolerance is REFUSED", future === null);
  // Existing behaviour preserved: a session end creates no presence.
  check("RADIUS ingest: an Accounting-Stop creates no presence (unchanged)", (await radiusDhcp.ingestRADIUS(radiusAt(freshTs, "Stop"))) === null);

  // The DHCP path holds the same rule.
  const leaseFresh = await radiusDhcp.ingestDHCP(leaseAt(freshTs));
  check("DHCP ingest: a current lease is accepted with observedAt = the lease timestamp", leaseFresh !== null && leaseFresh.observedAt === Date.parse(freshTs) && leaseFresh.buildingId === "BLDG7");
  check("DHCP ingest: a replayed lease from beyond the max age is REFUSED", (await radiusDhcp.ingestDHCP(leaseAt(iso(nowMs - maxAgeMs - 3_600_000)))) === null);
  check("DHCP ingest: a lease expiry creates no presence (unchanged)", (await radiusDhcp.ingestDHCP(leaseAt(freshTs, "expire"))) === null);

  // A device that gives its address back has LEFT. A release was once stored as a new
  // sighting, so the last thing on record for a departed device was the moment it went.
  // Each case has a device address of its own, so no other case can write its record.
  const sightings = await store.createLocationStore();
  const departures: Array<[eventType: "release" | "expire", seenBefore: string, neverSeen: string]> = [
    ["release", "aa:bb:cc:dd:ee:11", "aa:bb:cc:dd:ee:12"],
    ["expire", "aa:bb:cc:dd:ee:13", "aa:bb:cc:dd:ee:14"],
  ];
  for (const [eventType, seenBefore, neverSeen] of departures) {
    const leasedAt = nowMs - 60_000;
    await radiusDhcp.ingestDHCP({ ...leaseAt(iso(leasedAt)), macAddress: seenBefore });
    const left = await radiusDhcp.ingestDHCP({ ...leaseAt(iso(nowMs - 1_000), eventType), macAddress: seenBefore });
    const last = await sightings.getLast(seenBefore.replaceAll(":", ""));
    check(`DHCP departure: after a lease, a later ${eventType} returns nothing and the last sighting keeps the time of the lease`,
      left === null && last?.observedAt === leasedAt);

    const unseen = await radiusDhcp.ingestDHCP({ ...leaseAt(iso(nowMs - 1_000), eventType), macAddress: neverSeen });
    check(`DHCP departure: ${eventType} of a device that was never seen records nothing`,
      unseen === null && (await sightings.getLast(neverSeen.replaceAll(":", ""))) === null);
  }

  // Called-Station-Id names the ACCESS POINT and its network; Calling-Station-Id is the
  // device. The two were once mixed up, so the device's own address was stored as the
  // access point. Every accepted order is pinned here, and so is the refusal to guess.
  const AP = "AA-BB-CC-DD-EE-FF";
  const hexOnly = (value: unknown): string => String(value ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
  const calledCases: Array<[what: string, called: string | undefined, ap: string | undefined, ssid: string | undefined]> = [
    ["address and network", `${AP}:corp`, AP, "corp"],
    ["network and address", `corp:${AP}`, AP, "corp"],
    ["an address alone", AP, AP, undefined],
    ["address, then a network name with a colon in it", `${AP}:corp:guest`, AP, "corp:guest"],
    ["a network name with a colon in it, then address", `corp:guest:${AP}`, AP, "corp:guest"],
    ["a value that fits both orders records neither", "ab:00:10:a4:23:19:c0", undefined, undefined],
    ["no value records neither", undefined, undefined, undefined],
  ];
  for (const [what, calledStationId, ap, ssid] of calledCases) {
    const record = { ...radiusAt(freshTs), calledStationId };
    const read = radiusDhcp.parseRADIUSToLocation(record);
    const seen = `${String(read.wifiBssid)} / ${String(read.metadata?.["ssid"])}`;
    check(`Called-Station-Id: ${what} (read ${seen})`, read.wifiBssid === ap && read.metadata?.["apMac"] === ap && read.metadata?.["ssid"] === ssid);
    // The device is still identified, so this cannot pass because its address was lost.
    const own = hexOnly(record.callingStationId);
    check(`Called-Station-Id: ${what}: the device's own address is never the access point`,
      read.deviceId === own && [read.wifiBssid, read.metadata?.["apMac"], read.apName].every((value) => hexOnly(value) !== own));
  }
}

// THE MOCK TRANSPORT'S REFUSALS (brace-less guards, joined the sweep in wave 9). `mock-transport.ts`
// lines for the non-GET and unknown-path refusals survived `if (false)` with this proof green: the
// connector only ever sends an authorised GET to the one real path, so neither refusal had been
// driven. They are what makes the mock a faithful stand-in rather than an any-request echo, so a
// proof that "the connector gets a 405/404 from a real-shaped server" needs them. Driven directly,
// each with a VALID token so the refusal under test is the only thing standing in the way.
{
  const mock = createMockLocationTransport({ fixes: rawFixes, expectedToken: fixture.accessToken, pageSize: 2, baseUrl: BASE_URL });
  const auth = { authorization: `Bearer ${fixture.accessToken}` };
  // The request type is GET-only; the cast is how a hostile or buggy caller would arrive.
  const post = await mock({ method: "POST", url: `${BASE_URL}/locations`, headers: auth } as never);
  check("mock transport: a non-GET request with a valid token is refused 405, not served", post.status === 405 && post.ok === false && JSON.stringify(await post.json()) === JSON.stringify({ error: "method_not_allowed" }));
  const other = await mock({ method: "GET", url: `${BASE_URL}/not-locations`, headers: auth });
  check("mock transport: an unknown path with a valid token is refused 404, not served", other.status === 404 && other.ok === false && JSON.stringify(await other.json()) === JSON.stringify({ error: "not_found" }));
  const bare = await mock({ method: "GET", url: `${BASE_URL}`, headers: auth });
  check("mock transport: the bare base URL is not the collection — 404", bare.status === 404);
  const ok = await mock({ method: "GET", url: `${BASE_URL}/locations`, headers: auth });
  check("mock transport: NON-VACUITY — the same valid-token GET to the real path IS served (200)", ok.status === 200 && ok.ok === true);
  const noTok = await mock({ method: "GET", url: `${BASE_URL}/locations`, headers: {} });
  check("mock transport: no token is refused 401 before the path is looked at", noTok.status === 401);
}

const total = passed + failures.length;
console.log(`summary=${failures.length === 0 ? "pass" : "fail"} (${passed}/${total})`);
if (failures.length > 0) { console.error("Failed checks:"); for (const f of failures) console.error(`  - ${f}`); process.exitCode = 1; }
