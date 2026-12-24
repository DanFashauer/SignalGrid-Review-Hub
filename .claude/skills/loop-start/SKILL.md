---
name: loop-start
description: Start-of-session SignalGrid ritual — read LOOP.md and run the seam check. Use at the start of every session in this repository, before any other work.
---
1. Read `docs/agent/LOOP.md` in full; quote its STATE block.
2. Run `pnpm run loop:state`; quote the real output.
3. Confirm the phase from the STATE block (as of DR-033: Build /
   execution, past Customer Discovery; engineering unfrozen per DR-021, claim
   discipline unchanged). If the STATE block differs, the STATE block wins.
4. Confirm the session's task: from Dan when he is present; from the STATE
   block's NEXT ACTION when running autonomously.
5. Run `pnpm run hands`. A hand whose `clears` is your lane comes before new work —
   answer it with the `raised-hands` skill (take, route, act, clear with evidence).
