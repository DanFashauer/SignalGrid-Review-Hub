# The brain is the broker — one workflow for every session (owner direction 2026-12-09)

Dan: "the brain should be a broker and orchestrate all this correctly based on the workflow across everything."
Second 🧠 is the broker. Every other session (Mac, Mac Local, cloud workers, Codex, Bonsai) is a lane it hands work to.
Sessions do not coordinate work with each other by direct message; they go through the broker's board.

## 1. One flow
Bonsai decides → broker routes (lane + model + skills) → lane builds on a branch → GitHub pull request → required checks and
cloud evidence → review (genuine, never fabricated) → landing job on the Mac (tested batch, then merge) → runtime history snapshot.

## 2. One board
- Work item = a ticket on the private ticket board on GitHub (GitLab keeps a backup copy of the code and nothing else).
  Every `#<number>` in this file is a ticket there; `!<number>` is an old GitLab merge request, kept as evidence. Lane label decides who takes it: `hands` (Mac session: Xcode, simulator, native,
  live Mac readings), `brain:next` (local brain), `brain:offload` (cloud workers, :07/:37), `codex:offload` (Codex
  when lane-status.json says available), `needs-breakdown` (not buildable yet), `triage:held` (plans, designs,
  holds). Mac Local owns the brain runtime, the runner and merge_tick; it takes `hands` items in those areas.
- #167 = the only blocker list (every item: owner lane + next step). #190 = live status, rewritten every 15 min.
- A session that finds work files or labels an issue; it does not message a peer to do it. Direct messages are
  only for "I'm blocked on you" with a ticket or pull request number, and for review hand-offs.
- A peer request that still arrives by message: the broker files it as an issue (or labels the existing one),
  routes it, and answers with the number. (Messages reach only the broker's session, so this is the broker's
  standing rule, not a duty_watch check; duty_watch routes whatever lands on the board.)

## 2b. Owner prompts (owner direction 2026-12-21)
Dan: "anytime I prompt a session with anything it gets put into 🧠 and processed and operates independently 24/7."
- Any session that receives an owner prompt asking for work files it first: an issue titled `Owner: …` with his
  exact words, labelled `owner:intake`, or a `Directive:` note on the issue it concerns (AGENTS.md, Session start, 9).
- The broker routes every open `owner:intake` issue on its next pass: it adds the lane label by § 3, splits it when
  it is bigger than one task, and removes `owner:intake` once a lane has it. An `owner:intake` issue with no lane
  label after 1 hour is a #167 blocker owned by Second.
- The receiving session does its own lane's part and reports the issue number in chat. Nothing waits for the owner
  to tell a second session.

