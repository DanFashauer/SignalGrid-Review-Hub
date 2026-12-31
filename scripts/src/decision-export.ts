// Read-only operator export. Run from scripts/ with node --import tsx:
//   ./src/decision-export.ts export --tenant ID --out FILE
//   ./src/decision-export.ts verify FILE       (no database required)
import { createHash } from "node:crypto";
import { closeSync, fsyncSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifySnapshot, type Decision, type EvidenceSnapshot } from "@workspace/signalgrid-core";

const FORMAT = "signalgrid-decisions-ndjson";
const OMITTED = ["audit ledger", "sessions", "decisions held only in memory"];
const VERIFICATION = "Checks file SHA-256, count, evidence digests, tenant, snapshot links and stored outcome consistency. " +
  "Does not authenticate the database or re-evaluate decisions. Evidence digests do not cover outcomes; " +
  "only the file SHA-256 protects outcomes after export. Record that SHA-256 separately outside this file and manifest.";
const WARNING = "Warning: the export holds person and device references and whatever the host app put in requestContext.";
const PAGE_SIZE = 100;
const READ_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;

export interface DecisionExportLine {
  // Preserve the columns as well as the whole JSONB records: the outcome column
  // and the snapshot's own id are NOT authenticated by the evidence digest.
  stored: {
    id: string; tenantId: string; createdAt: string; outcome: string;
    snapshotId: string; snapshotTenantId: string; snapshotDecisionId: string;
  };
  decision: Decision;
  snapshot: EvidenceSnapshot;
}
export interface DecisionExportManifest {
  format: typeof FORMAT;
  formatVersion: 1;
  tenantId: string;
  recordCount: number;
  firstTs: string;
  lastTs: string;
  fileSha256: string;
  omitted: string[];
  verification: string;
}
// A narrow connection interface lets the PG proof interleave a real second
// connection. This function owns BEGIN/COMMIT/ROLLBACK; never pass a pool.
export interface ExportConnection {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>;
}
class Refusal extends Error {}
function refuse(reason: string): never { throw new Refusal(reason); }
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

function validateLine(value: unknown, tenantId: string): asserts value is DecisionExportLine {
  if (!object(value) || !object(value.stored) || !object(value.decision) || !object(value.snapshot)) refuse("missing decision or snapshot");
  const { stored: s, decision: d, snapshot: e } = value;
  if (![s.id, s.createdAt, d.id, d.evidenceSnapshotId, e.id, e.decisionId].every(text)) refuse("missing decision or snapshot link");
  if (s.tenantId !== tenantId || d.tenantId !== tenantId || e.tenantId !== tenantId || s.snapshotTenantId !== tenantId) refuse("tenant mismatch");
  if (s.id !== d.id || d.evidenceSnapshotId !== e.id || s.snapshotId !== e.id || e.decisionId !== d.id || s.snapshotDecisionId !== d.id) refuse("decision/snapshot link mismatch");
  if (!["allow", "step_up", "restrict", "deny"].includes(d.outcome) || s.outcome !== d.outcome) refuse("stored outcome mismatch or unknown outcome");
  try {
    if (!verifySnapshot(e as EvidenceSnapshot)) refuse("snapshot digest mismatch");
  } catch { refuse("snapshot digest invalid"); }
}

/** Does not instantiate the durable store: its constructor can issue DDL. */
export async function exportDecisions(tenantId: string, out: string, databaseUrl = process.env.DATABASE_URL) {
  if (!text(tenantId)) refuse("tenant is required");
  if (!text(out)) refuse("output file is required");
  if (!text(databaseUrl)) refuse("DATABASE_URL is required");
  const { Client } = await import("pg");
  const client = new Client({ connectionString: databaseUrl });
  let connectionError: Error | undefined;
  // A disconnect between queries must reach the refusal/cleanup path, rather
  // than an unhandled EventEmitter error terminating the process mid-export.
  client.on("error", (err: Error) => { connectionError = err; });
  try {
    await client.connect();
    return await exportDecisionTransaction({ query: async (sql, params) => {
      if (connectionError) throw connectionError;
      return client.query(sql, params);
    } }, tenantId, out);
  } finally { await client.end(); }
}

