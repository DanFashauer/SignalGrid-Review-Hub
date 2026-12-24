# Stage receipts

One workstream, one exact revision, one receipt for each step. The tool says which steps are proven and which one is next, so no session has to infer it from a conversation.

Use it when work crosses sessions and a passing test could be mistaken for a live result. Tool: `scripts/stage-receipts.mjs`.

## The steps

A step passes only on a receipt from the kind of run shown here. Any other receipt leaves it pending.

**`session-bridge`** (activating the bridge between sessions):

| Step | Proven by | What the receipt shows |
| --- | --- | --- |
| `transfer` | live | the packet is on the target machine |
| `checksum` | live | every file's digest matches its manifest there |
| `skill-load` | live | each tool loaded the skill through its own loader |
| `reconnect-code` | fixture | the reconnect tests pass on this revision |
| `approval` | owner | the owner's recorded answer, by its place in the directive log |
| `live-reconnect` | live | one real reconnect: exactly one terminal receipt, zero duplicates |

**`brain-build`** (a brain task to the end): `built`, `published`, `reviewed`, `merged`, `closed`, all live.

## Rules

- Steps go in order. The tool refuses a receipt for a step while an earlier one is not proven.
- A fixture proves code. `live-reconnect` stays pending however many fixtures pass.
- A duplicate, or a second terminal receipt, fails the live step for that revision. A failed run that ended counts as a terminal receipt. A later clean run does not undo it, under the same id or another: one run has one answer.
- `unknown` is for an outcome nobody can confirm. The step stays pending. On the live step, find out what happened and record it under the same id; a second try under a new id does not settle it.
- A new revision starts again from the first step. A revision that was opened before cannot be opened again.
- One session writes at a time. If a crash leaves `<log>.lock` behind, the tool names it and refuses; remove it only when no session is writing.
- A damaged log is unreadable, and nothing is judged from it.

## Use

Keep the log on the Mac, outside every checkout. The tool refuses a path inside this repository or any other checkout, because receipts are private. Put no message text, key or token in it: ids only.

```bash
node scripts/stage-receipts.mjs open   --file <log> --workstream <name> --profile session-bridge --revision <full sha>
node scripts/stage-receipts.mjs record --file <log> --stage transfer --result pass --source live --id <receipt id> --by <session>
node scripts/stage-receipts.mjs record --file <log> --stage live-reconnect --result pass --source live --id <receipt id> --by <session> --terminal 1 --duplicates 0
node scripts/stage-receipts.mjs status --file <log>
```

`status` exits 0 when every step is proven, 3 when something is pending, and 1 when a step failed or the log cannot be read.

## What it does not do

- It does not check that a receipt is true. It keeps what a session recorded, with its id, so another session can look it up.
- It approves nothing. An `owner` receipt points to an answer the owner already gave; no session may write one without it.
- It starts, installs and merges nothing.

The idea of separate stage gates comes from [`awslabs/aidlc-workflows`](https://github.com/awslabs/aidlc-workflows); see the 2026-12-24 row in [RESOURCE_INTAKE.md](RESOURCE_INTAKE.md).
