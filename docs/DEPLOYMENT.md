# Deployment — durable stack

How to run the SignalGrid API with **durable Postgres persistence** turned on.
Public-safe: the stack makes no external vendor calls by default.

## Set the database admin password, then start

For a **new database volume**, supply `POSTGRES_PASSWORD` from the deployment's
secret manager. There is no built-in password: Compose refuses an unset or empty
value, even when `DATABASE_URL` is supplied separately. One way to generate a new
value without printing it or putting it in shell history is:

```bash
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
```

Save this value in the deployment's secret manager and supply the same value on
later runs. Do not run the generator again on each start. Do not commit it or log
the environment. The default database URL requires a URL-safe password such as
hex. For another format, supply your own `DATABASE_URL` and `ADMIN_DATABASE_URL`
with the password percent-encoded.

For an **existing volume**, supply its current password and follow
[Change the admin password on an existing database](#change-the-admin-password-on-an-existing-database).
Setting the environment variable alone does not change a stored password.

Check the configuration without printing the resolved credentials, then start:

```bash
docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml up --build
```

This builds the API image (`Dockerfile.api`) and starts two services:

- **db** — `postgres:16` with a persistent volume.
- **api** — the SignalGrid API on `:8080`, wired to Postgres.

The API is then at `http://localhost:8080` (health: `/api/healthz`, metrics: `/metrics`).

**This is a liveness-only boot, deliberately.** It serves the
gateway profile with the operator-supplied owner database credential and no IdP
configured,
so `/api/healthz` goes green but **`/api/readyz` answers 503 until the
production posture is completed** — and that refusal is correct twice over:
the owner credential holds DELETE on the ledger (a rewritable ledger fails
the append-only probe), and a gateway with no OIDC configured can
authenticate nobody. A stack that should take real traffic follows
[Schema — migrate first, then boot](#schema--migrate-first-then-boot) (runtime
role + password) and sets the OIDC variables from the table below. For an
evaluation stack with the demo surfaces instead, prefix the same command with
`SIGNALGRID_PRODUCT_PROFILE=review-demo`.

## What turns durability on

The persistence layer (audit ledger, decision + evidence store, session store) is
**gated on `DATABASE_URL`**. With it set (as the compose file does), those records
persist to Postgres and survive a restart. With it unset, the API runs entirely
in-memory (the fixture-safe default used by the public build and CI).

## Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `SIGNALGRID_PRODUCT_PROFILE` | **The profile fence.** `shared-device-gateway` for every real deployment; `review-demo` (the unset default) serves demo credentials via `/v1/keys`, the unauthenticated simulator, and accepts demo bearers — measured: a stack without this variable handed an anonymous caller nine bearer tokens, a tenant owner among them. | unset ⇒ `review-demo` |
| `DATABASE_URL` | Postgres connection string, **as the `signalgrid_runtime` role** (see Schema below). Set ⇒ durable persistence on. | unset (in-memory) |
| `POSTGRES_PASSWORD` | Admin password for the bundled Postgres service; also used by the compose owner's connection URL when `DATABASE_URL` is unset. On an existing volume, rotate the stored password as described below. | required, no default; unset or empty refuses Compose configuration |
| `SIGNALGRID_TIER` | `dev` \| `alpha` \| `beta` \| `prod`. | `dev` |
| `SIGNALGRID_LIVE_INTEGRATIONS` | `true` only permits live vendor calls, and only on `beta`/`prod`. **Pinned `false` in the compose stack**: that image has no live-integration wiring, so a `true` would only make `/healthz` and `/v1/context` claim live signals the fixture-backed routes cannot produce. | unset (off) |
| `PORT` | API listen port. | `8080` |
| `LOG_LEVEL` | pino log level. | `info` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated browser origins allowed to call `/v1`. | none (deny all cross-origin) |
| `SIGNALGRID_ENROLLMENT_SECRET` | Set ⇒ `/v1/step-up/enroll/*` additionally requires the `x-enrollment-authorization` header to carry this value (out-of-band enrollment authorization — required for any real deployment, since a demo core publishes operator/owner tokens via `/v1/keys`). | unset (self-service demo, labeled via `demoNote`) |
| `OIDC_ISSUER` | Enterprise IdP issuer. Set ⇒ OIDC/JWT bearer auth on for `/v1`. Unset or blank counts as OFF only when every other `OIDC_*` variable in this table is also unset or blank; a blank issuer beside any non-blank `OIDC_*` value ⇒ the server refuses to boot, naming the variables that are set (owner decision 2026-11-06). | unset (demo keys) |
| `OIDC_AUDIENCE` | Expected token audience (the API's app/client id). | unset |
| `OIDC_JWKS_URI` | IdP JWKS endpoint (discovery `jwks_uri`). | unset |
| `OIDC_TENANT_CLAIM` / `OIDC_ROLE_CLAIM` | Claims carrying the IdP tenant / role. | `tid` / `roles` |
| `METRICS_TOKEN` | Set ⇒ `/metrics` requires this bearer. Set but BLANK ⇒ the server refuses to boot (since 2026-09-06; a blank token is an operator who believes the endpoint is protected). `docker-compose.prod.yml` passes it key-only so an unset host variable stays unset in the container. | unset (open on the internal port) |
| `NODE_ENV` | Standard Node environment switch; the compose file sets `production`. | unset |
| `SIGNALGRID_DEPRECATED_ROUTES` | Comma-separated route ids to serve with a `Deprecation` header during a migration window. | unset |
| `SIGNALGRID_V1_RATE_LIMIT` | Requests/min/bearer on `/v1`. Malformed values fall back — never to "unlimited". | `240` |
| `SIGNALGRID_GLOBAL_RATE_LIMIT` | Requests/min/IP across the server. `/api/healthz`, `/api/readyz`, and — only when `METRICS_TOKEN` is set — `/metrics` are exempt. | `600` |
| `SIGNALGRID_MAX_DECISIONS_PER_TENANT` | In-memory decisions retained per tenant (FIFO), with the audit/webhook/remediation collections derived from it. Older rows are served by the durable store when `DATABASE_URL` is set. `GET /v1/metrics` reports `metrics.window.capped` once the bound has evicted anything, so a truncated aggregate is never read as a full one. Must be a positive integer — **an invalid value refuses at boot rather than silently using the default**. | `5000` |
| `SIGNALGRID_CORE` | Which core this process serves: unset or `demo` boots the seeded public-safe demo core; `estate` boots `SignalGridCore.fromEstate()` around this deployment's own tenant, with posture read once at boot through the read-only Graph posture connector (fixture dataset unless the live gate opens). Anything else refuses to boot. | unset (`demo`) |
| `SIGNALGRID_ESTATE_TENANT` | The estate tenant slug (lowercase letters, digits, hyphens; 3–40 chars). Required by `SIGNALGRID_CORE=estate`; a malformed value refuses to boot rather than falling back to the demo core. | unset |
| `SIGNALGRID_ESTATE_OWNER_TOKEN` | The estate owner's bearer token (≥24 characters, never a demo key). Required by `SIGNALGRID_CORE=estate`. Key-only in the compose file: passed through only when the host sets it. | unset |
| `SIGNALGRID_ESTATE_OPERATOR_TOKEN` | Optional estate operator bearer token, same rules as the owner token. | unset |
| `SIGNALGRID_ESTATE_REFRESH_SECONDS` | How often the estate core **re-reads posture** through the same read-only connector the boot read used, re-running the identical sync (same normalization, same skip-and-count rule) and recording one sync run per pass at `GET /v1/connectors/{id}/sync-runs`. Wall time is read only by this interval, at the boundary; the core is handed the records and its clock. Must be an integer of **at least 30 and at most 2147483** seconds (the ceiling keeps `seconds * 1000` inside Node's 2^31-1 ms timer limit; past it `setInterval` would fire every 1 ms) — anything else refuses at boot. Set while `SIGNALGRID_CORE` is not `estate` ⇒ also refuses, rather than reporting a loop that would never run. A pass that fails is logged and the last good posture keeps deciding; a device the source starts reporting AFTER boot is skipped and counted like any other unknown subject, because a refresh re-applies posture and never invents a subject. | unset (read once at boot, no refresh) |
| `SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE` | Whether this estate has a labor (WFM) source (row 17c). `none` is an explicit declaration that it has none: shift context does not participate in the verdict. `configured` says a labor source exists. **Unset (or empty) is undeclared: every decision steps up with `SHIFT_CONTEXT_UNVERIFIED` until a labor reading is established, because unknown never reads as none.** Any other value (exact lowercase only) refuses to boot with a fixed message. Only meaningful with `SIGNALGRID_CORE=estate`. | unset |
| `SIGNALGRID_ESTATE_WORKFLOWS` | The kinds of work this estate asks about, each with its risk tier: `clinical-session=elevated,pick-pack=standard`. The key is the `workflowKey` a caller sends; the tiers are `low`, `standard`, `elevated` and `critical`. When it is set, exactly the listed kinds exist, and a question about any other is refused as not found. Anything malformed, an unknown tier or a key listed twice refuses to boot. Only read with `SIGNALGRID_CORE=estate`. | unset (only `shared-device-session`) |
| `SIGNALGRID_ESTATE_MIN_OS` | The lowest operating system version this estate accepts, per system: `ios=18.0,ipados=18.0,android=14`. The name is what Microsoft Graph reports in `operatingSystem`, ignoring case. Graph documents that field as free text ("Windows, iOS, etc.") and lists no fixed values, so look up the names your tenant reports. `ios` and `ipados` are separate: neither covers the other. Versions compare as numbers, part by part: `18.10` is above `18.9`, and `14` equals `14.0`. The build that Intune adds to a macOS version, as in `10.15.3 (19D2064)`, is ignored; a beta build, or a suffix on any other system, makes the version unreadable. A device is never allowed when its system is not listed, when its version is missing or unreadable, or when it is below the line; being compliant does not replace this. The version also counts only when Graph reports `jailBroken` as `False`. Microsoft documents that field as text that is empty by default ([managedDevice](https://learn.microsoft.com/en-us/graph/api/resources/intune-devices-manageddevice?view=graph-rest-1.0)) and lists the Jailbroken detail for iOS and Android only ([device details](https://learn.microsoft.com/en-us/intune/device-management/inventory-and-status/device-details)), so expect no `allow` for Windows or macOS until your tenant shows otherwise. A malformed list refuses to boot with a fixed message: no spaces around entries, each name once, versions as digits and dots above zero. Read once at start, used at boot and on every refresh. Only meaningful with `SIGNALGRID_CORE=estate`. | unset (no device read from Graph is allowed) |
| `GRAPH_BASE_URL` | Graph base URL for the posture connector; only read when the live gate opens. | `https://graph.microsoft.com/v1.0` |
| `GRAPH_TENANT_ID` | Tenant ID reserved for future Graph client-credentials token acquisition. | unset |
| `GRAPH_CLIENT_ID` | Application ID reserved for future Graph client-credentials token acquisition. | unset |
| `GRAPH_CLIENT_SECRET` | Client secret reserved for that future flow, as a temporary fallback only. Key-only in Compose so an unset host value stays unset. | unset |
| `GRAPH_CLIENT_SECRET_NEXT` | Future rotation successor, staged only; no automatic fallback. As with `GRAPH_ACCESS_TOKEN_NEXT`, one outbound request carries exactly one selected credential, so silently preferring a successor would obscure which credential made the request. Promotion to `GRAPH_CLIENT_SECRET` must be explicit. | unset |
| `OIDC_TENANT_MAP` / `OIDC_ROLE_MAP` | JSON maps: IdP value → internal tenant id / role. **Required** once OIDC is on — without both, the config is invalid and every request is 401. | unset |
| `OIDC_SUBJECT_CLAIM` | Claim used as the caller's subject id. | `sub` |
| `METRICS_TOKEN_NEXT` / `SIGNALGRID_ENROLLMENT_SECRET_NEXT` / `SIGNALGRID_ESTATE_OWNER_TOKEN_NEXT` / `SIGNALGRID_ESTATE_OPERATOR_TOKEN_NEXT` | **Rotation successors** (DR-010, `docs/SECRET_MODEL.md`). Every secret named in `lib/secrets`' registry has one. While BOTH the variable and its `_NEXT` are set, **either value is accepted** — that window is the whole point: publish the successor, move the callers, promote it to the base variable, delete the successor. Nothing is ever dual-valued for longer than the operator leaves it so, and deleting the successor is the moment the old credential stops working. A `_NEXT` set but blank refuses at boot, exactly as the base variable does. | unset (not rotating) |
| `GRAPH_ACCESS_TOKEN_NEXT` | Read and REPORTED (in the boot inventory, by fingerprint) but deliberately **not used**: a single outbound Graph call carries exactly one credential, so there is no dual-valued state to be in, and silently preferring the successor would make "which key made that request" unanswerable at the moment somebody needs to know. Stage it here, then promote it to `GRAPH_ACCESS_TOKEN`. | unset |
| `OIDC_CLOCK_TOLERANCE_SEC` | Allowed clock skew, in whole seconds (a fraction is rounded down), when validating token times. **At most 300**: a larger value makes the OIDC config invalid, so every request is 401, because the tolerance allows for clock skew and does not extend a token's lifetime. Blank or unset means the default. A value that is set but isn't a non-negative number (`abc`, `-5`, `Infinity`) also makes the OIDC config invalid, and the API refuses to start (#227). | `60` |

None of these four settings is read yet: `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, and `GRAPH_CLIENT_SECRET_NEXT`. Passing them through Compose does not activate client credentials. The [authentication architecture surface matrix](AUTHENTICATION_AND_CREDENTIAL_ARCHITECTURE.md#surface-matrix) prefers managed identity, workload federation, or certificate assertion; a client secret is a temporary fallback.

### Running behind a proxy or ingress

The server does **not** set Express's `trust proxy`, and leaving it unset is the
right default: with it on, any caller can spoof `X-Forwarded-For` and be keyed to
an address they chose, which turns the per-address rate limit into no limit at
all.

The cost of leaving it off is that behind an ingress every caller arrives from the
same socket peer, so all of them share one `SIGNALGRID_GLOBAL_RATE_LIMIT` bucket.
Two things blunt that in the default configuration: `/v1` is limited per bearer
token rather than per address, and the liveness and readiness probes are exempt
from the global limiter entirely, so a shared bucket can no longer make a healthy
instance look dead.

If you do terminate at a proxy you control, set `trust proxy` to that **specific
hop count or CIDR** — never `true`, which trusts the whole chain including the
part an attacker writes.

### More environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `REDIS_URL` | Set ⇒ WebAuthn step-up session state persists to Redis instead of in-memory. That is the ONLY Redis-backed state in this deployment: the connector/webhook routes run the in-process core, and the `@workspace/integrations` Redis stores are not part of the served API. | unset (in-memory) |
| `STEPUP_TTL_SECONDS` | Step-up session time-to-live. | `300` |
| `WEBAUTHN_RP_ID` / `WEBAUTHN_RP_NAME` / `WEBAUTHN_ORIGIN` | WebAuthn relying-party identity for step-up ceremonies; must match the origin the operator console is served from. | `localhost` / dev defaults |
| `GRAPH_ACCESS_TOKEN` | Read-only Microsoft Graph token for the posture connector. Read once at start and never renewed ([`index.ts`](../lib/integrations/src/integrations/graph/index.ts)); Microsoft's default token lifetime is 60 to 90 minutes ([Microsoft: access tokens](https://learn.microsoft.com/en-us/entra/identity-platform/access-tokens)). After it expires, each refresh fails with a line in the server log and the last good posture keeps deciding; a restart with the expired token exits ([`core.ts`](../artifacts/api-server/src/lib/core.ts), [`posture-connector.ts`](../lib/integrations/src/integrations/graph/posture-connector.ts)). The last good posture does not hold indefinitely, and two ages count. At each good read, a device counts as fresh if its last check-in is at most 24 hours old ([`connector.ts`](../lib/signalgrid-core/src/connector.ts), [`util.ts`](../lib/signalgrid-core/src/util.ts)). When later reads fail, that reading supports an allow for at most 24 more hours ([`evidence.ts`](../lib/signalgrid-core/src/evidence.ts), [`policy.ts`](../lib/signalgrid-core/src/policy.ts)), so up to 48 hours after the check-in. Refreshes run only when `SIGNALGRID_ESTATE_REFRESH_SECONDS` is set. | unset (fixture mode) |
| `CARRIER_ACCESS_TOKEN` | Read-only carrier/IoT-connectivity token for the reachability connector. | unset (fixture mode) |
| `LOCATION_ACCESS_TOKEN` | Read-only token for the device location-services connector. | unset (fixture mode) |
| `VULN_SCAN_ACCESS_TOKEN` | Read-only token for the vulnerability-scanner connector. | unset (fixture mode) |
| `NAC_ACCESS_TOKEN` | Read-only token for the network/NAC posture connector. | unset (fixture mode) |
| `EDR_ACCESS_TOKEN` | Read-only token for the EDR/EPP endpoint threat-state connector. | unset (fixture mode) |
| `IDENTITY_RISK_ACCESS_TOKEN` | Read-only token for the identity/SSO sign-in-risk connector. | unset (fixture mode) |
| `RTLS_ACCESS_TOKEN` | Read-only token for the RTLS/badge-dwell physical-custody connector. | unset (fixture mode) |
| `PERIPHERAL_ACCESS_TOKEN` | Read-only token for the removable-media/peripheral-control connector. | unset (fixture mode) |
| `DLP_ACCESS_TOKEN` | Read-only token for the data-protection/DLP posture connector. | unset (fixture mode) |

**The operator console has its own profile, fixed when it is built.** `VITE_SIGNALGRID_PRODUCT_PROFILE` is read by `artifacts/signalgrid-app/vite.config.ts`, not by the server. Unset builds the review-demo console. `shared-device-gateway` builds one without the demo keys: it opens on "Connect to your server" and shows its pages only after the server accepted an access token. The token stays in the tab's memory and is gone after a reload or Disconnect. This is for setup and test; the console has no company sign-in yet. The server decides which tokens it takes: an estate owner or operator token on its default profile, and only a token from the configured identity provider when `SIGNALGRID_PRODUCT_PROFILE=shared-device-gateway`. `Dockerfile.web` sets no profile, so its console is the review-demo one.

**`GRAPH_ACCESS_TOKEN` is now one of the served decision path's inputs; the other nine `*_ACCESS_TOKEN` rows are still library surfaces.** The sentence here used to say the server imported `@workspace/integrations` at all — measured 2026-09-06, and true then. It stopped being true on 2026-09-18: `artifacts/api-server/src/lib/core.ts` imports `@workspace/integrations/graph` and `SIGNALGRID_CORE=estate` reads posture through `resolveGraphPostureConnector`, at boot and on every `SIGNALGRID_ESTATE_REFRESH_SECONDS` pass. Re-measured 2026-09-18:

```
grep -rn "@workspace/integrations" artifacts/api-server/src --include=*.ts   # → src/lib/core.ts
grep -rl GRAPH_ACCESS_TOKEN artifacts/api-server/src | wc -l                 # → 0 (read via the resolver, not directly)
```

The second line is why the runbook gate follows the server's own import specifiers rather than its package dependencies: `GRAPH_ACCESS_TOKEN` is boot-read through `resolveGraphPostureConnector`, inside the `graph` subpath, and the nine other families' tokens are not reachable from the bundle at all. Setting one of THOSE nine alongside `SIGNALGRID_LIVE_INTEGRATIONS=true` still changes nothing the `/v1` API decides. Wiring another family into the served core remains backlog work, not a configuration step.

## Enterprise sign-in (OIDC) — gated

With `OIDC_ISSUER`, `OIDC_AUDIENCE`, and `OIDC_JWKS_URI` set, the `/v1` surface also
accepts a real **OIDC JWT** bearer: the token's **RS256 signature** is verified
against the IdP's JWKS and its **issuer / audience / expiry** are enforced, then
the verified claims are mapped (`OIDC_TENANT_MAP` / `OIDC_ROLE_MAP`) to a
tenant-scoped principal. `alg:none` and HMAC (`HS*`) tokens are rejected outright
(algorithm-confusion defense). With every OIDC var unset or blank — the default — the API
keeps using the public-safe demo bearer keys and nothing here runs; a blank
`OIDC_ISSUER` beside any other non-blank OIDC var is a misconfiguration and the
server refuses to boot rather than fall back to demo keys. Wiring it to a
real Entra/Okta/Auth0 tenant is a one-time configuration step, no code change.

## Read-only Microsoft Graph connector — gated, and WIRED

> **Wired into the served `/v1` decision path since 2026-09-18, under `SIGNALGRID_CORE=estate`.** The line that stood here said the opposite, and it was true until that day; it is corrected rather than deleted because the correction is the useful part.

The read-only Graph posture connector reads **users + managed devices** (and the
Identity Protection risky-user list) and normalizes them to SignalGrid's posture
vocabulary. It is **read-only by construction** — every path goes through a GET
helper behind a read-only guard, so a non-GET request throws rather than ever
mutating a tenant — and **gated exactly like every other integration**: live Graph
calls happen only on tier `beta`/`prod` **and** with `SIGNALGRID_LIVE_INTEGRATIONS=true`
**and** `GRAPH_ACCESS_TOKEN` set. Miss any one and the connector runs in offline
**fixture mode**, and the connector's recorded `mode` — visible at `GET /v1/connectors`
and behind `GET /v1/launch-status` — says which. So it is safe to stand up for
evaluation with no tenant.

**What the deployable image does with it.** With `SIGNALGRID_CORE=estate` the API
reads posture through this connector once at boot, and again on each
`SIGNALGRID_ESTATE_REFRESH_SECONDS` pass. `docker-compose.prod.yml` pins
`SIGNALGRID_LIVE_INTEGRATIONS: "false"`, so that stack boots the estate core on the
committed fixture dataset and records `mode: fixture`. Opening it is a deliberate
edit to that line, on the `prod` tier, with a real token.

**What is proven, and what is not.** `pnpm run proof:graph-connector` proves the
normalization, pagination and error paths offline; `pnpm run proof:estate-core` proves
an estate boots and decides from them; `pnpm run proof:estate-refresh` proves the
re-read. The `test:api` suite additionally boots the BUILT image against a stub Graph
on `127.0.0.1` and asserts the live path end to end — the reads were issued, every one
of them a GET, carrying the configured bearer; the connector recorded `mode: live`;
and with the tier gate closed the same configuration contacted the stub **zero** times.
**No claim is made about a real tenant.** No Microsoft tenant has ever been read by
this repository, and nothing here should be presented as if one had been.

## Post-exit reachability (carrier connectivity) — gated

> **Library surface, not wired into the served `/v1` decision path in this build.** Exercised by its `proof:*` script; `artifacts/api-server/src` imports only the `graph` subpath of `@workspace/integrations` (the estate posture read) and never reads `CARRIER_ACCESS_TOKEN` (measured 2026-09-06, see the note under the environment table).

Once a shared device leaves managed Wi-Fi, MDM "find/ring/lock" commands become
opportunistic. The read-only **carrier reachability connector** reads per-SIM
session + last-seen state from a carrier/IoT platform (shaped for Verizon
ThingSpace, Cisco IoT Control Center, Twilio Super SIM), and a **pure,
deterministic evaluator** turns it into a posture (`reachable` / `degraded` /
`unreachable` / `wifi_only_blindspot`) plus the single self-managing playbook
action it warrants (`monitor` / `locate` / `alert` / `escalate`) — so a lost
device becomes a self-triaging event instead of something an admin must chase.
Read-only by construction and gated exactly like every other integration (live
only on `beta`/`prod` + `SIGNALGRID_LIVE_INTEGRATIONS=true` + `CARRIER_ACCESS_TOKEN`;
otherwise fixture mode). Proven offline in CI (`pnpm run proof:carrier-reachability`).

## EDR/EPP endpoint threat-state — gated

> **Library surface, not wired into the served `/v1` decision path in this build.** Exercised by its `proof:*` script; `artifacts/api-server/src` imports only the `graph` subpath of `@workspace/integrations` (the estate posture read) and never reads `EDR_ACCESS_TOKEN` (measured 2026-09-06, see the note under the environment table).

The vulnerability connector answers "what known CVEs does this device carry?";
the read-only **EDR/EPP connector** answers the other half — "is this endpoint
actually protected, and is anything live on it right now?" It reads per-endpoint
**agent health** (installed / running / real-time protection / signature age) and
**threat detections** (with their remediation state) from an endpoint-protection
platform (shaped for Microsoft Defender for Endpoint, CrowdStrike Falcon,
SentinelOne, Jamf Protect, Sophos Intercept X, VMware Carbon Black), and a **pure,
deterministic evaluator** fuses them into one posture (`protected` / `monitored` /
`degraded_protection` / `unprotected` / `active_threat` / `critical_compromise` /
`unknown`) plus the single action it warrants (`none` / `monitor` / `step_up` /
`alert` / `restrict` / `escalate`). Fail-safe by construction: an absent/disabled
agent is a **blind spot** (never "clean"), an unclassifiable detection is treated
as **active**, and the worst active concern drives the verdict. Read-only by
construction and gated exactly like every other integration (live only on
`beta`/`prod` + `SIGNALGRID_LIVE_INTEGRATIONS=true` + `EDR_ACCESS_TOKEN`; otherwise
fixture mode). Proven offline in CI (`pnpm run proof:edr-threat`), and fused with
the other dimensions by `@workspace/posture-composition`.

## Identity / SSO sign-in risk — gated

> **Library surface, not wired into the served `/v1` decision path in this build.** Exercised by its `proof:*` script; `artifacts/api-server/src` imports only the `graph` subpath of `@workspace/integrations` (the estate posture read) and never reads `IDENTITY_RISK_ACCESS_TOKEN` (measured 2026-09-06, see the note under the environment table).

Every other dimension asks about the **device**; this one asks about the
**person/session**: is the identity signing in actually who they claim, or is it
compromised? The read-only **identity-risk connector** reads per-principal risk
state + risk detections from an IdP's risk engine (shaped for Microsoft Entra ID
Protection risky-users/risk-detections, Okta ThreatInsight, Ping Identity, Cisco
Duo, Google Workspace context-aware access), and a **pure, deterministic
evaluator** aggregates them into one posture (`trusted` / `low_risk` / `at_risk` /
`high_risk` / `compromised` / `unknown`) plus the action it warrants (`none` /
`monitor` / `step_up` / `alert` / `restrict` / `escalate`). Fail-safe by
construction: a principal with **no IdP risk coverage** is a blind spot (never
"trusted"), a **confirmed-compromised** identity escalates, an **unclassifiable
detection** is never treated as benign, and a **risky sign-in that bypassed MFA**
is treated as worse than one that didn't (a step-up can't fix a factor that was
already skipped). Read-only by construction and gated exactly like every other
integration (live only on `beta`/`prod` + `SIGNALGRID_LIVE_INTEGRATIONS=true` +
`IDENTITY_RISK_ACCESS_TOKEN`; otherwise fixture mode). Proven offline in CI
(`pnpm run proof:identity-risk`), and fused with the other dimensions by
`@workspace/posture-composition`.

## RTLS / badge-dwell physical custody — gated

> **Library surface, not wired into the served `/v1` decision path in this build.** Exercised by its `proof:*` script; `artifacts/api-server/src` imports only the `graph` subpath of `@workspace/integrations` (the estate posture read) and never reads `RTLS_ACCESS_TOKEN` (RTLS is a deferred family; measured 2026-09-06, see the note under the environment table).

The physical-plane signal that ties the cyber dimensions back to the two-plane
custody model: **where is the shared device physically, and is its custody
consistent with the badge checkout?** The read-only **RTLS connector** reads
per-device real-time zone, dwell, badge association, and egress state from a
Real-Time Location System (shaped for CenTrak, Stanley/HID AeroScout, Zebra
MotionWorks, Sonitor, Cisco Spaces, Kontakt.io), and a **pure, deterministic
evaluator** turns it into one custody posture (`in_zone` / `stale_fix` /
`off_zone` / `at_egress` / `abandoned` / `left_area` / `unknown`) plus the action
it warrants (`none` / `monitor` / `locate` / `alert` / `escalate`). Distinct from
location-services (GPS/geofence, on/off premises) — this is **indoor, zone-level,
and custody-aware**. Fail-safe by construction: a device **not currently detected
in the monitored area** is a custody breach (`escalate`), a **stale or
unconfirmable fix** means "go locate it", an **unattended device with no checkout
badge** is flagged abandoned, and an **untracked device** is a blind spot (never
"in custody"). Read-only by construction and gated exactly like every other
integration (live only on `beta`/`prod` + `SIGNALGRID_LIVE_INTEGRATIONS=true` +
`RTLS_ACCESS_TOKEN`; otherwise fixture mode). Proven offline in CI
(`pnpm run proof:rtls-custody`), and fused with the other dimensions by
`@workspace/posture-composition`.

## Removable-media / peripheral control — gated

> **Library surface, not wired into the served `/v1` decision path in this build.** Exercised by its `proof:*` script; `artifacts/api-server/src` imports only the `graph` subpath of `@workspace/integrations` (the estate posture read) and never reads `PERIPHERAL_ACCESS_TOKEN` (measured 2026-09-06, see the note under the environment table).

The data-exfiltration / malware-ingress surface: is an unauthorized or unencrypted
removable device attached to the shared device? On a shared frontline (especially
clinical) workstation, a writable USB drive is a real HIPAA/exfil and ingress
vector. The read-only **peripheral-control connector** reads per-device attached-
peripheral inventory + device-control policy state from a device-control platform
(shaped for Microsoft Intune device control, Microsoft Defender for Endpoint device
control, CrowdStrike Falcon Device Control, Ivanti Device Control, Forcepoint), and
a **pure, deterministic evaluator** turns it into one posture (`no_removable` /
`controlled` / `policy_unenforced` / `unencrypted_media` / `unauthorized_media` /
`exfil_risk` / `unknown`) plus the action it warrants (`none` / `monitor` /
`step_up` / `alert` / `restrict`). Fail-safe by construction: a writable removable
whose **authorization or encryption we cannot confirm** is treated as the exfil/
ingress surface it might be (never assumed safe), an **unknown access value** on a
storage device is treated as writable, and a device with **no device-control
coverage** is a blind spot (never "clean"). Read-only by construction and gated
exactly like every other integration (live only on `beta`/`prod` +
`SIGNALGRID_LIVE_INTEGRATIONS=true` + `PERIPHERAL_ACCESS_TOKEN`; otherwise fixture
mode). Proven offline in CI (`pnpm run proof:peripheral-control`), and fused with
the other dimensions by `@workspace/posture-composition`.

## Data-protection / DLP posture — gated

> **Library surface, not wired into the served `/v1` decision path in this build.** Exercised by its `proof:*` script; `artifacts/api-server/src` imports only the `graph` subpath of `@workspace/integrations` (the estate posture read) and never reads `DLP_ACCESS_TOKEN` (measured 2026-09-06, see the note under the environment table).

The peripheral-control dimension covers the hardware exfil surface (attached
removable media); this one covers the **data exfil surface across every channel** —
a sensitive file leaving via cloud upload, personal email, web post, print, or
clipboard is a data-loss event regardless of hardware. The read-only **DLP
connector** reads per-device DLP policy state + recent violations from a data-
protection platform (shaped for Microsoft Purview DLP, Forcepoint, Symantec/
Broadcom DLP, Zscaler, Netskope), and a **pure, deterministic evaluator** turns
them into one posture (`protected` / `monitored` / `policy_unenforced` /
`data_egress` / `confirmed_exfiltration` / `unknown`) plus the action it warrants
(`none` / `monitor` / `step_up` / `alert` / `restrict` / `escalate`). Fail-safe by
construction: a violation whose outcome we **cannot confirm was blocked** is
treated as data that may have left, **regulated data (PHI/PII/PCI) that egressed**
escalates, unenforced DLP policy is a gap, and a device with **no DLP coverage** is
a blind spot (never "protected"). Read-only by construction and gated exactly like
every other integration (live only on `beta`/`prod` + `SIGNALGRID_LIVE_INTEGRATIONS=true`
+ `DLP_ACCESS_TOKEN`; otherwise fixture mode). Proven offline in CI
(`pnpm run proof:data-protection`), and fused with the other dimensions by
`@workspace/posture-composition`.

**Fixture-safe by default:** even at `SIGNALGRID_TIER=prod`, no live vendor calls
are made unless `SIGNALGRID_LIVE_INTEGRATIONS=true` is also set — so this stack is
safe to stand up for evaluation without any external credentials. And in this build the
flag has nothing to enable in the served API: the connector families above are not
imported by `artifacts/api-server/src` (`artifacts/api-server/src/lib/assurance.ts`
records the same — "permits live calls; none exist").

## Schema — migrate first, then boot

Do not rely on first-connect table creation: a real deployment runs the API as
the minimally-privileged `signalgrid_runtime` role, which owns nothing and may
not create tables — the ledger is append-only **by privilege** (migration v2;
see `docs/BACKUP_AND_RESTORE.md` § "The runtime role"). The sequence is:

1. **Migrate with the admin credential** — `DATABASE_URL="$ADMIN_DATABASE_URL"
   pnpm run db:migrate`. This creates the schema AND provisions the role split;
   it refuses up front (nothing half-applied) if the credential cannot. (The
   variable form is deliberate: a `<admin>` placeholder pasted literally is
   shell redirection and dies on `admin: No such file or directory`.)

   **Against the bundled two-service stack**, the database is deliberately
   unpublished and the api image carries no migration source, so use the
   migration overlay to reach it from a repo checkout. Export the admin URL
   once — step 2 below reads the same variable:

   ```bash
   docker compose -f docker-compose.prod.yml -f docker-compose.migrate.yml up -d db
   export ADMIN_DATABASE_URL="postgres://sg:${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD first}@127.0.0.1:55432/signalgrid"
   DATABASE_URL="$ADMIN_DATABASE_URL" pnpm run db:migrate
   ```

   The overlay publishes Postgres on the loopback only. Keep it active
   through step 2 (the password command uses the same loopback URL); after
   both steps, `docker compose -f docker-compose.prod.yml up -d db`
   re-creates the db unpublished. (The CI deploy-stack job runs exactly
   this sequence.)
2. **Set the runtime password out of band** — for the bundled stack:

   ```bash
   psql -W -h 127.0.0.1 -p 55432 -U sg -d signalgrid -c '\password signalgrid_runtime'
   ```

   Enter the admin password at the authentication prompt, then the new runtime
   password twice. For another database, substitute its host, port, admin user
   and database name. Do not pass a password-bearing URL as a `psql` argument;
   never inline a password into a command.
3. **Boot the API as the runtime role** — export `DATABASE_URL` pointing at
   `signalgrid_runtime` before
   `docker compose -f docker-compose.prod.yml up -d` (name the file: a bare
   `docker compose up` selects `docker-compose.yml`, which passes neither
   the profile nor `DATABASE_URL` — the exported credential is discarded
   and the stack serves review-demo). The prod compose file interpolates it
   (`${DATABASE_URL:-…}`), falling back to the operator-supplied owner URL only
   when unset. Store initialization is LAZY: the process starts and
   `/healthz` goes green before any database work happens, so a wrong runtime
   password or missing grant is not a boot failure. The stores verify their
   exact privileges on first use and on every `/readyz`.
4. **Verify readiness before taking traffic** — `curl -sf
   http://localhost:8080/api/readyz`. This is the call that exercises the
   database with the runtime credential and its privilege probes (including
   the forbidden direction on the ledger); a 503 here names the remedy.
   `/healthz` is liveness only and must stay database-free — wiring readiness
   into the compose healthcheck would restart-loop a working process through
   any database blip.

`pnpm run db:migrate` is also the repair command: on an already-current
database it re-applies the idempotent role split, so a dropped grant is fixed
by exactly the command the error messages name.

## Change the admin password on an existing database

The Postgres image reads `POSTGRES_PASSWORD` only when it initializes an empty
volume. Changing it in the environment does **not** rotate the password in
`sg_pgdata`. Keep that volume: do not remove it to change a credential.

1. With the existing stack running and its current `POSTGRES_PASSWORD` supplied,
   open the password prompt through the container's local database socket:

   ```bash
   docker compose -f docker-compose.prod.yml exec db psql -U sg -d signalgrid -c '\password sg'
   ```

   Enter the new password from the deployment's secret manager twice. The prompt
   hides it; never put it in a SQL command, command argument, log or history.
2. Update `POSTGRES_PASSWORD` in that secret manager and the environment used by
   Compose to the same new value. Update any admin connection URLs, including
   `ADMIN_DATABASE_URL`. A separately configured `signalgrid_runtime` password
   and its `DATABASE_URL` do not change.
3. Apply the new container environment without deleting the database volume:

   ```bash
   docker compose -f docker-compose.prod.yml up -d db api
   ```

4. Verify the new admin password over the container network (`db`), without
   printing it. The image trusts both the local socket and loopback connections,
   so neither checks the password:

   ```bash
   docker compose -f docker-compose.prod.yml exec -T db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -w -h db -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT 1"'
   ```

   Then check `http://localhost:8080/api/readyz` with the configured runtime role
   before taking traffic, as in the schema steps above.

## Upgrade and rollback

Upgrades: migrate first (admin credential), then roll the API image. The
migration runner applies only versions the database has not recorded.

**The write-once privilege change (decisions and evidence snapshots,
`signalgrid_runtime` holds `SELECT, INSERT` only) has two fail-closed windows,
neither of which ever answers allow:**

- **Old API pods on a migrated database** — between `db:migrate` and the end
  of the roll, or after rolling the image back. The old image writes
  `INSERT … ON CONFLICT DO UPDATE`, which PostgreSQL refuses without `UPDATE`
  even for a fresh id (`permission denied for table decisions`), and its
  readiness probe requires `UPDATE`. So those pods answer `500` on every
  decision write (host apps read non-2xx as deny) and `/readyz` returns `503`.
  Keep the roll short, and do not roll the image back across this change
  without also restoring the pre-upgrade database.
- **New API pods on an unmigrated database** (the reverse order). The runtime
  role still holds the old `UPDATE` grant, which the new readiness probe treats
  as forbidden, so `/readyz` returns `503` until `pnpm run db:migrate` re-applies
  the role split. Decision writes still work there; only readiness refuses.

Either way, `/readyz` stays `503` until the image and the database agree, and
`pnpm run db:migrate` (admin credential) is the command that closes the second
window.

Rollbacks: rolling the API image back is safe against the same schema **and the
same role-split posture**. It is not safe back across the write-once privilege
change above: an image older than that change cannot write decisions under the
narrowed runtime grant.
Rolling back **past a migration** is a restore, not a downgrade — migrations
have no down path by design, and `db:migrate` refuses a database from the
future. Use `pnpm run db:restore` with the pre-upgrade backup
(`docs/BACKUP_AND_RESTORE.md`); the restore re-applies the privilege posture
itself.

## What this deployment decides about

Be precise about the decision core this stack serves. By default the API boots
the demo-seeded core (`artifacts/api-server/src/lib/core.ts:80` —
`SignalGridCore.demo()`, a fixed clock and the public-safe seed,
`lib/signalgrid-core/src/engine.ts:111`). Set `SIGNALGRID_CORE=estate` and the
same process instead boots `SignalGridCore.fromEstate()`
(`lib/signalgrid-core/src/engine.ts:99`, `lib/signalgrid-core/src/estate.ts`):
your own tenant (`SIGNALGRID_ESTATE_TENANT`), your own bearer tokens
(`SIGNALGRID_ESTATE_OWNER_TOKEN`, optional `SIGNALGRID_ESTATE_OPERATOR_TOKEN`),
and identities/devices read ONCE at boot through the read-only Graph posture
connector — live only under the usual gate (beta/prod tier,
`SIGNALGRID_LIVE_INTEGRATIONS=true`, a read-only `GRAPH_ACCESS_TOKEN`),
otherwise the committed fixture dataset, with the connector's recorded mode
saying which. `allow` needs more facts from Graph: the device is encrypted
(`isEncrypted`) and not jailbroken (`jailBroken`), its version meets the line you
declare in `SIGNALGRID_ESTATE_MIN_OS`, its owner is known, and the risk of
the person who asks is none or low, whoever the device is listed under. Without any
of them the answer is never `allow`. User risk needs the
`IdentityRiskyUser.Read.All` permission and, by Microsoft's documentation, a Microsoft
Entra ID P2 license in the tenant: when that read is refused or fails, no
device is allowed, and the boot and refresh log lines count the affected devices
as `unreadUserRisk`. A device that Graph reports as personal can
still get `allow` on a standard workflow; a critical one denies it. The committed fixture devices carry
no encryption, version or jailbreak fact. A malformed estate setting refuses to boot
rather than falling back to the demo core. What remains open is declared
mechanically in `scripts/launch-profile.mjs` (GAPS: `non-demo-core-constructor`):
the demo core is still the default, there is no posture refresh loop, and the
`shared-device-gateway` profile still fences the demo *surfaces*.

## How it's validated

The `deploy-stack` CI job builds this exact image, brings up the api+Postgres
stack, and runs `scripts/smoke-stack.mjs` against it — evaluating a real
decision, reading it back from Postgres, verifying its evidence, confirming
cross-tenant isolation, and scraping `/metrics`. The same smoke script runs
against any running stack (`BASE_URL=… node scripts/smoke-stack.mjs`).

## Not included here (needs your infrastructure)

Managed secrets, TLS termination / a reverse proxy, backups and restore testing,
centralized log shipping, and alerting are deployment-environment concerns owned
by whoever operates the stack — see `docs/SECURITY_CONTROLS_MATRIX.md` for the
full production-controls picture.
