// Proof: tamper-evident audit ledger (@workspace/audit).
//
// The audit ledger is the record that a decision was made and why. Two
// invariants matter and had no automated coverage:
//   1. SECRET REDACTION at any depth — a token/authorization/secret value must
//      never reach the (exported, readable) ledger, whether it sits at the top
//      level, inside a nested object, or inside an ARRAY of objects (the shape
//      the sweep flagged as un-redacted).
//   2. HASH-CHAIN INTEGRITY — verifyLedger accepts a genuine chain and DETECTS a
//      single mutated record (tampering) at the right index. A ledger that can be
//      edited without detection is not tamper-evident.
//
// Run: pnpm --filter @workspace/scripts run proof:audit-ledger

import {
  appendAuditRecord,
  getAuditRecords,
  getAuditRecordsForTenant,
  verifyLedger,
  verifyLedgerFull,
  setAuditBackend,
  InMemoryAuditBackend,
  verifySegment,
} from "@workspace/audit";
import { exportLedger, verifyExportContent, verifyExportLines } from "./ledger-export";

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => { ok ? (passed += 1) : failures.push(name); };

const SECRET = "s3cr3t-should-never-appear";

async function main() {
  // ── 1. Redaction at every depth ────────────────────────────────────────────
  // Top-level secret key, a nested object, and — the flagged case — an array of
  // objects each carrying a secret-named field.
  await appendAuditRecord("admin.access", { type: "admin", id: "admin-1" }, {
    meta: {
      action: "rotate",
      token: SECRET,                                  // top-level secret key
      context: { authorization: SECRET, note: "ok" }, // nested object
      headers: [                                       // array of objects
        { name: "content-type", value: "application/json" },
        { authorization: SECRET },
        { nested: [{ api_key: SECRET }] },             // array within array within object
      ],
    },
  });
  await appendAuditRecord("session.start", { type: "user", id: "user-1" }, {
    meta: { reason: "login", password: SECRET },
  });

  const records = await getAuditRecords();
  const serialized = JSON.stringify(records);
  check("ledger accumulated the appended records", records.length === 2);
  check("no secret value survives redaction at any depth (top/nested/array)",
    !serialized.includes(SECRET));
  check("redaction preserves non-secret siblings",
    serialized.includes("application/json") && serialized.includes('"note":"ok"'));
  check("secret-named keys are replaced with the [REDACTED] marker",
    serialized.includes("[REDACTED]"));

  // ── 2. Genuine chain verifies ──────────────────────────────────────────────
  const clean = await verifyLedger();
  check("a genuine, unmodified ledger verifies ok", clean.ok === true && clean.count === 2);
  check("verifyLedger reports the head hash of a clean chain", clean.headHash.length === 64);

  // ── 3. Tampering is detected ───────────────────────────────────────────────
  // getAuditRecords returns the live record objects; mutating one in place is
  // exactly the tamper a hash chain must catch. Change the meta WITHOUT updating
  // the stored hash — verifyLedger recomputes and must flag the divergence.
  const live = await getAuditRecords();
  (live[0].meta as Record<string, unknown>).action = "tampered";

  const broken = await verifyLedger();
  check("verifyLedger DETECTS a mutated record (not ok)", broken.ok === false);
  check("tamper is localized to the mutated record's index", broken.brokenAtIndex === 0);
  check("verifyLedger surfaces the expected vs actual hash on a break",
    typeof broken.expectedHash === "string" && typeof broken.actualHash === "string" &&
    broken.expectedHash !== broken.actualHash);

  // ── 4. Mid-chain tamper is localized to a NON-ZERO index ────────────────────
  // The index-0 tests above only exercise a break at the head. A chain is a
  // chain because a break in the MIDDLE is caught AT the middle. Stage a clean
  // 3-record chain on a fresh backend, then REORDER the two middle records
  // (record[1] <-> record[2]) — a reorder that leaves each record's own hash
  // intact but breaks the prevHash linkage — and assert the break is reported
  // at the correct non-zero index, not at 0.
  setAuditBackend(new InMemoryAuditBackend());
  await appendAuditRecord("session.start", { type: "user", id: "chain-0" }, { meta: { step: 0 } });
  await appendAuditRecord("session.poll", { type: "user", id: "chain-1" }, { meta: { step: 1 } });
  await appendAuditRecord("session.end", { type: "user", id: "chain-2" }, { meta: { step: 2 } });

  const chain = await getAuditRecords();
  const chainClean = await verifyLedger();
  check("a genuine 3-record chain verifies ok", chainClean.ok === true && chainClean.count === 3);

  // Serve the same records with the two MIDDLE ones reordered. Each record's own
  // hash is unchanged, so the break can only be the prevHash-linkage divergence
  // at the first out-of-order record — index 1, not index 0.
  const reordered = [chain[0], chain[2], chain[1]];
  setAuditBackend({
    appendWithChain: async () => { throw new Error("frozen ledger"); },
    getRecords: async (limit: number, offset: number) => reordered.slice(offset, offset + limit),
  });

  const midBroken = await verifyLedger();
  check("verifyLedger DETECTS a reordered middle record (not ok)", midBroken.ok === false);
  check("mid-chain tamper is localized to the middle (non-zero) index",
    midBroken.brokenAtIndex === 1);
  check("the reordered record's prevHash diverges from the true predecessor's hash",
    midBroken.expectedHash === chain[0].hash && midBroken.actualHash === chain[2].prevHash &&
    midBroken.expectedHash !== midBroken.actualHash);

  // ── 5. The paginating verifier reads the WHOLE chain, not a prefix ─────────
  // verifyLedger(limit) used to return a bare `ok: true` after reading `limit`
  // records of an arbitrarily long chain — a false all-clear in the one
  // component whose entire value is tamper-evidence. Two things are pinned
  // here: the capped verifier is now HONEST about its cap (`truncated`), and
  // verifyLedgerFull pages to the true end in bounded batches.
  setAuditBackend(new InMemoryAuditBackend());
  for (let i = 0; i < 25; i++) {
    await appendAuditRecord("session.poll", { type: "user", id: `page-${i}` }, { meta: { step: i } });
  }

  const fullClean = await verifyLedgerFull({ batchSize: 10 });
  check("verifyLedgerFull verifies a 25-record chain across 3 batches of 10",
    fullClean.ok === true && fullClean.count === 25 && fullClean.batches === 3);
  check("a full verification is never truncated, by construction", fullClean.truncated === false);

  const capped = await verifyLedger(10);
  check("verifyLedger with a cap below the ledger length says truncated — a prefix pass is not a chain pass",
    capped.ok === true && capped.truncated === true && capped.count === 10);
  const underCap = await verifyLedger();
  check("verifyLedger under its cap says truncated:false — it provably reached the end",
    underCap.ok === true && underCap.truncated === false && underCap.count === 25);
  const exactCap = await verifyLedger(25);
  check("a read returning EXACTLY its cap is truncated — the verifier cannot know nothing follows",
    exactCap.truncated === true);

  // ── 6. Corruption planted BEYOND the first batch is caught, globally indexed ─
  // This is the exact blindness the old cap created: a clean first batch and a
  // tampered seventeenth record. The capped verifier at limit=10 still passes
  // its prefix — which is precisely why `truncated` has to be loud — and the
  // paginating verifier must localize the break at the GLOBAL index.
  const pages = await getAuditRecords(1000, 0);
  (pages[17].meta as Record<string, unknown>).step = 999;

  const beyond = await verifyLedgerFull({ batchSize: 10 });
  check("verifyLedgerFull DETECTS corruption planted beyond the first batch", beyond.ok === false);
  check("…localized to the correct GLOBAL index (17), not a batch-local one", beyond.brokenAtIndex === 17);
  const blindPrefix = await verifyLedger(10);
  check("the capped verifier still passes its clean prefix over the same tampered ledger — truncated:true is what stops that reading as green",
    blindPrefix.ok === true && blindPrefix.truncated === true);
  (pages[17].meta as Record<string, unknown>).step = 17; // restore

  // ── 7. A break exactly AT a batch boundary — the linking hash must survive
  // the page turn. Record 20 is the FIRST record of batch 3 (batchSize=10);
  // tampering its prevHash can only be caught if the verifier carried the
  // previous batch's head hash across the boundary.
  const trueLink = pages[20].prevHash;
  pages[20].prevHash = "0".repeat(64);
  const boundary = await verifyLedgerFull({ batchSize: 10 });
  check("verifyLedgerFull DETECTS a linkage break at the first record of a batch", boundary.ok === false && boundary.brokenAtIndex === 20);
  check("…because the linking hash was carried across the batch boundary",
    boundary.expectedHash === pages[19].hash && boundary.actualHash === "0".repeat(64));
  pages[20].prevHash = trueLink; // restore

  const oneBatch = await verifyLedgerFull({ batchSize: 1000 });
  check("a batch size larger than the chain degenerates to one clean batch", oneBatch.ok === true && oneBatch.batches === 1 && oneBatch.count === 25);

  // ── 8. Export round-trip: the chain leaves custody and still proves itself ──
  // These drive the REAL export/verify core (`./ledger-export`) — the same code
  // `db:export-ledger` and `verify:ledger-export` run — over the same 25-record
  // in-memory chain, so what is proven here is what an operator gets. Not a
  // re-implementation: the round trip below is the product path.
  const lines: string[] = [];
  const exported = await exportLedger((line) => lines.push(line), { batchSize: 10 });
  check("export of a clean 25-record chain succeeds, verified as it streams",
    exported.ok === true && exported.manifest.recordCount === 25 && exported.batches === 3);
  const manifest = exported.ok ? exported.manifest : (undefined as never);
  check("the export manifest's head hash IS the live chain's head",
    exported.ok === true && manifest.headHash === pages[24].hash);

  // The round trip: bytes → verdict, digest checked first, no database consulted.
  const content = lines.map((l) => l + "\n").join("");
  const roundTrip = verifyExportContent(content, manifest);
  check("the exported file verifies offline — digest, chain, count and head all hold",
    roundTrip.verdict === "verified" && roundTrip.recordCount === 25 && roundTrip.headHash === manifest.headHash);

  // A single flipped byte dies twice, at two independent layers. First the file
  // digest (the CLI's first check) — and then, even if an attacker regenerates
  // no digest, the chain itself, localized to the exact record.
  const flipped = lines.slice();
  flipped[17] = flipped[17].replace('"step":17', '"step":18');
  check("the flip actually changed line 17 — this probe is live, not vacuous", flipped[17] !== lines[17]);
  const flippedContent = flipped.map((l) => l + "\n").join("");
  const digestCaught = verifyExportContent(flippedContent, manifest);
  check("a one-byte flip is caught by the file digest before any chain math runs",
    digestCaught.verdict === "broken" && digestCaught.reason.startsWith("file digest mismatch"));
  const chainCaught = verifyExportLines(flipped, manifest, { batchSize: 10 });
  check("…and by the hash chain itself, localized to record 17, if the digest were bypassed",
    chainCaught.verdict === "broken" && chainCaught.brokenAtIndex === 17);

  // TRUNCATION is the attack a hash chain alone cannot see: a shorter chain is
  // still a valid chain. Only the manifest knows how long this one must be.
  const truncated = verifyExportLines(lines.slice(0, 22), manifest, { batchSize: 10 });
  check("a truncated export is refused by the manifest count — a valid shorter chain is still tampering",
    truncated.verdict === "broken" && truncated.reason.includes("count mismatch"));

  // DELETION mid-file breaks linkage at exactly the seam it created.
  const holed = lines.slice(0, 10).concat(lines.slice(11));
  const holeCaught = verifyExportLines(holed, manifest, { batchSize: 10 });
  check("deleting one mid-file record breaks the chain at the deletion index",
    holeCaught.verdict === "broken" && holeCaught.brokenAtIndex === 10);

  // A manifest whose head was rewritten to bless different content is caught.
  const reheaded = { ...manifest, headHash: "f".repeat(64) };
  const headCaught = verifyExportLines(lines, reheaded, { batchSize: 10 });
  check("a manifest head-hash rewrite is caught against the recomputed chain head",
    headCaught.verdict === "broken" && headCaught.reason.includes("head hash mismatch"));

  check("an empty export is REFUSED, never verified — nothing verifying clean is not verified history",
    verifyExportLines([], manifest).verdict === "refused");

  // The exporter REFUSES a broken chain rather than laundering it into an
  // archival-looking file. Same tamper as section 6, same index expected back.
  (pages[17].meta as Record<string, unknown>).step = -17;
  const refusedExport = await exportLedger(() => {}, { batchSize: 10 });
  check("export of a tampered chain is refused with the break's exact index",
    refusedExport.ok === false && refusedExport.reason === "chain-broken" && refusedExport.brokenAtIndex === 17);
  (pages[17].meta as Record<string, unknown>).step = 17; // restore

  // And exporting the VOID is a refusal, not an empty file that verifies.
  setAuditBackend(new InMemoryAuditBackend());
  const emptyExport = await exportLedger(() => {}, { batchSize: 10 });
  check("export of an empty ledger is refused — nothing to export is not an export",
    emptyExport.ok === false && emptyExport.reason === "empty-ledger");

  // ── 9. The JSONB round-trip: key order is storage's whim, not evidence ─────
  // Postgres re-orders JSONB object keys, including objects INSIDE arrays. The
  // canonicalizer used to sort keys everywhere EXCEPT inside arrays, so the
  // first record with array-of-object meta (the exact shape the redaction
  // section above exercises) would verify at append and read back BROKEN — a
  // false tamper alarm in the tamper-evidence component. These pin the fix:
  // the same records, served with every object's keys reordered the way a
  // database might, must still verify as the SAME chain.
  setAuditBackend(new InMemoryAuditBackend());
  await appendAuditRecord("admin.access", { type: "admin", id: "jsonb-1" }, {
    meta: {
      action: "sync",
      headers: [{ zebra: 1, alpha: 2 }, { name: "content-type", value: "application/json" }],
      nested: [{ outer: [{ delta: 4, bravo: 3 }] }],
    },
  });
  await appendAuditRecord("session.start", { type: "user", id: "jsonb-2" }, { meta: { step: 1 } });
  const jsonbClean = await verifyLedger();
  check("a chain carrying array-of-object meta verifies at append time", jsonbClean.ok === true && jsonbClean.count === 2);

  // Simulate the JSONB read path: deep-copy every record and REVERSE the key
  // order of every object at every depth (top level, in arrays, in nested
  // arrays). Real JSONB uses its own order; any consistent reordering proves
  // the same property — the hash must not depend on it.
  const reorderKeys = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(reorderKeys);
    if (v !== null && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).reverse()) out[k] = reorderKeys((v as Record<string, unknown>)[k]);
      return out;
    }
    return v;
  };
  const originals = await getAuditRecords();
  const reorderedRecords = originals.map((r) => reorderKeys(JSON.parse(JSON.stringify(r)))) as typeof originals;
  setAuditBackend({
    appendWithChain: async () => { throw new Error("frozen ledger"); },
    getRecords: async (limit: number, offset: number) => reorderedRecords.slice(offset, offset + limit),
  });
  const jsonbRoundTrip = await verifyLedger();
  check("the SAME chain verifies after a storage-style key reorder at every depth — key order is not evidence",
    jsonbRoundTrip.ok === true && jsonbRoundTrip.count === 2 && jsonbRoundTrip.headHash === jsonbClean.headHash);

  // Non-vacuity: the reorder actually changed serialization order somewhere —
  // otherwise the assertion above proves nothing about order-independence.
  check("…and the reorder was real, not a no-op (raw JSON differs, hashes agree)",
    JSON.stringify(reorderedRecords[0]) !== JSON.stringify(originals[0]));

  // ── Tenant scope: a READ view over the one global chain (DR-025) ───────────
  // The tenant is part of the hashed body, so a record cannot be moved between
  // tenants without breaking the chain; a tenant slice is ledger-ordered and
  // paged, and a record with no tenant belongs to no tenant's view.
  setAuditBackend(new InMemoryAuditBackend());
  await appendAuditRecord("decision.evaluated", { type: "user", id: "nurse-1" }, { tenantId: "t-a", meta: { n: 1 } });
  await appendAuditRecord("decision.evaluated", { type: "user", id: "nurse-2" }, { tenantId: "t-b", meta: { n: 2 } });
  await appendAuditRecord("decision.evaluated", { type: "user", id: "nurse-1" }, { tenantId: "t-a", meta: { n: 3 } });
  await appendAuditRecord("session.start", { type: "system", id: "boot" }, { meta: { n: 4 } });
  await appendAuditRecord("decision.evaluated", { type: "user", id: "nurse-3" }, { tenantId: "t-a", meta: { n: 5 } });

  const tenantA = await getAuditRecordsForTenant("t-a");
  check("a tenant view holds exactly that tenant's records", tenantA.length === 3 && tenantA.every((r) => r.tenantId === "t-a"));
  check("…in ledger order", tenantA.map((r) => (r.meta as { n: number }).n).join(",") === "1,3,5");
  const paged = await getAuditRecordsForTenant("t-a", 2, 1);
  check("…and pages (limit 2, offset 1 → the 2nd and 3rd)", paged.map((r) => (r.meta as { n: number }).n).join(",") === "3,5");
  check("an unknown tenant sees nothing, not everything", (await getAuditRecordsForTenant("t-none")).length === 0);
  const all = await getAuditRecords();
  const untenanted = all.find((r) => r.tenantId === undefined);
  check("a record with no tenant is in the global ledger but in no tenant's view",
    untenanted !== undefined && !(await getAuditRecordsForTenant("t-b")).some((r) => r.id === untenanted.id));
  const whole = await verifyLedger();
  check("the ONE global chain verifies whole across tenants (count 5)", whole.ok === true && whole.count === 5);
  (all[1] as { tenantId?: string }).tenantId = "t-a"; // move t-b's record into t-a without re-hashing
  const moved = await verifyLedger();
  check("moving a record between tenants is DETECTED at that record (tenant is hashed)", moved.ok === false && moved.brokenAtIndex === 1);

  // ── #229: the record that is HASHED is the record that is STORED ───────────
  // An undefined field used to hash as "k":null while JSON.stringify (the stored
  // jsonb) dropped it, so a successful append broke verifyLedgerFull later.
  setAuditBackend(new InMemoryAuditBackend());
  await appendAuditRecord("decision.evaluated", { type: "user", id: undefined as unknown as string },
    { meta: { reason: undefined, kept: "x", nested: { gone: undefined, list: [undefined, 1] } } });
  const undef = await verifyLedgerFull();
  check("#229: append with meta {reason: undefined} and actor.id undefined verifies ok (verifyLedgerFull)",
    undef.ok === true && undef.count === 1);
  const stored = (await getAuditRecords())[0];
  check("#229: the stored record equals its own JSON round-trip (what Postgres jsonb returns)",
    JSON.stringify(JSON.parse(JSON.stringify(stored))) === JSON.stringify(stored) &&
    !("reason" in (stored.meta as object)) && JSON.stringify(stored.meta).includes('"list":[null,1]'));
  const refused = async (meta: Record<string, unknown>) =>
    appendAuditRecord("decision.evaluated", { type: "system" }, { meta }).then(() => false, () => true);
  check("#229: NaN is refused (fail closed)", await refused({ n: NaN }));
  check("#229: Infinity is refused", await refused({ n: Infinity }));
  check("#229: BigInt, function, symbol, Date are refused",
    (await refused({ n: 1n })) && (await refused({ f: () => 1 })) && (await refused({ s: Symbol("x") })) && (await refused({ d: new Date() })));
  check("#229: a refused append left the ledger untouched and still intact",
    (await getAuditRecords()).length === 1 && (await verifyLedgerFull()).ok === true);

  // Digests of two fixed records, computed on the PRE-#229 code: the fix must not
  // move the hash of any record that already round-trips (existing ledgers verify).
  const fixed = { id: "00000000-0000-4000-8000-000000000229", ts: "2026-12-09T00:00:00.000Z", requestId: "req-1", tenantId: "t-1",
    actor: { type: "user", id: "u-1" }, eventType: "decision.evaluated", target: { type: "door", id: "d-1" },
    meta: { b: 1, a: [1, "x", null, { z: true, y: 2.5 }], 'q"k': "v\\" }, prevHash: "" } as never as import("@workspace/audit").AuditRecord;
  const digest = (r: object) => (verifySegment([{ ...r, hash: "x" } as never], 0, "").broken?.expectedHash);
  check("#229: hash of a fixed round-tripping record is byte-identical to the pre-fix digest",
    digest(fixed) === "edb59a9da2b366e17501117215308dec48ddb3137922b3d03568ce5f87f24c16");
  check("#229: …and so is a fixed record with every optional top-level field absent (still hashed as null)",
    digest({ ...fixed, requestId: undefined, target: undefined, meta: undefined, tenantId: undefined }) === "65c6685ef073823bbc4b1e0f2321826f02124880fd8c10a26b731afe127ce31a");

  // #229 review: sparse arrays and non-string top-level scalars.
  setAuditBackend(new InMemoryAuditBackend());
  // eslint-disable-next-line no-sparse-arrays
  const sparse = await appendAuditRecord("decision.evaluated", { type: "system" }, { meta: { a: [, 1], b: new Array(2) } }).then(() => true, () => false);
  const sparseStored = (await getAuditRecords())[0];
  check("#229: sparse arrays ([,1], new Array(2)) append ok, store as nulls, and still verify after a JSON round-trip",
    sparse && JSON.stringify(sparseStored.meta) === '{"a":[null,1],"b":[null,null]}' && (await verifyLedgerFull()).ok === true &&
    verifySegment(JSON.parse(JSON.stringify(await getAuditRecords())), 0, "").broken === undefined);
  const badScalar = (o: object) => appendAuditRecord("decision.evaluated", { type: "system" }, o as never).then(() => false, () => true);
  check("#229: tenantId null / requestId 5 are refused (columns store TEXT/NULL)",
    (await badScalar({ tenantId: null })) && (await badScalar({ requestId: 5 })));

  // ── #2098: only the exact workflowKey field is public routing metadata ────
  setAuditBackend(new InMemoryAuditBackend());
  const secretKeyNames = ["apiKey", "key", "signingKey", "workflowKeySecret", "workflow_key", "WORKFLOWKEY", "WorkflowKey"];
  const workflowNode = () => ({
    workflowKey: "clinical-session",
    ...Object.fromEntries(secretKeyNames.map((name) => [name, SECRET])),
    secret: { workflowKey: SECRET },
  });
  await appendAuditRecord("session.start", { type: "user", id: "workflow-user" }, {
    meta: {
      ...workflowNode(),
      context: workflowNode(),
      entries: [workflowNode(), { nested: [workflowNode()] }],
    },
  });
  const workflowRecords = await getAuditRecords();
  const workflowMeta = workflowRecords[0]?.meta as Record<string, unknown> | undefined;
  const workflowContext = workflowMeta?.context as Record<string, unknown> | undefined;
  const workflowEntries = workflowMeta?.entries as Record<string, unknown>[] | undefined;
  const workflowNestedEntries = workflowEntries?.[1]?.nested as Record<string, unknown>[] | undefined;
  const workflowNodes = [workflowMeta, workflowContext, workflowEntries?.[0], workflowNestedEntries?.[0]];
  check("workflowKey: the fresh backend holds the one appended fixture", workflowRecords.length === 1);
  check("workflowKey: the exact case-sensitive field stays readable at the top level",
    workflowMeta?.workflowKey === "clinical-session");
  check("workflowKey: the exact field stays readable in nested objects and arrays",
    workflowNodes.slice(1).every((node) => node?.workflowKey === "clinical-session"));
  for (const name of secretKeyNames) {
    check(`workflowKey: ${name} stays redacted at every depth`,
      workflowNodes.every((node) => node?.[name] === "[REDACTED]"));
  }
  check("workflowKey: a secret-named object still hides a nested workflowKey",
    workflowNodes.every((node) => node?.secret === "[REDACTED]"));
  check("workflowKey: no secret fixture value reaches the readable ledger",
    !JSON.stringify(workflowRecords).includes(SECRET));

  const total = passed + failures.length;
  console.log(`Audit-ledger proof: ${passed}/${total} assertions passed`);
  if (failures.length) {
    console.error("Failed assertions:");
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("Audit ledger verified — depth-recursive secret redaction + tamper-evident hash chain.");
}

main().catch((err) => { console.error(err); process.exit(1); });
