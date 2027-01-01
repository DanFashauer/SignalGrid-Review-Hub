# Security answers for the pilot: proposed corrections

**DRAFT, not in use: needs the owner's approval before
[`docs/SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md) is changed or any answer is sent.**

The code has moved since the pack was written. This page holds four replacement rows, ready to approve in one
read, and a recheck of every other row. Pack rows are named by their line number in the pack. Sources were read
at mainline `05eb7b534` on 2026-12-26.

Once the owner approves the rows, a separate change moves them into the pack and removes this page.

## Four replacement rows

### Line 34: what the product does

**Now:** the row names location as one of the things that drives the product.

| Question | Answer | Evidence | Status |
| --- | --- | --- | --- |
| What does the product do? | An access-decision service embedded in the apps your staff already use on shared frontline devices. Before a sensitive action, the host app asks and gets one answer: allow, step_up, restrict or deny. The answer comes from three signals: whether the device is compliant, whether that compliance answer is still current, and whether the device may act on its own authority right now. The host app applies the answer. **Source systems remain the systems of record.** | `docs/POSITIONING.md` § 2, `scripts/launch-profile.mjs` (signal kinds) | Built and gated |

**Why:** the launch profile lists three launch signal kinds and defers location, and the positioning page
corrected the old description.

### Line 60: writing to source systems

**Now:** the row says the core refuses any connector that is not a fixture, by construction.

| Question | Answer | Evidence | Status |
| --- | --- | --- | --- |
| Does the product write to source systems? | No write to any source system exists on the launch surface. A manual posture sync re-applies held records only in fixture mode, with no network call. For a live posture connector, it returns `connector_unavailable` (503) and changes no records, connector status, sync timestamp or sync-run history. The live source is read at startup, and again only if `SIGNALGRID_ESTATE_REFRESH_SECONDS` is set (off by default). Nothing is written to a source system. | `scripts/launch-profile.mjs` (the `/v1/connectors/{id}/sync` entry), `lib/signalgrid-core/src/engine.ts` (`syncConnector`), `lib/api-spec/v1-openapi.yaml` (503 response) | Built and gated |

**Why:** manual replay must not make held live posture records look freshly read. The code refuses that request
before it changes any state; fixture posture replay stays available. Line 60 rechecked on 2027-01-01.

### Line 61: retention and deletion

**Now:** the row says no retention or deletion mechanism exists in any durable store.

| Question | Answer | Evidence | Status |
| --- | --- | --- | --- |
| Data retention and deletion? | **Not available in the running product, and not promised.** No route offers retention, erasure or a per-person export, and no scheduled job runs them. Do not send anything you would need removed. Code for all three exists and is tested in CI, including on a test Postgres database. It has never run on a customer's database, and the tests record a known gap: a run that fails part-way can remove records without an audit entry. Sessions expire, but their rows stay. An operator can export the audit ledger with `db:export-ledger`, for all tenants at once; customers cannot export it themselves. | `docs/DATA_RETENTION_AND_PERSONAL_DATA.md` (2026-09-18 section), `lib/persistence/src/lifecycle.ts`, `scripts/src/decision-store-pg-proof.ts` (section 9) | Code built and gated; not available to customers |

**Why:** the code now exists, so "no mechanism exists" is out of date. The part a customer would rely on is still
missing, so the answer says that first.

### Line 85: step-up

**Now:** the row says no launch route answers a step_up, and that the launch profile declares this as a gap.

| Question | Answer | Status |
| --- | --- | --- |
| Step-up enforcement? | The pilot runs in **shadow mode** and blocks nothing. When the answer is step_up, your app runs the prompt. SignalGrid can then verify the passkey result against the credential enrolled for that person, and records it beside the decision, which is never rewritten. That record is held in memory and is lost on a restart; with Postgres, the audit entry for the successful step-up stays. Enrolled passkeys are also held in memory unless Redis is set up, so without it people must enrol again after a restart. SignalGrid runs no MFA of its own and enforces nothing on the device. | Built and gated (verifying the result), Not built (enforcement) |

**Why:** both step-up routes are now launch routes, and the launch profile no longer declares the gap.

## Every other row, rechecked

"Changed" means that at least one statement in the row no longer matches its source. For those rows the last
column gives the correction to make. They are not written as full replacement rows.

| Line | Row | Result | Source, and what to correct |
| --- | --- | --- | --- |
| 26 | Certifications | Changed, last sentence only | None held, none claimed: still true. The gate looks for a fixed list of phrases, so it cannot fail on "any" such claim. Say "fails the build on a list of known certification phrases". `scripts/docs-sanity.mjs` |
| 27 | Penetration test | Still true | `threat_model.md` has its "Known gaps" section; `docs/company/PILOT_QUESTIONS_AND_ANSWERS.md` question 7 gives the same answer |
| 28 | BAA | Still true | `AGENTS.md`, "Do not add secrets" |
| 35 | Deterministic decisions | Still true, evidence cell changed | `scripts/review-invariants.mjs`. `docs/CI_AND_VALIDATION.md` does not mention the command, so cite the script |
| 36 | Declared product edge | Still true | `scripts/check-launch-profile.mjs` |
| 37 | Enforcement on devices | Still true, evidence cell changed | `docs/POSITIONING.md` § 3. `threat_model.md` does not cover this, so cite the positioning page |
| 43 | Caller authentication | Still true | `lib/enterprise-auth/src/jwt.ts`, `scripts/src/live-idp-proof.ts`, `threat_model.md` "Known gaps" (credential lifecycle) |
| 44 | Authorization per route | Still true | `scripts/check-durable-path-authorization.mjs`. It proves each durable read names a permission, not that it is the right one |
| 45 | Listing routes without signing in | **Changed** | True only in the review setup. In the customer setup, a served route answers 401 and any other path answers 404, so a caller can tell which routes are served. That list is already public in the API contract. `artifacts/api-server/src/lib/profile.ts`, `artifacts/api-server/test/api.test.mjs` |
| 51 | Tamper-evident audit | **Changed** | With Postgres, `/v1/audit` now serves the durable ledger and checks the whole chain; without it, the in-memory chain. Also add the known limit: records deleted from the end are not detected unless the operator gives a minimum count, and `db:verify-ledger` passes an empty ledger, with a notice, unless that count is set. `artifacts/api-server/src/routes/v1.ts`, `docs/BACKUP_AND_RESTORE.md` |
| 52 | Audit check after a restore | Still true | `docs/BACKUP_AND_RESTORE.md` |
| 53 | Explainable decisions | **Changed** | The evidence route returns the facts used, each signal with its freshness, and a digest check. Reason codes and matched rules are on the decision, `/v1/decisions/{id}`. The digest is FNV-1a, not a cryptographic hash, so it does not prove that nobody tampered. `lib/api-spec/v1-openapi.yaml` (`EvidenceSnapshot`, `DecisionRecord`) |
| 59 | Customer data in the repository | Still true | `AGENTS.md`, "Do not add secrets" |
| 67 | Rate limiting | **Changed** | The second limiter counts per caller: by the identity a token names, by the token when it names none, and by address with no token. The global limiter does not count the two health checks, or `/metrics` when `METRICS_TOKEN` is set. The row also says a 429 has the same format as every other error: see line 68. `artifacts/api-server/src/middlewares/rateLimit.ts` |
| 68 | Error format | **Changed** | "Every error a client can receive" is too wide. Say "every error the `/v1` API returns"; that also covers 403, 409, 413 and 500. Outside `/v1`, `/metrics` answers a request without the right token in plain text when `METRICS_TOKEN` is set. In the review setup, some demo routes, such as `/api/integrations/{id}`, leave out `requestId`. `artifacts/api-server/src/middlewares/errors.ts`, `artifacts/api-server/src/app.ts` (`/metrics`), `artifacts/api-server/src/routes/integrations.ts`, `artifacts/api-server/test/api.test.mjs` |
| 69 | Load | Still true, evidence cell changed | `artifacts/api-server/test/load.test.mjs`; a committed result is `artifacts/sim-results/2026-08-12-mac-capacity-baseline.json`. `docs/CI_AND_VALIDATION.md` does not mention the command |
| 75 | SBOM | **Changed** | It does not cover every ecosystem: the Python package in `native/macos/signalgrid-mcp/pyproject.toml` is missing, and Maven lists direct dependencies only. One development-only npm package has no licence entry; the gate names it and passes. CI also builds a separate SBOM of the API image. `artifacts/sbom/cyclonedx.json`, `.github/workflows/supply-chain.yml` |
| 76 | Dependency scanning | Still true, incomplete | Dependabot runs monthly. The row can add that CI scans the API image for known vulnerabilities, and a daily job fails on a critical one that has a fix. `.github/dependabot.yml`, `.github/workflows/scheduled-verification.yml` |
| 77 | Static analysis | **Changed** | CodeQL runs on pull requests, on pushes to the main branch and weekly, not on every push. It covers JavaScript and TypeScript, and leaves out the vendor connector code, a generated client and the tests. `.github/workflows/codeql.yml`, `.github/codeql/codeql-config.yml` |
| 83 | Hosted service or SLA | Still true | `docs/DEPLOYMENT_MODELS.md`, `docs/PILOT_PACKAGE.md` "How organizations run it" |
| 84 | Incident response | Still true | `docs/PILOT_SCOPE_SKELETON.md` says no such process is claimed. `SECURITY.md` covers reporting a vulnerability, which is a different thing |

## For the owner to know

- **Line 60:** a manual sync of a live posture connector now returns 503 without changing state. Source reads
  happen at startup, and again only if `SIGNALGRID_ESTATE_REFRESH_SECONDS` is set (off by default); fixture posture replay stays available.
- **Line 51:** the launch profile, the threat model and the backup page still say the durable ledger has no route.
- **Line 61:** the retention page still says the SQL has not run on a live database. CI now runs it on a test one.

## Claim trace

The recheck table above carries its own sources. This table covers the four replacement rows.

| Line | Statement | Source |
| --- | --- | --- |
| 34 | An access-decision service embedded in the apps staff already use; four answers; three signals; the app applies the answer | [`POSITIONING.md`](../POSITIONING.md) § 2 |
| 34 | The three signals are launch; location is deferred | [`launch-profile.mjs`](../../scripts/launch-profile.mjs), `signal-kinds` |
| 34 | Source systems remain the systems of record | [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md) line 34, unchanged; [`POSITIONING.md`](../POSITIONING.md) § 3 |
| 60 | No write to a source system on the launch surface | [`launch-profile.mjs`](../../scripts/launch-profile.mjs), `/v1/connectors/{id}/sync` |
| 60 | A manual fixture posture sync re-applies held records with no network call | [`engine.ts`](../../lib/signalgrid-core/src/engine.ts), `syncConnector`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `runPostureSync` |
| 60 | A manual live posture sync returns 503 without changing state; the source is read at startup, and again only if `SIGNALGRID_ESTATE_REFRESH_SECONDS` is set (off by default) | [`engine.ts`](../../lib/signalgrid-core/src/engine.ts), `syncConnector`; [`v1-openapi.yaml`](../../lib/api-spec/v1-openapi.yaml), `/v1/connectors/{id}/sync`; [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `estateRefreshSeconds` |
| 61 | No route and no scheduled job | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), 2026-09-18, "What has NOT changed" |
| 61 | Code for retention, erasure and export exists | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), `applyRetention`, `eraseSubject`, `exportSubject` |
| 61 | Tested in CI, including on a test Postgres | [`review-hub-ci.yml`](../../.github/workflows/review-hub-ci.yml), `proof:data-lifecycle` and `proof:decision-store-pg` |
| 61 | Never run on a customer's database | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "How organizations run it": no customer deployment exists yet |
| 61 | A part-way failure can remove records without an audit entry | [`decision-store-pg-proof.ts`](../../scripts/src/decision-store-pg-proof.ts), section 9c, "KNOWN GAPS" |
| 61 | Sessions expire but rows stay; ledger export is an operator command with no tenant filter | [`DATA_RETENTION_AND_PERSONAL_DATA.md`](../DATA_RETENTION_AND_PERSONAL_DATA.md), "The one-paragraph truth" and "What this means for claims" |
| 85 | The pilot is shadow mode and blocks nothing | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| 85 | The app runs the prompt; SignalGrid verifies the passkey result; no MFA of its own; the decision is never rewritten | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| 85 | Both step-up routes are launch routes | [`launch-profile.mjs`](../../scripts/launch-profile.mjs), `/v1/decisions/{id}/step-up/challenge` and `/v1/decisions/{id}/step-up` |
| 85 | The recorded result is in memory, not in the database | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `GET /v1/decisions/:id`: "the durable store holds decisions and evidence only" |
| 85 | With Postgres, the audit entry for a successful step-up stays | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `POST /v1/decisions/:id/step-up`: `security.webauthn.step_up.success`; [`index.ts`](../../lib/audit/src/index.ts), `appendAuditRecord` |
| 85 | Enrolled passkeys are in memory unless Redis is set up | [`store.ts`](../../lib/webauthn/src/webauthn/store.ts), "In-memory fallback" and "CREDENTIAL RECORDS ARE DURABLE"; [`DEPLOYMENT.md`](../DEPLOYMENT.md), `REDIS_URL` |
| 85 | The gap was closed | [`LAUNCH_PROFILE.md`](../LAUNCH_PROFILE.md) "The gaps" |
