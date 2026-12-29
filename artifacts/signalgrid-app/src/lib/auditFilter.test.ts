// cd artifacts/signalgrid-app && node --test src/lib/auditFilter.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditEventTypes, filterAuditEvents } from "./auditFilter.ts";
import { renderPage } from "./render-page.ts";

const event = (seq: number, type: string) => ({
  id: `evt_${seq}`,
  tenantId: "tenant_1",
  seq,
  type,
  actor: "actor",
  subject: "subject",
  summary: `summary ${seq}`,
  references: [],
  recordedAt: "2026-01-01T00:00:00.000Z",
  prevDigest: "0".repeat(64),
  digest: "1".repeat(64),
});
const EVENTS = Object.freeze([
  event(1, "session.start"),
  event(2, "decision.evaluated"),
  event(3, "session.start"),
  event(4, "policy.published"),
]);
const seqs = (events: { seq: number }[]) => events.map((e) => e.seq);

test("every type is listed once, sorted by name", () => {
  assert.deepEqual(auditEventTypes(EVENTS), ["decision.evaluated", "policy.published", "session.start"]);
});

test("a blank type is not offered: the select component throws on an empty value", () => {
  assert.deepEqual(auditEventTypes([{ type: "" }, { type: "session.end" }]), ["session.end"]);
});

test("\"all\" keeps every event in its order", () => {
  assert.deepEqual(seqs(filterAuditEvents(EVENTS, "all")), [1, 2, 3, 4]);
});

test("one type keeps only the events of exactly that type, in their order", () => {
  assert.deepEqual(seqs(filterAuditEvents(EVENTS, "session.start")), [1, 3]);
  assert.deepEqual(filterAuditEvents(EVENTS, "session"), []);
});

test("a type that does not occur gives an empty list", () => {
  assert.deepEqual(filterAuditEvents(EVENTS, "session.end"), []);
});

test("a missing list gives an empty list", () => {
  assert.deepEqual(auditEventTypes(undefined), []);
  assert.deepEqual(filterAuditEvents(undefined, "all"), []);
  assert.deepEqual(filterAuditEvents(undefined, "session.start"), []);
});

test("the given list is unchanged", () => {
  const given = [...EVENTS];
  auditEventTypes(given);
  const all = filterAuditEvents(given, "all");
  filterAuditEvents(given, "session.start");
  assert.deepEqual(given, [...EVENTS]);
  assert.notEqual(all, given, "a caller that sorts the result must not sort the ledger");
});

// The page is drawn without clicks, so this covers its first view only.
test("the Audit page shows a labelled choice, and every event until a type is chosen", async () => {
  const chain = {
    valid: true, partial: false, unverified: null, brokenAtSeq: null, brokenAtLedgerIndex: null, scope: "tenant", length: 4,
  };
  const html = await renderPage("Audit.tsx", (client) => void client.setQueryData(["v1-audit"], { events: [...EVENTS], chain }));
  const label = html.match(/<label[^>]*for="([^"]+)"[^>]*>Event type<\/label>/);
  assert.ok(label, "the choice has a visible label");
  assert.match(html, new RegExp(`<button[^>]*id="${label[1]}"`));
  assert.deepEqual([...html.matchAll(/>summary (\d)</g)].map((m) => m[1]), ["4", "3", "2", "1"]);
  assert.doesNotMatch(html, /No events of this type/);
});
