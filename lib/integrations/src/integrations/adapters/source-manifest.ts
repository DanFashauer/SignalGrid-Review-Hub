// CANDIDATE only: validate manifest data and map already-supplied events.
// No transport, secret resolution, signature verification, schema-drift detector,
// tenant registry or evaluator lives here. A future ingress must verify payloads
// before calling this mapper; parsing a manifest does not authenticate a source.
import { z } from "zod";
import { validateWebhookUrl } from "./url-guard";
import { ageMs } from "../../utils/freshness";

const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
const positive = z.number().finite().positive();
const unknownDefault = z.object({ default: z.literal("unknown") }).strict();
const path = z.string().refine((value) => value.split(".").every((part) =>
  /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(part) && !["__proto__", "prototype", "constructor"].includes(part),
), "Expected a safe dot-separated field path");
const field = z.union([path, unknownDefault]);
const normalizedValue = z.string().regex(/^[a-z][a-z0-9_-]*$/);

// References are hierarchical store names, not arbitrary strings. Refuse bearer
// text, JWTs, key-shaped names and opaque long token runs, including in a path.
function isSecretReference(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_.-]*(?:\/[a-zA-Z][a-zA-Z0-9_.-]*)+$/.test(value)
    && !/(?:^|\/)(?:bearer|basic|sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA|eyJ)/i.test(value)
    && !/[a-zA-Z0-9_+=-]{32,}/.test(value);
}

const manifestSchema = z.object({
  id: name,
  endpoint: z.string().refine((endpoint) => {
    if (!validateWebhookUrl(endpoint, { live: true }).valid) return false;
    const url = new URL(endpoint);
    // A manifest stores references only; credentials cannot hide in URL parts.
    return endpoint === endpoint.trim() && !url.username && !url.password && !url.search && !url.hash;
  }, "Expected a guarded HTTPS URL without credentials, query or fragment"),
  auth: z.object({
    kind: z.enum(["bearer", "api_key_token_exchange", "oauth2_client", "hmac_webhook"]),
    secretRef: z.string().refine(isSecretReference, "Expected a secret-store reference, never a literal credential"),
  }).strict(),
  delivery: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("poll"), intervalSeconds: positive }).strict(),
    z.object({ mode: z.literal("webhook"), signatureHeader: z.string().regex(/^[!#$%&'*+.^_`|~0-9a-zA-Z-]+$/) }).strict(),
  ]),
  rateLimit: z.object({
    requestsPerMinute: positive,
    scope: z.enum(["key", "org"]),
    cooldownSeconds: z.number().finite().nonnegative(),
  }).strict(),
  tokenLifetimeSeconds: positive.optional(),
  mapping: z.object({
    category: normalizedValue,
    subject: field,
    value: z.union([
      z.object({
        path,
        enum: z.record(z.string().min(1), normalizedValue).refine((table) => Object.keys(table).length > 0, "Enum table is required"),
      }).strict(),
      unknownDefault,
    ]),
    observedAt: field,
    sourceReference: field,
  }).strict(),
  freshnessSeconds: positive, // Required; never infer a freshness policy.
  schemaFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
}).strict().superRefine((manifest, context) => {
  if (manifest.delivery.mode !== "poll") return;
  const minimum = 60 / manifest.rateLimit.requestsPerMinute;
  if (manifest.delivery.intervalSeconds < minimum
    || (manifest.rateLimit.scope === "org" && manifest.delivery.intervalSeconds === minimum)) {
    context.addIssue({
      code: "custom", path: ["delivery", "intervalSeconds"],
      message: "Poll interval must respect the rate limit and leave headroom for an org-wide budget",
    });
  }
});

export type SourceManifest = z.infer<typeof manifestSchema>;
export type SourceManifestParseResult =
  | { ok: true; manifest: SourceManifest }
  | { ok: false; errors: string[] };

/** Parse JSON text or validate an object. Errors never echo supplied credentials. */
export function parseSourceManifest(input: unknown): SourceManifestParseResult {
  try {
    const parsed = manifestSchema.safeParse(typeof input === "string" ? JSON.parse(input) : input);
    return parsed.success
      ? { ok: true, manifest: parsed.data }
      : { ok: false, errors: ["Invalid source manifest"] };
  } catch {
    return { ok: false, errors: ["Invalid source manifest"] };
  }
}

export type SourceMappingFailure = "stale" | "unmappable" | "missing_time" | "invalid";
export type MappedSourceSignal = {
  category: string;
  subject: string;
  /** A valid event-reported UTC instant, or null. Never receive/reference time. */
  observedAt: string | null;
  sourceReference: string;
} & ({ value: string; reason?: never } | { value: "unknown"; reason: SourceMappingFailure }
  /** Only currentSourceReadings gives this. The list holds each source once; sourceReference is its text form. */
  | { value: "unknown"; reason: "conflicting"; conflictingSources: string[] });

/** Strict UTC including calendar validity; Date.parse alone accepts February 30. */
function instantMs(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return null;
  const ms = Date.parse(value);
  const canonical = `${match[1]}.${(match[2] ?? "").padEnd(3, "0")}Z`;
  return Number.isFinite(ms) && new Date(ms).toISOString() === canonical ? ms : null;
}

