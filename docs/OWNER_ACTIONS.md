# Owner-only actions

**The current list of what waits on you is the `owner-actions` block of
#167 on the private ticket board on GitHub.** This page explains individual steps and keeps the record.

The items below are the steps that require **you** — they need repo-admin /
account permissions an automated agent doesn't hold, or a judgment call that's
yours to make. Each says why it needs you and exactly what to click. (The build
backlog itself lives in `docs/BUILD_BACKLOG.md` and its Now section says what
is done versus held; this file used to open by claiming the backlog was
finished, which stopped being true the moment new work was filed.)

Order doesn't matter much; #1 is the one worth doing soon. #2 and #4 are done
(verified 2026-11-17) and are kept below as a record.

---

## 1. Point the repo "Website" field at the live console (2 min)

**Why you:** editing a repo's metadata is an owner/admin setting; there's no API
the agent is authorized to use for it.

- GitHub → this repo → **About** (gear icon, top-right of the repo home) →
  **Website**.
- The old `replit.com` link is already gone. Read on 2026-11-11 with
  `gh repo view --json homepageUrl`: the field holds
  `https://danfashauer.github.io/work/signalgrid.html`. The owner said the same day
  that the Replit project no longer exists. Nothing is owed here unless the field
  should point at this repository's own Pages URL instead:
  `https://danfashauer.github.io/SignalGrid-Review-Hub/`
- Pages is enabled with source "Deploy from a branch", and that branch build
  FAILED on every push from 2026-08-23 (PR #263) to 2026-09-26: Jekyll dies on
  Liquid braces inside vendored skill files. The root URL served a 2026-08-23
  render of the README the whole time. A root `.nojekyll` (this change) stops
  the failing build; the root URL then returns 404 until a site is deployed.
- To publish the real site: Settings → Pages → Source → "GitHub Actions", then
  run the `.github/workflows/pages.yml` workflow once (it builds and deploys
  the marketing site and the on-device demos). Owner-only: repository settings.

## 2. Retire the two legacy repos — DONE (verified 2026-11-17)

No further merge or archive action is owed. Keep both repositories and their
history as they are. A GitHub API read on 2026-11-17 showed:

- **DEV**: PR **#110** merged 2026-08-20 as `7952a982`, and the repo is
  `archived: true`.
- **SignalGrid**: PR **#1** merged 2026-07-19 as `c0dd5da6`, and the repo is
  `archived: true`.

> VaultLens is a separate side project — leave it as-is.

## 3. Choose the default branch (2 min)

**Why you:** the default branch is the public face of the repo; which tier is
"default" is a product decision, not something to guess.

**There is nothing to choose between any more, and that is the correction.** The
promotion refs `dev`, `alpha`, `beta` and `prod` were **pruned** — all four sit in
`artifacts/sync/merged-branches-to-prune.txt` (lines 4, 5, 63, 65, each at the same
tip `7ee88ef`), and `docs/BRANCH_HYGIENE.md` gives the reason: they had not moved
since 2026-07-15 and nothing in CI or the compose files referenced them, so as stale
pointers they implied a promotion flow this repo does not run. `SignalGrid_Alpha` is
the working base and the only long-lived ref. Verified 2026-09-02 with
`git ls-remote --heads origin`.

This section has now been corrected twice for the same class of error. It first
claimed the four refs tracked the current build; the correction said they existed
but were pinned to the `Merge PR #65` commit — accurate on the day it was written,
and false once they were pruned. A pruned ref is recoverable in one command
(`git push origin 7ee88ef:refs/heads/<name>`), so recreating the pipeline is still
an owner decision; it is just no longer a decision about which EXISTING branch is
default. There is no workflow left to ask: **Promote Tier**
(`.github/workflows/promote.yml`) was retired 2026-09-02 along with the branches it
dispatched against. For live state run `git ls-remote --heads origin` rather than
trusting a number here, which would go stale the same way.

> Separately, and **not** something you need to fix: this repository does not let
> GitHub Actions open pull requests (*Settings → Actions → General → Workflow
> permissions*), which is GitHub's default and the safer posture. It is recorded
> here because it constrains any replacement promotion workflow: a job-level
> `pull-requests: write` grant cannot override it, so such a workflow must hand back
> a `compare/...?expand=1` link instead of opening the PR itself.

That makes this a decision about the *pipeline*, not just a label. Pick under
**Settings → General → Default branch**:

- Keep **`SignalGrid_Alpha`** as default and treat the tier branches as dormant —
  honest, and worth then deleting them so they stop implying a live pipeline; or
- Recreate `dev`, switch the default to it and fast-forward the tier branches,
  which reconnects the promotion model end to end (work lands at the entry point).
  This also means writing a replacement promotion workflow; or
- Switch to **`prod`**/`beta` so the default reflects the promotion model's stable
  end — see `docs/REPO_LAYOUT.md` for the tier map. Note this only helps once the
  tiers are actually fed; on today's refs it would make a stale commit the repo's
  public face.

After a change, update branch-protection to match (below).

## 4. Branch protection for the default branch — ACTIVE (verified 2026-11-17)

No protection setup and no bypass is requested. A GitHub API read on 2026-11-17
showed ruleset `25774497` ("Brain canonical CI and approval gate") as
`active`, scoped to `refs/heads/SignalGrid_Alpha`. It requires a pull request
and ten status checks in strict (up-to-date) mode, and it blocks deletion and
non-fast-forward pushes. The rules endpoint for the branch lists exactly those
rule types from that ruleset. Any future change to this policy still needs your
explicit word, a genuine source review and every DR-037 condition.

## 5. Delete stale/merged branches (1 min)

**Why you:** housekeeping; harmless but tidy.

- On the **Branches** page, delete any leftover `codex/…` branch(es) from the
  earlier closed PRs.
- `SignalGrid_Alpha` should stay — the working base and the only long-lived ref. (Until 2026-09-06 this line also said the tier branches `dev/alpha/beta/prod` should stay; they were pruned — see item 3 above.)

---

## History: what was waiting on 2026-08-17 (not the current list)

The current list is the `owner-actions` block of #167 on the ticket board, and only
there. This section is kept as a record of that day. Struck-through items are
done, except for one part of item 2. Moving the rest here did not close it:

- **Item 2 is done except for the ruleset bypass for `dependabot/**` refs, which
  may still be open.** It was not checked on 2026-12-25. Treat it as open until
  #167 says otherwise.
- **Item 4 names two queued requests.** On 2026-12-25
  `node scripts/check-sim-requests.mjs` lists neither as pending; the one it lists
  is newer.

1. ~~Merge PR #206~~ **DONE 2026-08-18** — merged as `5301efa` with all 13
   checks green; the day's work (Fleet live end-to-end, the collector, the
   website truth pass, intake rows 81–91) is on the default branch.
