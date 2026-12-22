# SignalGrid and orchestration / iPaaS — adjacent, with real overlap

> **Public-safe positioning note.** SignalGrid does not replace, and makes no
> partnership, certification or integration claim about, any product named here.
> Every vendor statement is paraphrased or quoted from that vendor's own public
> page, linked with the date it was read. Vendor marketing is reported as the
> vendor's description, not as something we tested.

`docs/PURPOSE.md` calls SignalGrid a "decision-and-orchestration layer", so an IT
buyer may fairly ask: *"we already run Workato / MuleSoft / Boomi / Power
Automate — isn't this the same thing?"* The short answer: **they start from
different places.** An integration platform runs the steps someone has built when
an event fires. SignalGrid starts from a governed decision about one person, one
device and one moment, and `docs/PURPOSE.md` §2 calls that decision "the trigger
for a cascade". That section defines what SignalGrid is and marks, stage by stage,
what is built today and what is design intent. This page does not restate it; it
covers only where the two kinds of product differ and where they overlap.

## The one-line distinction

- **Orchestration / iPaaS** answers **"when this happens, what steps should run,
  in which apps?"** Workato, for example, defines a recipe as "an automated
  workflow that executes a series of steps to integrate and process data across
  multiple applications" (source W1 below).
- **SignalGrid** begins with **"should this action proceed, for this person, on
  this device, in this context?"** and returns allow, step-up, restrict or deny
  (`lib/api-spec/v1-openapi.yaml`, `/v1/decisions/evaluate`). What follows from
  that decision, and how much of it is built, is in `docs/PURPOSE.md` § The
  cascade, named.

This is a difference in where each one starts, not a limit on what either is for.
An integration platform can branch on a condition, and a customer could build an
access check inside one.

## Who owns what

The iPaaS column generalizes from the pages under "Vendor statements and
sources"; individual products differ.

| Dimension | Orchestration / iPaaS | SignalGrid |
|---|---|---|
| Question it starts from | What runs next, and in which app? | Should this action proceed here, now? |
| Starts when | A trigger event or schedule fires (W1, M1) | A host app asks, at the moment of the action (`docs/EMBEDDED_UX_PRINCIPLE.md`) |
| Unit of work | One run of a multi-step workflow | One decision about one subject, device and workflow |
| Logic | Whatever the customer builds: conditions, loops, approvals, optionally AI steps (W1, W2, M1) | A versioned policy, evaluated deterministically; missing or unknown evidence raises assurance (`docs/PURPOSE.md` § The determinism invariant; `scripts/review-invariants.mjs`) |
| Output today | Changes in the connected apps | A verdict with reasons, which the host app applies (`docs/EMBEDDED_UX_PRINCIPLE.md`). A planner for downstream actions is built (`lib/orchestration`), but today only the synthetic demos run it, and it executes nothing |
| Record kept | Run history: trigger, step outcomes, errors (W3) | The evidence behind each decision (`/v1/decisions/{id}/evidence`) |
| System of record for | The workflow and its runs | The decision and its evidence, never the source systems' data (`docs/PURPOSE.md` § Architectural prerequisite) |

## How the two could work together

This is a design pattern, not a shipped or tested integration.

- **The workflow asks first.** Before a sensitive step, a workflow could call the
  decision API over HTTPS and continue only on `allow`. The route is in the launch
  profile (`scripts/launch-profile.mjs`, `/v1/decisions/evaluate`). Anything other
  than a clear `allow`, including no answer, should stop the step.
- **The workflow acts afterwards.** A decision could start a customer-owned
  workflow that opens the ticket or notifies a team. SignalGrid's outbound
  webhook surface is **deferred, not in the launch profile**
  (`scripts/launch-profile.mjs`, `/v1/webhooks`).

```
Workflow platform  ──(may this step proceed? who, which device, what context)──▶  SignalGrid
SignalGrid  ──(verdict + reasons; event delivery is deferred)──▶  Workflow platform
```

## What SignalGrid does not do

- **It is not an integration platform.** It has no visual workflow builder for
  connecting arbitrary apps, does not sync data between them, and offers no general
  app-connector catalog. Limited GA has three signal families: Microsoft Graph,
  device-management health and local authority (`scripts/launch-profile.mjs`).
- **It does not run the downstream steps.** `lib/orchestration` "is a PLANNER: it
  computes a plan, it does not itself actuate any real system"
  (`lib/orchestration/src/index.ts`). Resolution proposals are approval-gated and
  simulated (`lib/signalgrid-core/src/resolution.ts`).
- **It does not open tickets or change records today.** Both are **design intent**
  in `docs/PURPOSE.md` § The cascade, named: vendor emitters exist and are gated,
  and no live ticketing transport ships. Telling affected people is also design
  intent, and watching the fix is partial.
- **It does not provision accounts or run approval forms.** Those stay with the
  identity, governance or workflow product
  ([IGA adjacency](IGA_ADJACENCY.md)).

## Where these vendors already win

- **Breadth of connection.** Microsoft lists "1,400+ prebuilt connectors" for
  Azure Logic Apps (M1). Boomi lists "1000+ pre-built connectors" (B1). MuleSoft
  says "hundreds" (S1). SignalGrid is nowhere near this.
- **They execute.** Their workflows change real systems. SignalGrid's downstream
  half is a plan.