export async function exportDecisionTransaction(client: ExportConnection, tenantId: string, out: string): Promise<DecisionExportManifest & { pages: number }> {
  if (!text(tenantId) || !text(out)) refuse("tenant and output file are required");
  const manifestPath = out + ".manifest.json";
  let dataFd: number | undefined;
  let manifestFd: number | undefined;
  let createdData = false;
  let createdManifest = false;
  let inTransaction = false;
  try {
    // Exclusive creation is the existence check. Track ownership so a refusal
    // never deletes somebody else's existing file or manifest.
    dataFd = openSync(out, "wx", 0o600); createdData = true;
    manifestFd = openSync(manifestPath, "wx", 0o600); createdManifest = true;
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    inTransaction = true;
    // Both count and page reads would otherwise agree on an RLS-hidden subset.
    await client.query("SET LOCAL row_security = off");
    await client.query("SET LOCAL search_path = pg_catalog, pg_temp");
    await client.query("SET LOCAL TimeZone = 'UTC'");
    await client.query("SET LOCAL DateStyle = 'ISO, YMD'");
    const counted = await client.query("SELECT count(*)::text AS n FROM ONLY public.decisions WHERE tenant_id = $1", [tenantId]);
    const countText = counted.rows[0]?.n;
    if (typeof countText !== "string" || !/^\d+$/.test(countText)) refuse("unknown decision count");
    const expected = Number(countText);
    if (!Number.isSafeInteger(expected)) refuse("decision count too large");
    if (expected === 0) refuse("tenant has no decisions");
    let count = 0;
    let pages = 0;
    let firstTs = "";
    let lastTs = "";
    let cursorTime: string | null = null;
    let cursorId: string | null = null;
    const hash = createHash("sha256");
    for (;;) {
      const result = await client.query(`SELECT d.id, d.tenant_id, d.created_at::text AS created_at, d.outcome, d.data AS decision,
          s.id AS snapshot_id, s.tenant_id AS snapshot_tenant_id, s.decision_id AS snapshot_decision_id, s.data AS snapshot
        FROM ONLY public.decisions AS d
        LEFT JOIN ONLY public.evidence_snapshots AS s
          ON s.id = d.data->>'evidenceSnapshotId' AND s.tenant_id = d.tenant_id
        WHERE d.tenant_id = $1 AND ($2::timestamptz IS NULL OR (d.created_at, d.id) > ($2::timestamptz, $3::text))
        ORDER BY d.created_at ASC, d.id ASC LIMIT $4`, [tenantId, cursorTime, cursorId, PAGE_SIZE]);
      if (result.rows.length === 0) break;
      pages += 1;
      for (const row of result.rows) {
        const line: DecisionExportLine = {
          stored: { id: row.id, tenantId: row.tenant_id, createdAt: row.created_at, outcome: row.outcome,
            snapshotId: row.snapshot_id, snapshotTenantId: row.snapshot_tenant_id, snapshotDecisionId: row.snapshot_decision_id },
          decision: row.decision, snapshot: row.snapshot,
        };
        validateLine(line, tenantId);
        if (++count > expected) refuse("decision count mismatch"); // also bounds a non-advancing cursor
        const bytes = Buffer.from(JSON.stringify(line) + "\n", "utf8");
        writeFileSync(dataFd, bytes);
        hash.update(bytes);
        if (count === 1) firstTs = row.created_at;
        lastTs = row.created_at;
      }
      const last = result.rows[result.rows.length - 1]!;
      // Keep PostgreSQL's text, including microseconds. A JS Date loses them.
      if (last.created_at === cursorTime && last.id === cursorId) refuse("page cursor did not advance");
      cursorTime = last.created_at;
      cursorId = last.id;
      if (result.rows.length < PAGE_SIZE) break;
    }
    if (count !== expected) refuse("decision count mismatch");
    const manifest: DecisionExportManifest = {
      format: FORMAT, formatVersion: 1, tenantId, recordCount: count, firstTs, lastTs,
      fileSha256: hash.digest("hex"), omitted: [...OMITTED], verification: VERIFICATION,
    };
    await client.query("COMMIT"); inTransaction = false;
    writeFileSync(manifestFd, JSON.stringify(manifest, null, 2) + "\n");
    fsyncSync(dataFd); fsyncSync(manifestFd);
    closeSync(dataFd); dataFd = undefined;
    closeSync(manifestFd); manifestFd = undefined;
    return { ...manifest, pages };
  } catch (err) {
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    // Close before unlinking (also works on hosts that forbid unlinking opens).
    try { if (dataFd !== undefined) closeSync(dataFd); }
    finally {
      try { if (manifestFd !== undefined) closeSync(manifestFd); }
      finally {
        if (createdData) rmSync(out, { force: true });
        if (createdManifest) rmSync(manifestPath, { force: true });
      }
    }
    throw err;
  }
}

