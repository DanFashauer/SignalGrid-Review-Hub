// The publication boundary, as data.
//
// `NOTICE` and `docs/REPO_LINEAGE.md` already state the split: this repository is
// the PUBLIC review surface; the proprietary core, credentials, customer data,
// tenant configuration, production logs and unreleased policy logic live in the
// private repository and must never appear here. That policy has been correct and
// written down since the IP-hygiene pass — and until now nothing checked it. It was
// remembered, not gated, which for a boundary is the same as absent: the failure
// mode is a single commit, and the cost of noticing it late is that the content is
// already public and already mirrored.
//
// WHAT A BOUNDARY GATE CAN AND CANNOT DO, stated first because the temptation is to
// overclaim and then trust the green.
//
//   It CANNOT decide whether a given file is "core implementation detail". That is a
//   judgment, and any scanner claiming to make it would be theatre.
//
//   It CAN guarantee that nothing reaches this repository WITHOUT A HUMAN HAVING
//   CLASSIFIED IT. That is the whole mechanism: every tracked path must fall under a
//   declared area with a stated reason, and an unclassified path is a build failure.
//   New surface cannot arrive quietly — which is the only property that actually
//   distinguishes "gated" from "remembered".
//
// This is deliberately the same shape as `scripts/launch-profile.mjs`: declare the
// edge as data, then enforce a bijection in BOTH directions. There, the reverse
// direction IS the breadth freeze. Here, the reverse direction is the boundary.
//
// A denylist of bad strings is NOT the mechanism here, and that is a considered
// choice: `scripts/docs-sanity.mjs` spent two rounds learning that a denylist denies
// phrasings rather than claims, and each round found live instances the previous one
// had not covered. The content rules below are a narrow, self-controlled supplement
// to the classification bijection, not a substitute for it.

export const BOUNDARY_VERSION = 1;

/** What a classification MEANS. Each is a promise about the whole class. */
export const CLASSES = {
  public_review:
    "Public positioning, review and validation material. The reason this repository exists; publishing it is the point.",
  public_safe_code:
    "Buildable public-safe reference implementation: fixture-backed, deterministic, no live tenant and no customer data.",
  illustrative_data:
    "Fixture and example data. Must be invented. A real value here is a boundary breach even if it looks harmless.",
  tooling:
    "Build, CI, gate and container machinery. Publishable because it operates on public-safe content and carries no product secret.",
  third_party_intake:
    "Material the owner supplied that ORIGINATES ELSEWHERE. The risk here is not leaking outward — it is REPUBLISHING someone else's licensed work from a public repository. Every binary/document asset in this class needs a stated licence basis.",
};

/**
 * Every tracked path must fall under exactly one area. Order matters only for
 * readability; the gate requires the match to be unambiguous.
 *
 * `path` is a repo-relative prefix (a directory, or an exact root file).
 */
