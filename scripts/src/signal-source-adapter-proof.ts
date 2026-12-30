// Candidate-only manifest mapping: fixed fixtures, no transport or evaluator.
import { parseSourceManifest, mapSourceEvent } from "@workspace/integrations/adapters/source-manifest";
import { currentSourceReadings } from "@workspace/integrations/adapters/source-manifest";

let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean): void {
  if (ok) {
    passed += 1;
    console.log(`  ok — ${name}`);
  } else {
    failures.push(name);
    console.error(`  FAIL — ${name}`);
  }
}

const REFERENCE = "2026-12-13T09:01:00Z";
const manifest = {
  id: "unifi-access-site-a",
  endpoint: "https://unifi-controller.site-a.example/api/v1/developer",
  auth: { kind: "bearer", secretRef: "tenant/site-a/unifi-access-token" },
  delivery: { mode: "webhook", signatureHeader: "x-signature" },
  rateLimit: { requestsPerMinute: 60, scope: "key", cooldownSeconds: 5 },
  mapping: {
    category: "physical_access_result",
    subject: "data.actor.id",
    value: { path: "data.event.result", enum: { ACCESS: "granted", BLOCKED: "denied" } },
    observedAt: "data.event.published",
    sourceReference: "data.event.log_key",
  },
  freshnessSeconds: 120,
  schemaFingerprint: `sha256:${"a".repeat(64)}`,
};
const event = (result: unknown = "ACCESS", published: unknown = "2026-12-13T09:00:00Z") => ({
  data: { actor: { id: "actor-fixture" }, event: { result, published, log_key: "log-fixture" } },
});
function unknownReading(name: string, raw: unknown, reason: string, config: unknown = manifest, ref = REFERENCE): void {
  const mapped = mapSourceEvent(raw, config, ref);
  check(`${name} -> unknown (${reason})`, mapped.value === "unknown" && mapped.reason === reason);
}

console.log("proof:signal-source-adapter — CANDIDATE fixtures only");
check("manifest validates", parseSourceManifest(manifest).ok);
check("JSON manifest parses", parseSourceManifest(JSON.stringify(manifest)).ok);
const freshEvent = event();
const eventBefore = JSON.stringify(freshEvent);
const manifestBefore = JSON.stringify(manifest);
const fresh = mapSourceEvent(freshEvent, manifest, REFERENCE);
check("fresh event maps all fields and counts as current", JSON.stringify(fresh) === JSON.stringify({
  category: "physical_access_result", subject: "actor-fixture", value: "granted",
  observedAt: "2026-12-13T09:00:00Z", sourceReference: "unifi-access-site-a:log-fixture",
}));
check("explicit BLOCKED maps to denied", mapSourceEvent(event("BLOCKED"), manifest, REFERENCE).value === "denied");
unknownReading("360 seconds old at freshness 120", event("ACCESS", "2026-12-13T08:55:00Z"), "stale");
unknownReading("unmapped enum DOOR_HELD", event("DOOR_HELD"), "unmappable");
const noTime = event();
delete (noTime.data.event as { published?: unknown }).published;
unknownReading("missing observedAt", noTime, "missing_time");
const current = [fresh, mapSourceEvent(event("ACCESS", "2026-12-13T08:55:00Z"), manifest, REFERENCE),
  mapSourceEvent(event("DOOR_HELD"), manifest, REFERENCE), mapSourceEvent(noTime, manifest, REFERENCE)]
  .filter((signal) => signal.value !== "unknown");
check("only the fresh granted reading counts as current", current.length === 1 && current[0]?.value === "granted");