/** Own data fields only: never walk a prototype or execute a supplied getter. */
function readField(raw: unknown, mapping: z.infer<typeof field>): unknown {
  if (typeof mapping !== "string") return undefined;
  let value = raw;
  for (const part of mapping.split(".")) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, part);
    if (!descriptor || !("value" in descriptor)) return undefined;
    value = descriptor.value;
  }
  return value;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value === value.trim()
    && !/[\u0000-\u001f\u007f]/.test(value) && value !== "unknown";
}

/** Pure mapping against the caller's reference instant; no clock or live I/O.
 *  Every failure withdraws the value, including an invalid/mutated manifest.
 *  This reports candidate readings only; it does not decide access. */
export function mapSourceEvent(raw: unknown, input: unknown, referenceInstant: string): MappedSourceSignal {
  let base = { category: "unknown", subject: "unknown", observedAt: null as string | null, sourceReference: "unknown" };
  const unknown = (reason: SourceMappingFailure): MappedSourceSignal => ({ ...base, value: "unknown", reason });
  try {
    const parsed = parseSourceManifest(input);
    if (!parsed.ok) return unknown("invalid");
    const manifest = parsed.manifest;
    base.category = manifest.mapping.category;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return unknown("invalid");
    const subject = readField(raw, manifest.mapping.subject);
    const eventId = readField(raw, manifest.mapping.sourceReference);
    if (identifier(subject)) base.subject = subject;
    if (identifier(eventId)) base.sourceReference = `${manifest.id}:${eventId}`;
    const observedAt = readField(raw, manifest.mapping.observedAt);
    const observedMs = instantMs(observedAt);
    const referenceMs = instantMs(referenceInstant);
    if (observedMs !== null) base.observedAt = observedAt as string;
    if (referenceMs === null) return unknown("invalid");
    if (observedAt === undefined) return unknown("missing_time");
    if (observedMs === null) return unknown("invalid");
    // Tolerance 0: the reference instant is posed by the caller, so there is no second clock to skew against;
    // a future-dated reading returns null and stays stale.
    const age = ageMs(observedMs, referenceMs, 0);
    if (age === null || age / 1000 > manifest.freshnessSeconds) return unknown("stale");
    if (!identifier(subject) || !identifier(eventId) || base.category === "unknown") return unknown("unmappable");
    const mapping = manifest.mapping.value;
    if ("default" in mapping) return unknown("unmappable");
    const rawValue = readField(raw, mapping.path);
    if (typeof rawValue !== "string" || !Object.hasOwn(mapping.enum, rawValue)) return unknown("unmappable");
    const value = mapping.enum[rawValue];
    if (value === "unknown") return unknown("unmappable");
    return { category: base.category, subject, value, observedAt: base.observedAt, sourceReference: base.sourceReference };
  } catch {
    return unknown("invalid");
  }
}

/** Current reading per category and subject, in order of first appearance.
 *  Pure: freshness was judged by mapSourceEvent, so no clock is read here.
 *  Usable readings that disagree give unknown/conflicting; a stale or unknown
 *  reading never settles a conflict, not even one found by an earlier call. */
export function currentSourceReadings(readings: readonly MappedSourceSignal[]): MappedSourceSignal[] {
  const groups = new Map<string, MappedSourceSignal[]>();
  for (const reading of readings) {
    const key = JSON.stringify([reading.category, reading.subject]);
    groups.set(key, [...(groups.get(key) ?? []), reading]);
  }
  const time = (reading: MappedSourceSignal): number => instantMs(reading.observedAt) ?? -Infinity;
  // Newest first, then by content, so the input order never picks the reading.
  const order = (a: MappedSourceSignal, b: MappedSourceSignal): number => {
    if (time(a) !== time(b)) return time(a) > time(b) ? -1 : 1;
    const [left, right] = [a, b].map((r) => JSON.stringify([r.sourceReference, r.reason ?? "", r.observedAt]));
    return left === right ? 0 : left < right ? -1 : 1;
  };
  return [...groups.values()].map((group) => {
    const sorted = [...group].sort(order);
    const usable = sorted.filter((reading) => reading.value !== "unknown");
    const parties = sorted.filter((reading) => reading.value !== "unknown" || reading.reason === "conflicting");
    if (new Set(usable.map((reading) => reading.value)).size > 1 || parties.length > usable.length) {
      const { category, subject, observedAt } = parties[0];
      // Name every side of the conflict, so the record shows which sources disagreed.
      // A conflict passed in again brings its own list; the joined text is never split, because an event id may hold any text.
      const conflictingSources = [...new Set(parties.flatMap((reading) =>
        reading.reason === "conflicting" ? reading.conflictingSources : [reading.sourceReference]))].sort();
      const sourceReference = conflictingSources.join(", ");
      return { category, subject, observedAt, sourceReference, value: "unknown", reason: "conflicting", conflictingSources };
    }
    return usable[0] ?? sorted[0];
  });
}
