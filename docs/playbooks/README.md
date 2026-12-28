# Playbooks

Shared, reusable lessons for every lane: the brain, Codex, Claude (Mac and cloud) and any future worker.
The company gets better only if what one lane learns reaches every other lane, so this folder is that
memory. It lives in the repository, not in the Obsidian vault: the brain turns vault notes into goals, so
lessons written there become unwanted tasks.

## Read before you start (mandatory)

Before the first edit of any task, read:

1. This file.
2. The playbook for your task's department (see [`docs/agent/DEPARTMENTS.md`](../agent/DEPARTMENTS.md)):
   [engineering](engineering.md), [product](product.md), [brand](brand.md), [marketing](marketing.md) or
   [operations](operations.md).
   Incident lessons live in [`docs/agent/LESSONS.md`](../agent/LESSONS.md) and are read with the playbook.
3. For any user-facing look, copy or claim: [`docs/brand/BRAND_STYLE.md`](../brand/BRAND_STYLE.md).

`second-tools/stream.py start` prints this list when a lane opens a work stream, and AGENTS.md § Session start
makes it a rule for every session.

## Adding a lesson

A lesson is something that worked, or failed, and will happen again. Add it when a stream merges or a
circuit breaker stops it (more than 5 retries, a refused publish, a red gate it could not fix).

- One bullet, under the department's **Lessons** heading, newest first.
- Format: `- YYYY-MM-DD — <what to do or avoid>. Why: <one sentence>. Evidence: <pull request, issue or commit>.`
- Public-safe text only: no private business details, people, customers or credentials.
- A lesson that contradicts a decision record loses; cite the record instead of restating it.
- Lessons go through the normal pull request flow, like any change. The operations heartbeat proposes
  them as `proposal` issues from recent merges and failures.

Delete a lesson when the code or a gate now enforces it; a playbook is for what is not yet automatic.