export const AREAS = [
  // ── the public review surface ─────────────────────────────────────────────
  { path: "docs", class: "public_review", reason: "The product/positioning documentation set — the de-facto PRD and the review surface itself." },
  { path: "README.md", class: "public_review", reason: "Repository entry point." },
  { path: "SECURITY.md", class: "public_review", reason: "Coordinated-disclosure policy; publishing it is its function." },
  { path: "NOTICE", class: "public_review", reason: "The IP notice this boundary enforces." },
  { path: "LICENSE", class: "public_review", reason: "The MIT grant over the code in this repository." },
  { path: "threat_model.md", class: "public_review", reason: "Published threat model; a reviewer needs it to assess the claims." },
  { path: "site", class: "public_review", reason: "GitHub Pages shell for the published console." },
  { path: "fleet", class: "public_review", reason: "Fleet MDM profile/team declarations — configuration intent, not a tenant's actual enrollment." },

  // ── the public-safe reference implementation ──────────────────────────────
  { path: "lib", class: "public_safe_code", reason: "Decision core, connectors and flow layer. Deterministic and fixture-backed by construction." },
  { path: "artifacts", class: "public_safe_code", reason: "API server, web surfaces and MCP server built from lib/." },
  // Reason updated: this said "iOS apps" while the directory had grown to hold the
  // Android and desktop clients too. A classification whose stated reason no longer
  // describes what it covers is the same defect this gate exists to catch, one level up
  // — the paths were classified, but by a sentence that had stopped being true.
  { path: "native", class: "public_safe_code", reason: "The client apps — iOS/iPadOS/macOS, Android, and the Windows/Linux desktop shell — plus the Assist-wire conformance vectors they share. Fixture-backed; no live gate, no customer data." },
  { path: "firmware", class: "public_safe_code", reason: "SmartDock firmware core: a no_std Rust crate turning sensor readings into a custody event. No drivers, no keys, no vendor material — the sensor seam is where hardware would attach, and nothing past it is proprietary." },
  { path: "tools", class: "public_safe_code", reason: "The room-console page — a user-facing surface that bundles the decision core." },

  // ── invented data ─────────────────────────────────────────────────────────
  { path: "fixtures", class: "illustrative_data", reason: "Scenario fixtures driving the proofs." },
  { path: "config", class: "illustrative_data", reason: "Example grid config and per-tier .env EXAMPLES — templates, never filled-in values." },

  // ── machinery ─────────────────────────────────────────────────────────────
  { path: "scripts", class: "tooling", reason: "Proof harnesses, gates and preflight — including this boundary gate." },
  { path: "tests", class: "tooling", reason: "Load and integration harnesses." },
  { path: ".github", class: "tooling", reason: "CI workflows and repository automation." },
  { path: ".gitlab-ci.yml", class: "tooling", reason: "GitLab CI smoke checks for the review surface using repository fixtures." },
  { path: ".githooks", class: "tooling", reason: "The pre-push lockfile hook." },
  { path: ".agents", class: "tooling", reason: "Agent-lane coordination material." },
  // Classified deliberately rather than waved through. This repository is PUBLIC,
  // so a prompt committed here is a prompt published — and prompts are exactly the
  // kind of file that accumulates working context (a customer name in an example, a
  // real hostname in a "for instance") without anyone thinking of it as content. The
  // nine commands are generic authoring aids; the one repo-specific thing any of them
  // says is that the GitHub mobile app cannot open repository settings, which is a
  // fact about GitHub, not about this company.
  { path: ".claude", class: "tooling", reason: "Slash commands for prompt authoring, and the note describing them. Generic authoring aids carrying no product, tenant or customer specifics — see .claude/COMMANDS.md." },
  { path: ".claude-plugin", class: "tooling", reason: "The Claude Code plugin manifest (DR-030) that packages this repo's operating plane as the `signalgrid` plugin. Names skills/agents/commands by path into the public .claude/; no secrets, endpoints, tenant or customer material." },
  { path: ".mcp.json", class: "tooling", reason: "Project-scope MCP registration pointing at artifacts/mcp-server (already public in this tree). Command and args only — no credentials, no endpoints beyond the local stdio process. Installed under DR-021 (handoff Task 4g, corrected to the real Node server)." },
  // A NESTED, more specific area — the gate resolves longest-prefix-wins, so these
  // files take this class and not the `.claude` one above. Split out because they are
  // somebody else's work: MIT, and MIT is a grant with conditions, not a free-for-all.
  // The LICENSE and copyright notice travel WITH the copy, and .claude/skills/VENDORED.md
  // records the upstream commit plus the licence survey that rejected five other
  // collections — three of which carry no licence at all.
  { path: ".claude/skills", class: "third_party_intake", reason: "102 skills vendored unmodified, from fifteen upstreams (RinDig/icm-architect, 1 under MIT © 2026 Jake Van Clief, added 2026-10-02 under DR-053 — its two template instruction files carried byte-identical under a .template suffix so the harness never loads them as doctrine; nidhinjs/prompt-master, 1 under MIT © 2026 Nidhin Joseph Nelson, added 2026-09-20 under DR-053): obra/superpowers, 14 under MIT © 2025 Jesse Vincent; bradautomates/claude-video, 1 under MIT © 2026 Bradley Bonanno (DR-040); mattpocock/skills, 25 under MIT © 2026 Matt Pocock; addyosmani/agent-skills, 24 under MIT © 2025 Addy Osmani; K-Dense-AI/scientific-agent-skills, 13 under MIT © 2025 K-Dense Inc. (each also MIT in its own frontmatter); google/skills, 5 under Apache-2.0 (Google LLC); NVIDIA/skills, 4 under Apache-2.0 and, for nvidia-skill-finder, CC-BY-4.0 AND Apache-2.0 (NVIDIA CORPORATION & AFFILIATES); mcollina/skills, 4 under MIT © 2026 Matteo Collina; raintree-technology/hig-doctor, 3 under MIT © 2025 Raintree Technology; Neeeophytee/finding-unknowns-skills, 3 under MIT © 2026 Neeeophytee; rainmanjam/poka-yoke, 2 under MIT © 2026 rainmanjam; oliver-zehentleitner/keep-the-why, 1 under MIT © 2026 Oliver Zehentleitner; conorluddy/ios-simulator-skill, 1 under MIT © 2025 Conor Luddy. Every vendored directory carries its upstream LICENSE. Licence basis, upstream commits, the per-upstream exclusions and the rejected alternatives are stated in .claude/skills/VENDORED.md." },
  // SECOND vendor, DR-016. The owner supplied a fork URL that carries NO licence file
  // (verified HTTP 404) while declaring "MIT" inside a JSON manifest; a declaration is
  // not a grant, and this directory's sibling above already states the rule — absence of
  // a licence is not permission. Vendored instead from the licensed upstream it forks
  // from, at its current commit, restricted to the component set the owner approved.
  { path: "third_party/everything-claude-code", class: "third_party_intake", reason: "affaan-m/everything-claude-code, 60 files vendored unmodified under MIT © 2026 Affaan Mustafa. Licence basis, upstream commit, the rejected fork and what was deliberately not taken are stated in third_party/everything-claude-code/VENDORED.md (DR-016)." },
  // THIRD vendor, DR-040 (owner-directed 2026-09-12). The upstream plugin directory only —
  // the method (HARNESS.md, commands, guides) and three stdlib Python modules nothing here
  // executes. The cli-hub package manager (live unpinned registry, shell=True installs,
  // telemetry on by default) and the 79 harnesses were deliberately NOT taken; the
  // directory's VENDORED.md records the pin, the licence and the diff.
  { path: "third_party/cli-anything", class: "third_party_intake", reason: "HKUDS/CLI-Anything, the cli-anything-plugin directory (26 files) vendored unmodified under Apache-2.0 at 810c18b0d1ab9b234bc996c9fd999318523a3ef0. Licence basis, upstream commit and what was deliberately not taken are stated in third_party/cli-anything/VENDORED.md (DR-040)." },
  // FOURTH vendor, 2026-09-18 (one file added 2026-09-24). Eleven `declarative/status/*.yaml` files — exactly the status
  // items DDM_APPLE_STATUS_ITEMS and APPLE_DDM_STATUS_ITEMS pin, and nothing else. They are
  // here so `proof:ddm-connector` can RESOLVE each pin against Apple's own schema; before
  // they existed both alignment headers promised a failing check that no proof performed.
  // Apple's whole vocabulary was deliberately not taken: a vendored file no proof reads is
  // somebody else's work republished for nothing.
  { path: "third_party/apple-device-management", class: "third_party_intake", reason: "apple/device-management, 11 declarative/status/*.yaml files vendored unmodified under MIT © 2022-2026 Apple Inc. at 09f249a06e7e3289930bf6d05f38fb562f748ebf (tag Release-v27.0). Licence basis, upstream commit, what was deliberately not taken and how to re-vendor are stated in third_party/apple-device-management/VENDORED.md." },
  { path: "third_party/unlazy", class: "third_party_intake", reason: "Leonxlnx/unlazy, 7 files vendored unmodified under MIT © 2026 Leonxlnx at 16671491f6679ad9378f52604d3bc2415b4120c7 — the non-executing gate LINTER (scripts/gate-lint.mjs + scripts/lib/gates.mjs), its two ledger templates, references/gates.md and SECURITY.md only. The CHECK: executor, the approval store, the Stop hook and its installer were measured and refused (an in-tree command runner the PreToolUse deny hook cannot see). Licence basis, upstream commit, what was not taken and how to re-vendor are stated in third_party/unlazy/VENDORED.md." },
  // Activated copies of nine agents from the vendor tree above — same licence, same
  // grant. Held byte-identical to their vendored source and checked by
  // scripts/check-agent-roster.mjs, so an edit here shows up as drift rather than as a
  // silent divergence from upstream.
  { path: ".claude/agents", class: "third_party_intake", reason: "NINE of the thirteen agent definitions are activated from third_party/everything-claude-code/agents/, byte-identical to that source under MIT (c) 2026 Affaan Mustafa: architect, build-error-resolver, code-reviewer, doc-updater, e2e-runner, planner, refactor-cleaner, security-reviewer, tdd-guide. The other FOUR are first-party and carry their own carve-outs below \u2014 this directory-level class once covered them too, publishing this company's own work under another author's grant. Drift from the vendored copy is a re-vendor decision, not an edit." },
  // FIRST-PARTY, nested inside the vendored area — longest-prefix-wins puts it here,
  // not in third_party_intake. Written in this repository from the Google developer
  // documentation style guide (a style guide is ideas, and ideas are not copyrightable
  // expression — nothing from the guide is reproduced). Kept as its own area so the
  // vendored claim above ("14 skills, unmodified") stays literally true.
  { path: ".claude/skills/owner-comms", class: "tooling", reason: "First-party owner-communication skill, authored here. Not part of the vendored superpowers set — see the note in .claude/skills/VENDORED.md." },
  { path: ".claude/agents/fail-closed-auditor.md", class: "tooling", reason: "First-party agent definition, authored here. No counterpart exists in third_party/everything-claude-code/agents/ \u2014 verified by cmp against that tree. Carved out of the .claude/agents third_party_intake class so this repository does not publish its own work under another author's MIT grant." },
  { path: ".claude/agents/gate-and-proof-engineer.md", class: "tooling", reason: "First-party agent definition, authored here. No counterpart exists in third_party/everything-claude-code/agents/ \u2014 verified by cmp against that tree. Carved out of the .claude/agents third_party_intake class so this repository does not publish its own work under another author's MIT grant." },
  { path: ".claude/agents/verdict-core-reader.md", class: "tooling", reason: "First-party agent definition, authored here. No counterpart exists in third_party/everything-claude-code/agents/ \u2014 verified by cmp against that tree. Carved out of the .claude/agents third_party_intake class so this repository does not publish its own work under another author's MIT grant." },
  { path: ".claude/agents/agent-platform-steward.md", class: "tooling", reason: "First-party agent definition, authored here. No counterpart exists in third_party/everything-claude-code/agents/ \u2014 verified by cmp against that tree. Carved out of the .claude/agents third_party_intake class so this repository does not publish its own work under another author's MIT grant." },
  { path: ".claude/skills/signalgrid", class: "tooling", reason: "First-party SignalGrid skill, authored here on 2026-08-22 (fa0e32e) \u2014 after the obra/superpowers vendoring on 2026-08-20. Not part of the 101 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/signalgrid-core", class: "tooling", reason: "First-party SignalGrid skill, authored here on 2026-08-22 (fa0e32e) \u2014 after the obra/superpowers vendoring on 2026-08-20. Not part of the 101 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/signalgrid-native", class: "tooling", reason: "First-party SignalGrid skill, authored here on 2026-08-22 (fa0e32e) \u2014 after the obra/superpowers vendoring on 2026-08-20. Not part of the 101 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/signalgrid-reviewer", class: "tooling", reason: "First-party SignalGrid skill, authored here on 2026-08-22 (fa0e32e) \u2014 after the obra/superpowers vendoring on 2026-08-20. Not part of the 101 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/signalgrid-scribe", class: "tooling", reason: "First-party SignalGrid skill, authored here on 2026-08-22 (fa0e32e) \u2014 after the obra/superpowers vendoring on 2026-08-20. Not part of the 101 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/signalgrid-master", class: "tooling", reason: "First-party SignalGrid orchestration skill, mirrored here on 2026-08-25 (29adc48) per DR-018 from the owner's synced skills. Its own frontmatter declares author: SignalGrid, licence MIT. Carved out because WITHOUT this entry it fell under the .claude/skills third_party_intake class and this repository published its own work under obra/superpowers' MIT grant \u2014 the exact harm the neighbouring carve-outs exist to prevent. Found on the first activation shift of agent-platform-engineer, 2026-08-25; the boundary gate stayed green throughout because it proves every path is CLASSIFIED, never that a path is classified CORRECTLY." },
  { path: ".claude/skills/signalgrid-evidence-toolchain", class: "tooling", reason: "First-party SignalGrid skill, authored here on 2026-08-26 (f748408, #321) \u2014 after the obra/superpowers vendoring on 2026-08-20. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. Found 2026-09-02 by the agent-platform-steward: three first-party skills had no carve-out and were classified as another author's work for a week; section E of the gate now counts the uncovered directories against the vendored figure so the next one cannot." },
  { path: ".claude/skills/loop-start", class: "tooling", reason: "First-party session-start ritual, authored here on 2026-08-31 (e075109, DR-021). Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/loop-end", class: "tooling", reason: "First-party session-end ritual, authored here on 2026-08-31 (e075109, DR-021). Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/research-ops", class: "tooling", reason: "First-party evidence-first research skill, authored here on 2026-09-03 — after the obra/superpowers vendoring on 2026-08-20. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. Absorbed by use from the MCP Market leaderboards the owner shared (docs/research/MCP_MARKET_LEADERBOARDS.md), which name research/market/discovery skills repeatedly." },
  { path: ".claude/skills/stack-reference", class: "tooling", reason: "First-party stack quick-reference skill, authored here on 2026-09-04 — after the obra/superpowers vendoring on 2026-08-20. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. Absorbed by use from the Fechin/reference cheatsheet site the owner shared (docs/agent/RESOURCE_INTAKE.md, 2026-09-04): 215 sheets held against this tree by nine reader agents, the doubtful commands run on the Mac lane, kept as the 102 contradictions between generic advice and this repository's rules plus the items that survived." },
  { path: ".claude/skills/cli-anything", class: "tooling", reason: "First-party adapter skill, authored here on 2026-09-12 (DR-040): how the CLI-Anything method vendored under third_party/cli-anything/ applies to this repository's own control plane. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/video-intake", class: "tooling", reason: "First-party video-intake skill, authored here on 2026-09-12 (DR-040): frames through the vendored watch/ skill, a transcript produced locally with faster-whisper, an intake row. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true." },
  { path: ".claude/skills/tool-evaluation-by-use", class: "tooling", reason: "First-party intake skill, authored here on 2026-09-12 — after the obra/superpowers vendoring on 2026-08-20. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. Captures the by-use evaluation the cloud lane ran on Graphify that day (docs/agent/RESOURCE_INTAKE.md, 2026-09-12): pin, read, sandbox against a copy with no keys, measure offline and for determinism, recompute the headline denominator." },
  { path: ".claude/skills/raised-hands", class: "tooling", reason: "First-party DR-054 skill, authored here on 2026-09-23 on the owner's directive to monitor and answer the raise-your-hand function (the Mac lane's #1014 and the cloud lane's halves merged into one). Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. The procedure the blocker-dispatcher follows: take, route, act, clear with evidence, and fill capability gaps." },
  { path: ".claude/skills/landing-under-dr-037", class: "tooling", reason: "First-party landing skill, authored here on 2026-09-12 — after the obra/superpowers vendoring on 2026-08-20. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. Holds DR-037's five merge conditions and the merge-Alpha-then-regenerate order the cloud lane used to land #656, #657, #653, #649 and #654." },
  { path: ".claude/skills/orchestrator-over-workers", class: "tooling", reason: "First-party build-pattern skill, authored here on 2026-09-12 — after the obra/superpowers vendoring on 2026-08-20. Not part of the 100 vendored skills; carved out so the third_party_intake claim above stays literally true. The orchestrator-over-Opus-workers pattern recorded in docs/LANE_COORDINATION.md the same day, with the two review pitfalls the first fan-out produced." },
  // Would already resolve to the generic `.claude` area above (line 95) by
  // longest-prefix-wins; carved out for a truthful, scoped reason instead of the
  // generic one ("slash commands for prompt authoring"), which does not describe
  // this directory.
  { path: ".claude/workflows", class: "tooling", reason: "Saved Workflow tool scripts (DR-060 rule 2), authored here on 2026-09-26: plain JS with a pure-literal `meta` export, no product, tenant or customer specifics. `land-branch.js` automates landing a worker branch (merge, gate, push-on-green, open PR) against this repo's own scripts and gates." },
  { path: "docker", class: "tooling", reason: "Container assets." },
  { path: "Dockerfile.api", class: "tooling", reason: "API image build." },
  { path: "Dockerfile.web", class: "tooling", reason: "Web image build." },
  { path: "docker-compose.yml", class: "tooling", reason: "Local stack." },
  { path: "docker-compose.prod.yml", class: "tooling", reason: "Production-shaped stack used by the CI smoke job." },
  { path: "docker-compose.migrate.yml", class: "tooling", reason: "Migration overlay publishing the bundled db to the loopback for the runbook's migrate-then-boot sequence; used by operators and the CI deploy-stack job alike." },
  { path: "docker-compose.sim.yml", class: "tooling", reason: "Simulator stack." },
  { path: "nginx.conf", class: "tooling", reason: "Static web serving config." },
  { path: "package.json", class: "tooling", reason: "Workspace root manifest." },
  { path: "pnpm-lock.yaml", class: "tooling", reason: "Lockfile; CI installs frozen against it." },
  { path: "pnpm-workspace.yaml", class: "tooling", reason: "Workspace + platform-binary overrides." },
  { path: "tsconfig.json", class: "tooling", reason: "TypeScript project root." },
  { path: "tsconfig.base.json", class: "tooling", reason: "Shared compiler options." },
  { path: ".gitignore", class: "tooling", reason: "Ignore rules." },
  { path: ".nojekyll", class: "tooling", reason: "Empty marker: GitHub Pages serves the branch statically instead of running the Jekyll build that failed on vendored Liquid braces from 2026-08-23." },
  { path: ".npmrc", class: "tooling", reason: "Package manager settings." },
  { path: ".gitleaks.toml", class: "tooling", reason: "Secret-scanner configuration." },
  { path: ".gitleaksignore", class: "tooling", reason: "Reviewed-and-accepted scanner fingerprints, each with its recorded reason — the file itself contains no secrets, only pointers to findings judged not to be ones." },
  { path: "validate-sim-macos.sh", class: "tooling", reason: "The full local harness." },
  {
    path: "mac-kickoff.sh",
    class: "tooling",
    reason:
      "One-command Mac lane: updates both repos, builds the signalgrid-mcp venv, " +
      "re-registers the MCP server, runs verify:all --emit-evidence. Public-safe — " +
      "it contains only public repo URLs and paths derived at runtime, no credentials.",
  },
  { path: "CLAUDE.md", class: "tooling", reason: "Working rules for this repository." },
  { path: "AGENTS.md", class: "tooling", reason: "Agent-lane rules." },

  // ── other people's work ───────────────────────────────────────────────────
  {
    path: "attached_assets",
    class: "third_party_intake",
    reason:
      "Owner-supplied intake material. Classified separately BECAUSE the risk runs the other way: these did not originate here, and republishing them from a public repository is a licensing question, not a leak question.",
  },
];

