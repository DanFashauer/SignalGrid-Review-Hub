# Pilot mid-point check-in

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

The mid-point check-in is the last planned meeting before the results readout, so it is the last planned chance to
repair a pilot that has stopped collecting. Part A is for the owner, the day before. Part B is the agenda for both
sides. **Before a customer sees this page, remove Part A and the claim trace.** A filled-in copy holds customer
details, so keep it out of this repository, which is public.

## Part A: the day before (owner only)

### 1. Is evidence still arriving?

First save the answer to `GET /v1/context`. `assurance.signalSource` must say `live`. If it says `fixtures`, the
decisions used sample data. Then read `GET /v1/connectors`.

| Check | Write down |
| --- | --- |
| How often the source should be read (`SIGNALGRID_ESTATE_REFRESH_SECONDS`) | `________` |
| `timestamp` in the answer (the current time) | `________` |
| `lastSyncAt` of the pilot's source | `________` |
| Time between the two | `________` |

If that time is clearly longer than the reading interval, collection has stopped. If no interval is set, the source
is read once, when the server starts, and never again.

**Do not rely on `status`.** When a read fails, for example because the access token has expired, no new sync run is
recorded and `status` keeps its last value, so it can still say `healthy`. The opposite also happens: a read that
brought back no records moves `lastSyncAt` and sets `status` to `degraded`. The source passes only if the time is
recent **and** `status` is `healthy`.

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

| From (last good sync run or `lastSyncAt`) | To (first good sync run after it, or "still stopped") | Cause, if known |
| --- | --- | --- |
| `________` | `________` | `________` |

`GET /v1/connectors/{id}/sync-runs` lists the reads that finished. It is held in memory, so a restart clears it; the
server log also names each failed read. Repair the source before the meeting if you can. **The final report must show
this gap.**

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
| A1 | A read with no records moves `lastSyncAt` and sets `degraded` | [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `confirmedNothing` and the `putConnector` call after it |
| A2 | `capped` means the memory has dropped older decisions | [`v1-openapi.yaml`](../../lib/api-spec/v1-openapi.yaml), `/v1/metrics`; [`store.ts`](../../lib/signalgrid-core/src/store.ts), `maxDecisionsPerTenant` |
| A2 | With a database, the list holds the newest 100 and `total` counts every stored decision | [`decision-store.ts`](../../lib/persistence/src/decision-store.ts), `listDecisions` and `countDecisions` |
| A2 | Without a database, a restart loses the decisions | [`lifecycle.ts`](../../lib/persistence/src/lifecycle.ts), the note on the in-memory core's decisions |
| A2 | The two app-workflow routes decide without saving to the database | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts): `saveDecision` is called in the evaluate, authorize and session-start routes only |
| A3 | Which questions can be answered today | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md) § 3 |
| A4 | Sync runs are listed by a route and held in memory | [`v1.ts`](../../artifacts/api-server/src/routes/v1.ts), `/v1/connectors/:id/sync-runs`; [`store.ts`](../../lib/signalgrid-core/src/store.ts), `syncRuns` |
| A5 | The pilot page sets the target for escapes at zero | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "Success measure zero" |
| A5 | The served metrics have no count of escapes | [`metrics.ts`](../../lib/signalgrid-core/src/metrics.ts) |
| B1 | One workflow, one read-only source, shadow mode, nothing blocked | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" and "How organizations run it" |
| B3 | The six questions, word for word | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What you get" |
| B5 | One email ends the pilot | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) "What we will never do during the pilot" |
