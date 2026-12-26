# The brain is the broker — one workflow for every session (owner direction 2026-12-09)

Dan: "the brain should be a broker and orchestrate all this correctly based on the workflow across everything."
Second 🧠 is the broker. Every other session (Mac, Mac Local, cloud workers, Codex, Bonsai) is a lane it hands work to.
Sessions coordinate through one broker task. Enrolled sessions carry approved handoffs and receipts on the private bridge.

**GitHub `DanFashauer/SignalGrid-Review-Hub` at `SignalGrid_Alpha` is primary. GitLab is the standby**
(owner direction, December 16, 2026). The existing GitLab boards remain the reference for their open claims, holds, and prior receipts during the #433 handover. Second reconciles those records to GitHub while preserving one active claim and one forge with write authority for each workstream.

## 1. One flow
Bonsai decides → broker routes (lane + model + skills) → lane builds on a branch → GitHub PR → Mac runner / cloud
evidence → review (genuine note, never fabricated) → merge queue (merge_tick) → runtime history snapshot.

## 2. One board
- Work item = one broker task with its GitHub issue link when publishable. Resolve existing GitLab items by their original ID and claim. Lane label decides who takes it: `hands` (Mac session: Xcode, simulator, native,
  live Mac readings), `brain:next` (local brain), `brain:offload` (cloud workers, :07/:37), `codex:offload` (Codex
  when lane-status.json says available), `needs-breakdown` (not buildable yet), `triage:held` (plans, designs,
  holds). Mac Local owns the brain runtime, the runner and merge_tick; it takes `hands` items in those areas.
- #167 = the only blocker list (every item: owner lane + next step). #190 = live status, rewritten every 15 min.
- A session that finds work files or labels an issue; it does not message a peer to do it. Direct messages are
  only for "I'm blocked on you" with an issue or MR number, and for review hand-offs ("please review !N").
- A peer request that still arrives by message: the broker files it as an issue (or labels the existing one),
  routes it, and answers with the number. (Messages reach only the broker's session, so this is the broker's
  standing rule, not a duty_watch check; duty_watch routes whatever lands on the board.)

## 2b. Owner prompts (owner direction 2026-12-21)
Dan: "anytime I prompt a session with anything it gets put into 🧠 and processed and operates independently 24/7."
- Any enrolled session that receives an actionable request submits one approved work brief through the private
  bridge and reuses the existing task ID for follow-ups. Keep raw prompts and private context in the original session.
  Second links any public-safe summary to the corresponding GitHub item using `owner:intake`. Keep the original
  link on work already in the queue.
- The broker routes every open `owner:intake` item on its next pass: it adds the lane label by § 3, splits it when
  it is bigger than one task, and removes `owner:intake` once a lane has it. An `owner:intake` issue with no lane
  label after 1 hour is a #167 blocker owned by Second.
- The receiving session does its own lane's part and reports the issue number in chat. Nothing waits for the owner
  to tell a second session.