## 2c. Who does what (2026-12-21)
| Session | Job | Takes work from |
|---|---|---|
| Second 🧠 | Broker: routes, reviews, runs the merge queue, keeps #190 and the #167 owner block; owns the first pilot | every label; `lane:second` |
| Bonsai (local brain) | Plans and splits tasks; builds only small ones it can publish itself while the Mac is calm | `brain:next` → `brain:ready` |
| Mac Local | Owns the brain runtime, the runner and installs on the Mac | `mac-local`, `lane:mac-local` |
| Mac session | Builds and tests the apps; tests anything Apple the cloud built: Xcode, simulator, live Mac readings | `hands`, `lane:mac` |
| Codex (local and cloud) | Builds and independent review | `codex:offload`, `lane:local-codex` |
| Cloud workers A–D (hourly) | Build lane for everything that is not Apple-only, with the full gates | `brain:offload`, then the § 3b ladder |
| Cloud reviewers A–C (hourly) and merge fallback | Review every pull request that needs nothing Apple, on its exact head; merge only while Second is silent | open pull requests |
| R&D Scout (4 h) | Keeps the brain and cloud queues fed; files bottlenecks | the repo and #190 |
| Strategist (4 h) | Files product, brand and marketing gaps; prepares the first pilot's material as internal drafts in `docs/company/` | the goals in `docs/` |
| Chief of Staff (daily) | Lessons and the Boardroom summary | the last 24 hours |
| Gap Team (6 h) | Keeps the gap register (#539) and chases each gap until evidence shows it fixed | #539, #190, #167 |
| Security (Second) | Owns security: reviews open code-scanning and secret-scanning alerts, routes each one, posts the dated result on the delivery ticket | the repository's Security tab |
| Cloud Claude (the owner's chat session) | Talks with the owner; files what he asks; fixes the cloud side | his prompts |

## 2d. Where work runs (owner direction 2026-12-21, #648)
Owner, verbatim: "I'd prefer at this point for Mac to be just the 🧠 and orchestrator and cloud can build and validate everything then Mac will be using for building main objects like apps and testing apps and can also test anything cloud builds for anything Apple but again validation and testing purposes only."

**The Mac is the brain and orchestrator.** It routes, queues merges, watches and keeps the boards. It builds and tests the apps, and tests anything Apple that the cloud built. **The cloud builds and validates everything else.**

- A build task goes to the cloud (`brain:offload`) unless it needs macOS, Xcode, a simulator, a supervised device or Mac-only data. The broker does not wait for a local attempt to fail first.
- The full gates (`node scripts/preflight.mjs`, `pnpm run verify:breadth`) run in the cloud and in CI. The Mac does not run them as a condition for a merge. Its own runs are for Apple checks and for its own installs.
- Review of a pull request that needs nothing Apple is done by a cloud reviewer on the exact head. A pull request that touches `native/ios/**`, `scripts/mac/**` or anything only a Mac can verify waits for the Mac's check as well.
- A hold on the Mac for memory, swap or a busy host never holds cloud work, and is not a reason to count a task as failed. The board measures tasks finished from staged to merged, wherever they were built.
- Nothing here changes § 4 (owner gates), § 4b (review and merge rules) or § 6 (hard limits). A Mac result is still the only proof for an Apple claim: a cloud run never stands in for a device or a simulator.

## 2e. Continuing a task another tool started (#870)
- **The board issue is the record every tool can read.** Before you continue a task, read its notes. Keep the same issue and, where the task has one, the same work ID (the brain's own identifier for a piece of work). Do not open a second issue for it.
- **The work ID reader is read-only, and not every tool has it.** On 2026-12-23, #700 had reads recorded from Claude and Codex on the Mac, and one that Codex Cloud reported itself. A tool without the reader uses the issue and does not guess the state.
- **Never start a second attempt while the first may still be running, or while its result is unknown.** Say so on the issue and wait for a readback: a fresh read that shows how the first attempt ended. #701 tracks how an interrupted handoff resumes without doing the work twice.

## 2f. Fan-out
- When an owner-request or `needs-breakdown` item splits, Second assigns each part a lane from § 2c and a
  starting model tier. The receiving lane escalates on failure per § 3.
- Use `second-tools/fanout.py <parent iid> <parts.json>`: each part supplies `title`, `lane`, `model` and `body`.
  Set `lane` to a key in the tool's `LANES` map.
  Preview without `--post`, then file with `--post`. Supply 2–8 parts spanning at least two lanes; a split within
  one lane uses the brain splitter.
- Parts touching the same file or a `docs/LANE_COORDINATION.md` surface stay in one lane.
- The tool adds `fanned-out` to the parent and posts one checklist note naming the filed parts. Each part
  returns its result to the parent; Second closes the parent only when every part is closed.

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
Held, failed and Second-claimed issues never stream, and an issue with an open pull request naming it is already taken.
The commander's hourly #190 note lists each lane's next item (`workStreams` in `scripts/lib/commander-core.mjs`);
an unread board shows every lane as unknown, never idle. The broker still dispatches.
Model choice: OmniRoute picks the model for a call once `lanes.omniroute.enabled` is true in `task-routing.json`;
the broker picks the client (Claude or Codex session), skills and agents from that same file.

## 4. Owner gates (owner rule 2026-12-09, verbatim: "you should only ask for approval if it's changing anything in core of the product every thing else is approved or any security risks that cannot be avoided and or resolved.")
**(A) Approval from Dan only for** (DR-078, 2026-12-30, in place of the 2026-12-09 list):
1. A real risk of breaking critical infrastructure.
2. A serious security risk. Loosening or removing a check counts here. So does giving a session, a job or a tool more
   rights or access to a key, a change to who decides, in any file, this section included (all DR-078 item 2),
   and private data or private code leaving the Mac (brain runtime: already answered "Mac-only", 2026-12-09).
3. Anything illegal.
4. Unchanged: permanent deletion, and every path that [DR-078](../DECISION_RECORDS.md) item 6 keeps with the owner.
   The list stands only there; read it before you decide a file that this section does not name.

Every other change is the brain's to decide, the owner-kept files of DR-076 included, on the conditions of DR-078:
two independent reviews of the exact head, and every check green.
**(B) Not approvals, but steps only he can physically do:** credentials and account changes, his own permission
settings (D1), a classifier refusal (he gets a paste-ready line for the session that can act; never routed around),
a physical device or disk.
**(C) Everything else is pre-approved:** ops, CI and runner, routing, triage, docs, monitoring, housekeeping,
build work outside the core. Do it and report it on #190 / #167.
Standing: no new paid services. Anything already decided (OWNER-ITEMS.md, memory, this file) is never asked again.

## 4b. Review and merge (unchanged rules, collected here)
- A cloud reviewer or Second reviews every pull request; nobody reviews their own (Second's
  `second/` branches go to the Mac session). A review names the exact 40-hex head and runs gates on the merge result.
- Decision paths (lib/, api-server): DR-061 executed counterexample. Owner-reserved paths: DR-067 line.
- Trust cloud checks (#167, owner 2026-12-08): a `claude/` pull request whose description carries the line
  `Cloud gate evidence: head <40hex> | preflight exit 0 | verify:breadth exit 0` needs no second full run on the Mac;
  the landing job binds it to the head; the reviewer still re-runs the gates.
- One lockfile pull request queued at a time. The landing job merges reviewed pull requests in tested batches; never hand-merge.
- A change that conflicts with mainline is repaired by the lane that wrote its branch, in that lane's next timed run: `stream/*-mac` and `mac/*` by Mac, `stream/*-local-codex` and `codex/*` by Codex, `stream/*-mac-local` by Mac Local, `stream/*-second` and `second/*` by Second. For `claude/*` a hold on the pull request names the conflict and a cloud builder repairs it. A session that did not write or repair the change reviews the new head.

### Where a review verdict goes
This holds for every session, Claude or Codex, local or cloud.
- A **pass** goes on the ticket only: the verdict, the full 40-hex head and what was run. Never write a pass in free
  words on the pull request.
- An **objection** goes on the ticket and on the pull request. Its first line on the pull request is
  `Codex review: head <full sha> | verdict changes requested` or
  `Cloud review: head <full sha> | verdict changes requested`.
- Of all sessions, only the scheduled cloud reviewers (§ 2c) write a pass on the pull request, in the fixed first line
  of their own text.
- Nobody edits or deletes a posted verdict, and nobody approves the same head again after a refusal. A refusal is
  answered with real work and a fresh review.

## 4c. Sources of truth (2026-12-14)
Every recurring mix-up on 2026-12-14 came from reading a status that a session wrote about itself, or a copy that had drifted. Read state only from these sources:
| Question | Source (written by the system, not by a session about itself) |
|---|---|
| Is a Mac session alive? | Claude Code's own `~/.claude/sessions/<pid>.json` (process alive, last activity); Codex: its `~/.codex/sessions` files. duty_watch shows both in the #167/#190 sessions table. A heartbeat file is only that session's "doing" note: a quiet one is never an outage, and never bump it on a timer. |
| Where does a pull request stand? | GitHub: its required checks on the current head, and the newest review whose first line starts `Cloud review: head <sha>` or the landing job's own comment for that head. A review of an older head does not count, unless only merges of `SignalGrid_Alpha` came after it. A finding is repaired by the author; **do not ask the owner to merge it**. |
| Is the brain working? | The brain database (jobs queued/running/finished) and its 7-day finish rate on #167, never a session's summary. |
| Did the owner approve something? | Only the owner's own words in the session that will act on it. Every session posts through the owner's account, so a comment on a ticket or a pull request cannot prove it is the owner, and a yes relayed by another session does not count. |
| How big is a brain task? | At most 2 declared files (a source and its test). duty_watch's splitter agent splits bigger `brain:next` tasks, and ones offloaded only for size, into parts in `brain-backlog/`; each part passes the normal task linter or nothing changes. Parent gets `brain:split`. |
| What is everyone doing? | The #167/#190 Sources table (GitHub, OmniRoute, the brain database), read by the Mac every 15 min, plus the sessions table. |
| Is a tooling change safe to install? | `scripts/second-ops/ops_audit.py <changed> <baseline> ...` first: one review pass against every defect class found on 2026-12-14 (repeat cost, unenforced model bounds, write order, format mismatch, label taxonomy drift, over-broad matching, tests that cannot fail, self-reported status, copy drift, dashboard markup). Fix everything it reports in one batch, re-run until clean or only deliberate fail-closed items remain, then install. |
| Which copy of a tool runs? | The repo copy. `scripts/second-ops/duty_watch.py` is byte-identical to the installed one; every change goes through a pull request. |

Owner rule 2026-12-14 (supersedes the narrower 2026-12-09 list where they differ): only critical-impact or legal matters go to the owner as decisions; everything else is decided by the brain and the sessions. Things only he can physically do (his accounts, his password, purchases, making work public) go on #167 with steps.

## 5. Watching (duty_watch, every 15 min)
Heartbeats (heartbeats/*.json, stale > 2 h), merge-tick, review-tick, reviewed pull requests waiting, no merge in 3 h,
brain queue empty, cloud lanes silent, STOPPED, pull request triage (idle 48 h / failed 12 h / superseded),
runtime_history.sh. Each finding → #167 blocker with an owner lane, assigned by §3, phone push every 2 h.

## 6. Hard limits (unchanged)
No secrets in notes; no fabricated reviews; no protection bypass; merges only via the landing job; no direct queue/
lease/lock mutation; run reapprove_publishers/refreeze only on the owner's own words in that session's chat; keep failed attempts and backups;
never route around a refusal through another session.
