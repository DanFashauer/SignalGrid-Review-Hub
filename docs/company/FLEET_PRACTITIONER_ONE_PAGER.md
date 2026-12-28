# Fleet practitioner one-pager

**DRAFT, not in use: needs the owner's approval before any public post.** Written 2026-12-22 for
GitLab #768. `docs/company/FUNDING_READINESS.md` (decision 4) keeps the approach to Fleet's community
with the owner. Nothing here has been sent, posted or published.

**Who this is for.** Someone who already runs Fleet and looks after shared devices.

---

## What it is

> The right access for every worker on every shared device, decided at the moment of use, with a record you can replay.

SignalGrid reads Fleet's evidence about a device, read-only, and Fleet stays the management plane.

We are still building it, in the open. The code is MIT-licensed.

## What a real Fleet server taught us

We wrote a telemetry adapter for Fleet and tested it against fixtures. Then we pointed it at a real
Fleet 4.89.2 server.

- **The connection test passed.** It read `GET /api/v1/fleet/config`, got a 200, and reported
  "Successfully connected to FleetDM".
- **The host and policy reads did not work.** We called `/policies` where Fleet serves
  `/global/policies`. We put a UUID in a route that takes a numeric id. Both returned 404. Where a host
  did come back, it was inside a `{ host: ... }` envelope that our code did not unwrap.

**This was our bug, not a Fleet fault.** Our fixtures repeated the same wrong assumptions as our code,
so they could not catch it.

The adapter did fail closed: a broken read gave no posture, never a passing one. We fixed the routes,
and the connection test now has to read the host list too. The lesson we kept: a connection test that
cannot notice broken reads is not a health check.

## What we have shown, in a lab

Both runs used throwaway containers, not a customer's fleet.

| Date | Run | Result |
| --- | --- | --- |
| 2026-08-17 | Fleet 4.89.2 over TLS, with a real `osqueryd` enrolled | A host that passed every policy graded compliant. A policy the host had not answered yet graded `unknown` and kept it non-compliant. |
| 2026-08-18 | A live lab host taken through to a decision | `restrict`, with reason `DEVICE_UNMANAGED`. That is the right answer: the container was not enrolled in MDM. |

These proofs are opt-in and **do not run in CI**. CI uses fixtures.

## How to check it yourself

You need Docker, a clone of this repository, and `pnpm install`.

1. Unset `FLEET_URL` and `FLEET_TOKEN`. If `FLEET_URL` is set, the script uses that server instead of
   starting its own.
2. Run `./scripts/run-live-lanes.sh --only fleet`. It starts a throwaway Fleet with a real `osqueryd`,
   runs both Fleet proofs, and removes the containers afterwards. If the lab does not start, it reports
   the proofs as skipped, not passed.
3. To see each step, read `docs/FLEET_LIVE_INTEGRATION.md`, "Reproducing it". The enrollment there has no
   real agent, so it is not enough for the current proofs, which wait for one to answer.

**Never point these proofs at a Fleet that manages real devices.** `proof:live-fleet` runs live queries on
an enrolled host. `proof:live-fleet-workflow` writes to the target Fleet when `FLEET_LAB_WRITE_OK=true`,
which the script sets: it creates a failing global policy, then deletes it.

## What we would like to ask you

**How do you judge whether a shared device's last check-in is still good enough to act on?**

Our Fleet connector treats a check-in as fresh for 24 hours, stale until 72 hours, and expired after
that. We would like to know what you use, and why.

## What this is not

- Not a partnership with Fleet, and not endorsed by Fleet.
- No customers, and no certification.
- Not ready for production use.
- Not an MDM. It does not enroll, configure, lock or wipe devices.

---

## Claim trace

For the reviewer. Remove this section and the draft notice from any approved public version.

| Claim | Source |
| --- | --- |
| The one-line description | `docs/POSITIONING.md`, "One-line description" (DR-070), verbatim |
| Reads evidence read-only; Fleet stays the management plane; not an MDM | `docs/POSITIONING.md` § 3 |
| The Fleet connector only issues a GET | `lib/fleet-connector/src/client.ts` |
| Still building; not ready for production; no customers, partnership or certification | `docs/PUBLIC_MESSAGING_GUARDRAILS.md`; `docs/company/FUNDING_READINESS.md`, "Not yet" |
| MIT-licensed | `LICENSE` |
| Connection test 200, reads 404 or the wrong shape, adapter failed closed | `docs/FLEET_LIVE_INTEGRATION.md`, "What a real Fleet 4.89.2 said" |
| The fixtures shared the code's wrong assumptions | `scripts/src/live-fleet-proof.ts`, header comment |
| The connection test now reads the host list too | `lib/integrations/src/integrations/telemetry/fleetdm.ts`, `testConnection` |
| 2026-08-17 run | `docs/FLEET_LIVE_INTEGRATION.md`, "Cloud-lane run, 2026-08-17" |
| 2026-08-18 run | `docs/FLEET_LIVE_INTEGRATION.md`, "proof:live-fleet-workflow" |
| Opt-in, and CI uses fixtures | `docs/FLEET_LIVE_INTEGRATION.md`: "CI stays fixture-only by rule" |
| What the one command starts, runs, skips and removes | `scripts/run-live-lanes.sh` |
| The documented enrollment has no real agent; the proof needs one | `docs/FLEET_LIVE_INTEGRATION.md`, "Reproducing it"; `scripts/src/live-fleet-proof.ts`, section 9 |
| `proof:live-fleet` runs live queries on a host | `scripts/src/live-fleet-proof.ts`, section 9 |
| What `proof:live-fleet-workflow` writes | `scripts/src/live-fleet-workflow-proof.ts`, header comment and section 5 |
| Fresh for 24 hours, stale until 72 hours, then expired | `lib/fleet-connector/src/index.ts`, `freshnessOf` |
