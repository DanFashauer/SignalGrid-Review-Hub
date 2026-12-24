# Demo run sheet: a device whose record is out of date

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

A 10-minute live demo for one person who runs shared devices. Two devices have the same "compliant"
record. One record is current and one is old, and SignalGrid answers differently.

Everything here is synthetic. The devices, people and check-in times are fixtures in this repository.
No device-management system is connected. The live Fleet lab runs are a separate, dated fact
([`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md)) and are not part of this demo.

## Before the call

You need Git, Node.js 22 or later, pnpm, `curl` and `jq`. These commands were checked on 64-bit Intel or AMD
Linux. On a Mac, the install leaves out a file the build needs; see "Toolchain wrinkle" in the
[README](../../README.md).

1. In the repository folder, install and start the demo. Leave this window open.

   ```bash
   pnpm install --frozen-lockfile
   PORT=8080 pnpm --filter @workspace/api-server run dev
   ```

2. In a second window, paste this setup. The key is a public demo key, not a real credential.

   ```bash
   API=http://127.0.0.1:8080/api/v1
   AUTH="Authorization: Bearer sgk_demo_northwind_operator"
   get() { curl -sS -H "$AUTH" "$API/$1"; }
   ask() {
     REPLY_JSON=$(curl -sS -H "$AUTH" -H "content-type: application/json" "$API/decisions/evaluate" \
       -d "{\"identityRef\":\"$1\",\"deviceRef\":\"$2\",\"workflowKey\":\"med-admin\"}")
     ID=$(printf '%s' "$REPLY_JSON" | jq -r .decision.decisionId)
     printf '%s' "$REPLY_JSON" | jq -c '.decision | {outcome, reasonCodes}'
   }
   ```

3. Check that it is ready. If the line differs, do not start the call.

   ```bash
   get context | jq -c '.assurance | {profile, signalSource, verdictEffect}'
   ```

   ```json
   {"profile":"review-demo","signalSource":"fixtures","verdictEffect":"advisory"}
   ```

4. Run steps 2 to 5 below once, and compare every result with this page.

## The six steps

### 1. Say what this is (1 minute)

Show the ready check from above. `fixtures` and `advisory` are the server's own words.

> Everything you will see is made-up data on my machine. Nothing is connected to a real system, and
> the answers are advice: they block nothing.

### 2. A device with a current record (1.5 minutes)

```bash
ask nurse.compliant ipad-ward-01
```

```json
{"outcome":"allow","reasonCodes":["TRUST_ESTABLISHED"]}
```

> A nurse picks up a shared iPad to give medication. The record says compliant and the last check-in
> was two hours ago, so the answer is allow.

### 3. The same record, but old (2 minutes)

```bash
ask nurse.stale ipad-ward-03
```

```json
{"outcome":"step_up","reasonCodes":["POSTURE_STALE"]}
```

> This iPad's record also says compliant, but its last check-in was 40 hours ago. SignalGrid does not
> treat that as current, so it asks for one more check before the work goes on.

The hospital's own app would show that prompt. The nurse never sees SignalGrid.

### 4. The evidence behind the answer (2 minutes)

Run this straight after step 3. It reads the evidence saved with that decision.

```bash
get "decisions/$ID/evidence" | jq -c '.evidence.evidence | {deviceCompliance, deviceManaged, deviceEncrypted, postureFreshness}'
```

```json
{"deviceCompliance":"compliant","deviceManaged":true,"deviceEncrypted":true,"postureFreshness":"stale"}
```

> The record still says compliant, managed and encrypted. The last field says that record is stale, and
> that is the reason for the answer. It is saved with the decision.

The output says `stale`, not "40 hours". The two check-in times are in the fixture
(`lib/signalgrid-core/src/seed.ts`), and a record counts as current for 24 hours.

### 5. The way back (2 minutes)

```bash
get "decisions/$ID/resolution" | jq -c '.resolution | {path, codes: [.steps[].reasonCode], action: .steps[0].action}'
```

```json
{"path":"self_service","codes":["POSTURE_STALE"],"action":"Reconnect the device (or return it to its dock) to refresh its compliance check, then retry."}
```

> The plan is to reconnect the device so it checks in again, then retry. This is a simulated plan.
> Nothing has been re-synced on a real system, and this preview is not part of the first release.

The text mentions a dock. If asked, dock hardware is a design concept and is not shipping.

### 6. One question (1.5 minutes)

> When a shared device has not checked in since yesterday, what does your console show, and who finds
> out first?

Stop talking and write down the answer. If the gap is not a problem for them, that is a useful answer
too.

## If it goes wrong

- **A result differs from this page.** Say: "That is not the result I expected. I will find out why and
  send you the answer." Then stop the demo and go to step 6. Never explain away a wrong verdict.
- **The server does not start or stops answering.** Say: "The demo is not running, so I will not
  describe results you cannot see." Go to step 6 and offer another time.
- **Step 4 or 5 says `null` or gives a `jq` error.** The setup was lost. Paste it again, run step 3,
  then repeat the step.
- **Step 4 or 5 describes a different device.** Both steps read the last question asked. Run step 3
  again, then repeat the step.
- **They ask about a device that fails its checks outright.** Run `ask nurse.noncompliant ipad-ward-02`.
  Expect `{"outcome":"restrict","reasonCodes":["DEVICE_NONCOMPLIANT"]}`.

## Do not show or say

- The console's "Badge withdrawn" and "Tamper flag" buttons. Both use deferred signals that are not
  shipping.
- The full evidence output. It also lists deferred signals. Use the short command in step 4.
- Tickets or notices as working. They are design intent, not shipping.
- Fleet, Intune or any other system as connected in this demo.
- Anything on the "Never in any message" list in [`TEMPLATES.md`](../outreach/TEMPLATES.md).

## Claim trace

Every path below is in this repository.

| What the page says | Source |
| --- | --- |
| The data is synthetic and the answers are advisory | the ready check; `artifacts/api-server/src/lib/assurance.ts` |
| Check-ins 2 hours and 40 hours old, both records "compliant" | `lib/signalgrid-core/src/seed.ts`, `seedNorthwindSubjects` |
| A record counts as current for 24 hours | `lib/signalgrid-core/src/util.ts`, `FRESH_WINDOW_HOURS` |
| A stale record gives `step_up` with `POSTURE_STALE` | `lib/signalgrid-core/src/policy.ts`, rule `posture-stale` |
| The three outcomes on these devices | `artifacts/api-server/test/api.test.mjs`, which checks the same devices with another workflow; the results above are for `med-admin` |
| The host app shows the prompt and the worker never sees SignalGrid | `docs/EMBEDDED_UX_PRINCIPLE.md`, "What this means concretely" |
| Evidence is saved with each decision, and the route is in the first release | `scripts/launch-profile.mjs`, `/v1/decisions/{id}/evidence` is `launch` |
| The recovery plan is simulated | `lib/signalgrid-core/src/resolution.ts`, the SAFETY note and `POSTURE_STALE` |
| The recovery preview is not in the first release | `scripts/launch-profile.mjs`, `/v1/decisions/{id}/resolution` is `deferred` |
| The key is a public demo key | `docs/PRODUCT_CORE_FOUNDATION.md`, the demo key list |
| The dock hardware is a design concept and is not shipping | `docs/SIGNALGRID_SMARTDOCK.md`, the status note and "Non-claims" |
| The "Badge withdrawn" and "Tamper flag" buttons use deferred signals | the buttons: `artifacts/signalgrid-app/src/components/LiveDecisionPanel.tsx`, `PRESETS`; what they send: `lib/signalgrid-core/src/seed.ts`, `nurse.badge_removed` and `nurse.tamper`; not launch signals: `scripts/launch-profile.mjs`, `signal-kinds`, where `custody` is `deferred` and only three kinds are `launch` |
| The full evidence output also lists deferred signals | `lib/signalgrid-core/src/types.ts`, `custodyState`, `tamperState`, `dockState` and `badgeBinding` in the evidence; the same `signal-kinds` list |
| Tickets and notices are design intent, not shipping | `docs/PURPOSE.md`, "The cascade, named": the rows "Open the ticket" and "Tell the people affected" |
| Live Fleet lab runs are separate and dated | `docs/FLEET_LIVE_INTEGRATION.md`, the 2026-08-17, 2026-08-18 and 2026-09-06 sections |

The demo itself is item 5 of Week 2 in [`LAUNCH_PLAN_30D.md`](../LAUNCH_PLAN_30D.md). That item says
"Fleet-backed"; this version uses fixtures.