const rejects: Array<[string, unknown]> = [
  ["literal token in auth", { ...manifest, auth: { ...manifest.auth, token: "fixture-not-a-credential" } }],
  ["literal bearer in secretRef", { ...manifest, auth: { kind: "bearer", secretRef: "Bearer fixture-not-a-credential" } }],
  ["bare token in secretRef", { ...manifest, auth: { kind: "bearer", secretRef: "fixture-not-a-credential" } }],
  ["JWT-like secretRef", { ...manifest, auth: { kind: "bearer", secretRef: "tenant/eyJmaXh0dXJl.eyJmaXh0dXJl.fixture" } }],
  ...["sk_live_fixture", "sk_test_fixture", "xoxb-fixture", "github_pat_fixture"].map((prefix): [string, unknown] =>
    [`credential-shaped reference ${prefix}`, { ...manifest, auth: { kind: "bearer", secretRef: `tenant/${prefix}` } }]),
  ["HTTP endpoint", { ...manifest, endpoint: "http://source.example/events" }],
  ["loopback endpoint", { ...manifest, endpoint: "https://127.0.0.1/events" }],
  ["credentials in URL", { ...manifest, endpoint: "https://fixture:placeholder@source.example/events" }],
  ["missing freshnessSeconds", Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== "freshnessSeconds"))],
  ["zero freshnessSeconds", { ...manifest, freshnessSeconds: 0 }],
  ["infinite freshnessSeconds", { ...manifest, freshnessSeconds: Infinity }],
  ["unknown auth kind", { ...manifest, auth: { ...manifest.auth, kind: "basic" } }],
  ["missing mapping target", { ...manifest, mapping: { ...manifest.mapping, subject: undefined } }],
  ["unsafe mapping path", { ...manifest, mapping: { ...manifest.mapping, subject: "data.__proto__.id" } }],
  ["empty enum table", { ...manifest, mapping: { ...manifest.mapping, value: { path: "data.event.result", enum: {} } } }],
  ["invalid fingerprint", { ...manifest, schemaFingerprint: "sha256:placeholder" }],
  ["nonpositive token lifetime", { ...manifest, tokenLifetimeSeconds: -1 }],
  ["poll exceeds rate limit", { ...manifest, delivery: { mode: "poll", intervalSeconds: 0.5 } }],
  ["invalid cooldown", { ...manifest, rateLimit: { ...manifest.rateLimit, cooldownSeconds: -1 } }],
  ["invalid webhook header", { ...manifest, delivery: { mode: "webhook", signatureHeader: "x-signature\r\ninjected" } }],
  ["malformed JSON", "{"],
];
for (const [name, input] of rejects) {
  check(`rejects ${name}`, !parseSourceManifest(input).ok);
  unknownReading(`invalid manifest: ${name}`, event(), "invalid", input);
}
check("poll at key rate floor validates", parseSourceManifest({ ...manifest, delivery: { mode: "poll", intervalSeconds: 1 } }).ok);
check("org poll below shared budget validates", parseSourceManifest({
  ...manifest, rateLimit: { ...manifest.rateLimit, scope: "org" }, delivery: { mode: "poll", intervalSeconds: 2 },
}).ok);
check("org poll cannot consume the entire budget", !parseSourceManifest({
  ...manifest, rateLimit: { ...manifest.rateLimit, scope: "org" }, delivery: { mode: "poll", intervalSeconds: 1 },
}).ok);
for (const kind of ["bearer", "api_key_token_exchange", "oauth2_client", "hmac_webhook"]) {
  check(`accepts ${kind} and explicit token lifetime`, parseSourceManifest({
    ...manifest, auth: { ...manifest.auth, kind }, tokenLifetimeSeconds: 1800,
  }).ok);
}