/**
 * Formats that are REPUBLICATION when committed to a public repository: a document
 * or binary reproduced whole, rather than text written here. Each such file must be
 * listed in `THIRD_PARTY_DISPOSITIONS` with a licence basis, or the gate fails.
 *
 * This does not decide the licensing question — it refuses to let it go unasked.
 */
export const REPUBLICATION_FORMATS = [".pdf", ".docx", ".doc", ".pptx", ".xlsx", ".epub"]

/**
 * The licence basis for each third-party asset, keyed by repo-relative path.
 *
 * `basis` is one of:
 *   · a string        — resolved: the stated right under which this is published.
 *   · "OWNER_PENDING" — a real, named, unresolved exposure. Reported IN FULL on
 *                       every run and counted, but does not fail the build.
 *   · absent entirely — the file is not here at all → the gate FAILS.
 *
 * WHY "OWNER_PENDING" IS NOT A SNOOZE, because that is the obvious objection and it
 * deserves an answer rather than a hope. A snooze is a switch that makes a finding
 * QUIET. This makes it LOUDER: the full note prints on every single run, the count
 * appears in the summary line, and an entry with no `ownerDecision` text fails. What
 * it does not do is redden CI on every unrelated branch over a question that is not
 * an engineer's to answer — a legal call about the owner's own material. A gate that
 * blocks all work until someone else decides gets deleted, and then the finding is
 * gone too. The forward-looking half stays strict: a NEW republished document with
 * no entry here is a hard failure, which is the property that matters for a boundary.
 *
 * This mirrors the QUEUED convention in `scripts/check-guard-registries.mjs`, which
 * prints its partial coverage every run "so partial coverage is never mistaken for
 * full coverage."
 */
