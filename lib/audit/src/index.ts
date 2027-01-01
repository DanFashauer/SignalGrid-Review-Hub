import { createHash } from "crypto";
import { v4 as uuidv4 } from "uuid";
import { getAuditBackend } from "./backend";
export { durableDatabaseUrl } from "./database-url";
export { assertStructuralPosture, catalogQuery, PINNED_PG_OPTIONS, pinnedConnectionString, structuralProblemsSql, MANAGED_TABLES } from "./structural-posture";
import type { AuditEventType, Actor, Target, AuditRecord } from "./types";

// Types live in ./types so the storage backends can share them without a cycle.
export type { AuditEventType, Actor, Target, AuditRecord } from "./types";
export {
  getAuditBackend,
  setAuditBackend,
  InMemoryAuditBackend,
  PostgresAuditBackend,
  type AuditBackend,
} from "./backend";

// Secret redaction keys
const SECRET_KEYS = [
  "token",
  "authorization",
  "secret",
  "key",
  "password",
  "jwt",
  "access_token",
  "refresh_token",
  "api_key",
  "apikey",
  "signature",
  "hmac",
];

// Recurse through any value — arrays (at any depth) and nested objects — so a
// secret buried in array-valued metadata (e.g. headers: [{ authorization: … }])
// is redacted, not just top-level object members.
function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (typeof value === "object" && value !== null) return redactSecrets(value as Record<string, unknown>);
  return value;
}

// Redact secrets from metadata
function redactSecrets<T extends Record<string, unknown>>(meta: T): T {
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    const lowerKey = key.toLowerCase();
    // workflowKey names a declared workflow, not a credential; only this exact field is exempt.
    const isSecret = key !== "workflowKey" && SECRET_KEYS.some((sk: string) => lowerKey.includes(sk));
    redacted[key] = isSecret ? "[REDACTED]" : redactValue(value);
  }
  return redacted as T;
}

