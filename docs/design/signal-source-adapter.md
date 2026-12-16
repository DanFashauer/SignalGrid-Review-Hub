# Design: signal source adapter (manifest-described sources become grid signals)

Status: design note, no code. Part C of GitLab #339; built as #340.

Sources read for this note:
[`API_ACCESS_AND_CONNECTORS.md`](../API_ACCESS_AND_CONNECTORS.md) (the Signal Radar section),
[`API_SIGNAL_DISCOVERY.md`](../API_SIGNAL_DISCOVERY.md) (verified vendor APIs and field mappings),
and [`artifacts/api-server/src/routes/radar.ts`](../../artifacts/api-server/src/routes/radar.ts)
(how novel signals are flagged today).

## Why

Two pieces exist today and nothing sits between them:

- **Signal Radar** (`@workspace/signal-radar`, served at `POST /api/signals/radar`) takes
  `{ category, sourceReference?, observedAt? }` and classifies each category as
  *evaluated*, *candidate* or *novel*. A novel category raises a first-seen alert.
- **The decision core** evaluates a fixed set of categories (`EVALUATED_CATEGORIES`, kept
  equal to the core's `SignalCategory` union by a compile-time check). Each source behind
  those categories is a hand-written connector under `lib/integrations/src/integrations/`
  (for example `pacs-access/`: types, connector, mock transport, evaluator).

So a deployment can learn that a new source exists, but bringing it in still means writing
connector code. The adapter lets a source be **described** in a manifest instead. A
description can only feed signals in. It never changes what the core decides on.

## The source manifest

One manifest describes one source. It is data, reviewed like code.

| Field | Meaning | Rule |
| --- | --- | --- |
| `id` | Stable source id, e.g. `unifi-access-site-a` | Unique per tenant. |
| `endpoint` | Base URL, or the event path for push sources | HTTPS only, checked by the existing URL guard (`adapters/url-guard.ts`). |
| `auth` | `{ kind, secretRef }`: `kind` is `bearer`, `api_key_token_exchange` (a key traded for a short-lived token), `oauth2_client` or `hmac_webhook` | `secretRef` names an entry in the tenant's secret store. **A value is never allowed**: a manifest holding anything that looks like a literal credential is rejected at load. |
| `delivery` | `{ mode: "poll", intervalSeconds }` or `{ mode: "webhook", signatureHeader }` | Poll intervals have a floor set by `rateLimit`. Webhook payloads must pass signature checks (`adapters/signing.ts`) before mapping. |
| `rateLimit` | `{ requestsPerMinute, scope, cooldownSeconds }` | `scope` is `key` or `org`. An org-wide budget is shared with the customer's other clients, so the adapter takes only part of it. |
| `tokenLifetimeSeconds` | Optional, for sources that issue short-lived tokens | Refresh is built in before expiry, not added after a failure. |
| `mapping` | How one raw event becomes one signal (below) | Every target field must be mapped or explicitly defaulted to `unknown`. |
| `freshnessSeconds` | The oldest `observedAt` still counted as current | Required. There is no default. |
| `schemaFingerprint` | Hash of the field paths and enum values seen when the manifest was approved | A change means schema drift (see failure modes). |

### Field mapping to a signal

Each event maps to the shape Signal Radar already reads, plus the value:

| Signal field | Mapping |
| --- | --- |
| `category` | A constant per manifest (one source, one category). |
| `subject` | A path to the person or device the reading is about, e.g. `actor.id`. |
| `value` | A path plus an **enum table**: each raw value maps to one normalized value. A raw value missing from the table maps to `unknown`, never to the nearest match. |
| `observedAt` | A path to the event's own time, which must be strict ISO-8601 UTC. Receive time is never used in its place. |
| `sourceReference` | `<manifest id>:<event id>`, so every reading traces back to its source event. |

The adapter adds no clock to the decision path. It records `observedAt` as reported, and
freshness is judged at evaluate time against a caller-supplied reference instant, the same
way `pacs-access/evaluate.ts` judges event age today.

## Life cycle: novel → candidate → evaluated

| Step | What happens | Who approves |
| --- | --- | --- |
| **novel** | Signal Radar sees a category in neither list and raises a first-seen alert. | Nobody: this is observation only. |
| **candidate** | A manifest is written and the category is added to `CANDIDATE_CATEGORIES`. Mapped signals are collected and reported, but the decision core ignores them. | Normal review. The manifest is data, and the candidate list is in `lib/` (decision path), so the change goes through DR-061 review. |
| **evaluated** | The category joins `SignalCategory` and `EVALUATED_CATEGORIES`, and an evaluator decides what each value means for allow, step up, restrict or deny. | **A decision record in `docs/DECISION_RECORDS.md` and owner review.** Any change to what the decision core evaluates is a decision-path change, and the compile-time check forces both lists to move together. |

A manifest alone can never move a source to *evaluated*. Only the evaluator and the decision
record do that.

## Failure modes

Every failure gives *unknown* for that source's reading, never *allow*. Under golden rule 2,
an unknown input raises assurance, so for an evaluated category the answer is a step up or
stricter, decided by that category's evaluator.

| Failure | How it is detected | Outcome |
| --- | --- | --- |
| **Stale** | `observedAt` older than `freshnessSeconds` at the reference instant, or dated in the future | `unknown`. A stale badge-in is not a current one. |
| **Unauthenticated** | `secretRef` missing or unresolvable, a 401 or 403, an expired token not refreshed, or a webhook signature that fails | `unknown`, plus a source-health alert. No reading is kept from an unverified payload. |
| **Unmappable** | A required path is missing, a value is outside the enum table, or `observedAt` cannot be parsed | `unknown` for that event. The raw shape is logged for review, not guessed at. |
| **Rate-limited** | HTTP 429, or the budget in `rateLimit` is used up | `unknown` until the cooldown ends. Older readings are not reused beyond `freshnessSeconds`. |
| **Schema-drifted** | The live fingerprint differs from `schemaFingerprint` (new or removed fields, new enum values) | `unknown` for every reading from the source until the manifest is reapproved, plus a drift alert. |

## Worked example: UniFi Access (physical access control)

UniFi Access is marked **✅ verified** in `API_SIGNAL_DISCOVERY.md`. It has a local REST and
WebSocket API on the controller; events are `unifi_access_entry`, `unifi_access_exit` and
`unifi_access_access`; metadata holds `actor`, `authentication`, `method`, `result`,
`reader_id` and `reader_name`; and `result` is `ACCESS` (granted) or `BLOCKED` or another
non-ACCESS value (denied). PACS here means physical access control, not imaging.

A hand-written `pacs-access` connector already exists. This example shows the same source
described instead. The category `physical_access_result` is in neither radar list, so today
it comes in as **novel**.

### Manifest

```json
{
  "id": "unifi-access-site-a",
  "endpoint": "https://unifi-controller.site-a.example/api/v1/developer",
  "auth": { "kind": "bearer", "secretRef": "tenant/site-a/unifi-access-token" },
  "delivery": { "mode": "webhook", "signatureHeader": "x-signature" },
  "rateLimit": { "requestsPerMinute": 60, "scope": "key", "cooldownSeconds": 5 },
  "mapping": {
    "category": "physical_access_result",
    "subject": "data.actor.id",
    "value": {
      "path": "data.event.result",
      "enum": { "ACCESS": "granted", "BLOCKED": "denied" }
    },
    "observedAt": "data.event.published",
    "sourceReference": "data.event.log_key"
  },
  "freshnessSeconds": 120,
  "schemaFingerprint": "sha256:<recorded at approval>"
}
```

The controller pushes events over its WebSocket. The edge node forwards them to the
adapter's webhook mode, so one manifest mode covers both push transports. The payload paths
(`data.event.*`, `data.actor.id`) and `rateLimit` are placeholders for this sketch. The
discovery doc verifies the field names and values, but not the payload layout or a rate
limit, so a real manifest takes them from a captured event. That gap is deliberate: the
fingerprint is recorded from a real event at approval, not typed.

For comparison, Verkada Command (also verified) would need `auth.kind: "api_key_token_exchange"`
with `tokenLifetimeSeconds: 1800` (its token lasts 30 minutes, sent as `x-verkada-auth`) and
`rateLimit: { requestsPerMinute: 300, scope: "org", cooldownSeconds: 5 }`, the documented
per-organization budget with HTTP 429 and a 5-second cooldown.

### Mapped signal

A granted badge-in at 09:00:00Z maps to:

```json
{
  "category": "physical_access_result",
  "subject": "actor-4471",
  "value": "granted",
  "observedAt": "2026-12-13T09:00:00Z",
  "sourceReference": "unifi-access-site-a:log-88213"
}
```

### Three proof cases

Reference instant `2026-12-13T09:01:00Z`, `freshnessSeconds` 120.

| Case | Input | Mapped value | Outcome |
| --- | --- | --- | --- |
| **Fresh** | `result: "ACCESS"`, `observedAt` 09:00:00Z (60 s old) | `granted` | Counted as current. While the category is *candidate*, it is reported and not decided on. Once *evaluated*, it goes to the evaluator. |
| **Stale** | `result: "ACCESS"`, `observedAt` 08:55:00Z (360 s old) | `unknown` (stale) | Not counted as a current entry. For an evaluated category the evaluator steps up, as `pacs-access` does today for an old event. |
| **Unmappable** | `result: "DOOR_HELD"` (not in the enum table) or no `observedAt` | `unknown` (unmappable) | Never read as granted. The raw shape is logged, and a new enum value also changes the fingerprint, which raises the drift alert. |

A later build adds these three cases as fixtures with a proof harness before any manifest is
loaded in a real tenant.

## Candidate source: Iru device parameter audit

Status: **draft only.** Nothing is built, connected or sent. Researched on 2026-12-16 from
public vendor documentation only (#345).

**Why this source.** The shared clinical device access decision asks whether the device is
healthy. Iru (the endpoint management product formerly named Kandji; `api-docs.kandji.io`
now redirects to `api-docs.iru.com`, and the API hosts are still `*.api.kandji.io`) audits
each managed Mac against a set of security **parameters** (for example "Disable the root
user") and reports a status per parameter. Kandji is listed as a future candidate in the
Device Trust / MDM row of `SIGNAL_SOURCE_CATALOG.md`. It has no section in
`API_SIGNAL_DISCOVERY.md`; its other mentions are catalogue rows (the api-server
integrations list and `docs/inspiration/ENDPOINT_MANAGEMENT_API_CATALOG.md`), none of which
maps its fields. This is its first manifest.

Sources, all public:
- [Get Device Parameters](https://api-docs.iru.com/api/v1/tag/device-information/get/api/v1/devices/device_id/parameters):
  `GET /api/v1/devices/{device_id}/parameters`, Mac only, HTTP bearer auth.
- [Get Device Status](https://api-docs.iru.com/api/v1/tag/device-information/get/api/v1/devices/device_id/status):
  the same parameter list plus library items.
- [API overview](https://api-docs.iru.com/api/v1) (the OpenAPI description's introduction):
  "an API rate limit of 10,000 requests per hour per customer"; US and EU hosts.
- [Throttled problem type](https://api-docs.iru.com/problems/throttled): HTTP 429 with an
  optional `Retry-After` header. This page belongs to the v2 (Preview) problem catalogue.

### What the vendor documents, and what it does not

The documented response is one object per device, holding a list of parameters:

```text
{ "device_id": "<uuid>",
  "parameters": [ { "item_id": "<uuid>", "name": "...", "category": "...",
                    "subcategory": "...", "status": "PASS" } ] }
```

| Field | Basis |
| --- | --- |
| Auth | HTTP bearer (`bearerAuth` in the OpenAPI description). The token's scopes and lifetime are **UNVERIFIED**, so `tokenLifetimeSeconds` is left out. |
| Rate limit | 10,000 requests per hour **per customer**, so the budget is org-wide and shared with the customer's other clients. |
| 429 behaviour | Documented for the v2 (Preview) API only. That v1 returns 429 with `Retry-After` is **UNVERIFIED**. |
| Status values | The description has a heading "Possible parameter status values", but the list under it is empty in the published description. Only `PASS` appears, in the example. **Every other value is UNVERIFIED** and is left out of the enum table, so it maps to `unknown`. |
| Observed time | **None documented.** A parameter has no time field. Library items in the status response carry `reported_at`, and the device record carries `last_check_in`, but neither is the time a parameter was audited. Using either in its place would be receive time under another name, which the mapping rules forbid. |
| Audit cadence | **UNVERIFIED.** No public page found states how often parameters are re-audited. |
| Platform | Mac only, per the vendor. iPhone and iPad devices return no parameter audit. |

### Manifest

```json
{
  "id": "iru-device-parameter-audit",
  "endpoint": "https://example-tenant.api.kandji.io/api/v1/devices",
  "auth": { "kind": "bearer", "secretRef": "tenant/example/iru-api-reader" },
  "delivery": { "mode": "poll", "intervalSeconds": 900 },
  "rateLimit": { "requestsPerMinute": 40, "scope": "org", "cooldownSeconds": 60 },
  "mapping": {
    "category": "device_parameter_audit",
    "subject": "device_id",
    "value": {
      "path": "status",
      "enum": { "PASS": "pass" }
    },
    "observedAt": { "default": "unknown" },
    "sourceReference": "item_id"
  },
  "freshnessSeconds": 3600,
  "schemaFingerprint": "sha256:<recorded at approval>"
}
```

Notes on each choice:
- **`rateLimit`:** 10,000 an hour is about 166 a minute for the whole customer. The adapter
  takes 40 a minute (about a quarter) because the budget is shared. The cooldown of 60 s is
  our own value until `Retry-After` is verified for v1.
- **`delivery`:** one device's parameters are polled every 900 s. The call is per device, so
  40 requests a minute covers at most 600 devices per 15-minute cycle. A larger fleet needs a
  longer interval or a bigger share of the budget.
- **`observedAt`:** explicitly defaulted to `unknown`, because no documented field holds the
  audit time. Every reading therefore maps to `unknown (missing_time)` today. That is the
  honest result, not a bug in the manifest.
- **`freshnessSeconds`:** 3600 is a placeholder until the audit cadence is verified. It has
  no effect while `observedAt` is unknown.
- **`category`:** a new candidate category, `device_parameter_audit`. The closest evaluated
  category is `security_baseline`, but feeding an evaluated category from a new source
  changes what the core decides on, so it would need a decision record first.

### Three proof cases

Reference instant `2026-12-13T09:01:00Z`, `freshnessSeconds` 3600. Each case is one
parameter entry with the response's `device_id` copied onto it (see the schema gaps below).

| Case | Input | Mapped value | Outcome |
| --- | --- | --- | --- |
| **Fresh** | `status: "PASS"`, with an audit time 60 s old, **if the vendor ever documents one** | `pass` | Counted as current while the category is candidate, and reported, not decided on. With today's documented response there is no audit time, so this case gives `unknown (missing_time)`. |
| **Stale** | `status: "PASS"`, with an audit time 2 h old | `unknown` (stale) | A pass from an old audit is not a current pass. |
| **Unmappable** | `status` outside the table (any value other than `PASS`, all **UNVERIFIED**), or no `device_id` | `unknown` (unmappable) | Never read as a pass. The raw shape is logged, and a new status value changes the fingerprint, which raises the drift alert. |

### Schema gaps this source shows

- **No array fan-out.** One response holds many parameters. The manifest maps one raw event
  to one signal and has no field to split a list or to copy `device_id` onto each entry.
- **`sourceReference` is not an event id.** `item_id` names the parameter, not one audit, so
  two audits of the same parameter share a reference. A real event id is **UNVERIFIED**.
- **Path parameters.** The endpoint needs `{device_id}` per call. The manifest's `endpoint`
  holds one URL and the poll has no device list.
- **Observed time.** Without a documented audit time, this source can never be fresh. If a
  later API version adds one, the manifest only needs its path.

### Owner decides:

Nothing. Reading the Iru API needs only the customer's own API token from their existing
Iru subscription; there is no new account or contract.

## Files a later build would touch

This note adds no code. A build would touch:

| File or area | Purpose | Review class (`scripts/check-owner-gated-surfaces.mjs`) |
| --- | --- | --- |
| A new source-manifest module beside the existing `lib/integrations/src/integrations/adapters/` files | Manifest schema, the literal-credential check, mapping and enum tables | DECISION_PATH (`lib/`): DR-061 review, owner merge |
| `lib/integrations/src/integrations/adapters/` (existing `url-guard.ts`, `signing.ts`) | Reused, unchanged if possible | DECISION_PATH |
| `lib/signal-radar/src/index.ts` | Add a mapped source's category to `CANDIDATE_CATEGORIES` | DECISION_PATH |
| `lib/signalgrid-core/` and an evaluator per category | Only at the *evaluated* step | DECISION_PATH plus a decision record and owner review |
| `artifacts/api-server/src/routes/radar.ts` | Accept `subject` and `value` and report source health | DECISION_PATH (api-server), with `test:api` and the OpenAPI and Postman lockstep checks |
| `docs/DECISION_RECORDS.md` | The record for each newly evaluated category | SAFETY_MACHINERY |
| A proof harness and its fixtures (three cases above, per failure mode) | Prove *unknown*, never *allow*, on each failure | SAFETY_MACHINERY |
| `docs/API_ACCESS_AND_CONNECTORS.md` | Describe the adapter beside Signal Radar | Normal docs review |

Every class above except the last is owner-gated, so the build lands through the owner's
merge, not an autonomous lane.