2. ~~The Dependabot queue~~ **CLEARED 2026-08-18** — all nine dependency PRs
   merged the same afternoon your rebase comment fired: #211 (the 51-update
   group superseding #163), the three CI-action bumps (#208-#210), and the five
   npm majors — express-rate-limit 8, chokidar 5, uuid 14, the pino 10 +
   pino-http 11 pair (CI proved those two are only type-compatible together,
   so one PR carried both and #160 closed superseded), and vite 8 with the
   Rolldown native-binary policy (three Codex findings confirmed and fixed
   in-branch: a stale-catalog rollback, missing Rolldown guardrails, and a
   win32-binding regression the desktop lane's windows CI depends on).
   One durable item remains from the episode — the agent unblocked the SBOMs:
   the supply-chain workflow's self-heal step regenerated the SBOM but was
   REJECTED pushing it — a repository ruleset protects `dependabot/*` refs from
   the Actions token (GH013 "Cannot update this protected ref"), which is why
   every Dependabot PR's SBOM check has been red by construction. The agent's
   own credentials could push, so #211 is fixed; for future dependency PRs to
   self-heal without an agent in the loop, **add a ruleset bypass for the
   github-actions app on `dependabot/**` refs** (Settings → Rules → Rulesets),
   or the SBOM-fix step will keep failing on every bot PR. (An earlier
   version of this entry carried the pre-merge triage playbook for the six
   major-version PRs — merge order, per-PR gate evidence, rebase notes. All
   six merged the same day, so the playbook was instructions for work already
   done; the virtual team's PM shift caught the contradiction and it is gone.
   The ruleset-bypass ask above is the one thing from the episode still
   waiting on you.)
3. ~~Company vs product separation~~ **RATIFIED 2026-08-18** — one repository
   with the explicit boundary (`docs/COMPANY_VS_PRODUCT.md`); the split
   triggers stay recorded there for the day one fires.
4. **At the Mac:** `pnpm run sim:run-requests` — two requests are queued
   (post-merge baseline, then the Fleet lab). The cloud lane already covered
   the free-Fleet half live; what only your machine can add is the Docker-on-Mac
   op and anything using your Premium license (the team-policy branch is the
   one unverified path). The license never leaves your machine.

## What came OFF this list on 2026-08-19, and why

You said: *"explain exactly what I need to decide on and why fight me in that
when I know you will make the right call."* That was a fair challenge, and
re-reading this board against it, most of what sat here was not a decision only
you could make — it was reversible technical work wearing a governance label.
Four items moved to the team under the delegated authority now recorded in
`docs/VIRTUAL_TEAM.md`:

- **Launch-profile v4 classification, the connector-family classifications,
  and the standing decisions** → `docs/DECISION_RECORDS.md`. The families all
  resolved to DEFER on evidence, and the strongest reason is that **you had
  already decided this**: intake row 55 records your own sequencing boundary
  ("the launch path remains Entra + Intune → one shared-device workflow → one
  customer-approved sandbox → one live decision loop"). Asking you to classify
  five expansion families one at a time was asking you to re-answer a policy
  you had set. `tenant:admin` and the retention default are decided there too,
  each with its reversal path.
- **The technical review of `SECURITY_QUESTIONNAIRE_PACK.md` and
  `PILOT_SCOPE_SKELETON.md`** → the compliance-analyst role. Checking whether
  those drafts overstate what the tree can evidence is engineering work. Only
  the **sign-off** is yours, and that stays yours — Claude Code does not
  guarantee HIPAA/SOC 2, and a human compliance review is required, not
  optional.
  **DONE 2026-08-19 — the questionnaire pack is accurate.** Every one of its 12
  cited files and 3 cited commands resolves, and the two claims an assessor
  would probe hardest were checked against the code rather than taken on trust:
  `docs-sanity.mjs` really does carry a denylist of would-be certification
  boasts (the SOC 2, FedRAMP, CMMC and Common Criteria phrasings all sit in it,
  quoted at `scripts/docs-sanity.mjs:75-94`), and the API suite really does
  assert 401-before-404 from *both* sides, so an unauthenticated prober cannot
  enumerate routes. That first claim then proved itself the hard way: an earlier
  draft of this very paragraph quoted the denylisted phrases verbatim, and the
  gate failed the build on it. The control is real enough to bite the person
  documenting it. Nothing overstated, and the "Not built, not
  claimed" rows are honest. **It is ready for you to read and sign.** The shift
  also closed a gap it found on the way: cited *paths* were gated but cited
  *commands* were not, so a renamed script could silently falsify the document
  a security assessor reads — `scripts/check-cited-commands.mjs` now gates all
  130 of them (as written; 203 as of 2026-12-25 — `node scripts/check-cited-commands.mjs`
  prints the current count).

Two of the four standing decisions — the **graph-default flip** and
**shadow-mode step-up** — are recorded as still open in `DECISION_RECORDS.md`,
because the records behind those board labels were not located in that pass
and deciding them from the label alone would be inventing an answer. They are
team work, not yours.

**Everything left on this list needs your hands, not your judgement**: a
setting only a repo admin can change, a repository only you can archive, or
your physical Mac. Where a choice is involved (the default branch), the
recommendation is written next to it — you are approving a call, not making
one from scratch.

## Not needed yet (future, when you go past the demo)

These aren't required for the current concept/pre-dev stage — noted so you know
they're deliberate gaps, not oversights:

- **Real vendor connectors / secrets.** Everything is fixture-backed and
  fail-closed by design (`pnpm run safety:check` enforces it). Wiring real Entra/
  Intune/Graph or telematics would mean adding secrets in repo/environment
  settings and flipping connectors off "fixture" mode — a deliberate later step.
- **A real attestation trust store.** WebAuthn attestation statements are now
  verified (`packed`/`fido-u2f`), but there's no root-CA allow-list / MDS check
  yet; add one if/when you enforce specific authenticator models.
- **Custom domain for Pages.** Optional; add a `CNAME` if you want a branded URL.

If you'd like, I can open a follow-up PR for any of the "future" items, or script
the branch/default changes where the API allows — just say which.