- **Legacy and on-premises reach.** Workato's on-prem agent makes only outbound
  connections (W4). Logic Apps and MuleSoft both describe hybrid deployment
  (M1, S1).
- **People already build in them.** Low-code or no-code building is a headline for
  Logic Apps (M1), MuleSoft (S1) and Okta Workflows (O1).
- **Approvals.** Power Automate has a built-in approval action (M2). Workato
  describes skills where a designated approver reviews an operation, such as
  provisioning access, before it runs; its page marks this as beta (W2).
- **Run history and audit.** Workato records each run's trigger, step outcomes and
  errors, and logs workspace changes (W3). "We keep a record" does not set
  SignalGrid apart by itself.

**The closest overlap is identity automation.** Okta describes Workflows as
no-code automation of identity processes, including acting on suspicious activity
and locking a user's device at offboarding (O1). Okta Access Requests adds
no-code rules for who may request a resource, who approves and for how long (O2).
A buyer whose need is "approve and grant access to an app" is served there, not
here.

**Determinism is not a clean divide either.** Logic Apps says its workflows can
run "deterministically or dynamically" (M1). What SignalGrid can point to is
narrower: one fixed verdict vocabulary, a fail-closed rule for missing evidence,
and the evidence kept with each decision.

## Objection handling

**"Couldn't we build this in our iPaaS?"**

Partly, yes. A workflow can read a device's compliance and branch on it. The
customer then owns the policy logic, what happens when a source is stale or
unreachable, the evidence record and the tests, in each workflow that needs them.
SignalGrid's case is that these belong in one place that every app asks. Whether
buyers will pay for that is **unvalidated** (`docs/PURPOSE.md` § Strategic
hypothesis).

**"Do we need both?"**

Not always. If the need is moving data or automating steps between apps, the
integration platform is the right tool and SignalGrid adds nothing. SignalGrid is
relevant when a shared device changes hands and an app needs an answer before a
sensitive action.

## Vendor statements and sources

All pages were read on **2026-12-22**. This is a sample of the category, not a
ranking or a complete list.

| Ref | Vendor / product | What the page says | Source |
|---|---|---|---|
| W1 | Workato, recipes | A recipe is "an automated workflow that executes a series of steps to integrate and process data across multiple applications." Each has a trigger and one or more actions, and supports conditional logic, loops and error handling. | https://docs.workato.com/en/recipes.html |
| W2 | Workato, business approvals (beta) | Operations "such as provisioning access to an application, are reviewed by a designated approver before execution." | https://docs.workato.com/en/agentic/agent-studio/business-approvals.html |
| W3 | Workato, observability | "Every recipe run produces a job record that captures the trigger event, the outcome of each step, and any errors encountered." An activity audit log records user changes in the workspace. | https://docs.workato.com/en/observability |
| W4 | Workato, on-prem agent | The agent "only makes outbound connections to Workato" and needs no inbound firewall ports. Available on specific pricing plans. | https://docs.workato.com/en/on-prem |
| M1 | Microsoft, Azure Logic Apps | A cloud platform for "automating enterprise business process workflows and integrating services, systems, apps, and data across cloud, on-premises, and hybrid environments with little or no code", with "1,400+ prebuilt connectors". Triggers can be events or schedules; workflows can use conditions, switches and AI agents, and can run "deterministically or dynamically". | https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-overview |
| M2 | Microsoft, Power Automate approvals | The "Start and wait for an approval" action can be added to any flow; approvers can respond from email, the approvals center or the app. | https://learn.microsoft.com/en-us/power-automate/modern-approvals |
| S1 | MuleSoft, Anypoint Platform | "Build, manage, and run integrations, APIs, MCP servers, and AI agents faster on one platform", with "hundreds of pre-built connectors", low-code and no-code options, and hybrid deployment. | https://www.mulesoft.com/platform/enterprise-integration |
| B1 | Boomi, integration | "Integrate your applications, APIs, data, AI agents, and business partners in one platform", with "1000+ pre-built connectors"; runs in cloud, on premises or hybrid. | https://boomi.com/platform/integration/ |
| O1 | Okta Workflows | "Unlock no-code Identity automation with Workflows"; examples include acting on suspicious activity and locking a user's device upon offboarding. | https://www.okta.com/products/workflows/ |
| O2 | Okta Access Requests | "Build no-code processes to define users who can request access to which resources, users who are responsible for approving the request, and the duration of access to the resource." | https://help.okta.com/en-us/Content/Topics/identity-governance/access-requests/ar-overview.htm |

**Not read, so nothing is stated about it:** ServiceNow Integration Hub. Its
product page and documentation page both returned HTTP 403 on this date. It
belongs in this category and needs a manual read.

## Claim boundaries

- No replacement claim for any integration, workflow, identity or ticketing
  product.
- No partnership, certification, marketplace, validated-integration or alliance
  claim with any named vendor.
- No moat claim, and no claim that nobody else does this. If this page does not
  mention a vendor feature, that is not evidence the vendor lacks it.
- Unbuilt cascade stages keep the status `docs/PURPOSE.md` gives them.
- Vendor pages change. Re-read a source before quoting it to a buyer.

See also: [`PURPOSE.md`](../PURPOSE.md) § Strategic hypothesis,
[`POSITIONING.md`](../POSITIONING.md) and [`IGA_ADJACENCY.md`](IGA_ADJACENCY.md).
