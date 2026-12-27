# Pilot mid-point check-in

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

The mid-point check-in is the last planned meeting before the results readout, so it is the last planned chance to
repair a pilot that has stopped collecting. Part A is for the owner, the day before. Part B is the agenda for both
sides. **Before a customer sees this page, remove Part A and the claim trace.** A filled-in copy holds customer
details, so keep it out of this repository, which is public.

## Part A: the day before (owner only)

### 1. Is evidence still arriving?

First save the answer to `GET /v1/context`. `assurance.signalSource` must say `live`. If it says `fixtures`, the
decisions used sample data. Then read `GET /v1/connectors`, and open the server log.

**Count a read only if the server log shows it.** The two lines that show one are `estate core: posture read at boot`
(the read at start) and `estate core: posture refreshed` (each later read).

| Check | Write down |
| --- | --- |
| How often the source should be read (`SIGNALGRID_ESTATE_REFRESH_SECONDS`) | `________` |
| `timestamp` in the answer (the current time) | `________` |
| Time of the newest of those two log lines (the last real read) | `________` |
| Time between the last real read and the current time | `________` |
| `skippedOwnerless` in that same log line (devices left out because they have no user) | `________` |
| `lastSyncAt` of the pilot's source, to compare | `________` |

If the time since the last real read is clearly longer than the reading interval, collection has stopped. If no interval is set, the source
is read once, when the server starts, and never again.

