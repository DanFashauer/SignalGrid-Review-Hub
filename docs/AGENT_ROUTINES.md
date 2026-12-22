# Agent routines — the always-on lanes, declared

The machine half is [`docs/agent/scheduled-routines.json`](agent/scheduled-routines.json),
gate-enforced by `scripts/check-scheduled-routines.mjs` (preflight + CI).
This page is the human reading of the same facts. Per the org design
(`docs/company/ORG_STRUCTURE.md`, AI/Agent Operations): **which agents may
do what, on whose authorization, writing where, escalating when** — declared
before run, never inferred after.

The gate's honest limits, stated the way the repo states everything: it
holds the committed **declaration** and the **firing evidence** (heartbeat
artifacts under `artifacts/agent-heartbeats/`); it cannot read the live
account scheduler. The registry records the date it was last transcribed
from the live scheduler; re-transcription is a deliberate act.

## The four standing lanes

| Routine | Cadence | Authorized by | Writes | Stops and escalates when |
| --- | --- | --- | --- | --- |
| `mac-lane-steward-duty-cycle` | every 4 hours | the owner, 2026-08-21, by direct request in-session | `artifacts/lane-messages/**` + its heartbeat | only what only the owner can clear (credentials, Mac-side actions) |
| `live-sync-loop-keeper` | daily 13:00 UTC | the owner, 2026-07-27 (owner-directed live-sync build) | the sync manifest, its notice marker, its heartbeat | live evidence stale >3 days and not recently notified; anything large is flagged, not fixed |
| `nightly-build-agent` | **retired 2026-09-02 21:47 UTC** (was daily 14:00 UTC; trigger disabled on the account, reversible; the gate checks origin for `claude/build-agent-*` heads, the only place a later fire could show) | the owner, 2026-07-15 | `claude/build-agent-*` branches ONLY — never merged, never the mainline | it was designed before the cloud lane could open pull requests itself; on 2026-09-02 it fired, ran three minutes and left nothing, so the cloud lane carries its job with a review and a merge path. The registry row stays, with the date and the reason, so the history has no hole. The gate lists those branches on GitHub on every run. While GitHub was unreachable (December 2026) DR-068 (PROPOSED) closed the audit as `closed-unverified`; GitHub answers again, so the closure was removed on 2026-12-22 and the audit runs. |
| `cloud-lane-hygiene-sweep` | daily 09:40 UTC | the owner, 2026-08-21, by direct request in-session | scratchpad + dead caches on the cloud machine (never the repo tree) + its heartbeat | free space under 1GB after every cleanup step — an environment-level fix only the owner can approve |

## Heartbeats — "ran and did nothing" must differ from "never ran"

Every fire of a heartbeat-carrying routine writes its heartbeat file —
including a fire that changed nothing — so a quiet lane leaves evidence of
its quietness. A heartbeat older than the routine's declared tolerance is
**reported on every gate run** (never fatal — the lanes are not always
awake, but silence is never silent). The retired nightly build agent carried a
declared **null** heartbeat with its reason recorded: its write scope is
review branches only, and a mainline heartbeat commit would widen that
scope — worse than the gap it fills. Its firing evidence is the pushed
branch, or the run's completion notification when nothing was actionable.

## What is deliberately NOT in the registry

One-shot self-reminders (the operating session's `send_later` check-ins
that drive a PR to merge and then delete themselves) — they are ephemeral
work-pacing inside an owner-directed task, not standing lanes. A one-shot
that grew into a recurring schedule would belong here from its first
recurring fire.
