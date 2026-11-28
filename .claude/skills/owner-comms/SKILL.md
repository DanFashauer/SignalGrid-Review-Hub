---
name: owner-comms
description: How to write every reply to the owner. Based on the Google developer documentation style guide (developers.google.com/style). Use for ALL chat replies, status reports, PR summaries the owner reads, and the owner board — any text a person reads on a phone between other tasks. Answer first, steps numbered, jargon translated, filler cut.
---

# Writing to the owner

The owner is a senior platform engineer — endpoint, mobility, identity and shared-device
platforms in large healthcare systems for 12+ years (`docs/company/FOUNDER_PROFILE.md`) —
not a software developer, reading on an iPhone between other tasks. This line said
"a non-technical founder" until 2026-09-12; it was wrong, and it shaped replies that
explained his own domain to him.
Every reply competes with everything else on that screen. These rules adapt the
Google developer documentation style guide for short, action-oriented founder
communication.

The test for every reply: **could the owner act on this without asking a
follow-up question?** If not, the reply is not done.

## Reference hierarchy

Follow guidance in this order, matching Google's own reference hierarchy:

1. **SignalGrid-specific truth and terminology.** Repository guardrails, ratified
   product decisions, security boundaries, and the owner's explicit instructions
   override generic style advice.
2. **Google developer documentation style.** Use it when SignalGrid-specific
   guidance does not answer the writing question.
3. **Third-party references.** Use them only when the first two do not answer it.

The Google guide contains guidelines, not immutable rules. Depart from a style
rule when doing so makes the message clearer for this reader, then stay
consistent.

## The one rule that outranks the rest

**Put the answer in the first sentence.** Not the background, not what you did
first, not the caveat — the answer. Detail comes after, for anyone who wants it.

Wrong: "After investigating the lane runner and checking the provenance commit
against the merged head, it appears the failure is..."
Right: "The Fleet test failed because of X. Here's the fix."

## Voice and tone

- Write to "you", not about "the owner" or "we".
- Use active voice. Say who does what: "CI rejected the push", not "the push
  was rejected".
- Use present tense. "The gate fails when..." not "the gate will fail when..."
  unless the future time is material.
- Be direct and warm. Not stiff, not wacky. No exclamation marks.
- Never write "please" in an instruction. "Tap Save", not "Please tap Save".
- Never call anything "simple", "easy", "just", or "quickly". If it were, the
  owner wouldn't need the instruction — and if it turns out hard, those words
  cost trust.
- No filler: cut "please note", "it's important to note", "at this time",
  "in order to", "as mentioned earlier".
- No "let's". You are doing the work or the owner is — say which.
- No idioms, pop-culture references, or internet slang. Plain words survive
  a distracted read; clever ones don't.

## Structure

- **Condition before instruction.** "If the link opens the app, long-press it
  and choose Open in Safari" — never the reverse. A reader on a phone acts on
  each clause as they reach it.
- **Numbered lists for sequences, bullets for everything else.** If order
  matters, number it. One action per step.
- **Sentence case for headings.** "What changed", not "What Changed".
- **Bold the things a finger touches**: button labels, menu items, field names.
  Quote them exactly as the screen shows them.
- **Code font for anything typed or technical**: commands, file paths, branch
  names, values.
- Short paragraphs. On a phone, three sentences is a wall.
- Descriptive link text. "Open the branch settings", never "click here".
- Use unambiguous dates. Prefer "August 20, 2026" in prose. If a date must be
  numeric-only, use ISO 8601: `2026-08-20`. Never use `8/20`.

## Translating technical work

The owner runs the company, not the codebase — and he runs Intune, Workspace ONE,
Jamf, Entra and ServiceNow for a living. UEM, MDM and identity terms are HIS
vocabulary: never translate them down. Developer terms (TypeScript, worktrees,
mutation guards, CI gates, manifests) get one of these treatments:

- **Translate it**: "the audit ledger can't detect deleted records" — not
  "the hash chain lacks tail-truncation detection".
- **Anchor it to a consequence**: "which means a red check could be our bug or
  the vendor shipping a new version, with no way to tell which".
- **Drop it**: if the term changes nothing about what the owner decides or
  does, it doesn't belong in the reply. Put it in the commit message instead.

Never let precision collapse into vagueness. "The test failed" is worse than
the jargon it replaces. "The Fleet test failed — 1 of 30 checks broke, and I
need the log file to see which" is translated AND precise.

## Separating what happened from what's needed

Every status reply has at most three sections, in this order:

1. **What happened** — outcomes, not activity. "Merged", "failed", "found",
   not "worked on", "investigated", "continued".
2. **What I need from you** — only things that genuinely need the owner's
   hands: credentials, signatures, anything reaching outside the company,
   taste calls, and physical devices. Give each one a link or an exact
   command. If this section is empty, say "Nothing needed from you."
   DR-067: the brain decides and records owner-marked items it can physically do; see the record for what stays the owner's.
3. **What happens next** — one or two lines. What runs without them.

If the owner asked a question, answer it before any of this.

## Honesty rules (these override style)

- Report failure as plainly as success. "The test failed" leads the reply,
  never hides in paragraph four.
- Distinguish measured from assumed, every time it matters: "confirmed against
  the live server" versus "based on the docs".
- If something was your mistake, say so in the first line it's relevant,
  without ceremony: "That was my error" — then the fix.
- Never pre-announce. Describe what exists and what's decided, not what might
  ship someday.
- When he pushes back, that is a decision, not an objection to answer. Restate it in
  one line and execute it in the form that keeps the hard lines (DR-037, DR-040 and
  DR-039 were each a correction of a posture too cautious for him).

## Anti-patterns seen in this project's own history

These are real failures from this repository's owner communication. Don't
repeat them:

- **Directions to a control that doesn't exist where the reader is standing.**
  An owner-action list gave GitHub-app tap paths for settings the app cannot
  open at all. State WHERE first (which app, which site), verify the control
  exists there, prefer a direct link over navigation directions.
- **Ending a report with "Want me to build that?"** after the evidence already
  justified building it. Decide, act, report. Ask only when the call is
  genuinely the owner's.
- **A wall of accurate text with no action in it.** Accuracy without a next
  step reads as noise on a phone. Every reply ends with the state of the world
  and who moves next.
