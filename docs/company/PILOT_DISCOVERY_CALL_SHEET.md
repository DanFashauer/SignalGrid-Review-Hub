# First-call sheet: prepare and follow up

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

Part A is for the owner only: fill it in before a first call and never send it. Part B is the outline of the message
that goes out on the same day, after the call.

**Names and replies are never written into this repository.** It is public. That covers the company, the people, what
they said and which tools they run. Keep a filled-in copy in the owner's private storage. The outreach log in this
repository gets the row number from the private list, what was sent and the outcome, never what someone wrote or said.

## Part A: before the call (owner only)

### 1. Who they are

| Item | Fill in |
| --- | --- |
| Row number in the private list | `________` |
| Kind of company (one of the five in [`TARGETS_CRITERIA.md`](../outreach/TARGETS_CRITERIA.md)) | `________` |
| Why them: one sentence on the devices their staff share | `________` |
| Where that sentence comes from (public source and date) | `________` |
| Role of the person on the call | `________` |
| What they have already asked or told us | `________` |

### 2. The tools they run

Write "not known" instead of a guess, and ask on the call.

| Tool | Known before the call | Heard on the call |
| --- | --- | --- |
| Device management | `________` | `________` |
| Sign-in and directory | `________` | `________` |
| The app where the sensitive action happens | `________` | `________` |

**What their device management means for a pilot:**

- **Microsoft Intune:** the only source SignalGrid can read for a customer today. That connector is built and tested,
  and has not yet run against a customer's tenant. Ask two more things:
  - How many users are in the directory? Above 5,000, the read fails today.
  - Do the shared devices have a user in Intune? A device without one is left out.
- **Fleet:** SignalGrid cannot read a customer's Fleet today. Our live Fleet runs were in a lab.
- **Jamf or anything else:** SignalGrid cannot read it today. Write it down, because it helps decide what we build next.

Do not name a date for a source that we cannot read yet.

### 3. Three questions to ask

1. **What do you use to manage your shared devices, and who looks after it?** Heard: `________`
2. **When did a shared device last cause you trouble, and what happened?** Heard: `________`
3. **Which one action on a shared device would you most want checked first?** Heard: `________`

Let them finish before you describe the product. "This is not a problem for us" is a useful answer: write it down and
do not argue with it.

### 4. Likely objections

Each answer can be said as it stands. The source is for you.

