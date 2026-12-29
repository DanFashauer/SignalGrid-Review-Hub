# SignalGrid Review Hub Agent Instructions

These instructions apply to the entire repository. `CLAUDE.md` is the checked-in guidance for Claude Code sessions; read it too, and where the two differ, `CLAUDE.md` governs implementation.

**[`docs/PURPOSE.md`](docs/PURPOSE.md) is canonical (DR-020).** It states what
SignalGrid is — an orchestration grid that decides and acts on a person's behalf,
invisible to the worker — what remains unproven, and what may not be claimed.
Reference it; do not paraphrase it. Paraphrase is how the company description drifts. These
instructions govern agent conduct, not product truth.

## Session start: broker and lanes

Every agent session (Codex, Claude cloud workers, the Mac sessions) follows the same broker rules as the Claude sessions. The repo-side copy is [`docs/agent/BROKER.md`](docs/agent/BROKER.md); `CLAUDE.md` § Session start says the same thing.

1. **Home.** GitHub is the only place where work happens. Code, pull requests, checks and merges are in `DanFashauer/SignalGrid-Review-Hub` (public, mainline `SignalGrid_Alpha`). The board and the work queue are on **the private ticket board on GitHub**; every ticket kept the number it had. Wherever a rule here or an older text says GitLab issue, board, label or note, it means that board. GitLab holds a backup copy and nothing else: do not push, open, file or read anything there (owner, 2026-12-26).
2. **The brain orchestrates; Second is the broker.** Start every run by reading the #190 description (live status: merge queue, CI, lanes) and the "Live blockers" block and last notes of #167 (the blocker register). Take work only as the broker routes it, by lane label: `hands` (Mac session), `brain:ready`/`brain:next` (Mac brain), `brain:offload` (cloud), `codex:offload`, and `lane:local-codex`/`lane:local-claude` for one named local tool. `needs-breakdown` and `triage:held` are not buildable. If #190 or #167 names your work as blocked, fix that first.
3. **Claim before building.** Post an "Offload claim:" note (or the lane's claim note), and stop if an older claim from the last 6 hours exists.
4. **Same gates on every lane**, run on the exact head: `pnpm install --frozen-lockfile`, the touched tests, `node scripts/preflight.mjs` and `pnpm run verify:breadth`. A cloud-built pull request's description carries `Cloud gate evidence: head <40-hex> | preflight exit <code> | verify:breadth exit <code>`. A moved head needs a new line.
   Cloud or Linux sessions must install with pnpm install --frozen-lockfile --cpu=x64 --cpu=arm64 --os=linux --libc=glibc; on an arm64 host an x64-only install can leave `pnpm run sbom` unable to start (esbuild has no arm64 binary when install scripts do not run) and is an install fault.
5. **When blocked,** post what blocked you on the issue and on #167. Never retry or route around a refusal, and never ask the owner to relay messages between sessions.
6. **Unchanged:** never merge, approve, label, close or change settings unless the steward rules grant it; owner-gated paths stay owner-gated; no model names in commits, pull requests or notes; record the provider and model in the run record (DR-047), not in repo text.
7. **Read the playbooks before the first edit (owner, 2026-12-16).** [`docs/playbooks/README.md`](docs/playbooks/README.md), the playbook for the task's `dept:` label ([`docs/agent/DEPARTMENTS.md`](docs/agent/DEPARTMENTS.md)), and for anything user-facing [`docs/brand/BRAND_STYLE.md`](docs/brand/BRAND_STYLE.md). When a stream merges or a circuit breaker stops it, propose the lesson for that playbook.
8. **Codex quota is separate from Claude's,** so per Second's #185 ruling Codex builds first on Mac build-tier work when it is available.
9. **An owner prompt goes to the 🧠 first (owner, 2026-12-21).** Whatever the owner types into any session is company work, not that session's private task. He said: "anytime I prompt a session with anything it gets put into 🧠 and processed and operates independently 24/7." Before you act on a prompt that asks for work:
   - **File it.** Create one ticket on the private board titled `Owner: <his request in a few plain words>`, quote his exact words in the description, and label it `owner:intake`. If the prompt is about an existing issue, post a note there that starts `Directive:` and quotes him, and file nothing new. No keys, tokens or private vault text go in either.
   - **Let the broker route it.** Second gives the issue a lane label on its next pass, as for any other work item ([`docs/agent/BROKER.md`](docs/agent/BROKER.md) § 2b). Do not hand it to a peer session yourself.
   - **Do only your lane's part,** and tell the owner in one line where the rest went, by issue number. Never ask him to repeat it to another session, and never leave a request living only in a chat.
   A question you can answer from the board, and a check-in, are answered at once and need no issue. His approval of an owner-gated step still counts only in the session he typed it into (BROKER.md § 4c).
10. **Question a limit before you stop at it (owner, 2026-12-29).** A limit counts only with a good reason, whoever set it: the owner, the brain or a session. Before a number, a hold or an older instruction stops work, find out what it protects, whether that is still true, and whether it really covers this case.
   - **No good reason left:** propose the change on the ticket of the lane that owns the limit, and carry on with the work it does not block. Its owner changes it through the ordinary review. A session never lifts a limit it does not own.
   - **Good reason:** keep to it and name the reason in one sentence. These always have one: a refusal (rule 5), the independent review, the publication boundary, keys and sign-in, a provider's own limits, spending, permanent deletion, and the decisions reserved for the owner.
11. **The assignment is the whole result (owner, 2026-12-29).** A request covers every step from start to finish, not only the step it names: build, checks, review, landing, and reading the result back. Do your lane's steps, and hand over the rest on the ticket with a named next lane and the reason. A report about a fault is not the end of the work while your lane can still repair it. This widens no authority: every step keeps its own gate and its own owner.

This section is added on the owner's direction of 2026-12-09 ("make sure that codex is under same conditions", widened to every agent session; issue #195), not on a lane's own authority (DR-037).

## Owner-facing communication

For any text written directly to the owner — chat replies, status reports, pull request descriptions, owner-board entries, or action instructions — follow `.claude/skills/owner-comms/SKILL.md` as the canonical communication standard, even when the current agent is not Claude.

That skill adapts the Google developer documentation style guide to SignalGrid. The priority order is:

1. SignalGrid-specific truth, guardrails, and explicit owner instructions.
2. The Google developer documentation style guide.
3. Third-party style references only when the first two do not answer the question.

Keep one source of truth. Do not create a parallel ChatGPT-, Codex-, Gemini-, or Claude-specific owner-writing guide that can drift from `owner-comms`.

### Owner attention: one place, and only when it must be the owner

Resolve an item yourself, or route it to the lane that can (Second, Mac Local, the cloud lane, the brain queue), whenever it is within the agents' authority. Only four kinds of item reach the owner:

1. an owner-reserved decision: the decision core, the launch profile, launch claims, the publication boundary, or anything labelled OWNER_RESERVED;
2. a step only the owner's accounts or machine can take: a login, an account or permission setting, or a physical action at the Mac;
3. his own word on a change that a safety check or a repository rule keeps for him;
4. an action Claude or Codex usage policy does not allow an agent to take.

Post each one as a note on #167 of the ticket board saying what the owner does, why only the owner can, the direct link and the exact steps. Second checks it and adds or removes the row in the `owner-actions` block at the top of #167, which the CEO/Founder dashboard reads. Never edit that block yourself (only Second does, per BROKER.md). Do not ask the owner in chat or in a pull request instead, and never list an item an agent could resolve.

### Two homes: GitHub primary, GitLab backup (owner, 2026-12-16 and 2026-12-26)

**GitHub is primary and GitLab is the backup**, so that losing one account never stops the work again. The move is finished (#433): code, pull requests, tickets, the board and the 🧠 brain queue (tickets labelled `brain:*`, routed by Second) are all on GitHub. GitLab keeps a copy of mainline on the branch `standby/SignalGrid_Alpha`. Every agent, Codex included, follows these rules:

- Merge through a pull request with its checks and review. Never push straight to `SignalGrid_Alpha`, never force-push, and never bypass a ruleset.
- Deliver on GitHub, and only there: one change, one pull request. Never open a merge request on GitLab, and never copy a change there by hand; the backup copy is refreshed from GitHub's mainline.
- The code repository is public. Nothing private goes into a branch, commit message, pull request or comment there: no secrets, no email addresses, no owner quotes, no notes about how work is routed, and no link to a ticket. Name the work as `Work item: ticket #<n>`.
- Before you start, read #190 (live status) and the top of #167 (blockers and owner actions), and skip anything #167 lists as held, claimed or being built.
- The brain's machinery changes only through a brain-queue issue that names you as the builder: `scripts/mac/local-brain/**`, `scripts/second-ops/**`, `docs/agent/task-routing.json`, `.gitlab-ci.yml`, the merge queue and the `brain:*` labels. Never relabel, reroute, close or rebuild a brain job, and never edit the brain's private state on the Mac.
- If GitHub is unreachable, wait and look again. Only when the owner or Second says so on record does work move to the backup, and it comes back the same way. Never rewrite history on either host to make them match.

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

Run the relevant checks before opening or updating a pull request. For standard Review Hub changes, use:

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
PORT=3000 BASE_PATH=/ pnpm run build
# run the vite web build in the cloud or CI; on a Mac `bash scripts/mac/linux-web-build.sh` runs it in a Linux VM
pnpm run proof:intune-entra-posture
pnpm run proof:signalgrid-simulator
pnpm run proof:signalgrid-grid
git grep -nE "SignalGrid is production-ready|SignalGrid replaces|SignalGrid is an Imprivata partner|SignalGrid is MFi certified|autonomous production remediation|replaces ServiceNow|replaces PagerDuty|replaces CrowdStrike|replaces Defender|replaces ControlUp|Imprivata partner|MFi certified|replaces Jamf|replaces Intune|replaces Apple Configurator|replaces GroundControl" -- README.md docs artifacts/signalgrid-review/src || true
git diff --check
```

If an environment limitation prevents a command from running, document the limitation in the pull request description.

## Pull request guidance

Push the branch, then open the pull request into `SignalGrid_Alpha` on GitHub:

```bash
git push -u origin <branch>
gh api -X POST repos/DanFashauer/SignalGrid-Review-Hub/pulls \
  -f title="<title>" -f head=<branch> -f base=SignalGrid_Alpha -F body=@<file>
```

Check the tip subject of `lane/merge-hold` first (`git ls-remote origin refs/heads/lane/merge-hold`, then read the commit subject of that sha). While it starts with `HOLD`, a short Mac window is open and nothing merges into mainline; pushing a branch and reviewing stay allowed. `RELEASE` means mainline is open. The protocol is in `docs/LANE_COORDINATION.md`. Coordination is on issue #70, the review board is #116 and the Mac state report is #130.

Every pull request description should include:

- Summary
- What changed
- Validation performed
- Public-safety note
- Remaining risks or owner decisions
- Screenshots or local QA notes when UI changes are perceptible

Under DR-037 and the owner's current delegation, the repository steward selects bounded source-backed work, claims it visibly and may apply `brain:ready` (`brain:next` queues the job the brain takes next; `[session work]` marks work for a session, not the brain); the owner need not label or press merge for each task. A pull request lands only after the applicable same-head source reviews, full preflight/breadth on that head (for a cloud-built `claude/` branch, the quoted cloud gate evidence), green required checks on GitHub, findings disposition and DR-037 qualification. The review names the head sha it reviewed; a new push needs a new review. The landing job on the Mac tests reviewed pull requests together and merges them; verify ancestry and journals after each landing. Preserve owner-reserved decisions, protections and branches; never force-push or bypass checks. Genuine source review is evidence, never a fabricated approving vote.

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