**Do not rely on `lastSyncAt` alone.** A manual sync (`POST /v1/connectors/{id}/sync`, or the sync button on the
console's connector page) does not read the source. It applies the records the server already holds again. It still
moves `lastSyncAt`, can leave `status` at `healthy`, and adds a sync run. If `lastSyncAt` is more than a few seconds
later than the last real read, a manual sync is the likely cause. Do not use the button during the pilot.

**Do not rely on `status` either.** When a read fails, for example because the access token has expired, no new sync
run is recorded and `status` keeps its last value, so it can still say `healthy`. A read that did finish can
set `status` to `degraded` for one of two reasons, and each needs its own repair:

- **It brought back no records.** Check the source and the access it gives.
- **It skipped at least one record,** because the server does not know that device or user. A device enrolled after
  the server started is one example. Restarting the server reads the list again, but without a database a restart
  also loses the decisions, so save them first.

**Check for devices without a user.** The server leaves out every device that has no user in the source, and a shared
device may well have none. This happens before the sync, so `status` can still say `healthy`. The only trace is
`skippedOwnerless` in the log line. Above 0, it means that devices were left out, but not which ones. A 0 is not proof
either: if the source gives a blank user instead of none, the device is not counted. So look up each pilot device in
the source, whatever the number is:

- **Every pilot device is listed there with a user.** Any device left out is not in the pilot. Write down who checked
  and when: `________`
- **A pilot device has no user, or is not listed.** The pilot is not watching it, and the source does not pass. Name the
  device in Part B, "Any gap in collection". If the customer gives it a user, the server still has to be restarted
  before it knows the device, so save the decisions first.

Do not use a total for this check. `subjects` and `recordsProcessed` can look right while a pilot device is missing,
because the source may also return devices outside the pilot.

The source passes only if all of these are true:

- The last real read is recent.
- `status` is `healthy`. A `posture refreshed` line has its own `status`, which must also be `success`.
- In a `posture read at boot` line, `subjects` is above 0. A first read that finds no devices still says `healthy`.
- Every pilot device was found in the source with a user, whatever `skippedOwnerless` says.

If the log is missing, or does not show these lines and counts, the source does not pass.

### 2. Is the record complete so far?

| Check | Result | If it fails |
| --- | --- | --- |
| `metrics.window.capped` in `GET /v1/metrics` is `false` | `________` | The server's memory has dropped its oldest decisions. Without a database they are gone |
| `total` in `GET /v1/decisions` equals the number of decisions returned | `________` | With a database, the list holds only the newest 100. The rest are stored but not listed |
| The server has not restarted since the pilot began | `________` | Without a database, every earlier decision is gone, and neither check above shows it |
| The host app asks for decisions through a route that saves them | `________` | With a database, decisions made through `POST /v1/app-workflows/evaluate` and `POST /v1/app-workflows/complete-step-up` are not saved, and `total` does not count them |

### 3. Which questions can be answered today?

Copy the status from the [results report template](PILOT_RESULTS_REPORT_TEMPLATE.md), section 3, into Part B. Today
questions 1 and 3 are measured, question 4 is measured only for the fields the source reads, question 5 is measured
by hand, and questions 2 and 6 are not available.

### 4. If collection stopped, from when to when?

| From (last real read in the server log) | To (first real read after it, or "still stopped") | Cause, if known |
| --- | --- | --- |
| `________` | `________` | `________` |

Take both times from the server log, which also names each failed read. Do not take them from
`GET /v1/connectors/{id}/sync-runs`: that list also holds manual syncs, which read nothing, and a restart clears it.
Repair the source before the meeting if you can. **The final report must show this gap.**

### 5. Open point: success measure zero

[`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) promises zero unknown-to-trusted escapes, and no route counts them today.
The results template, section 4, gives a count by hand and explains when there is nothing to test. Part B leaves this
out. If the customer asks, say that it is not counted yet.

## Part B: agenda (both sides)

**These are interim results. They are not a verdict on the pilot.**

### 1. What was watched so far

| Item | Filled in at the meeting |
| --- | --- |
| Dates covered so far | `________` to `________` |
| Shared endpoints in the pilot | `________` |
| The one workflow | `________` |
| The one device-management source (read-only) | `________` |
| Mode | Shadow mode: nothing was blocked. Confirmed with the app's owner by `________` on `________` |

### 2. Any gap in collection

Say this before any result. If there was no gap, write "none found".

- From `________` to `________`, no new device evidence arrived. Cause: `________`. Repaired on: `________`
- Decisions missing from the record: `________`

### 3. What we see so far

Write one status for each question: "measured", "measured by hand" or "not available today". Where it is "not
available today", the result stays blank.

| # | Question | Result so far | Status |
| --- | --- | --- | --- |
| 1 | How many devices had FRESH management evidence when it counted? | `________` | `________` |
| 2 | How often did local evidence disagree with your system of record? | `________` | `________` |
| 3 | How many "healthy" devices were actually stale? | `________` | `________` |
| 4 | How often was the context a decision needed simply missing? | `________` | `________` |
| 5 | How fast can an operator understand WHY a verdict changed? | `________` | `________` |
| 6 | After a fix, could recovery be verified automatically? | `________` | `________` |

### 4. What you see

- Did any verdict surprise you? `________`
- Was any reason unclear? `________`
- Did anyone on the floor notice the pilot? `________`

### 5. Decide together

- [ ] Continue as it is
- [ ] Change the scope: `________`
- [ ] Stop. You can end the pilot with one email, at any time

### 6. The results readout

Date: `________` Attendees: `________`

---

## Claim trace (remove before a customer sees this page)

| Part | Statement | Source |
| --- | --- | --- |
| Top | The pilot has one setup session, one mid-point check-in and one results readout | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What it costs you" |
| A1 | The server says whether its signals are `live` or `fixtures` | [`assurance.ts`](../../artifacts/api-server/src/lib/assurance.ts), `signalSource` |
| A1 | The source is read again only if the interval is set; otherwise once, at start | [`DEPLOYMENT.md`](../DEPLOYMENT.md), row `SIGNALGRID_ESTATE_REFRESH_SECONDS` |
| A1 | A failed read is logged, and no sync run is recorded | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), the `catch` in the refresh loop |
| A1 | A refused request to Microsoft, such as one with an expired token, makes the read fail | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `getAllPages` throws when the answer is not a success |
| A1 | `status` keeps its last value when a source stops answering | [`METRIC_STANDARDS.md`](../METRIC_STANDARDS.md), "What the series hold, and not an outage detector" |
| A1 | A finished read is logged, at the start and on each later pass, and the later line gives its status | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), "posture read at boot" and "posture refreshed" |
| A1 | A manual sync applies the held records again without reading the source, and moves `lastSyncAt` | [`engine.ts`](../../lib/signalgrid-core/src/engine.ts), `syncConnector`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), the `putConnector` call |
| A1 | The console has a button for a manual sync | [`ConnectorSetup.tsx`](../../artifacts/signalgrid-app/src/pages/ConnectorSetup.tsx), `runSync` |
| A1 | A later read with no records, or any read with a skipped record, sets `degraded` | [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `const clean` |
| A1 | A first read with no records still sets `healthy`; the start line gives the count | [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `confirmedNothing` needs an earlier run; [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `subjects` |
| A1 | A device the source starts reporting after the start is skipped | [`DEPLOYMENT.md`](../DEPLOYMENT.md), row `SIGNALGRID_ESTATE_REFRESH_SECONDS` |
| A1 | A device with no user is left out before the sync and only counted, so it does not set `degraded` | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `toEstateSubjects` and `skippedOwnerless` |
| A1 | A device counts as having a user if the source gives a user ID or a sign-in name for it, even a blank one | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `subjectId` in `fetchPosture` |
| A1 | Both log lines give the number of devices left out | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `skippedOwnerless` in "posture read at boot" and "posture refreshed" |
| A1 | `subjects` and `recordsProcessed` count every device with a user, in the pilot or not | [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts), `listManagedDevices` has no filter; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `recordsProcessed` |
| A2 | `capped` means the memory has dropped older decisions | [`v1-openapi.yaml`](../../lib/api-spec/v1-openapi.yaml), `/v1/metrics`; [`store.ts`](../../lib/signalgrid-core/src/store.ts), `maxDecisionsPerTenant` |
| A2 | With a database, the list holds the newest 100 and `total` counts every stored decision | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `listDecisions` and `countDecisions` |
| A2 | Without a database, a restart loses the decisions | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), the note on the in-memory core's decisions |
| A2 | The two app-workflow routes decide without saving to the database | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts): `saveDecision` is called in the evaluate, authorize and session-start routes only |
| A3 | Which questions can be answered today | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md) § 3 |
| A4 | Sync runs, manual ones included, are listed by a route and held in memory | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `/v1/connectors/:id/sync-runs`; [`store.ts`](../../lib/signalgrid-core/src/store.ts), `syncRuns` |
| A5 | The pilot page sets the target for escapes at zero | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "Success measure zero" |
| A5 | The served metrics have no count of escapes | [`metrics.ts`](../../lib/signalgrid-core/src/metrics.ts) |
| B1 | One workflow, one read-only source, shadow mode, nothing blocked | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" and "How organizations run it" |
| B3 | The six questions, word for word | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| B5 | One email ends the pilot | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
