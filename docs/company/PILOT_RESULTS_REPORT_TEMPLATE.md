# Pilot results report: template

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

This is the page a pilot customer would get at the end of the pilot in
[`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md). Every result is blank. A blank stays blank until someone counts it.
Never fill one with an example number.

A filled-in copy holds customer data. Keep it out of this repository, which is public.

## 1. Summary

- **What was watched:** `________`
- **Main finding:** `________`
- **Suggested next step:** `________`

## 2. Scope

| Item | Value |
| --- | --- |
| Dates (first and last decision counted) | `________` |
| Shared endpoints in the pilot | `________` |
| Endpoints with at least one decision | `________` |
| The one workflow | `________` |
| The one device-management source (read-only) | `________` |
| Decisions counted, out of decisions made | `________` of `________` |
| Mode | Shadow mode: nothing was blocked. Confirmed with the host app's owner by `________` on `________` |

Before any number goes in, save the answer to `GET /v1/context`. `assurance.signalSource` must say `live`.
If it says `fixtures`, the decisions used sample data and this report cannot be written from them.

## 3. The six questions

**How to read the status column.** "Measured" means the product records it and the count comes from its
answers. "Measured by hand" means a person runs an exercise and writes down the result. "Not available today"
means the product does not give this number, so the result stays blank.

| # | Question | Result | Status |
| --- | --- | --- | --- |
| 1 | How many devices had fresh management evidence when it counted? | `____` of `____` devices; `____` of `____` decisions | Measured |
| 2 | How often did local evidence disagree with your system of record? | Left blank | Not available today |
| 3 | How many "healthy" devices were actually stale? | `____` of `____` devices | Measured |
| 4 | How often was the context a decision needed missing? | `____` of `____` decisions | Measured |
| 5 | How fast can an operator understand why a verdict changed? | `____` seconds (median), `____` of `____` correct | Measured by hand |
| 6 | After a fix, could recovery be verified automatically? | Left blank | Not available today |

### How each one is counted

Questions 1, 3 and 4 use the same two routes. List the decisions with `GET /v1/decisions`, then read each one
with `GET /v1/decisions/{id}/evidence`. The fields below are inside `evidence.evidence` in that second answer.
Count a decision only if the answer also says `verified: true`; list the others separately. Devices are counted
by the different `deviceId` values on the decisions.

**1. Fresh evidence.** A decision counts when `postureFreshness` is `fresh`, which means the last check-in was
at most 24 hours old. A device counts when every one of its decisions was fresh. "When it counted" means at the
moment of a decision, so a device with no decision is not in this number.

**2. Local evidence against the record.** The evidence has no field that compares the two, and the pilot reads
one source. Do not use `retainedAccusations` for this. It keeps the different values one reading could have
had, and it also appears for a stale device whose sources never disagreed.

**3. Healthy but stale.** A device counts when at least one decision has `deviceCompliance` as `compliant` and
`postureFreshness` as `stale` (more than 24 and up to 72 hours old) or `expired` (older than 72 hours). Give
the two groups separately. The total is devices with at least one `compliant` decision.

**4. Missing context.** A decision counts when at least one of these fields has the value shown:

| Field | Counts as missing |
| --- | --- |
| `identityEnabled`, `deviceCompliance`, `deviceManaged`, `deviceEncrypted`, `osSupported` | `unknown` |
| `postureFreshness` | `missing` or `unknown` |
| `managementHealthState` | `unknown` |
| `localAuthorityState` | `unverified` |

Report the count for each field too, so the reader sees which context was missing. Two mistakes to avoid:

- Do not use `criticalSignalsPresent`. It is also `false` for a stale device, so it mixes old with missing.
- Do not count every `unknown` in the answer. It also lists fields for signals that are not shipping, such as
  `batteryHealth` and `benchmarkSelection`. Those would make every decision look incomplete.

**5. Understanding a changed verdict.** The product does not record this. At the readout, show an operator
real decisions from the pilot where the answer for a device changed. Start the clock when the evidence is on
the screen and stop it when the operator says why. Compare that with the decision's `reasonCodes`. Report the
median time, how many were right, and how many operators and decisions were used.

**6. Automatic recovery check.** The code that checks whether a fix landed exists and is tested, but no route
serves it. A later decision with fresh evidence shows that the device checked in again. It does not show that a
requested fix worked, so do not report it as this number.

## 4. Success measure zero

| Count | Result | Status |
| --- | --- | --- |
| Decisions with `outcome` as `allow` and `criticalSignalsPresent` as `false` | `____` of `____` `allow` decisions | Measured |
| `allow` decisions with `managementHealthState` as `unknown` or `localAuthorityState` as `unverified` | `____` of `____` `allow` decisions | Measured |

The pilot page sets the target for unknown-to-trusted escapes at zero. The first row must be zero; if it is
not, stop and report it as a fault. The second row can be more than zero. These two signals are not part of
`criticalSignalsPresent`, and the engine can still answer `allow` when one of them was never sent. Report both
rows together, and never describe the first one as proof that no unknown device was trusted.

## 5. Limits of these numbers

- **The metrics window.** `GET /v1/metrics` covers a list held in memory, by default the newest 5,000 decisions
  for each tenant. A restart loses that list. If any total here comes from it, copy its `window`:
  `decisionsConsidered` `________`, `capped` `________`, `maxPerTenant` `________`. If `capped` is `true`,
  say that older decisions are not in the total.
- **The decision list.** With a database, `GET /v1/decisions` returns at most the newest 100 decisions, and
  `total` gives the real count. Without one, it has the same memory limit as the metrics. For a 30 to 45 day
  pilot, save the list and the evidence often enough that no decision is missed. If some were, say how many.
- **Decisions, not time.** Nothing is recorded between decisions, so these numbers do not say how long a
  device was stale.
- **One workflow and one source.** The results describe this pilot. They are not a figure for the whole fleet
  or for other organizations.

Anything else that affected the numbers: `________`

## 6. Claim trace

Every path below is in this repository.

| What the page says | Source |
| --- | --- |
| The six questions, the pilot's size and length, shadow mode, one source, and the target of zero | `docs/PILOT_PACKAGE.md` |
| The server says whether its signals are `live` or `fixtures`, and its answers are advisory | `artifacts/api-server/src/lib/assurance.ts`, `signalSource` and `verdictEffect` |
| The decision, evidence, context and metrics routes are in the first release | `scripts/launch-profile.mjs`, the `launch` list that has `/v1/decisions/{id}/evidence` |
| Evidence is saved with each decision, and the answer says whether it still verifies | `artifacts/api-server/src/routes/v1.ts`, `/v1/decisions/:id/evidence` |
| Fresh is up to 24 hours, stale up to 72, expired after that | `lib/signalgrid-core/src/util.ts`, `FRESH_WINDOW_HOURS`, `STALE_WINDOW_HOURS`, `classifyFreshness` |
| The evidence has no field comparing local evidence with the record | `lib/signalgrid-core/src/types.ts`, `DecisionEvidence` |
| `retainedAccusations` keeps the values a reading could have had | `lib/signalgrid-core/src/evidence.ts`, `retainAccusations` |
| The values that mean "missing" | `lib/signalgrid-core/src/types.ts`, `ComplianceState`, `Freshness`, `ManagementHealthState`, `LocalAuthorityGrantState` |
| `criticalSignalsPresent` is also `false` for stale evidence, and does not cover management health or local authority | `lib/signalgrid-core/src/evidence.ts`, `deriveCriticalSignalsPresent` |
| Only three signal kinds are in the first release | `scripts/launch-profile.mjs`, `signal-kinds` |
| An `allow` on degraded critical evidence is turned into `step_up` | `lib/signalgrid-core/src/policy.ts`, `ALLOW_SUPPRESSED_DEGRADED_EVIDENCE` |
| The engine can answer `allow` when management health or local authority was never sent | `scripts/src/signalgrid-core-proof.ts`, the exemptions `management-health-absence-is-day-one-quiet` and `local-authority-absence-is-day-one-quiet` |
| The recovery check is built and tested | `lib/signalgrid-core/src/verification.ts`; `scripts/src/remediation-verification-proof.ts` |
| No route serves the recovery check | `artifacts/api-server/src/routes/v1.ts`: its two `/v1/remediation` routes list and approve proposals, and neither checks a fix |
| Metrics cover a capped list in memory, 5,000 by default | `lib/signalgrid-core/src/store.ts`, `maxDecisionsPerTenant`; `lib/signalgrid-core/src/metrics.ts`, `window` |
| That list is gone after a restart | `lib/persistence/src/lifecycle.ts`, the note on the in-memory core's decisions |
| With a database, the list route returns at most 100 decisions | `lib/persistence/src/decision-store.ts`, `listDecisions` |
