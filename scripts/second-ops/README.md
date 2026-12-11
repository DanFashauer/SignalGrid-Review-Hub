# Second's operations tools

The zero-token watchers that the Second brain session runs on the owner's Mac. They're kept here so they are versioned and reviewed like any other code. The installed copies run from the Mac's private workspace.

- `duty_watch.py`: runs every 15 min. Moves stacked reviews, routes new issues (lane, model, skills), runs the live blocker watch (rewrites #190 and the Live blockers block on #167) and writes its own status heartbeat (`duty_watch.json`, `writer: duty_watch`), never Second's session heartbeat (`second.json`): a status-script tick is not a live coordinator (DR-071). It reports the coordinator stale when `second.json` is missing, written by this script or over 45 minutes old. Self-test: `python3 -I duty_watch.py --self-test`.
- `../mac/local-brain/coordinator-watchdog.mjs`: the same coordinator check as a CLI for the cloud lane (exit 4 stale: the cloud lane may take over routing with the same task selector and route).
- `review_tick/`: reviews brain MRs once a live pipeline exists, promotes the next brain task, hands failed brain tasks to the cloud, and keeps the capability ledger. Tests: `python3 review_tick/test_review_tick.py`.
- `preflight_watch/`: quick mainline preflight on SignalGrid_Alpha (~42 min).
- `brain_busy.sh`: says whether the brain is busy, so the watchers stay off GitLab during brain builds.

No secrets live here. The GitLab token is read at run time through `git credential fill`. Private brain state (`~/SignalGrid-Local-AI`) stays outside Git by design.
