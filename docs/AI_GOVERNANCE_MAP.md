# AI governance map: where each control lives, and where it does not yet

Owner-directed 2026-12-11 (DR-073), after an owner-shared "AI Governance
Frameworks" diagram (logged in `docs/agent/RESOURCE_INTAKE.md`). This page walks
that diagram's four branches (regulation, standards, roles and controls) for two
different things:

- **The product gate**: the SignalGrid decision path that returns allow,
  step_up, restrict or deny.
- **The agent lanes**: the AI agents (the local brain, Claude and Codex
  sessions) that build SignalGrid.

**This page is a map, not a compliance claim.** Framework names are design
references only. SignalGrid claims no certification, attestation or conformance
(`docs/PUBLIC_MESSAGING_GUARDRAILS.md`, `docs/SECURITY_CONTROLS_MATRIX.md`).
Whether a law applies is a question for a human compliance review, which is
required, not optional (CLAUDE.md, "Ask before").

Status words: **held** means a gate, proof or record holds it today, at the path
named. **partial** means part of it is held and the rest is named. **gap** means
nothing holds it yet, and the row names the owner.

## The rule that shapes everything below

**No AI model makes or shapes a SignalGrid decision (DR-073).** The verdict is
rules-based: the same evidence gives the same answer on every machine, and an
unknown signal raises the bar (golden rule 2). `scripts/check-decision-path-purity.mjs`
fences every tree that decides, and fails on a network call, a subprocess or a
model SDK import. Run it in preflight and CI.

So the two halves face different rules. The product gate faces privacy, sector
and cyber law, because it handles where workers are and what their devices can
do. The agent lanes are where AI-specific governance applies.

## Regulation

| Area | Product gate | Agent lanes |
| --- | --- | --- |
| AI-specific law (EU AI Act and others) | **held, by design**: no model in the decision path (DR-073), so the verdict is not built as an AI system. Human review confirms before anyone relies on this. | **gap**: no written position on how AI-specific law treats the build agents. Owner: regulatory intelligence & policy management lead (`docs/company/ROLE_CATALOG.md`). |
| Privacy (GDPR-style presence and device data) | **partial**: retention, subject erasure and export per store in `docs/DATA_RETENTION_AND_PERSONAL_DATA.md`, proven by `pnpm run proof:data-lifecycle`. No impact-assessment template. | **partial**: the publication boundary keeps private data out of the public tree (`scripts/check-publication-boundary.mjs`). |
| Sector rules (HIPAA in hospitals) | **partial**: listed as a design reference in `docs/SECURITY_CONTROLS_MATRIX.md`; domain safety stays in the host apps (CLAUDE.md golden rule 3). | not applicable: agents get no patient data. |
| Cyber and resilience (NIS2, DORA-style) | **gap**: no mapping for sites that count as critical. Owner: regulatory intelligence & policy management lead. | not applicable. |

## Standards

| Standard | Status |
| --- | --- |
| ISO/IEC 42001 (AI management system) | **readiness track, not a launch gate**: the owner's own disposition, `docs/INTAKE_LEDGER.md` row 66. |
| NIST AI RMF (govern, map, measure, manage) | **gap**: a control mapping for the agent lanes is a named output of the AI safety, governance & provider management lead (`docs/company/ROLE_CATALOG.md`) and is not written yet. |
| Zero trust and security baselines (NIST SP 800-207, NIST CSF 2, CIS) | **held as design references** in `docs/SECURITY_CONTROLS_MATRIX.md`, with each control's status. |
| SOC 2 | **readiness program**, not a report (`docs/SECURITY_CONTROLS_MATRIX.md`). |
| OWASP LLM and Agentic Top 10, MITRE ATLAS | **gap for the agent lanes**: the red-team suite in GitLab #282 covers prompt injection, scope escape, spoofing and leak requests; the other entries are unmapped. The product gate takes no model input, so these do not reach it. |

## Roles

| Role | Where it lives |
| --- | --- |
| Who owns a decision workflow, who accepts its risk, who approves | **held**: every grid workflow carries `owner`, `accountable` and `approval`, and the governance lint warns on a gap (`docs/GRID_GOVERNANCE.md`, `pnpm run proof:grid-config`). |
| Two people for the riskiest actions | **held**: `docs/DUAL_CONTROL.md`, `lib/dual-control`. |
| AI governance and regulatory roles | **held as seats**: AI safety, governance & provider management lead; regulatory intelligence & policy management lead (`docs/company/ROLE_CATALOG.md`). |
| Final say on scope and reserved decisions | The owner. Decision records, launch profile, launch claims and the publication boundary are owner-reserved (DR-037 condition 5). |

## Controls

| Control | Product gate | Agent lanes |
| --- | --- | --- |
| Inventory of AI in use | **held**: the purity gate proves the decision path holds none. | **partial**: model routing per stage is DR-047; there is no single list of every agent, model and grant. Gap owner: AI safety, governance & provider management lead. |
| Risk assessment and tiering | **held**: `threat_model.md`, `docs/PRODUCT_CORE_THREAT_MODEL.md`. | **held**: a diff that touches the decision path can never auto-merge (`scripts/brain-cycle-merge-decide.mjs`). |
| Evaluations | **held**: the `proof:*` suite and preflight. | **partial**: task success rate and tokens per job on the dashboard (the brain dashboard in `scripts/second-ops/duty_watch.py`, extended by MR !197). |
| Red teaming | **partial**: `threat_model.md` covers the decision API. | **gap, filed**: GitLab #282. |
| Bias testing | **gap**: nothing checks whether a rule falls unevenly on one group of workers. A rules engine does not remove that question. Owner: AI safety, governance & provider management lead. | not applicable. |
| Human oversight | **held**: approval modes and dual control above. | **held**: DR-037 landing conditions, owner-reserved paths, and a failed check stops with a HAND (DR-054, DR-072). |
| Agent identity, least privilege, tool permissions | not applicable: the gate runs no agents. | **partial**: deny rules in `.claude/settings.json` and owner-reserved paths. Agents may not create credentials. Separate identities per lane are not mapped. |
| Data controls (classification, retention, leak prevention) | **partial**: retention and erasure as above. | **partial**: the publication boundary; data classification for agent contexts is a named output of the AI governance seat, not written yet. |
| Logging and audit trail | **held**: `lib/audit` and the durable decision store in `lib/persistence`. | **held**: every landing names its head, gate exit codes and merged sha (`docs/agent/EVIDENCE.md`). |
| Incident response | **partial**: `lib/incident-playbook`. | **partial**: every agent incident needs evidence and a landing in `docs/agent/LESSONS.md` (`scripts/check-lessons.mjs`), and false claims are tracked in `docs/agent/FALSE_CLAIMS.json`. No severity scale and no way to suspend an agent lane. Owner: AI safety, governance & provider management lead. |

## Keeping this page true

A row moves to **held** only in the change that adds the gate, proof or record
it names. A gap closes with a pointer, never with a sentence alone. Before
writing that something does not exist, run `pnpm run check:absence <topic>`
and read the matches.
