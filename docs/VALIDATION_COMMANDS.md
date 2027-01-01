# Validation commands

Run these commands from the repository root before opening or updating a standard Review Hub pull request.

## Solution status summary

```bash
node scripts/status-summary.mjs            # fast gates (seconds)
node scripts/status-summary.mjs --full     # + preflight (typecheck, build, all proofs, browser E2E)
pnpm run status -- --write                 # writes docs/STATUS.md: what exists and how far it was tested
```

(An earlier version of this block said `node scripts/status-summary.mjs --md > STATUS.md`.
The script reads only `--full` and `--write` — `grep -n argv scripts/status-summary.mjs` —
so that line produced an untracked repo-root `STATUS.md` holding the plain report: a
second, unmanaged copy of a file that has one tracked copy (`git ls-files | grep 'STATUS\.md$'`
prints only `docs/STATUS.md`). The same phantom
flag still sits in the script's own header comment, `scripts/status-summary.mjs:7`.)

Emits one paste-ready report of whether the whole system is consistent and current:
repo state versus the base branch, every fast gate, the live-sync manifest and
real-hardware evidence status, and an inventory of proof gates, E2E specs, and CI
workflows. Useful for handing a status update to a reviewer or another agent.

It reports only what it actually ran: every gate is executed live, and anything
skipped is printed as `not run` with its reason rather than omitted or assumed
green. It re-implements no check — it shells out to the same gates CI and
`preflight` use, so it cannot drift from them. A non-zero exit means a gate failed.

## Install dependencies

```bash
pnpm install --frozen-lockfile
```

Installs the exact dependency graph from `pnpm-lock.yaml`.

## Typecheck

```bash
pnpm run typecheck
```

Runs TypeScript checks for libraries, scripts, and artifact workspaces.

## Production build

```bash
PORT=3000 BASE_PATH=/ pnpm run build
```

Builds the Review Hub surfaces with the environment values expected by CI.

## Intune / Entra posture proof

```bash
pnpm run proof:intune-entra-posture
```

Validates the deterministic Intune / Entra posture proof fixture path.

## SignalGrid simulator proof

```bash
pnpm run proof:signalgrid-simulator
```

Validates deterministic simulator scenarios, decisions, routed actions, and audit evidence.

## SignalGrid grid proof

```bash
pnpm run proof:signalgrid-grid
```

Validates the deterministic SignalGrid grid proof harness.

## Microsoft Graph sandbox proof

```bash
pnpm run proof:microsoft-graph-sandbox
```

Validates the deterministic Microsoft Graph / Entra / Intune sandbox connector fixture path.

## Connector emulator proof

```bash
pnpm run proof:connector-emulator
```

Validates the deterministic cloud connector emulator harness, route metadata, approval gates, and proof hash output.

## Estate server walk

```bash
pnpm run walk:estate-server                # the real server, with a database, five checks
pnpm run walk:estate-server --self-check   # the same checks against a pretend server: they can fail
```

The first command starts the built API server the way a customer would: a new database, the
migrations, the least-privileged database role, and access tokens made for this run. It asks for
decisions, stops everything and removes the database. Exit 0 means all five passed:

1. one decision for each of `allow`, `step_up`, `restrict` and `deny`;
2. the same decision numbers in the decision record and the audit log, and the ledger check passes;
3. the numbers are still there after the server is restarted;
4. an unknown device and an unknown person are never allowed;
5. a demo key is refused, and `/v1/keys` hands out none.

**The devices and people are samples.** The server reads them from a stand-in for Microsoft Graph
on the same computer; no real tenant or device is read.

It needs one of these:

- a Postgres server program on the computer (macOS: `brew install postgresql@16`; Debian:
  `apt-get install postgresql`). The walk starts one of its own and removes it;
- or `DATABASE_URL` of a throwaway server with `SIGNALGRID_DB_DISPOSABLE=1`. The run changes the
  password of the role `signalgrid_runtime` there, and the server may not hold another migrated
  database.

`--self-check` needs no Postgres. Each pretend server breaks one rule and must turn its check red.

Both have run on macOS and on Linux. No automatic lane runs them yet.

## iPhone connection test

```bash
pnpm run test:iphone-way
```

Starts `scripts/mac/iphone-way.sh`, the encrypted way from one test iPhone to the API server on a
Mac in the same network, and checks it with real connections. With the test certificate authority
trusted the connection works; without it, over plain http or under a wrong name it is refused. One
pretend phone signs in and gets a decision, a second one gets nothing. After the script ends,
nothing listens and its temporary folder is gone.

It builds the API server first and needs a local network address. The people and devices are
samples, and no iPhone takes part. It has run on macOS and on Linux. How to connect a real test
iPhone: [One test iPhone, one Mac, one network](IPHONE_TEST_CONNECTION.md).

## Phase gate

```bash
pnpm run phase:gate
```

Classifies the PR/base diff as GREEN, YELLOW, or RED when `PHASE_BASE_REF`/`PHASE_HEAD_REF` or GitHub pull request environment variables are available, then falls back to the local worktree. The output includes `changedSource=pr-diff` or `changedSource=local-worktree` and accounts for docs-only status, workflows, scripts, proof/runtime changes, unsafe file paths, and unsafe-claim matches. GREEN requires a clean unsafe-claim scan; disclaimer, scanner, or guardrail matches are at least YELLOW for manual review.

## Phase summary check

```bash
pnpm run phase:summary-check
```

Validates a PR summary against the live `.github/pull_request_template.md` headings: Summary, What changed, Validation, Public-safety note, Remaining risks. `PHASE_SUMMARY_FILE` is REQUIRED: unset, blank, the archived `docs/AUTOMATION_PHASE_TEMPLATE.md`, a missing or empty file, and the PR template left unfilled all exit 1. CI writes the PR body to a file and passes it (plan row 143). Locally: `PHASE_SUMMARY_FILE=path/to/body.md pnpm run phase:summary-check`.

## Unsafe claim scan

```bash
git grep -nE "SignalGrid is production-ready|SignalGrid replaces|SignalGrid is an Imprivata partner|SignalGrid is MFi certified|autonomous production remediation|replaces ServiceNow|replaces PagerDuty|replaces CrowdStrike|replaces Defender|replaces ControlUp|Imprivata partner|MFi certified|replaces Jamf|replaces Intune|replaces Apple Configurator|replaces GroundControl" -- README.md docs artifacts/signalgrid-review/src || true
```

Review any matches manually. Explicit disclaimers, guardrail language, and validation-command examples are acceptable; direct affirmative claims are not.

## Whitespace and patch hygiene

```bash
git diff --check
```

Fails on whitespace errors that should be fixed before review.
