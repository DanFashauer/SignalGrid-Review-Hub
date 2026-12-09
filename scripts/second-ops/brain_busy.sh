#!/bin/zsh
# Prints BUSY (exit 1) when a brain build is running or in review, else IDLE (exit 0). Read-only.
# Any error counts as BUSY: merges wait for the brain, never the reverse.
# ponytail: a 'review' job with no update for 30 min is stalled, not building (7248a289 held every gate 2 h on
# 2026-12-07); it stops counting, so a hung publish never freezes review-tick and Second. 'running' always counts.
n=$(sqlite3 "file:$HOME/SignalGrid-Local-AI/brain-state/autonomy.sqlite3?mode=ro&immutable=1" "select count(*) from autonomy_jobs where kind='build' and created_at>'2026-12-01' and (status='running' or (status='review' and updated_at > strftime('%Y-%m-%dT%H:%M:%S', 'now', '-30 minutes')))" 2>/dev/null)
[ "$n" = "0" ] && { echo IDLE; exit 0; }
echo "BUSY (${n:-unreadable})"; exit 1
