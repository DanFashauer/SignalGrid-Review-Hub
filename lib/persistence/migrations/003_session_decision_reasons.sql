-- NON-AUTHORITATIVE. This file is NOT executed by anything: the schema
-- authority is lib/persistence/src/migrations.ts (run via `pnpm run
-- db:migrate`), where this change is migration v4
-- (session-decision-reasons-2026-12-07). Kept as a readable reference only.
-- #156 (child of #47): a session records WHY its gating decision answered as
-- it did. Both columns are nullable with no default, so a row written before
-- this change reads back with the fields absent, never as "" or [].
-- The signalgrid_runtime grants on sessions are table-level (SELECT, INSERT,
-- UPDATE), so they cover these columns without a change to the role split.

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS reason_codes JSONB;          -- the decision's reasonCodes, a JSON list of strings
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS evidence_snapshot_id TEXT;   -- the decision's evidenceSnapshotId