| They say | Answer | Source |
| --- | --- | --- |
| "Our device management already shows what is compliant." | It shows the last state it recorded. SignalGrid also looks at how old that record is. After 24 hours without a check-in, "compliant" alone is not enough, and the answer asks for one more check. It does not replace your device management. | [`PILOT_DEMO_RUN_SHEET.md`](PILOT_DEMO_RUN_SHEET.md), "Claim trace"; `lib/signalgrid-core/src/util.ts`, `FRESH_WINDOW_HOURS`; [`POSITIONING.md`](../POSITIONING.md) § 3 |
| "It will get in the way of our staff." | Not in the pilot. It works out an answer, records it and blocks nothing. | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get" |
| "We run Fleet, or Jamf." | Then we can't run the pilot on your data today. The only source we can read for a customer is Microsoft. | `artifacts/api-server/src/lib/core.ts`, `buildCore` and `EstateRead` |
| "What does it read about our people?" | With Microsoft as the source: your managed devices, including each device's user, your directory's users, and the users Microsoft has flagged as risky. That covers your whole tenant, not only the pilot's devices. It reads no clinical, financial or HR records and writes nothing. | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" |
| "Can you delete our records afterwards?" | Not today. A way to delete stored records is not built yet. | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot" |
| "Are you certified? Has anyone tested your security?" | No to both. We hold no SOC 2, ISO 27001, HIPAA or FedRAMP attestation, and no penetration test has been done. The code and our security review package are public, so your reviewer can read them. | [`SECURITY_QUESTIONNAIRE_PACK.md`](../SECURITY_QUESTIONNAIRE_PACK.md), those two rows; [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "Why trust a company this small" |
| "Who else uses it?" | Nobody yet. There are no customers. | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows |
| "We have no time for this." | We ask for one 45-minute setup session, one check-in halfway and one results readout, over 30 to 45 days. You also give us a read-only account. Whether one of your apps needs a change is still to be settled. | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you"; [`PILOT_SCOPE_SHEET.md`](PILOT_SCOPE_SHEET.md) § 7, point 4 |
| "What does it cost?" | The pilot is free. The price after it is not decided. | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you" |

If a question is not in this table or in [`PILOT_QUESTIONS_AND_ANSWERS.md`](PILOT_QUESTIONS_AND_ANSWERS.md), say "I
will check and write to you today". Do not answer from memory.

### 5. Right after the call

| Item | Fill in |
| --- | --- |
| Outcome: interest, decline or question | `________` |
| Their problem, in their own words | `________` |
| Can we read their source today? | `________` |
| The one next step you both agreed on, or "none" | `________` |
| Questions you still owe an answer to | `________` |

If they said no, send only the short thank-you in [`TEMPLATES.md`](../outreach/TEMPLATES.md), T4, and do not contact
them again unless they invite it. If they asked to be removed, stop at once and add them to the do-not-contact list.

## Part B: the follow-up, on the same day

An outline, not a finished message. The owner reads it before it goes out. Fill every blank or delete its line.

### 1. Thank you

> Thank you for your time today. This is what I took from our call. Tell me if I got something wrong.

### 2. What we heard and what a pilot would measure

> **What we heard:** `________` (two or three points, in their words)
>
> **What a pilot would measure:** `________` (only lines from the table below that match those points)
>
> **What it would not answer:** `________`

| If they talked about | A pilot can count | Today |
| --- | --- | --- |
| Not knowing how current the records are | Devices whose management record was fresh when a decision was made | Yes |
| Devices that look healthy and are not | Devices marked "compliant" whose record was out of date | Yes |
| Missing information | Decisions where something needed was missing | Yes, only for the fields that the source supplies |
| Time spent working out why an answer changed | How long an operator needs to explain it | By hand, in a timed exercise |
| Two systems that contradict each other | How often the device and your records disagreed | No |
| Checking that a fix worked | Whether recovery was confirmed automatically | No |

Never offer a "No" line as something the pilot measures. Put it under "What it would not answer".

**Do not promise a count of devices that would be allowed.** With Microsoft as the source, the pilot answers
`allow` only for a device that Microsoft reports as encrypted, and only when its version meets the lowest one you
agreed for its operating system. Intune must also report that the device is not jailbroken, and Microsoft must rate the user's risk as none or low.
Reading that risk needs a Microsoft Entra ID P2 license. Ask whether the customer has it: without it, no device gets `allow`.
This is tested with made-up data, not yet with a customer's tenant.

### 3. Pages to attach

At most two, and only pages that answer something they asked.

| Page | Attach it when | Before you attach it |
| --- | --- | --- |
| [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md) | They want to see the offer | It says that Fleet is proven live. If they run Fleet, write beside it that we cannot read their Fleet today |
| [`SECURITY_REVIEW_PACKAGE.md`](../SECURITY_REVIEW_PACKAGE.md) | They have a security reviewer | Nothing |
| The one-pager for their kind of company, for example [clinics](PILOT_CLINIC_ONE_PAGER.md) or [plants](PILOT_MANUFACTURING_ONE_PAGER.md) | They want to forward one page | It is a draft: approve it first |
| [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) | They run Intune and asked what access we need | It is a draft: approve it first, settle its open points, and remove everything below its line |
| [`PILOT_SCOPE_SHEET.md`](PILOT_SCOPE_SHEET.md) | You agreed on a scoping session | It is a draft: approve it first, and remove everything below its line |

A page that says "DRAFT, not in use" stays here until the owner has approved it.

### 4. The next step

Pick one and delete the others.

> - The next step is a 45-minute session to agree on the scope: `________` (date)
> - I owe you an answer to: `________`
> - We cannot read the tool you use today, so there is no pilot to offer you yet.

### Never in the follow-up

- A certification, a customer, a partner or a number that we do not have.
- A date for something that is not built.
- Pressure, such as a deadline or "only two places left".
- What another prospect told us.

## Open points for the owner

1. **What asks for the decisions.** SignalGrid decides when an app asks it. The offer does not say which app asks
   during a pilot, so the answer to "We have no time for this" has to leave that open.
2. **Is this the one follow-up?** The outreach rules allow one follow-up in a thread. This sheet treats the message
   after a call as part of the conversation, not as that follow-up. Confirm it or change it.

## Claim trace

The objections name their own sources. This table covers the rest.

| Statement | Source |
| --- | --- |
| A preparation before the call and a follow-up on the same day | [`OPERATING_RULES.md`](../outreach/OPERATING_RULES.md), rule 7; [`LAUNCH_PLAN_30D.md`](../LAUNCH_PLAN_30D.md), week 3 |
| Company names stay in the private list; replies are never committed; the log holds a row number, what was sent and an outcome | [`OPERATING_RULES.md`](../outreach/OPERATING_RULES.md), rule 1 and "The log format" |
| The five kinds of company; one sentence on why them, with a source and a date | [`TARGETS_CRITERIA.md`](../outreach/TARGETS_CRITERIA.md), "Segment quotas" and "Research quality bar" |
| The three questions: device management, where shared devices hurt, whether a pilot fits | [`TEMPLATES.md`](../outreach/TEMPLATES.md), T3 |
| Microsoft is the only live source for a customer | `artifacts/api-server/src/lib/core.ts`, `buildCore` and `EstateRead` |
| The Microsoft connector is built and tested, and has not run against a customer's tenant | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What we will never do during the pilot"; [`POSITIONING.md`](../POSITIONING.md) § 2 |
| Above 5,000 directory users the read fails | [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) § 7, point 7; `lib/integrations/src/integrations/graph/posture-connector.ts`, `pageLimit` and `getAllPages` |
| A device without a user is left out | `lib/integrations/src/integrations/graph/estate.ts`, `skippedOwnerless` |
| The Fleet runs were in a lab | [`FLEET_LIVE_INTEGRATION.md`](../FLEET_LIVE_INTEGRATION.md) |
| The tools prospects name help decide what we build next | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you", Access; [`LAUNCH_PLAN_30D.md`](../LAUNCH_PLAN_30D.md), week 3 |
| No further contact after a no; stop at once when asked | [`OPERATING_RULES.md`](../outreach/OPERATING_RULES.md), rules 7 and 8 |
| What a pilot can and cannot count today | [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md) § 3; [`PILOT_SCOPE_SHEET.md`](PILOT_SCOPE_SHEET.md) § 3 |
| With Microsoft as the source, `allow` always becomes a request for one more check | `lib/integrations/src/integrations/graph/estate.ts`, `toEstateSubjects`; `lib/signalgrid-core/src/evidence.ts`, `deriveCriticalSignalsPresent`; `lib/signalgrid-core/src/policy.ts`, `ALLOW_SUPPRESSED_DEGRADED_EVIDENCE` |
| `PILOT_PACKAGE.md` says that Fleet is proven live | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What it costs you", Access |
| A scoping session takes 45 minutes | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "The ask" |
| What a message never says | [`TEMPLATES.md`](../outreach/TEMPLATES.md), "Never in any message" |
| SignalGrid decides when an app asks it | [`POSITIONING.md`](../POSITIONING.md) § 2; `artifacts/api-server/src/routes/v1.ts`, `POST /v1/decisions/evaluate` |
| One follow-up in a thread | [`OPERATING_RULES.md`](../outreach/OPERATING_RULES.md), rule 3 |