/** Offline only. One descriptor, read once: the hash and the record checks see
 * the same bytes even if the path is replaced while verification is running.
 * Only one line is held at a time, so any file the exporter can write can be
 * verified; a whole export can be larger than the longest possible string. */
export async function verifyDecisionExport(file: string, readBytes = READ_BYTES): Promise<DecisionExportManifest> {
  const manifest: unknown = JSON.parse(readFileSync(file + ".manifest.json", "utf8"));
  if (!object(manifest) || manifest.format !== FORMAT || manifest.formatVersion !== 1 || !text(manifest.tenantId) ||
      !Number.isSafeInteger(manifest.recordCount) || manifest.recordCount < 1 || !text(manifest.firstTs) || !text(manifest.lastTs) ||
      typeof manifest.fileSha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.fileSha256) ||
      JSON.stringify(manifest.omitted) !== JSON.stringify(OMITTED) || manifest.verification !== VERIFICATION) refuse("unrecognized or invalid manifest");
  const tenantId: string = manifest.tenantId;
  const ids = new Set<string>();
  let lineCount = 0;
  let firstTs = "";
  let lastTs = "";
  // The first bad line. Reading goes on to the end, because a wrong file hash
  // or line count is the reason to report before anything inside a line.
  let bad: { error: unknown } | undefined;
  const checkLine = (raw: Buffer) => {
    lineCount += 1;
    if (bad || lineCount > manifest.recordCount) return;
    try {
      const line: unknown = JSON.parse(raw.toString("utf8"));
      validateLine(line, tenantId);
      if (ids.has(line.stored.id)) refuse("duplicate decision");
      ids.add(line.stored.id);
      if (ids.size === 1) firstTs = line.stored.createdAt;
      lastTs = line.stored.createdAt;
    } catch (error) { bad = { error }; }
  };
  const hash = createHash("sha256");
  let partial: Buffer[] = []; // the start of a line whose newline is not read yet
  const fd = openSync(file, "r");
  try {
    for (;;) {
      // A new buffer each time: `partial` keeps views of the earlier ones.
      const buffer = Buffer.allocUnsafe(readBytes);
      const size = readSync(fd, buffer, 0, readBytes, null);
      if (size === 0) break;
      const chunk = buffer.subarray(0, size);
      hash.update(chunk);
      let start = 0;
      // The newline byte never occurs inside a multi-byte UTF-8 character.
      for (let end = chunk.indexOf(NEWLINE); end !== -1; end = chunk.indexOf(NEWLINE, start)) {
        partial.push(chunk.subarray(start, end));
        checkLine(partial.length === 1 ? partial[0]! : Buffer.concat(partial));
        partial = [];
        start = end + 1;
      }
      if (start < size) partial.push(chunk.subarray(start));
    }
  } finally { closeSync(fd); }
  if (hash.digest("hex") !== manifest.fileSha256) refuse("file SHA-256 mismatch");
  if (lineCount === 0 || partial.length > 0) refuse("incomplete JSON line");
  if (lineCount !== manifest.recordCount) refuse("decision count mismatch");
  if (bad) throw bad.error;
  if (firstTs !== manifest.firstTs || lastTs !== manifest.lastTs) refuse("manifest time mismatch");
  return manifest as DecisionExportManifest;
}

async function main(argv: string[]) {
  if (argv[0] === "verify" && argv.length === 2) {
    const result = await verifyDecisionExport(argv[1]!);
    console.log(`Decision export verified; records: ${result.recordCount}`);
    console.log(VERIFICATION);
    return;
  }
  if (argv[0] !== "export" || argv.length !== 5) refuse("usage: export --tenant ID --out FILE | verify FILE");
  const options = new Map<string, string>();
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i]!;
    const value = argv[i + 1]!;
    if (!["--tenant", "--out"].includes(flag) || options.has(flag) || !text(value) || value.startsWith("--")) refuse("invalid export arguments");
    options.set(flag, value);
  }
  if (!options.has("--tenant") || !options.has("--out")) refuse("tenant and output file are required");
  console.warn(WARNING);
  const result = await exportDecisions(options.get("--tenant")!, options.get("--out")!);
  console.log(`Decision export; records: ${result.recordCount}; pages: ${result.pages}`);
  console.log(`SHA-256: ${result.fileSha256}`);
  console.log(VERIFICATION);
}

// Importing this module in a proof never starts a command or opens a database.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    // Database/fs messages can contain identities, paths, or connection values.
    console.error(err instanceof Refusal ? err.message : "Decision export refused: database or file operation failed.");
    process.exitCode = 1;
  });
}