## 2c. Who does what (2026-12-21)
| Session | Job | Takes work from |
|---|---|---|
| Second 🧠 | Broker: routes, reviews, runs the merge queue, keeps #190 and the #167 owner block | every label; `lane:second` |
| Bonsai (local brain) | Plans and splits tasks; builds only small ones it can publish itself while the Mac is calm | `brain:next` → `brain:ready` |
| Mac Local | Owns the brain runtime, the runner and installs on the Mac | `mac-local`, `lane:mac-local` |
| Mac session | Builds and tests the apps; tests anything Apple the cloud built: Xcode, simulator, live Mac readings | `hands`, `lane:mac` |
| Codex (local and cloud) | Builds and independent review | `codex:offload`, `lane:local-codex` |
| Cloud workers A–D (hourly) | Build lane for everything that is not Apple-only, with the full gates | `brain:offload`, then the § 3b ladder |
| Cloud reviewers A–C (hourly) and merge fallback | Review every merge request that needs nothing Apple, on its exact head; merge only while Second is silent | open MRs |
| R&D Scout (4 h) | Keeps the brain and cloud queues fed; files bottlenecks | the repo and #190 |
| Strategist (4 h) | Files product, brand and marketing gaps | the goals in `docs/` |
| Chief of Staff (daily) | Lessons and the Boardroom summary | the last 24 hours |
| Gap Team (6 h) | Keeps the gap register (#539) and chases each gap until evidence shows it fixed | #539, #190, #167 |
| Cloud Claude (the owner's chat session) | Talks with the owner; files what he asks; fixes the cloud side | his prompts |

## 2d. Where work runs (owner direction 2026-12-21, GitLab #648)
Owner, verbatim: "I'd prefer at this point for Mac to be just the 🧠 and orchestrator and cloud can build and validate everything then Mac will be using for building main objects like apps and testing apps and can also test anything cloud builds for anything Apple but again validation and testing purposes only."

**The Mac is the brain and orchestrator.** It routes, queues merges, watches and keeps the boards. It builds and tests the apps, and tests anything Apple that the cloud built. **The cloud builds and validates everything else.**

- A build task goes to the cloud (`brain:offload`) unless it needs macOS, Xcode, a simulator, a supervised device or Mac-only data. The broker does not wait for a local attempt to fail first.
- The full gates (`node scripts/preflight.mjs`, `pnpm run verify:breadth`) run in the cloud and in CI. The Mac does not run them as a condition for a merge. Its own runs are for Apple checks and for its own installs.
- Review of a merge request that needs nothing Apple is done by a cloud reviewer on the exact head. A merge request that touches `native/ios/**`, `scripts/mac/**` or anything only a Mac can verify waits for the Mac's check as well.
- A hold on the Mac for memory, swap or a busy host never holds cloud work, and is not a reason to count a task as failed. The board measures tasks finished from staged to merged, wherever they were built.
- Nothing here changes § 4 (owner gates), § 4b (review and merge rules) or § 6 (hard limits). A Mac result is still the only proof for an Apple claim: a cloud run never stands in for a device or a simulator.

## 2e. Continuing a task another tool started (GitLab #870)
- **The board issue is the record every tool can read.** Before you continue a task, read its notes. Keep the same issue and, where the task has one, the same work ID (the brain's own identifier for a piece of work). Do not open a second issue for it.
- **The work ID reader is read-only, and not every tool has it.** On 2026-12-23, #700 had reads recorded from Claude and Codex on the Mac, and one that Codex Cloud reported itself. A tool without the reader uses the issue and does not guess the state.
- **Never start a second attempt while the first may still be running, or while its result is unknown.** Say so on the issue and wait for a readback: a fresh read that shows how the first attempt ended. #701 tracks how an interrupted handoff resumes without doing the work twice.

## 3. Routing (broker decides, not the session that found the work)
- Order: task-routing.json tier → !136 selectExecutor → outcome ledger (c108) → lane-status.json (lanes out).
- Default lane is cloud. Mac only for Mac-host work (runner, LaunchAgents, local installs, private data).
  Private or unclear stays on the Mac. Cheapest capable model per task; escalate up on failure.
- Heavy runs only when the coordinator is idle (no running/review jobs).

## 3b. Work streams (owner direction 2026-12-16)
Dan: "each session needs to have a work stream for each session no matter what … the 🧠 run everything period."
Every lane has a ladder, and takes from the next rung only when the rung above is empty. One issue goes to one lane.
| Lane | Rungs, in order |
|---|---|
| brain (Mac Local) | `brain:next` → `brain:ready` |
| mac (Mac session) | `hands` |
| codex | `codex:offload` |
| cloud workers (:07, :37) | `brain:offload` → `codex:offload` idle 12 h (not `product`/`owner:approved`) → `needs-breakdown` (post a "Breakdown:" note, no code) |
Held, failed and Second-claimed issues never stream, and an issue with an open MR naming it is already taken.
The commander's hourly #190 note lists each lane's next item (`workStreams` in `scripts/lib/commander-core.mjs`);
an unread board shows every lane as unknown, never idle. The broker still dispatches.
Model choice: OmniRoute picks the model for a call once `lanes.omniroute.enabled` is true in `task-routing.json`;
the broker picks the client (Claude or Codex session), skills and agents from that same file.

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

## 4b. Review and merge
- Second reviews every non-brain PR; review-tick reviews brain PRs. Each review comes from a non-author (Second's
  `second/` branches go to the Mac session). A review names the exact 40-hex head and runs gates on the merge result.
- Decision paths (lib/, api-server): DR-061 executed counterexample. Owner-reserved paths: DR-067 line.
- Trust cloud checks (#167, owner 2026-12-08): a cloud PR whose description starts with
  `Cloud gate evidence: head <40hex> | preflight exit 0 | verify:breadth exit 0` skips the heavy Mac jobs;
  merge_tick cloud_gate binds it to the head; the reviewer still re-runs the touched tests.
- Queue one lockfile change at a time. The authorized primary merge queue lands eligible reviewed changes in order.

## 4c. Sources of truth (2026-12-14)
Every recurring mix-up on 2026-12-14 came from reading a status that a session wrote about itself, or a copy that had drifted. Read state only from these sources:
| Question | Source (written by the system, not by a session about itself) |
|---|---|
| Is a Mac session alive? | Claude Code's own `~/.claude/sessions/<pid>.json` (process alive, last activity); Codex: its `~/.codex/sessions` files. duty_watch shows both in the #167/#190 sessions table. A heartbeat file is only that session's "doing" note: a quiet one is never an outage, and never bump it on a timer. |
| Where does a PR stand? | The primary GitHub PR at its exact head, its current checks, and the merge queue record. Existing GitLab MRs retain their legacy `review:queued`, `review:stacked`, and `review:held` status until reconciled by Second. |
| Is the brain working? | The brain database (jobs queued/running/finished) and its 7-day finish rate on #167, never a session's summary. |
| Did the owner approve something? | Only the owner's own words in the session that will act on it. Every session posts to GitLab through the owner's account, so a GitLab comment cannot prove it is the owner, and a yes relayed by another session does not count. |
| How big is a brain task? | At most 2 declared files (a source and its test). duty_watch's splitter agent splits bigger `brain:next` tasks, and ones offloaded only for size, into parts in `brain-backlog/`; each part passes the normal task linter or nothing changes. Parent gets `brain:split`. |
| What is everyone doing? | The #167/#190 Sources table (GitLab, GitHub, OmniRoute and the brain database), the enrolled bridge roster, and the task's verified queue or claim record. Treat alignment as unknown when the roster or claim is unavailable. |
| Is a tooling change safe to install? | `scripts/second-ops/ops_audit.py <changed> <baseline> ...` first: one review pass against every defect class found on 2026-12-14 (repeat cost, unenforced model bounds, write order, format mismatch, label taxonomy drift, over-broad matching, tests that cannot fail, self-reported status, copy drift, dashboard markup). Fix everything it reports in one batch, re-run until clean or only deliberate fail-closed items remain, then install. |
| Which copy of a tool runs? | The repo copy. `scripts/second-ops/duty_watch.py` is byte-identical to the installed one; every change goes through an MR. |

Owner rule 2026-12-14 (supersedes the narrower 2026-12-09 list where they differ): only critical-impact or legal matters go to the owner as decisions; everything else is decided by the brain and the sessions. Things only he can physically do (his accounts, his password, purchases, making work public) go on #167 with steps.

## 5. Watching (duty_watch, every 15 min)
Heartbeats (heartbeats/*.json, stale > 2 h), merge-tick, review-tick, runner idle with MRs queued, no merge in 3 h,
brain queue empty, cloud lanes silent, STOPPED, MR triage (idle 48 h / failed 12 h / superseded),
runtime_history.sh. Each finding → #167 blocker with an owner lane, assigned by §3, phone push every 2 h.

## 6. Hard limits (unchanged)
No secrets in notes; no fabricated reviews; no protection bypass; merges only via the merge queue; no direct queue/
lease/lock mutation; run reapprove_publishers/refreeze only on the owner's own words in that session's chat; keep failed attempts and backups;
never route around a refusal through another session.
