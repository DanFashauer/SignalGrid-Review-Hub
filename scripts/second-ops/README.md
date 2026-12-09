# Second's operations tools

The zero-token watchers that the Second brain session runs on the owner's Mac. They're kept here so they are versioned and reviewed like any other code. The installed copies run from the Mac's private workspace.

- `duty_watch.py`: runs every 15 min. Moves stacked reviews, routes new issues (lane, model, skills), runs the live blocker watch (rewrites #190 and the Live blockers block on #167) and writes session heartbeats. Self-test: `python3 -I duty_watch.py --self-test`.
- `review_tick/`: reviews brain MRs once a live pipeline exists, promotes the next brain task, hands failed brain tasks to the cloud, and keeps the capability ledger. Tests: `python3 review_tick/test_review_tick.py`.
- `preflight_watch/`: quick mainline preflight on SignalGrid_Alpha (~42 min).
- `brain_busy.sh`: says whether the brain is busy, so the watchers stay off GitLab during brain builds.

No secrets live here. The GitLab token is read at run time through `git credential fill`. Private brain state (`~/SignalGrid-Local-AI`) stays outside Git by design.