export const THIRD_PARTY_DISPOSITIONS = [
  // Empty, and that is the point: the four entries that lived here were REMOVED from
  // the tree rather than dispositioned. Two Gartner Peer Insights reports and two full
  // scrapes of fleetdm.com pages (one of them a 404 page) were reproduced whole in a
  // public repository with no established right to republish them. Nothing referenced
  // any of the four.
  //
  // The knowledge survived the files: the Gartner assessments are recorded in the
  // intake ledger, and what the Fleet GitOps page taught is written up in the repo's
  // own docs in the repo's own words. Deleting a source you have already learned from
  // costs nothing; republishing it costs a licence you do not have.
];

/**
 * Narrow content rules. Each carries its OWN controls, asserted on every run, so a
 * pattern that has quietly stopped matching anything cannot keep reporting clean —
 * the defect `scripts/check-guard-registries.mjs` exists to prevent, applied to a
 * scanner instead of a registry.
 *
 * Kept SHORT on purpose. A boundary gate that cries wolf gets switched off, and a
 * switched-off gate is worse than none because the policy still reads as enforced.
 */
export const CONTENT_RULES = [
  {
    id: "scraped_web_page",
    // WHY: the format list above catches a PDF because a PDF LOOKS like someone else's
    // document. A markdown file does not — and two 1,400-line scrapes of fleetdm.com
    // sat in this repository, cookie banner and all, passing every gate, because
    // `.md` is the same extension the repo's own docs use. Extension is a proxy for
    // provenance and a bad one.
    //
    // The tell is the furniture a scraper drags along: consent-banner text and CDN
    // asset hosts that no hand-written doc would ever contain.
    pattern: /cdn-cookieyes\.com|This website or its third-party tools process personal data|\bcookieyes\b/i,
    message: "looks like a SCRAPED WEB PAGE (consent-banner / CDN furniture). Reproducing someone else's page whole in a public repo is republication regardless of file extension. Summarize it in your own words instead, or record the licence.",
    controls: {
      mustMatch: [
        "![](https://cdn-cookieyes.com/assets/images/close.svg)",
        "This website or its third-party tools process personal data",
      ],
      mustNotMatch: [
        "we process personal data under a documented lawful basis",
        "third-party tools are gated behind SIGNALGRID_LIVE_INTEGRATIONS",
      ],
    },
  },
  {
    id: "credential_in_url",
    why: "A username:password embedded in a URL to a real host is a live credential published in git history, where deleting the file does not remove it.",
    // THE HOST MUST BE A DOTTED FQDN. The first draft matched any host and produced
    // three findings, all false: `postgres://sg:sg@db:5432` (a compose SERVICE
    // ALIAS), and two occurrences of `https://user:pass@host/` inside the repo's own
    // work-context guard — which already refuses this exact shape and proves it.
    // A single-label host is an infrastructure alias, not a place a credential
    // leaks to. Loopback and the reserved-for-documentation TLDs stay excluded on
    // top of that. Every one of those three is now a control below, so this
    // narrowing cannot be silently widened back.
    pattern:
      /(?<![A-Za-z0-9])[a-z][a-z0-9+.-]*:\/\/[^\/\s:@]+:[^\/\s:@]+@(?!localhost|127\.0\.0\.1|\[::1\])(?![^\/\s]*\.(?:example|test|invalid|localhost)\b)[a-z0-9-]+(?:\.[a-z0-9-]+)+/i,
    controls: {
      // MUST fire: real dotted hosts.
      mustMatch: [
        "https://svc:hunter2@prod.contoso.com/api",
        "postgres://admin:pw@db.internal.corp:5432/prod",
      ],
      // MUST NOT fire. Each of these is real text in this repository today; without
      // these controls the rule would have to be deleted the first time it reddened
      // a green tree, which is how a gate dies.
      mustNotMatch: [
        "DATABASE_URL: postgres://sg:sg@localhost:5432/signalgrid",
        "DATABASE_URL: postgres://sg:sg@db:5432/signalgrid",
        "// Credentials smuggled inside a URL (`https://user:pass@host/`).",
        "postgres://user:pass@db.example.com/x",
        "see https://github.com/DanFashauer/SignalGrid for the private core",
      ],
    },
  },
  {
    id: "authenticated_git_remote",
    why: "A token-bearing git remote for the PRIVATE repository would publish both a credential and a write path into the protected core. Plain unauthenticated references to that repository are ordinary prose and must stay legal — docs/PHASE6_CUTOVER_RUNBOOK.md and docs/RUN_ON_MAC.md both contain them today.",
    pattern: /(?:x-access-token|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})[^\s]*@?|:[^\/\s:@]+@github\.com/,
    controls: {
      mustMatch: [
        "git remote add home https://x-access-token:REDACTED@github.com/DanFashauer/SignalGrid",
        "url = https://user:s3cr3t@github.com/DanFashauer/SignalGrid.git",
      ],
      mustNotMatch: [
        "git clone https://github.com/DanFashauer/SignalGrid.git   # or your fork/branch",
        "git ls-remote https://github.com/DanFashauer/SignalGrid",
      ],
    },
  },
];

/** Paths exempt from CONTENT_RULES, each with a reason a reader can check. */
export const CONTENT_EXEMPT = [
  {
    path: "scripts/publication-boundary.mjs",
    reason: "This file states the forbidden shapes as controls. It must contain them to be testable.",
  },
  {
    path: "scripts/check-publication-boundary.mjs",
    reason: "The gate that runs those controls.",
  },
  {
    path: "docs/PUBLICATION_BOUNDARY.md",
    reason: "Documents the rules, so it quotes them.",
  },
  {
    path: "scripts/src/work-context-proof.ts",
    reason:
      "Its `urlCred` case is a NEGATIVE CONTROL: it feeds `https://svc:hunter2@wms.internal/zone/3` to the work-context guard and asserts the guard REFUSES it. Flagging a proof for containing the shape it proves is rejected would be the gate punishing the very coverage it wants — the same file-level exemption `docs-sanity` gives PUBLIC_MESSAGING_GUARDRAILS.md, for the same reason.",
  },
];