check("freshness boundary is inclusive", mapSourceEvent(event("ACCESS", "2026-12-13T08:59:00Z"), manifest, REFERENCE).value === "granted");
unknownReading("past boundary by 1 millisecond", event("ACCESS", "2026-12-13T08:58:59.999Z"), "stale");
unknownReading("future event", event("ACCESS", "2026-12-13T09:01:00.001Z"), "stale");
for (const time of ["2026-12-13T09:00:00+00:00", "2026-02-30T09:00:00Z", "2026-12-13T24:00:00Z", " 2026-12-13T09:00:00Z", "yesterday", 1, null]) {
  unknownReading(`invalid observedAt ${JSON.stringify(time)}`, event("ACCESS", time), "invalid");
}
check("fractional UTC time preserved", mapSourceEvent(event("ACCESS", "2026-12-13T09:00:00.1Z"), manifest, REFERENCE).observedAt === "2026-12-13T09:00:00.1Z");
unknownReading("invalid reference instant", event(), "invalid", manifest, "not-an-instant");
unknownReading("impossible reference date", event(), "invalid", manifest, "2026-02-30T09:01:00Z");
unknownReading("non-object raw event", null, "invalid");
unknownReading("inherited enum name", event("toString"), "unmappable");
unknownReading("non-string enum", event(1), "unmappable");
const noSubject = event();
delete (noSubject.data as { actor?: unknown }).actor;
unknownReading("missing subject", noSubject, "unmappable");
const noId = event();
delete (noId.data.event as { log_key?: unknown }).log_key;
unknownReading("missing source event id", noId, "unmappable");
unknownReading("inherited event fields", Object.create(event()), "missing_time");
unknownReading("explicit unknown subject", event(), "unmappable", { ...manifest, mapping: { ...manifest.mapping, subject: { default: "unknown" } } });
unknownReading("explicit unknown observedAt", event(), "missing_time", { ...manifest, mapping: { ...manifest.mapping, observedAt: { default: "unknown" } } });
unknownReading("explicit unknown value", event(), "unmappable", { ...manifest, mapping: { ...manifest.mapping, value: { default: "unknown" } } });
unknownReading("explicit unknown enum target", event(), "unmappable", { ...manifest, mapping: { ...manifest.mapping, value: { ...manifest.mapping.value, enum: { ACCESS: "unknown" } } } });
const throwing = Object.defineProperty({}, "data", { get() { throw new Error("fixture getter"); } });
unknownReading("accessor is not a data field", throwing, "missing_time");
check("mapping is deterministic", JSON.stringify(mapSourceEvent(event(), manifest, REFERENCE)) === JSON.stringify(fresh));
check("input remains unchanged", JSON.stringify(freshEvent) === eventBefore && JSON.stringify(manifest) === manifestBefore);

const reading = (result: string, published: string, logKey: string) => {
  const raw = event(result, published);
  raw.data.event.log_key = logKey;
  return mapSourceEvent(raw, manifest, REFERENCE);
};
const granted = reading("ACCESS", "2026-12-13T09:00:00Z", "log-1");
const denied = reading("BLOCKED", "2026-12-13T09:00:30Z", "log-2, door B");
const grantedAgain = reading("ACCESS", "2026-12-13T09:00:45Z", "log-3");
const staleDenied = reading("BLOCKED", "2026-12-13T08:55:00Z", "log-4");
const reduced = (...readings: ReturnType<typeof mapSourceEvent>[]) => currentSourceReadings(readings);
const conflicts = (result: ReturnType<typeof mapSourceEvent>[], sources: string) => result.length === 1
  && result[0]?.value === "unknown" && result[0].reason === "conflicting" && result[0].sourceReference === sources;
const BOTH = "unifi-access-site-a:log-1, unifi-access-site-a:log-2, door B";
check("conflict: fresh granted and denied -> unknown (conflicting), in either order",
  conflicts(reduced(granted, denied), BOTH) && conflicts(reduced(denied, granted), BOTH));
check("agreement: equal fresh values count as one reading, the newest, in either order",
  JSON.stringify(reduced(granted, grantedAgain)) === JSON.stringify([grantedAgain])
  && JSON.stringify(reduced(grantedAgain, granted)) === JSON.stringify([grantedAgain]));
check("conflict beside a stale reading stays conflicting, in either order",
  conflicts(reduced(granted, denied, staleDenied), BOTH) && conflicts(reduced(staleDenied, denied, granted), BOTH));
check("conflict passed in again with its own readings names each source once",
  conflicts(reduced(...reduced(granted, denied), granted), BOTH) && conflicts(reduced(denied, ...reduced(granted, denied)), BOTH)
  && conflicts(reduced(...reduced(granted, denied), grantedAgain), `${BOTH}, unifi-access-site-a:log-3`));
const sourceLike = reading("BLOCKED", "2026-12-13T09:00:30Z", "log-2, other:log-9");
const names = (result: ReturnType<typeof mapSourceEvent>[]) => JSON.stringify(result.map((signal) =>
  signal.reason === "conflicting" ? [signal.sourceReference, signal.conflictingSources] : signal.reason));
const twoSources = ["unifi-access-site-a:log-1", "unifi-access-site-a:log-2, other:log-9"];
const once = reduced(granted, sourceLike);
check("an event id that looks like a second source stays one source when the conflict is passed in again",
  [once, reduced(...once), reduced(...once, sourceLike), reduced(granted, ...once)]
    .every((result) => names(result) === JSON.stringify([[twoSources.join(", "), twoSources]])));

console.log(`summary=${failures.length === 0 ? "pass" : "FAIL"} (${passed}/${passed + failures.length})`);
if (failures.length > 0) process.exitCode = 1;
