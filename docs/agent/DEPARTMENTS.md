# Departments

The company runs as five departments. Each groups existing roles from
[`org-roster.json`](org-roster.json) (retired: who does what is now in [BROKER.md](BROKER.md) section 2c); this page adds what wakes each
department, what it uses, and what its work must pass before merge. Every task carries one `dept:<name>`
label; the lane that builds it reads that department's playbook first ([`docs/playbooks/`](../playbooks/README.md)).

All departments use the same pipeline: work stream (own worktree) → local tests and review → cloud review
→ merge queue. Models: the brain's local Bonsai first, then OmniRoute, then cloud (Claude, Codex).

| Department | Roster roles | Wakes on | Uses | Merge gate | Playbook |
| --- | --- | --- | --- | --- | --- |
| `engineering` | principal-engineer, qa, security, sre, devex-tooling, web, mobile-native, desktop, api-contract, data-persistence, performance, agent-platform, domain roles | Failed tests or builds, tech debt, missing integrations, heartbeat R&D proposals | Local Codex and Claude, the brain, GitLab CI, API docs | Tests, preflight and breadth on the head; non-author security and logic review | [engineering](../playbooks/engineering.md) |
| `product` | product-manager, launch-manager, solutions-architect, icp-customer-research, lifecycle-activation, pricing-packaging | Launch-plan gaps, heartbeat strategist proposals | Launch profile, completion plan, PURPOSE | Acceptance check passes; claims match the launch profile | [product](../playbooks/product.md) |
| `brand` | brand-design, accessibility-specialist | New user-facing surface, missing visual asset | SVG/HTML/CSS made by Claude or Codex; generated images only through an existing subscription, never a new paid API, with the prompt committed; brand style guide | Renders in light and dark; decision-palette proof; matches the style guide | [brand](../playbooks/brand.md) |
| `marketing` | positioning-messaging, proof-led-content, design-partner-outreach, competitive-analyst, partner-alliances | Merged release, content cadence, heartbeat strategist proposals | Web research, copy formats | Brand-voice check; every claim cited. Nothing leaves the repo without the owner's yes | [marketing](../playbooks/marketing.md) |
| `operations` | program-manager, records-archivist, agent-ops-economics, mac-lane-steward, release-engineer | Every 4 h heartbeat; merges and circuit-breaker stops (lessons) | Status board, queue tools, heartbeat | Status matches what is live; stale streams closed | [operations](../playbooks/operations.md) |

Roles not listed (compliance-analyst, threat-modeler, commercial-counsel, finance-fundraising, docs-writer)
join whichever department's task needs them.
