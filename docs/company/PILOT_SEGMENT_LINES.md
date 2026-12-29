# First message: one line for each kind of company

**DRAFT, not in use: needs the owner's approval before it is shown to a prospect.**

For whoever writes the first message. The first message in [`TEMPLATES.md`](../outreach/TEMPLATES.md) (T1) has a gap
for one line that fits the reader's kind of company. This page fills that gap for the five kinds in
[`TARGETS_CRITERIA.md`](../outreach/TARGETS_CRITERIA.md), so nobody makes a line up while writing.

## The lines

The line goes into the gap in T1, after "against a small shared-device population". The supporting sentence is for
the one follow-up (T2), after its first paragraph.

| Kind of company | Line for the first message | Supporting sentence |
| --- | --- | --- |
| Warehousing, 3PL and logistics | shared scanners and station PCs across your warehouses | Picture a scanner that sat in a drawer for days: the console can still say "compliant" when someone picks it up and starts picking. |
| Clinics, outpatient and home health | shared carts and tablets in your clinics | Picture a tablet on a cart that has not checked in since the day before yesterday: the console can still say "compliant" when someone opens a chart on it. |
| Field service, facilities and utilities contractors | shared handhelds your crews take from the depot | Picture a handheld that spent days in a truck without checking in: the console can still say "compliant" when someone opens the next job on it. |
| Firms that run IT for several clients (MSPs) that serve the kinds above | shared devices you manage for one of your clients | Picture a client asking whether a shared tablet was fine when it was used: the console can tell you the last state it recorded, not whether that was still true at that moment. |
| Manufacturing and food processing | shared terminals on your plant floor | Picture a floor terminal that last checked in days ago: the console can still say "compliant" when the next person signs on to it. |

Two rules for using them:

- **Only if it is true for that company.** The research row for the company must name its shared devices. If it names
  other devices, use those words. If it names none, do not send the message.
- **The supporting sentences are scenarios.** They start with "Picture" for that reason. Do not turn one into something
  we saw at a customer. There are no customers yet.

## The request for firms that run IT for several clients

T1 asks for "two or three lean IT teams to test this". That does not fit a firm that would test it at a client's
site, and that needs the client's agreement first. For these firms, this text replaces the second paragraph of T1 and
its closing question:

> I'm looking for two or three firms that run device management for several clients, to test this with one client
> each, once that client has agreed. It runs in read-only shadow mode, on one workflow and 25 to 100 of that client's
> shared devices. It doesn't replace the MDM you run for them and blocks nothing during the pilot. Each time an
> answer is asked for, it records whether the device's "compliant" record was current, too old or without a usable
> date.
>
> Is there one client you would try this with? If shared-device trust isn't a real problem for your clients, that's a
> useful answer too.

The line for these firms in the table is not needed with this text. It is there for a message that keeps T1 as it is.

## Know this before the first call

These points are not for the message. They are what the reader may ask next.

- **A device with no user can be missing.** With Microsoft as the source, SignalGrid leaves out a device that has no
  user in the source. Shared devices may well have none, so look the devices up before a pilot starts.
- **What "current" means.** Two ages are checked: how old the last check-in was when the source was read, and how old
  that read is when an answer is asked for. If either is more than 24 hours, the record is too old. The two are not
  added up, so a check-in up to 48 hours old can still count as current.
- **One client at a time.** One running copy of SignalGrid reads one client's Microsoft tenant.

## Open point for the owner

T1 ends its second paragraph with "it just shows you where the system of record and the device's current reality
disagree". The pilot cannot count that today: see question 2 in
[`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md). The text for firms with several clients
therefore says what is recorded instead. T1 itself is the owner's text and is not changed here.

## Claim trace

| Statement on this page | Source |
| --- | --- |
| The console tells you the last state it recorded, not whether it is still true | [`TEMPLATES.md`](../outreach/TEMPLATES.md), T1 and its claim trace; [`posture-connector.ts`](../../lib/integrations/src/integrations/graph/posture-connector.ts): the compliance state and the last check-in are two separate fields of a device record |
| The five kinds of company and the devices they share | [`TARGETS_CRITERIA.md`](../outreach/TARGETS_CRITERIA.md), "Segment quotas"; the clinic line is the example in [`TEMPLATES.md`](../outreach/TEMPLATES.md), T1 |
| The research row must name the shared devices | [`TARGETS_CRITERIA.md`](../outreach/TARGETS_CRITERIA.md), "Research quality bar" |
| Read-only shadow mode, blocks nothing, one workflow, 25 to 100 shared devices | [`PILOT_PACKAGE.md`](../PILOT_PACKAGE.md), "What you get", "What it costs you" and "What we will never do during the pilot" |
| It does not replace the MDM | [`POSITIONING.md`](../POSITIONING.md) § 3 |
| The client has to agree first | [`MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md`](../connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md), the first paragraph: a tenant administrator grants the access; [`PILOT_ACCESS_REQUEST.md`](PILOT_ACCESS_REQUEST.md) |
| Each answer records whether the "compliant" record was current, too old or without a usable date | [`types.ts`](../../lib/signalgrid-core/src/types.ts), `DecisionEvidence`: `deviceCompliance` and `postureFreshness`; [`util.ts`](../../lib/signalgrid-core/src/util.ts), `classifyFreshness` |
| The two ages, each up to 24 hours | [`util.ts`](../../lib/signalgrid-core/src/util.ts), `FRESH_WINDOW_HOURS`; [`connector.ts`](../../lib/signalgrid-core/src/connector.ts), `postureFreshness`; [`evidence.ts`](../../lib/signalgrid-core/src/evidence.ts), `readFreshness`; [`PILOT_RESULTS_REPORT_TEMPLATE.md`](PILOT_RESULTS_REPORT_TEMPLATE.md), question 1 |
| A device with no user is left out | [`estate.ts`](../../lib/integrations/src/integrations/graph/estate.ts), `skippedOwnerless` |
| One running copy reads one client's tenant | [`core.ts`](../../artifacts/api-server/src/lib/core.ts), `buildCore`: it takes one Microsoft access token |
| No customers | [`ROLE_ACTIVATION_MATRIX.md`](ROLE_ACTIVATION_MATRIX.md), customer success rows |
