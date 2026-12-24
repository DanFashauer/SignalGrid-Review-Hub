---
name: loop-end
description: End-of-session SignalGrid ritual — both gates, adversarial review, push, confirm on remote, update LOOP.md STATE last. Use before ending an interactive session that changed something in this repository and has no open pull request for it. Not for unattended or scheduled sessions.
---
1. Run BOTH gates for the machine you are on and paste the passing output of each.
   - Everywhere: `node scripts/preflight.mjs` (the per-push lane CI mirrors).
   - On a Mac: also `./validate-sim-macos.sh` (compare "M failed" against 0 AND
     read the skipped count — a skip is not a pass), and `pnpm run verify:breadth`
     when the change touches gates, doc figures or the launch surface.
   - In a cloud session: also `pnpm run verify:breadth`, always. The simulator
     script needs a Mac, so do not run it; report it as not run, never as passed.
   One gate is not both; CLAUDE.md says why.
2. Run the reviewer before anything leaves the machine: `signalgrid-reviewer`
   (adversarial pass, findings only — its own description says "before any push
   or PR"). Until 2026-09-06 this ritual skipped straight from gate to push, which
   is the miss the reviewer role was written from.
3. Commit and push (Dan approves when present; autonomous lanes push their
   own work per DR-021).
4. `git ls-remote origin <branch>` — the remote SHA must equal local HEAD.
   If not, push again; not done until it matches.
5. Anything you are leaving stuck gets a raised hand (`pnpm run hand:raise`),
   and anything you unblocked gets cleared — the next session and the owner read
   `pnpm run hands`, not your transcript.
6. Update the STATE block in `docs/agent/LOOP.md` LAST.
7. Report in two lines: what changed, what's next.
