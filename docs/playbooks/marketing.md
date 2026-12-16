# Marketing & growth playbook

Roles: positioning-messaging, proof-led-content, design-partner-outreach, competitive-analyst,
partner-alliances-analyst (see [`docs/agent/org-roster.json`](../agent/org-roster.json)).

## Rules

- Voice and claims follow [`docs/brand/BRAND_STYLE.md`](../brand/BRAND_STYLE.md) § Voice and
  [`docs/POSITIONING.md`](../POSITIONING.md).
- Every factual claim traces to something the repository measured or a `launch`-class item; never restate
  a number you cannot cite.
- Buyer-facing site, positioning, pricing and outreach stay owner-merged (DR-061 rule 2); the department
  drafts, the owner lands.
- Agents prepare; the owner sends. Nothing is posted, emailed or published outside the repository without
  the owner's yes for that item.

## Merge gate

Tone check against the brand voice, and every claim verified against its source.

## Lessons

- 2026-09-02 — Quote the product sentence from `docs/PURPOSE.md` § 2; never paraphrase it. Why: paraphrase
  is how a canonical sentence drifts. Evidence: `scripts/check-product-framing.mjs`.
