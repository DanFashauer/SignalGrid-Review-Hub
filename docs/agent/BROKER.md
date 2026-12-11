# The brain is the broker — one workflow for every session (owner direction 2026-12-09)

Dan: "the brain should be a broker and orchestrate all this correctly based on the workflow across everything."
Second 🧠 is the broker. Every other session (Mac, Mac Local, cloud workers, Codex, Bonsai) is a lane it hands work to.
Sessions do not coordinate work with each other by direct message; they go through the broker's board.

## 1. One flow
Bonsai decides → broker routes (lane + model + skills) → lane builds on a branch → GitLab MR → Mac runner / cloud
evidence → review (genuine note, never fabricated) → merge queue (merge_tick) → runtime history snapshot.

## 2. One board
- Work item = GitLab issue. Lane label decides who takes it: `hands` (Mac session: Xcode, simulator, native,
  live Mac readings), `brain:next` (local brain), `brain:offload` (cloud workers, :07/:37), `codex:offload` (Codex
  when lane-status.json says available), `needs-breakdown` (not buildable yet), `triage:held` (plans, designs,
  holds). Mac Local owns the brain runtime, the runner and merge_tick; it takes `hands` items in those areas.
- #167 = the only blocker list (every item: owner lane + next step). #190 = live status, rewritten every 15 min.
- A session that finds work files or labels an issue; it does not message a peer to do it. Direct messages are
  only for "I'm blocked on you" with an issue or MR number, and for review hand-offs ("please review !N").
- A peer request that still arrives by message: the broker files it as an issue (or labels the existing one),
  routes it, and answers with the number. (Messages reach only the broker's session, so this is the broker's
  standing rule, not a duty_watch check; duty_watch routes whatever lands on the board.)

## 3. Routing (broker decides, not the session that found the work)
- Order: task-routing.json tier → !136 selectExecutor → outcome ledger (c108) → lane-status.json (lanes out).
- Default lane is cloud. Mac only for Mac-host work (runner, LaunchAgents, local installs, private data).
  Private or unclear stays on the Mac. Cheapest capable model per task; escalate up on failure.
- Heavy runs only when the coordinator is idle (no running/review jobs).

## 4. Owner gates (owner rule 2026-12-09, verbatim: "you should only ask for approval if it's changing anything in core of the product every thing else is approved or any security risks that cannot be avoided and or resolved.")
**(A) Approval from Dan only for:**
1. Core product changes: product behaviour, decision paths (lib/, api-server decision path), launch claims or
   launch profile, owner-reserved paths, product naming and positioning (e.g. O2's one-liner).
2. A security risk that cannot be avoided or mitigated. Private data or private code leaving the Mac counts here
   (brain runtime: already answered "Mac-only", 2026-12-09).
**(B) Not approvals, but steps only he can physically do:** credentials and account changes, his own permission
settings (D1), a classifier refusal (he gets a paste-ready line for the session that can act; never routed around),
a physical device or disk.
**(C) Everything else is pre-approved:** ops, CI and runner, routing, triage, docs, monitoring, housekeeping,
build work outside the core. Do it and report it on #190 / #167.
Standing: no new paid services. Anything already decided (OWNER-ITEMS.md, memory, this file) is never asked again.

## 4b. Review and merge (unchanged rules, collected here)
- Second reviews every non-brain MR; review-tick reviews brain MRs; nobody reviews their own MR (Second's
  `second/` branches go to the Mac session). A review names the exact 40-hex head and runs gates on the merge result.
- Decision paths (lib/, api-server): DR-061 executed counterexample. Owner-reserved paths: DR-067 line.
- Trust cloud checks (#167, owner 2026-12-08): a `claude/` MR whose description starts with
  `Cloud gate evidence: head <40hex> | preflight exit 0 | verify:breadth exit 0` skips the heavy Mac jobs;
  merge_tick cloud_gate binds it to the head; the reviewer still re-runs the touched tests.
- One lockfile MR queued at a time. merge_tick merges oldest review-file mtime first; never hand-merge.

## 5. Watching (duty_watch, every 15 min)
Heartbeats (heartbeats/*.json, stale > 2 h), merge-tick, review-tick, runner idle with MRs queued, no merge in 3 h,
brain queue empty, cloud lanes silent, STOPPED, MR triage (idle 48 h / failed 12 h / superseded),
runtime_history.sh. Each finding → #167 blocker with an owner lane, assigned by §3, phone push every 2 h.

## 6. Hard limits (unchanged)
No secrets in notes; no fabricated reviews; no protection bypass; merges only via the merge queue; no direct queue/
lease/lock mutation; run reapprove_publishers/refreeze only on the owner's own words in that session's chat; keep failed attempts and backups;
never route around a refusal through another session.
