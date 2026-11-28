# Immutable lane tick runtime

Status: source candidate; no activation or publication approval.

## Problem

The scheduled tick pulls mainline into the checkout containing its own executable before checking publication source approval. A valid approval therefore becomes stale during its own invocation. Publication correctly refuses; updating approval automatically would violate the boundary.

## Three roles

- Execution root: a committed, detached, versioned **linked** worktree, selected by the normal installer. Tick, publisher, repair, delivery, imports and host helper execute from this root. Updaters never check out or pull into it.
- Work root: the existing mutable sibling `.tick` worktree of the canonical main checkout. Git refresh, sim work and generated results use this root. It must be physically distinct and share the execution root's real Git common directory.
- State: the existing `signalgrid-lane-records` under that common directory, plus the existing OS-account publication records, process ownership records, preparation records and job paths. Versions never create a new namespace, copy journals, reset UNKNOWN attempts or manufacture authority.

Git's physical common directory and main-worktree registration identify the canonical checkout. A new flag or a caller-provided ready value grants no authority. Independent clones, aliases and root collisions refuse. An installed runtime requires the existing state marker; missing history is held, never initialized as a first run.

## Flow

The installer prepares or verifies a versioned linked worktree at its exact committed HEAD, validates the existing attempt store without initialization, then uses its absolute tick path and working directory in the existing plist. A first-machine bootstrap uses the existing explicit store initializer only under its normal new-store contract; a missing historical store never implies consent to initialize one. Preparing source is not activation approval. Every tick updates only the separate work root and returns to the execution root before publication. Objective data and generated results remain in the work root; its delivery and repair children use execution-root source and working directories. The existing publication activation/source checks, original attempts, host admission, privacy checks, fresh origin replay base and exact readback remain mandatory. The host helper comes from the committed execution source, not a newly fetched mainline version.

Physical Git configuration checks resolve the linked worktree's real administrative directory and preserve the exact inert-setting rule. Startup refuses executable configuration before inspecting source dirtiness. Summary commands execute from the fixed source while reading current messages, acknowledgments, hands and roster from the validated work root. A data-root selection grants no action or publication authority.

`resume-lane.sh` refuses updating a recognized versioned runtime. Ordinary mutable checkouts retain their existing update behavior.

## Private adapter contract

The existing qualified promotion policy must verify the exact protected mainline release, its reviewed PR, passing required CI, protections and a fresh expected-source comparison before activation. Origin byte equality alone is not approval; preparing a version does not promote it. This design does not require a separate manual approval for each release that qualifies under that policy.

The private adapter must independently bind the same absolute execution root, command, working directory and complete dependency bundle through its existing qualification and approval process. Preserve the existing external state paths and every historical journal. Keep historical runtime commits reachable while original receipts require their producer source. Preserve the OS-account database, publication records, process ownership records, preparation records and job paths; never derive a new state namespace from the runtime version. The runtime commit is not the fresh origin replay base. This public candidate reads or changes no private configuration and grants no publication or installation authority.

## Verification

Use owned local Git fixtures: first reproduce an execution file changing under the old updater; then prove work-only updating, linked-version state identity, retained pending/unknown journals, source-root consistency and refusal of aliases, independent clones, collisions, missing history and changed runtime bytes. Existing publication tests continue covering consumed attempts, approval mismatch, helper mismatch and replay-base checks. Full preflight, breadth, deployment and installed evidence remain with the integrator. This is an updater location contract, not a filesystem sandbox; source identity and approval checks still refuse changed executable bytes.

Product truth remains [PURPOSE](../../PURPOSE.md).