// Canonical JSON stringify (stable key ordering, AT EVERY DEPTH).
//
// The "every depth" clause is a review finding with teeth: this function sorted
// object keys everywhere EXCEPT inside arrays, where elements went through
// plain JSON.stringify — insertion-order-sensitive. Postgres stores meta/actor/
// target as JSONB, and JSONB re-orders object keys, so the first record whose
// meta carried an object inside an array (exactly the shape redactValue
// advertises support for) would hash one way at append and another after the
// database round-trip: a FALSE TAMPER ALARM in verifyLedgerFull, and an export
// refusal, in the component whose entire value is telling true alarms from
// noise. No caller had passed that shape yet, so the fix lands before the trap
// springs — primitives inside arrays keep their exact prior serialization
// (JSON.stringify), so every already-possible hash is unchanged.
function canonicalValue(value: unknown, depth = 0): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalValue(v, depth + 1)).join(",")}]`;
  if (value !== null && typeof value === "object") return canonicalize(value as Record<string, unknown>, depth + 1);
  // Primitives serialize exactly as before; a bare undefined inside an array
  // becomes null — which is also what a JSON round-trip makes of it.
  return JSON.stringify(value) ?? "null";
}

// KEYS ARE ESCAPED, and this was a real collision rather than a tidiness point.
//
// Every branch below used to interpolate `key` raw. Keys reach here from
// caller-supplied `meta`, and a key containing a quote closed the string early
// and re-opened it, so a crafted key forged the framing of neighbouring fields.
// Demonstrated on 2026-08-25, in this exact serializer:
//
//   canonicalize({ 'x":1,"y': 2 })  ->  {"x":1,"y":2}
//   canonicalize({ x: 1, y: 2 })    ->  {"x":1,"y":2}
//
// Two DIFFERENT records, one hash input — in the chain whose only job is to
// make two different records hash differently. Values were already escaped
// correctly (backslash before quote, in that order); only keys were not.
//
// The fix did not need inventing: `lib/verdict-attestation/src/canonical.ts`
// and `lib/signalgrid-core/src/util.ts` both already escape keys. It simply
// never propagated to the one guarding the ledger, which is the failure mode a
// third copy of a rule always has.
//
// A DEPTH BOUND, for the same reason the siblings carry one: `meta` is
// caller-supplied and recursion here is unbounded, so a deeply nested object
// overflows the stack inside a ledger append. Refusing is the fail-closed
// answer — an append that cannot be canonicalized must not be written with a
// hash computed over something else.
const MAX_CANONICAL_DEPTH = 32;

function escapeJsonString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function canonicalize(obj: Record<string, unknown>, depth = 0): string {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new Error(
      `audit: refusing to canonicalize beyond depth ${MAX_CANONICAL_DEPTH} — ` +
        "a record that cannot be serialized must not be appended with a hash over something else",
    );
  }
  const keys = Object.keys(obj).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const k = escapeJsonString(key);
    const value = obj[key];
    if (value === null || value === undefined) {
      parts.push(`"${k}":null`);
    } else if (typeof value === "string") {
      parts.push(`"${k}":"${escapeJsonString(value)}"`);
    } else if (typeof value === "number" || typeof value === "boolean") {
      parts.push(`"${k}":${value}`);
    } else if (Array.isArray(value)) {
      parts.push(`"${k}":${canonicalValue(value, depth + 1)}`);
    } else if (typeof value === "object") {
      parts.push(`"${k}":${canonicalize(value as Record<string, unknown>, depth + 1)}`);
    }
  }
  return `{${parts.join(",")}}`;
}

// ONE VALUE, HASHED AND STORED (#229). canonicalize() writes an undefined field as
// "k":null, but the stored jsonb (JSON.stringify) DROPS it and NaN becomes null,
// so an append that reported success later failed verifyLedgerFull. Every append
// now normalizes actor/target/meta ONCE, exactly as JSON.stringify would (undefined
// object fields dropped, undefined array elements -> null), and refuses anything
// JSON.stringify would silently change (non-finite numbers, BigInt, functions,
// symbols, Dates and other non-plain objects). The normalized value is what is
// hashed AND what is stored, in every backend. A record that already round-trips
// is returned unchanged, so its hash is unchanged.
function normalizeForLedger(value: unknown, path: string, depth: number): unknown {
  if (depth > MAX_CANONICAL_DEPTH) throw new Error(`audit: refusing to append — ${path} nests beyond depth ${MAX_CANONICAL_DEPTH}`);
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`audit: refusing to append — ${path} is a non-finite number`);
    return value;
  }
  if (Array.isArray(value)) return Array.from(value, (v, i) => (v === undefined ? null : normalizeForLedger(v, `${path}[${i}]`, depth + 1)));
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`audit: refusing to append — ${path} is not a plain object (Date/Map/class instances do not survive a JSON round-trip)`);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = normalizeForLedger(v, `${path}.${k}`, depth + 1);
    }
    return out;
  }
  // undefined at the root, bigint, function, symbol
  throw new Error(`audit: refusing to append — ${path} is a ${typeof value}, which JSON would drop or reject`);
}

// Compute hash for a record (without the hash field)
function computeHash(recordWithoutHash: Omit<AuditRecord, "hash">, prevHash: string): string {
  const payload = canonicalize({ ...recordWithoutHash, prevHash });
  return createHash("sha256").update(payload).digest("hex");
}

// Append record to ledger. Storage is delegated to the active backend
// (in-memory by default; Postgres when DATABASE_URL is set). The record is
// built INSIDE the backend's critical section so `prevHash` reflects the true
// head at persist time and the hash chain cannot fork under concurrency.
export async function appendAuditRecord(
  eventType: AuditEventType,
  actor: Actor,
  options?: {
    target?: Target;
    meta?: Record<string, unknown>;
    requestId?: string;
    /** The tenant the event belongs to; hashed into the record when present. */
    tenantId?: string;
  }
): Promise<AuditRecord> {
  const now = new Date().toISOString();
  // Top-level scalars: the columns store TEXT/NULL, so only string|undefined round-trips.
  for (const [name, v] of [["tenantId", options?.tenantId], ["requestId", options?.requestId]] as const) {
    if (v !== undefined && typeof v !== "string") throw new Error(`audit: refusing to append — ${name} must be a string or undefined`);
  }
  // Normalize BEFORE redaction (redactValue would turn a Date into {} silently).
  const meta = options?.meta ? redactSecrets(normalizeForLedger(options.meta, "meta", 1) as Record<string, unknown>) : undefined;
  const actorN = normalizeForLedger(actor, "actor", 1) as Actor;
  const targetN = options?.target ? (normalizeForLedger(options.target, "target", 1) as Target) : undefined;

  return getAuditBackend().appendWithChain((prevHash) => {
    const recordWithoutHash: Omit<AuditRecord, "hash"> = {
      id: uuidv4(),
      ts: now,
      requestId: options?.requestId,
      // Hashed only when PRESENT: canonicalize() writes an absent key as null, so an
      // unconditional key would change every pre-column row's hash on verify.
      ...(options?.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
      actor: actorN,
      eventType,
      target: targetN,
      meta,
      prevHash,
    };
    const hash = computeHash(recordWithoutHash, prevHash);
    return { ...recordWithoutHash, hash };
  });
}

// Get audit records (insertion order), delegated to the active backend.
export async function getAuditRecords(limit = 1000, offset = 0): Promise<AuditRecord[]> {
  return getAuditBackend().getRecords(limit, offset);
}

/** A tenant's rows in ledger order — a READ view over the one verified chain, never a chain of its own. */
export async function getAuditRecordsForTenant(tenantId: string, limit = 500, offset = 0): Promise<AuditRecord[]> {
  const backend = getAuditBackend();
  if (!backend.getRecordsForTenant) throw new Error("audit: this backend has no tenant-scoped read");
  return backend.getRecordsForTenant(tenantId, limit, offset);
}

export interface LedgerVerification {
  ok: boolean;
  count: number;
  headHash: string;
  firstTs: string;
  lastTs: string;
  /**
   * True when the verifier stopped at its read cap WITHOUT reaching the end of
   * the ledger. A truncated `ok: true` means "the prefix I read is intact" and
   * nothing more — treat it as inconclusive, never as a clean chain. This field
   * exists because the capped verifier used to return a bare `ok: true` at the
   * cap, which is a false all-clear on any ledger past 10,000 records.
   */
  truncated: boolean;
  /** Number of read batches a paginating verification consumed (1 for the capped path). */
  batches: number;
  brokenAtIndex?: number;
  expectedHash?: string;
  actualHash?: string;
}

/**
 * Verify one contiguous segment of the chain. `startIndex` is the global index
 * of `records[0]`; `prevHash` is the hash the first record must link to ("" at
 * the true start of the ledger). Returns the failure (global index) or the new
 * head hash. Shared by the capped and the paginating verifiers so there is
 * exactly one implementation of "what intact means".
 *
 * EXPORTED so the offline export verifier (`scripts/src/ledger-export.ts`) runs
 * THIS implementation over records parsed back from an NDJSON export, rather
 * than growing a second, slightly different definition of "intact" that would
 * drift from this one. Anything a segment passes here, the live verifiers would
 * also pass — that equivalence is the whole point of exporting it.
 */
export function verifySegment(
  records: AuditRecord[],
  startIndex: number,
  prevHash: string,
): { broken?: { atIndex: number; expectedHash: string; actualHash: string }; headHash: string } {
  for (let i = 0; i < records.length; i++) {
    const record = records[i];

    if (record.prevHash !== prevHash) {
      return { broken: { atIndex: startIndex + i, expectedHash: prevHash, actualHash: record.prevHash }, headHash: prevHash };
    }

    const recordWithoutHash: Omit<AuditRecord, "hash"> = {
      id: record.id,
      ts: record.ts,
      requestId: record.requestId,
      actor: record.actor,
      eventType: record.eventType,
      target: record.target,
      meta: record.meta,
      ...(record.tenantId !== undefined ? { tenantId: record.tenantId } : {}),
      prevHash: record.prevHash,
    };
    const expectedHash = computeHash(recordWithoutHash, record.prevHash);
    if (record.hash !== expectedHash) {
      return { broken: { atIndex: startIndex + i, expectedHash, actualHash: record.hash }, headHash: prevHash };
    }

    prevHash = record.hash;
  }
  return { headHash: prevHash };
}

// Verify the integrity of the ledger — CAPPED at `limit` records.
//
// This is the quick check, and its cap is now HONEST: when the ledger may
// extend past `limit`, the result carries `truncated: true` and its `ok` means
// only "the prefix is intact". It used to return a bare `ok: true` at the cap —
// a false all-clear on any production ledger past 10,000 records, in the one
// component whose entire value is tamper-evidence. Operators and tools that
// need a whole-chain answer use `verifyLedgerFull`, which paginates to the end.
export async function verifyLedger(limit = 10000): Promise<LedgerVerification> {
  const records = await getAuditRecords(limit, 0);

  if (records.length === 0) {
    return { ok: true, count: 0, headHash: "", firstTs: "", lastTs: "", truncated: false, batches: 1 };
  }

  const base = {
    count: records.length,
    firstTs: records[0].ts,
    lastTs: records[records.length - 1].ts,
    // A full read (fewer records than the cap) provably reached the end. A read
    // that RETURNED exactly `limit` records may or may not have more behind it —
    // that is the truncated case, and guessing "no more" is how the false
    // all-clear happened.
    truncated: records.length >= limit,
    batches: 1,
  };

  const result = verifySegment(records, 0, "");
  if (result.broken) {
    return {
      ok: false,
      ...base,
      headHash: records[records.length - 1].hash,
      brokenAtIndex: result.broken.atIndex,
      expectedHash: result.broken.expectedHash,
      actualHash: result.broken.actualHash,
    };
  }
  return { ok: true, ...base, headHash: result.headHash };
}

// Verify the WHOLE chain, however long, in bounded memory.
//
// Pages through the backend in `batchSize` reads, carrying the linking hash
// across batch boundaries, so a ledger of any length is verified end to end
// without ever holding more than one batch in memory. This is the verifier the
// restore procedure and the `db:verify-ledger` CLI use. An INTACT result
// (`ok: true`) read every record to the end of the ledger. A BROKEN result
// (`ok: false`) stops at the first broken batch: its `count`/`headHash` run to
// the end of that batch, and the rows after it were not read. `truncated` is
// false either way — it reports a read cap, and this walk has none.
//
// Pages by keyset (`getRecordsAfter`) when the backend offers it, so the walk
// stays linear in ledger length; OFFSET otherwise. `signal` aborts the walk
// between batches (it rejects with the signal's reason) — never a partial
// all-clear.
export async function verifyLedgerFull(options?: { batchSize?: number; signal?: AbortSignal }): Promise<LedgerVerification> {
  const batchSize = Math.max(1, Math.floor(options?.batchSize ?? 1000));
  const backend = getAuditBackend();
  // Rows the ledger holds BEFORE the walk: appends during the walk only add, so a walk
  // that reads fewer rows than this missed some (never a false alarm from a live ledger).
  const expected = backend.countRecords ? await backend.countRecords() : 0;

  let offset = 0;
  let cursor = "";
  let prevHash = "";
  let count = 0;
  let batches = 0;
  let firstTs = "";
  let lastTs = "";

  for (;;) {
    options?.signal?.throwIfAborted();
    let records: AuditRecord[];
    if (backend.getRecordsAfter) {
      const page = await backend.getRecordsAfter(cursor, batchSize);
      records = page.records;
      cursor = page.cursor;
    } else {
      records = await backend.getRecords(batchSize, offset);
    }
    if (records.length === 0) break;
    batches += 1;

    if (count === 0) firstTs = records[0].ts;
    lastTs = records[records.length - 1].ts;

    const result = verifySegment(records, count, prevHash);
    if (result.broken) {
      return {
        ok: false,
        count: count + records.length,
        headHash: records[records.length - 1].hash,
        firstTs,
        lastTs,
        truncated: false,
        batches,
        brokenAtIndex: result.broken.atIndex,
        expectedHash: result.broken.expectedHash,
        actualHash: result.broken.actualHash,
      };
    }

    prevHash = result.headHash;
    count += records.length;
    offset += records.length;

    // A short batch is the backend saying "that was the end" — stop without
    // issuing a read that would return nothing.
    if (records.length < batchSize) break;
  }

  if (count < expected) {
    return {
      ok: false,
      count,
      headHash: prevHash,
      firstTs,
      lastTs,
      truncated: false,
      batches: Math.max(batches, 1),
      brokenAtIndex: count,
      expectedHash: "rows:" + expected,
      actualHash: "walked:" + count,
    };
  }

  return {
    ok: true,
    count,
    headHash: prevHash,
    firstTs,
    lastTs,
    truncated: false,
    batches: Math.max(batches, 1),
  };
}

