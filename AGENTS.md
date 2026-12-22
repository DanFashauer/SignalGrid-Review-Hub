# SignalGrid Review Hub Agent Instructions

These instructions apply to the entire repository. `CLAUDE.md` is the checked-in guidance for Claude Code sessions; read it too, and where the two differ, `CLAUDE.md` governs implementation.

**[`docs/PURPOSE.md`](docs/PURPOSE.md) is canonical (DR-020).** It states what
SignalGrid is — an orchestration grid that decides and acts on a person's behalf,
invisible to the worker — what remains unproven, and what may not be claimed.
Reference it; do not paraphrase it. Paraphrase is how the company description drifts. These
instructions govern agent conduct, not product truth.

## Session start: broker and lanes

Every agent session (Codex, Claude cloud workers, the Mac sessions) follows one broker workflow. [`docs/agent/BROKER.md`](docs/agent/BROKER.md) holds the routing rules and the forge boundary.

1. **Home.** Public GitHub `DanFashauer/SignalGrid-Review-Hub` is primary and GitLab `DanFashauer/signalgrid-review-hub` is the backup. Both use `SignalGrid_Alpha`. Enrolled sessions use the private bridge for Mac and Cloud handoffs. During the [#433 handover](https://gitlab.com/DanFashauer/signalgrid-review-hub/-/issues/433), Second preserves the existing GitLab queue, claims and receipts and reconciles them to the primary route.
2. **The brain orchestrates; Second is the broker.** Start every run by reading the #190 description (live status: merge queue, CI, lanes) and the "Live blockers" block and last notes of #167 (the blocker register). Take work only as the broker routes it, by lane label: `hands` (Mac session), `brain:ready`/`brain:next` (Mac brain), `brain:offload` (cloud), `codex:offload`, and `lane:local-codex`/`lane:local-claude` once the !136 lane selector lands. `needs-breakdown` and `triage:held` are not buildable. If #190 or #167 names your work as blocked, fix that first.
3. **Claim before building.** Post an "Offload claim:" note (or the lane's claim note), and stop if an older claim from the last 6 hours exists.
4. **Same gates on every lane**, run on the exact head: `pnpm install --frozen-lockfile`, the touched tests, `node scripts/preflight.mjs` and `pnpm run verify:breadth`. A cloud-built PR's description starts with `Cloud gate evidence: head <40-hex> | preflight exit <code> | verify:breadth exit <code>`. A moved head needs a new line.
5. **When blocked,** post what blocked you on the issue and on #167. Never retry or route around a refusal, and never ask the owner to relay messages between sessions.
6. **Unchanged:** never merge, approve, label, close or change settings unless the steward rules grant it; owner-gated paths stay owner-gated; no model names in commits, MRs or notes; record the provider and model in the run record (DR-047), not in repo text.
7. **Read the playbooks before the first edit (owner, 2026-12-16).** [`docs/playbooks/README.md`](docs/playbooks/README.md), the playbook for the task's `dept:` label ([`docs/agent/DEPARTMENTS.md`](docs/agent/DEPARTMENTS.md)), and for anything user-facing [`docs/brand/BRAND_STYLE.md`](docs/brand/BRAND_STYLE.md). When a stream merges or a circuit breaker stops it, propose the lesson for that playbook.
8. **Codex quota is separate from Claude's,** so per Second's #185 ruling Codex builds first on Mac build-tier work when it is available.
9. **An owner work request goes to the 🧠 first.** Submit the scoped work brief through the enrolled private bridge, reusing its task ID for follow-ups. Keep the original prompt in its originating session and use only its approved summary in shared records. Second routes one task, records any public-safe GitHub issue link, and preserves existing claims. Continue only the part your lane owns. [Broker intake rules](docs/agent/BROKER.md#2b-owner-prompts-owner-direction-2026-12-21)
   A question you can answer from the board, and a check-in, are answered at once and need no issue. His approval of an owner-gated step still counts only in the session he typed it into (BROKER.md § 4c).

This section is added on the owner's direction of 2026-12-09 ("make sure that codex is under same conditions", widened to every agent session; issue #195), not on a lane's own authority (DR-037).

## Owner-facing communication

For any text written directly to the owner — chat replies, status reports, MR descriptions, owner-board entries, or action instructions — follow `.claude/skills/owner-comms/SKILL.md` as the canonical communication standard, even when the current agent is not Claude.

That skill adapts the Google developer documentation style guide to SignalGrid. The priority order is:

1. SignalGrid-specific truth, guardrails, and explicit owner instructions.
2. The Google developer documentation style guide.
3. Third-party style references only when the first two do not answer the question.

Keep one source of truth. Do not create a parallel ChatGPT-, Codex-, Gemini-, or Claude-specific owner-writing guide that can drift from `owner-comms`.

### Owner attention: one place, and only when it must be the owner

Resolve an item yourself, or route it to the lane that can (Second, Mac Local, the cloud lane, the brain queue), whenever it is within the agents' authority. Only four kinds of item reach the owner:

1. an owner-reserved decision: the decision core, the launch profile, launch claims, the publication boundary, or anything labelled OWNER_RESERVED;
2. a step only the owner's accounts or machine can take: a login, an account or permission setting, or a physical action at the Mac;
3. a Merge tap on an owner-merge request;
4. an action Claude or Codex usage policy does not allow an agent to take.

Post each one as a note on GitLab issue #167 saying what the owner does, why only the owner can, the direct link and the exact steps. Second checks it and adds or removes the row in the `owner-actions` block at the top of #167, which the CEO/Founder dashboard reads. Never edit that block yourself (only Second does, per BROKER.md). Do not ask the owner in chat or in a merge request instead, and never list an item an agent could resolve.

### Two homes: GitHub primary, GitLab backup (owner, 2026-12-16)

**GitHub is primary and GitLab is the backup.** Use protected GitHub PRs for new work assigned to the primary route. Keep existing GitLab work on its assigned forge during #433. Second preserves the original issue IDs, claims, reviewed heads and receipts while reconciling each workstream.

- Use your own branch and worktree. Land through one PR or MR with the required checks and review. Keep `SignalGrid_Alpha` protected and preserve history on both forges.
- Use one request per change on its assigned forge. Second serializes publication and merge authority and owns any required sync between forges.
- Keep credentials, private data, original prompts and private routing details in the approved private systems. Use public-safe summaries in GitHub branches, commits, pull requests and comments.
- Check #190 and the top of #167 for existing assignments and holds before starting. Leave held or claimed work with its existing owner.
- A claimed broker assignment identifies the builder for the brain's machinery, including `scripts/mac/local-brain/**`, `scripts/second-ops/**`, `docs/agent/task-routing.json`, CI, the merge queue and `brain:*` labels. Keep queue changes with their existing owner. Mac Local owns the installed runtime, its private state and the normal release.
- If GitHub is unreachable, preserve the pending claim and tell Second. Second reconciles receipts and ownership before an authorized failover.

## Repository scope

SignalGrid Review Hub is the public pre-production, review, and validation surface for SignalGrid. It may contain documentation, deterministic fixtures, proof harnesses, review apps, and public-safe automation that explain or validate the SignalGrid direction without exposing protected core implementation details.

Keep the public Review Hub inside this scope:

- Use public-safe fixtures only.
- Do not add secrets, credentials, tenant IDs, customer data, PHI, PII, or environment-specific private values.
- Do not add real vendor calls, real Microsoft Graph calls, live API calls, or production integrations.
- Do not claim the repository is production-ready.
- Do not claim compliance certification, attestation, or regulatory approval.
- Do not claim current partnerships, alliances, marketplace certification, or vendor endorsement.
- Do not claim SignalGrid replaces IAM, IGA, UEM, MDM, DEX, RMM, monitoring, observability, SIEM, SOAR, ITSM, NAC, or other source systems.
- Do not claim autonomous production remediation.
- Keep high-risk actions simulated and approval-required.
- Treat existing enterprise systems as systems of record.
- Frame SignalGrid as the layer that normalizes signals, decides outcomes, routes approved actions, audits events, and verifies expected results.

## Implementation guardrails

- Prefer deterministic fixtures, documented proof commands, and public-safe examples.
- Do not touch simulator decision logic unless the task explicitly requires it.
- If simulator decision logic changes, update proof coverage and explain why.
- Malformed, missing, or ambiguous high-risk input must not produce an unsafe allow decision.
- Approval gates must be explicit and must not be bypassed by default paths.
- New connector or integration work should start read-only and fixture-backed unless a task explicitly says otherwise and provides a safe private-test context.

## Evidence-toolchain routing

For work involving Bruno/OpenAPI, MCP, Fleet/osquery, macOS posture evidence, source-independence testing, or adoption of an external verification tool, read `.claude/skills/signalgrid-evidence-toolchain/SKILL.md` and `docs/agent/EVIDENCE_TOOLCHAIN_OWNERSHIP.md` in addition to the role's normal skill.

Use the existing roles named there; do not create a new department because a useful repository exists. Bruno remains the curated API contract/wire plane, MCP remains controlled agent interoperability, independent sources preserve their own provenance, and the deterministic SignalGrid core remains the only trust authority. Researching or installing a proof tool does not widen the ratified launch profile.

## Validation commands

Run the relevant checks before opening or updating a merge request (MR). For standard Review Hub changes, use:

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
PORT=3000 BASE_PATH=/ pnpm run build
# the vite web build only runs natively on linux-x64 or CI; on macOS use `bash scripts/mac/linux-web-build.sh`
pnpm run proof:intune-entra-posture
pnpm run proof:signalgrid-simulator
pnpm run proof:signalgrid-grid
git grep -nE "SignalGrid is production-ready|SignalGrid replaces|SignalGrid is an Imprivata partner|SignalGrid is MFi certified|autonomous production remediation|replaces ServiceNow|replaces PagerDuty|replaces CrowdStrike|replaces Defender|replaces ControlUp|Imprivata partner|MFi certified|replaces Jamf|replaces Intune|replaces Apple Configurator|replaces GroundControl" -- README.md docs artifacts/signalgrid-review/src || true
git diff --check
```

If an environment limitation prevents a command from running, document the limitation in the MR description.

## Pull request guidance

Open GitHub PRs against `SignalGrid_Alpha`. Check the primary merge queue and Second's live holds before publishing. [Lane coordination](docs/LANE_COORDINATION.md)

Every PR description should include:

- Summary
- What changed
- Validation performed
- Public-safety note
- Remaining risks or owner decisions
- Screenshots or local QA notes when UI changes are perceptible

Under DR-037 and the owner's current delegation, the repository steward selects bounded source-backed work, claims it visibly and may apply `brain:ready`. A PR lands after same-head source review, applicable preflight and breadth checks, required GitHub checks on the reviewed head, findings disposition and DR-037 qualification. Run Mac-only checks on the Mac. Second's review names the head SHA it reviewed. A new push needs a new review. Land one change at a time and verify ancestry and journals after each landing. Preserve owner-reserved decisions, protections and branches. Record genuine source review.

Selection rule: apply `brain:ready` only when every declared path is classifyDiff-autonomous and each pinned source is at most 16000 bytes. Otherwise apply `cloud:build`. A kind marked `localPublishable: false` in `docs/agent/task-routing.json` (`gate-or-proof`, `ci-workflow`, `agent-or-skill`: scripts, workflows, `.claude`; and the owner-gated `decision-core`, `decision-record`, `launch-surface`) is work the local brain publication route refuses after the build, because it refuses any path `classifyDiff` calls SAFETY_MACHINERY, DECISION_PATH or OWNER_RESERVED; it is cloud-lane work and the local route hands it back before any pass runs (a job of such a kind being restored is handed back too, not resumed). This paragraph is added on the owner's word (issue #2634, filed by the owner on 2026-11-24; the owner approved building it on 2026-11-27 in the cloud lane's session), not on a lane's own authority: DR-037 says a lane does not edit `AGENTS.md` on its own authority.

Escalation chain and local model choice: `docs/agent/task-routing.json` carries `escalation` (`local-llm`, then `omniroute`, then `cloud-build`) and a `models` catalog under the `local-llm` lane. The route records an advisory pick from that catalog by task size, tier and host memory (`scripts/lib/local-model-select.mjs` `selectLocalModel`: the smallest context window that holds the estimate, whose recorded resident size fits the host's available memory above the pressure headroom, on a host whose verdict is ok; the pick carries `authority: false`). The pick gates the fit only once the catalog holds a measured entry; until then it is advisory. The Mac lane supplies the measured entries, and its executor is what consumes the recorded model id. The route walks the chain with `nextLane`, which skips a lane that is not enabled and never hands a private task to a lane that leaves the Mac. Unknown (task size, resident size, host memory, catalog) moves a decision up the chain and never down. `omniroute` is adopted by DR-029 as the coding lanes' gateway and stays `enabled: false` in the table until the Mac lane reports it reachable and what it reaches; every enabled lane in the chain besides `local-llm` and `cloud-build` must carry a `decisionRecord` whose `## DR-<n>` heading exists. The catalog ships one unmeasured placeholder entry, which is advisory like the unmeasured budget; the Mac lane must supply measured entries (id, `contextTokens`, `residentBytes`, `measured: true`, and the `measurement` file that records them). The chain routes the decision only; implementation stays Cloud pass 1. This paragraph is added on the owner's direction of 2026-11-27 (DR-037: a lane does not edit `AGENTS.md` on its own authority).

## Review guidelines

When reviewing changes, flag:

- Unsafe allow decisions.
- Approval-gate bypasses.
- Malformed input producing allow outcomes.
- Secret, customer, tenant, PHI, or PII exposure.
- Real vendor/API calls in the public Review Hub.
- Production, compliance, partnership, replacement, or autonomous remediation claims.
- Untested changes to simulator decision logic.
- Changes that reduce deterministic proof coverage.
