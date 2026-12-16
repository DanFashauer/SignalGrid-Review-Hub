# Product playbook

Roles: product-manager, launch-manager, solutions-architect, icp-customer-research, lifecycle-activation,
pricing-packaging-analyst (see [`docs/agent/org-roster.json`](../agent/org-roster.json)).

## Sources of truth

- What SignalGrid is: [`docs/PURPOSE.md`](../PURPOSE.md) (canonical, DR-020).
- What ships: the `launch` class in `scripts/launch-profile.mjs`; [`docs/LAUNCH_PLAN_30D.md`](../LAUNCH_PLAN_30D.md)
  and [`docs/PRODUCT_COMPLETION_PLAN.md`](../PRODUCT_COMPLETION_PLAN.md) for sequence.

## What stays the owner's

Pricing and packaging, the launch profile and the launch-claims gate stay owner-merged (DR-061 rule 2); the
department drafts, the owner lands.

## Turning a goal into tickets

- One ticket = one outcome an agent can finish in a day, with named files and one concrete acceptance check.
- Split anything that spans product areas; the brain takes only tasks that edit existing files.
- Never invent a customer, a figure or a deployment; cite what the repository measured.

## Merge gate

The acceptance check passes, and claims match the launch profile.

## Lessons

- 2026-12-16 — Tasks that need a missing helper file wait on "part 1"; file part 1 first or the brain
  cannot take part 2. Evidence: #383, #384.
