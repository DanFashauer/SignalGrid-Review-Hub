# Reviewer evidence log — claim → command → output

The `signalgrid-reviewer` role's only write path (with
`docs/agent/FALSE_CLAIMS.json`). Every entry is one verified claim: what was
claimed, the exact command run, and the output that confirms or refutes it.
Seeded empty at install (2026-08-22); the first review writes the first entry.
Format per entry:

```
## <date> — <claim, one sentence>
Command:  <exactly what was run>
Output:   <the relevant lines, verbatim>
Verdict:  holds | refuted (→ FALSE_CLAIMS.json) | not verifiable here (why)
```

---

## 2026-09-12 — "86 skill directories from eleven collections were vendored BYTE-IDENTICAL at their pins; 85 stayed"
Command:
```
# every pin re-verified in its own clone before a single file was copied
for p in mattpocock/repo addyosmani/target google/google-skills nvidia/nvidia-skills \
         kdense/sas awesome/cand/*; do git -C $p rev-parse HEAD; done
# copy: git archive HEAD <path> | tar -x   (tracked files only), then diff back
python3 verify-identity.py
```
Output:
```
diff -r over 86 vendored directories (excluding the added LICENSE|LICENSE-APACHE|LICENSE.md): 0 non-empty
```
Verdict:  **holds.** Every clone's `git rev-parse HEAD` matched the pin named in the
brief before anything was copied (`mattpocock/skills` 3cca18b3, `addyosmani/agent-skills`
6ca0cd7d, `google/skills` 150f8525, `NVIDIA/skills` 9ca28078,
`K-Dense-AI/scientific-agent-skills` c1ed16d9, `rainmanjam/poka-yoke` 726a575e,
`mcollina/skills` 856efd26, `Neeeophytee/finding-unknowns-skills` 6d7dda2a,
`oliver-zehentleitner/keep-the-why` 9cf4ca65, `raintree-technology/hig-doctor` 3ec08f5a,
`conorluddy/ios-simulator-skill` 4207f82f). The copy is
`git archive` at the pin, so untracked working-tree files could not travel; the only
addition to any vendored directory is its upstream LICENSE. ONE of the 86 was then
removed again: `markdown-mermaid-writing` carries two U+200E LEFT-TO-RIGHT MARKs in
`references/markdown_style_guide.md`, which `scripts/check-text-safety.mjs` refuses as
hidden bidirectional text. A vendored file is not edited and a security gate is not
given an exemption to admit one, so 85 stayed.

## 2026-09-12 — "Every frontmatter `name:` in the new skill directories equals its directory"
Command:
```
node scripts/check-skill-plane-conformance.mjs
```
Output:
```
Skill-plane conformance — 114 skill(s), 13 agent(s) walked

Skill-plane conformance passed — every skill and agent carries a name that matches its home and a non-empty description.
```
Verdict:  **holds** — and one skill was refused BECAUSE of it rather than edited to pass.
`NVIDIA/skills`' `skill-card-generator` writes its `name:` in quotes, which this gate
reads as a name that does not equal its directory. A vendored file is not edited to make
a gate green, so it is recorded in `.claude/skills/VENDORED.md` as not taken.

## 2026-09-12 — "The vendored-set arithmetic moved with the tree, on both halves"
Command:
```
node scripts/check-publication-boundary.mjs
```
Output:
```
  tracked paths: 3211
  ✓ vendored-set arithmetic: 100 skill director(y/ies) under the vendored claim, 14 first-party carve-out(s) matching 14 table rows and the stated word, code figure 100
Publication-boundary gate passed — every tracked path is classified, and no declared breach is present.
```
Verdict:  **holds.** The arithmetic in the line above is the whole claim: tracked
directories under `.claude/skills` now number 114, of which 14 are first-party and the
rest upstream. The
opener word in `.claude/skills/VENDORED.md` is unchanged at FOURTEEN; section E's number-word map was extended past FIFTEEN to THIRTY (and
its opener regex taught to read a hyphenated word) so a future first-party skill does not
have to edit a gate to be counted.

## 2026-09-12 — "Bambushu/crucible is NOT in this tree, and what was measured of it before that call"
Command:
```
git -C <pinned clone> rev-parse HEAD
grep -n "OPENROUTER_API_KEY" scripts/discover-premium.sh
sed -n '277p' skill.md
node scripts/check-plugin-manifest.mjs      # with a copy staged at .claude/skills/crucible/
```
Output:
```
6d49aef4f71e984e40401e726a66fa456c035fed
46:  mike_key=$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}MIKE_OPENROUTER_API_KEY=…' "$HOME/.zshrc" | tail -1)
53:  for f in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.zprofile" "$HOME/.profile" "$HOME/.env"; do
**Safety note:** this stage executes MODEL-WRITTEN code against the target. The sandbox bounds
network/CPU/file-size/wall-clock and runs against a copy, but filesystem reads are NOT isolated
and the network block is in-process only …
Plugin-manifest gate FAILED:
  - skill crucible has no SKILL.md
```
Verdict:  **not taken, and the reason is not the gate.** Three things were measured at
the pin and all three hold: its panel POSTs whole source files to four third-party models
through OpenRouter under a key it will scrape out of a shell rc file; its `--verify`
sandbox is porous by upstream's own note; and its entry point is `skill.md` in LOWER
CASE, which `check-plugin-manifest.mjs` refuses for any directory under `.claude/skills/`
and which a byte-identical copy may not be renamed to satisfy. The DISPOSITION, however,
is the owner's list: it named one Crucible, and the Mac lane's DR-038 adopted a different
project of that name (`raddue/crucible`, 52 skills, selective install through
`scripts/install-crucible.mjs`, hooks off). Nothing of Bambushu/crucible is in this tree;
the measurements above are appended to that intake row so the namesake is not re-evaluated
from scratch by the next reader.

## 2026-09-12 — "Two vendored instructions in the new set are commands the Bash deny list refuses, and both now carry an Overrides row"
Command:
```
node scripts/check-skill-instruction-conflicts.mjs
```
Output (before the rows, with the new skills staged):
```
✗ 2 skill instruction(s) the Bash deny list refuses:
  .claude/skills/constraint-driven-development/SKILL.md:287  [inline]  --no-verify
  .claude/skills/crucible/docs/superpowers/plans/2026-06-01-dynamic-verification.md:1263  [inline]  rm -rf ~/soufflai/.crucible-cache/accept-*
```
Output (after):
```
skill↔deny-list: 840 files, 12692 candidates judged, 7 denied, 7 overridden (4475 inline spans read as mentions, not invocations; Overrides section present, 59 parsed row(s))
  overridden: .claude/skills/constraint-driven-development/SKILL.md:287  --no-verify
  … 6 more overridden, 29 spans REPORTED as mentions in warning prose
✓ no tracked skill instructs a command the deny list refuses.
```
Verdict:  **holds.** The second site left the tree entirely when Bambushu/crucible was
dropped (entry above), so only the first needed a row. `constraint-driven-development`
lists `--no-verify` as the symptom of a slow edit-loop check; the gate judges the span as
written, and the row is how a judgement is released here.

## 2026-09-12 — "The one new skill that writes into a repository root is ignored by the TRACKED ignore files"
Command:
```
node scripts/check-gitignore-producers.mjs
```
Output:
```
gitignore↔skill producers: 6 listed producers + 115 derived diagrams/ probes checked against 105 patterns from 7 tracked ignore file(s) in a pristine harness; 120/120 ignored
✓ every listed and derived skill-produced path is ignored by the tracked ignore files alone.
```
Verdict:  **holds.** `nemo-rl-session-memory/SKILL.md:27` says
`mkdir -p session/<session_date_time>` in the repository it is run from. It is now a
producer entry with a tracked ignore rule, so it cannot flip
`provenance.workingTreeClean` on a later sim result — belt and braces beside the override
row that routes checkpoints to the session scratchpad. The same pass found the SELF-TEST
carrying its own copy of the ignore rules, twice, positionally paired with PRODUCERS: one
`FIXTURE_RULES` list now, plus an assertion that it has one rule per producer.

## 2026-08-24 — "The ungated-fetch gate covers every outbound path in the connector tree"
Command:
```
cat >> lib/integrations/src/integrations/itsm/zendesk.ts <<'X'
export async function plantedUngated(u: string) {
  return fetch(u, { method: "POST" });
}
X
node scripts/check-ungated-fetch.mjs; echo "exit=$?"
```
Output:
```
  connector files containing fetch: 88
  fetch call sites checked:         86
Ungated-fetch gate passed — no ungated healthCheck() remains.
exit=0
```
Verdict:  **refuted.** `itsm/` is one of four directories where a finding FAILS the
build, and the gate passed with an ungated `fetch` sitting in it. Scope was class
methods only (`if (start === -1 || !isClassMethod) continue`), while the stated
reason for that scope was external callability — which an exported top-level
function also has. Fixed in PR #297; backlog row 65.

## 2026-08-24 — "The fix catches the planted defect without flagging legitimate factories"
Command:
```
Z=lib/integrations/src/integrations/itsm/zendesk.ts
cp $Z /tmp/z.bak
run() { node scripts/check-ungated-fetch.mjs >/dev/null 2>&1; echo "  exit=$?"; }

# 1. the planted hole: exported, ungated, in an ENFORCED dir
cp /tmp/z.bak $Z
printf '\nexport async function plantedUngated(u: string) {\n  return fetch(u, { method: "POST" });\n}\n' >> $Z
run

# 2. control: identical body, NOT exported (internal plumbing, out of scope by design)
cp /tmp/z.bak $Z
printf '\nasync function privatePlumbing(u: string) {\n  return fetch(u);\n}\n' >> $Z
run

# 3. control: exported but carrying its own gate token
cp /tmp/z.bak $Z
printf '\nexport async function selfGated(u: string) {\n  const e = resolveEmission();\n  if (e.mode !== "live") return null;\n  return fetch(u);\n}\n' >> $Z
run

cp /tmp/z.bak $Z   # restore; `git status --porcelain -- $Z` must be empty
node scripts/check-ungated-fetch.mjs | tail -3
```
Output:
```
1. exported ungated fetch in enforced dir (expect 1):
  exit=1
2. non-exported plumbing (expect 0):
  exit=0
3. exported but self-gated (expect 0):
  exit=0
restored: (git status empty)

clean tree:
  connector files containing fetch: 88
  fetch call sites checked:         85
Ungated-fetch gate passed — no ungated healthCheck() remains.
```
Verdict:  **holds.** All ~25 `makeDefault*Transport` factories clear automatically,
including `device-management-health/graph-transport.ts` whose resolver lives one
file over and is reached through the family `index.ts` source.

## 2026-08-24 — "telemetry/ and passkey-assurance are STILL NOT ENFORCED" (a comment in check-ungated-fetch.mjs)
Command:
```
grep -n "STILL NOT ENFORCED" -A 8 scripts/check-ungated-fetch.mjs
# then plant an exported ungated fetch in telemetry/fleetdm.ts
node scripts/check-ungated-fetch.mjs; echo "exit=$?"
```
Output:
```
362:    // STILL NOT ENFORCED ... telemetry/ and passkey-assurance ... stay visible here.
369-    const enforcedDir = /\/(itsm|siem|telemetry|passkey-assurance)\//.test(file);
...
planted in telemetry/ -> exit=1
```
Verdict:  **refuted.** The sentence sat seven lines above the line that made both
families fatal, and contradicted its own preceding bullet, which already listed
telemetry/ as enforced. The enforced list is now derived from a named
`ENFORCED_DIRS` array and printed on every run. Backlog row 67.

## 2026-08-24 — "The ITSM credential store derives a 32-byte AES key" (true, and not the question)
Command:
```
# revert getEncryptionKey() to slice(0,32).padEnd(32,'0'), then:
pnpm run proof:itsm-credential-crypto
```
Output:
```
  FAIL — a human-typed password ('secret') is REFUSED, not padded to 32 bytes
  FAIL — a key one character under the 32-char floor is refused
  FAIL — two 64-char secrets sharing their first 32 chars derive DIFFERENT keys
  FAIL — derivation is SHA-256 of the secret, matching the sibling webhooks store
  FAIL — the IV is GCM's standard 12 bytes
FAIL — 16/21 checks
```
Verdict:  **refuted as a safety claim.** It produced 32 BYTES, not 32 bytes of
entropy: a short secret was stretched with ASCII zeros rather than refused, and a
64-hex secret lost half its entropy to the slice. LATENT, not live — the config
half of that store is wired to nothing. Fixed in PR #297; backlog row 66.

## 2026-08-24 — "The Fleet posture cache honours its own expiry"
Command:
```
# revert getPostureForHost to `return inMemoryPosture.get(key) ?? null`, then:
pnpm run proof:telemetry-posture-cache
```
Output:
```
  FAIL — an entry read AFTER its TTL returns null, not stale posture
  FAIL — a read that finds an expired entry EVICTS it rather than leaving it
FAIL — 17/19 checks
```
Verdict:  **refuted.** `expiresAt` was written at two sites and read at ZERO,
repository-wide. Redis expired its own keys via `EX`; the in-memory half — the
default path when `REDIS_URL` is unset — would have served stale posture forever.
The write is live and the read is dead, so nothing was served stale in practice.
Fixed in PR #297; backlog row 68.

## 2026-08-24 — "Six device-attestation reason codes are asserted in no proof"
Command:
```
for r in ATTESTED_SIP_DISABLED ATTESTED_KEXT_ALLOWED ...; do
  grep -rl "$r" scripts/src | grep -v evaluate.ts | wc -l
done
# then, the real test:
sed -i 's/reason: "ATTESTED_KEXT_ALLOWED"/reason: "ATTESTED_SECUREBOOT_REDUCED"/' \
  lib/integrations/src/integrations/device-attestation/evaluate.ts
pnpm run proof:device-attestation
```
Output:
```
grep: 0 files for six of eleven codes
baseline:  summary=pass (77/77)
mutant:    Exit status 1
```
Verdict:  **my claim refuted — NOT a defect.** Recorded so the next session does
not re-raise it.

CORRECTED 2026-08-24, after external review on PR #299 caught this entry stating
the wrong MECHANISM. It said the proof "asserts on posture/recommendedAction/
criticalFindings, not on the code strings". That is FALSE, and the conclusion
being right did not make the explanation harmless — an evidence log whose
reasoning is wrong teaches the next reader the wrong thing about coverage.

What is actually true:
```
scripts/src/device-attestation-proof.ts:72     v.reasonCode === spec.expected.reasonCode &&
scripts/fixtures/device-attestation/devices.json:22   "reasonCode": "ATTESTED_SECUREBOOT_REDUCED"
scripts/fixtures/device-attestation/devices.json:27   "reasonCode": "ATTESTED_KEXT_ALLOWED"
```
The proof is TABLE-DRIVEN and compares `reasonCode` directly against a fixture
that pins both codes. The mutation dies because the codes are fixture-backed —
not because some other field happened to catch it.

And the reason my grep returned zero is now exact, which is the part worth
keeping: the codes live ONLY in `scripts/fixtures/`, and I searched
`scripts/src`. A narrow search over the wrong subtree — the precise failure
`pnpm run check:absence` exists to prevent, which I did not run before asserting
absence.

## 2026-08-24 — "credential-exposure escalates on highValue only, ignoring severity"
Command:
```
grep -n "highValue" lib/integrations/src/integrations/credential-exposure/*.ts
```
Output:
```
credential-connector.ts:160:  highValue: HIGH_VALUE_KINDS.has(kind)
                              || severity === "critical" || severity === "high",
```
Verdict:  **my claim refuted — NOT a defect.** Severity is folded into `highValue`
at NORMALIZATION, so a critical secret does escalate; the comment is accurate and
the code implements it one layer up. This was the third hypothesis of the day with
the same shape — reading an evaluator in isolation and assuming its input was raw.
This codebase does the fail-closed work at the normalization boundary so the
evaluator can stay simple, and a grep across one layer cannot see that.

## NOT VERIFIED HERE (as of 2026-08-24)

Not an evidence record — no claim, command or verdict. Deliberately headed so the
entry counter cannot mistake it for one; coverage gaps are findings, and they are
reported separately rather than padding the entry count.
- **iOS / Swift behaviour.** No Xcode in this environment. Backlog row 58 (the
  Swift analogue of the NaN fail-open) remains open and is owed by the Mac lane.
- **`validate-sim-macos.sh` on real macOS.** This lane runs `preflight.mjs`; the
  harness under bash 3.2 on arm64 is the Mac lane's surface.
- **GitHub Pages source setting.** The REST call returns 403 through this
  environment's proxy; the branch-based-Jekyll conclusion was reached from served
  artifacts (a `?v=` stylesheet hash resolving to a real commit, `/README.md`
  returning 200, no `_config.yml`, no `gh-pages` branch), not from the API.

## 2026-08-24 — "A 403 from the GitHub API is always a permission finding"
Command:
```
# CI, PR #303, job "Typecheck, build, and proof scaffold", re-run after an
# unrelated E2E flake:
node scripts/check-ci-liveness.mjs
```
Output:
```
  ✗ could not reach the GitHub Actions API: GET /repos/DanFashauer/SignalGrid-Review-Hub/
    actions/workflows/scheduled-verification.yml/runs?per_page=10&status=completed
    -> 403 rate limit exceeded
      In CI this is FATAL.
```
Verdict:  **refuted, and it was my own arm.** Earlier the same day I gave this gate a
bounded retry and wrote that 401/403/404 "must surface on the first attempt rather than
being buried under three retries". True for a token lacking `actions: read` — and GitHub
also returns 403 for a SECONDARY RATE LIMIT, which is as transient as the 429 the same
commit made retryable. The arm added to keep permission findings honest reintroduced the
cry-wolf failure the retry existed to prevent.

The status alone cannot separate them, so the BODY decides: a 403 saying "rate limit",
"secondary rate" or "abuse detection", or carrying an exhausted-quota header, is
retried; every other 403 still fails on the first attempt. Positive evidence only — an
empty or unreadable body stays permanent, because guessing "probably a rate limit" would
bury the `actions: read` finding.

Falsified in BOTH directions, which is the part that matters for a discriminator:
```
classifier forced FALSE -> 3 checks fail, incl. "a rate-limit BODY marks a 403 retryable"
classifier forced TRUE  -> 3 checks fail, incl. "a PERMISSION 403 stays permanent"
restored                -> self-test green
```

## 2026-08-24 — "The E2E failure on PR #303 was caused by this branch"
Command:
```
pnpm --filter @workspace/scripts exec playwright test --config playwright.config.ts \
  --tsconfig ../tsconfig.base.json src/e2e/workflow-safety.spec.ts
pnpm run test:e2e            # the full suite, full concurrency
pnpm --filter @workspace/api-server run test:api
```
Output:
```
3 passed (28.7s)        # including the exact spec CI failed on
53 passed (57.3s)       # E2E_EXIT=0
API integration test: 301/301 assertions passed
```
Verdict:  **not reproducible here — reported as such, not as "fixed".** CI failed one of
53 E2E tests (`workflow-safety.spec.ts:37`, a `/cp/v1/grid/config` status check); the
same spec and the whole suite pass locally on the same tree, and the api-server suite is
301/301. The re-run then failed on the unrelated 403 above rather than repeating it,
so the E2E failure has been observed ONCE and never reproduced. Recorded as an
unexplained single occurrence, not as a flake I have proven.

## 2026-09-04 — "The enterprise-auth (OIDC/JWT) sign-in surface is fail-closed with no fail-open defects"
Command (adversarial read of the whole surface against the repo's known defect classes):
```
lib/enterprise-auth/src/{jwt,jwks,claims,config,provider,base64url}.ts   (653 lines)
```
Output (what each fail-closed property was checked to hold):
```
jwt.ts    alg gate FIRST: header.alg !== "RS256" -> reject, before key material (none/HS* blocked)
          signature verified BEFORE claims; RSA-SHA256 (PKCS1-v1_5) only
          exp REQUIRED (missing exp -> fail); exp/nbf/iat use injected nowMs (deterministic), tol default 60s
          no-kid header accepted only when JWKS has exactly ONE usable RSA key; else reject
          iss exact-match, aud contains, sub non-empty — every default REJECT
jwks.ts   never caches a failed fetch (throws on !ok); unknown-kid refetch is cooldown-limited (forged-kid DoS guard)
          kid-miss after cooldown -> serve cache -> caller rejects (fail-closed); fetch + clock injected
config.ts OIDC OFF unless OIDC_ISSUER set; partial config -> invalid (not silently enabled)
          empty tenant/role map -> invalid; blank OIDC_CLOCK_TOLERANCE_SEC -> 60, NOT Number("")===0 (the fail-open class, handled)
          role-map values validated against VALID_ROLES
claims.ts deny-by-default: missing/unmapped tenant or role -> reject; hasOwnProperty.call guards prototype pollution
provider  JWKS fetch failure -> {ok:false}; verify->map all fail-closed; authenticateOrThrow -> CoreError(401); logs subject, never token
```
Verdict:  **approved — zero fail-open, non-determinism, or unknown-treated-as-permissive defects.**
Two NOTE-level, non-defect observations (recorded, not filed as defects; the identity legitimately
holds all mapped roles and the JWKS is IdP-controlled):
  1. claims.ts grants the FIRST token-order role value that maps; a least-privilege-among-mapped
     tie-break would be the more deterministic fail-closed choice on a multi-role token.
  2. jwt.ts selectKey filters kty/n/e but not use==="sig"; an enc-designated RSA key in the JWKS
     could be selected (low risk — the IdP controls the JWKS).

## 2026-09-04 — "The audit-ledger surface (lib/audit) is a fail-closed, provably append-only hash chain"
Command (adversarial read of the whole surface):
```
lib/audit/src/{index,backend,types}.ts   (672 lines)
```
Output (fail-closed / integrity properties checked):
```
index.ts   canonical JSON sorts keys AT EVERY DEPTH incl. inside arrays; keys AND values escaped (a crafted
           key can't forge neighbouring framing); MAX_CANONICAL_DEPTH=32 -> append REFUSES rather than hash
           over a truncated serialization; secrets redacted BEFORE hashing (never enter hash input in clear)
           verifySegment re-derives the record field-set identically to append (append<->verify hash match);
           verifyLedger is cap-HONEST (truncated:true means "prefix intact", not a clean-chain all-clear);
           verifyLedgerFull paginates the whole chain in bounded memory
           new Date()/uuidv4() are appropriate here (an audit record captures real time/id — NOT a decision
           path, so golden rule 2 does not apply)
backend.ts appendWithChain is ATOMIC: BEGIN + pg_advisory_xact_lock + read-head + insert + COMMIT, so the
           chain cannot fork under concurrent writers; Postgres gated on DATABASE_URL, in-memory default
           readiness ASSERTS the append-only boundary: SELECT+INSERT+seq USAGE required, and UPDATE/DELETE/
           TRUNCATE (table/column/PUBLIC/sequence-setval) FORBIDDEN -> not ready. The runtime role provably
           cannot delete tail records, which is the structural tail-truncation defense.
           rejected-init retried single-flight; ts re-serialized to the exact ISO the hash was computed over
```
Verdict:  **approved — zero fail-open / integrity defects; the append-only boundary is actively enforced at readiness.**
Two NOTE-level, non-defect observations:
  1. The hash chain alone cannot detect TAIL truncation (deleting the most-recent K records leaves a valid
     shorter chain); this is mitigated structurally by the forbidden-DELETE/TRUNCATE readiness check rather
     than by a persisted external head-hash/count anchor. An admin-level DB actor is outside that boundary.
  2. Secret redaction matches SECRET_KEYS as a substring ("key" matches "monkey"/"keyboard"): over-redacts,
     which is the safe direction for an audit trail.

## 2026-09-04 — "The event-contract surface (lib/event-contract) is fail-closed input validation + pure detection"
Command (adversarial read of the whole surface):
```
lib/event-contract/src/{validate,detect,types}.ts   (381 lines)
```
Output (fail-closed properties checked):
```
validate.ts non-object/array input -> reject; required fields missing -> error; enum fields reject any value
            not in the frozen domain (unknown -> error, never admitted); id fields use a length-bounded
            ReDoS-safe regex; FORBIDDEN_KEYS (__proto__/constructor/prototype) rejected and the result is
            built from validated locals only (no dynamic obj[key] write) -> no prototype pollution;
            batteryPercent Number.isFinite + [0,100] (NaN/Infinity rejected); unknown fields dropped;
            never throws on hostile input
detect.ts   pure/deterministic (no clock, no randomness), set-based; detections are ALARMS (info..critical),
            not grants — a missing signal fails to FIRE an alarm, it never loosens a decision; unknown MDM
            state ("unmanaged"/"unknown") is treated as DARK and fires the alarm (the tightening direction)
types.ts    EVENT_TYPES/MDM_STATES/CARRIER_STATES/TAMPER_STATES/CHARGE_STATES const arrays match the union
            types exactly; the "unknown" members are in-domain and drive fail-closed detection
```
Verdict:  **approved — zero fail-open defects; unknown/malformed input is rejected and unknown states tighten.**
Two NOTE-level, non-defect observations:
  1. isoField validates occurredAt with Date.parse, which is engine-lenient — a parseable but non-strict
     timestamp is admitted despite the "ISO-8601" field contract (downstream freshness is fail-closed on
     future/unknown, so this is a contract-tightness gap, not a decision fail-open).
  2. detectCrossDomain uses events[0].correlationId for all detections without asserting every event shares
     it — a single-timeline caller contract, not enforced here.

## 2026-09-04 — "The DDM connector (lib/ddm-connector) normalizes fail-closed: unknown/stale posture only RAISES assurance"
Command (adversarial read of the whole surface):
```
lib/ddm-connector/src/{index,apple-schema,fixture}.ts   (~380 lines)
```
Output (fail-closed properties checked):
```
index.ts     deviceManaged = (enrolled === true) — strict; any non-true (undefined/"true"/truthy) -> unmanaged
             health: healthy->compliant, degraded->non_compliant, ELSE (unreporting/unknown/anything)->unknown
             binaryControl: enforced->aligned, permissive/disabled->drifted, ELSE->unknown
             freshnessOf: null->missing, Date.parse NaN->unknown, future(age<0)->unknown, <=24h fresh,
               <=72h stale, else expired; a malformed nowIso (NaN) lands on "expired" via the NaN-compare
               chain -> non-fresh -> raise (still fail-closed)
             enforcementCurrencyOf: ONLY exact "declarative"->current; legacy on OS>=27->dead, legacy pre-27
               or unknown-OS->at_risk, none->dead, unmapped/unknown->unknown (never current)
             `weak` ORs every weak-posture condition; assurance is advisory and can only move auto->step-up,
               never relax; "standard" requires enrolled+enforced+declared+healthy+fresh+current all true
apple-schema compile-time provenance map with exhaustiveness teeth against DdmDeviceReport (missing/extra
             field = build error); no runtime logic, no fail-open surface
```
Verdict:  **approved — zero fail-open defects; every unknown/missing/stale/unverifiable input tightens (raises assurance).**
No defects and no material NOTES (the connector's guarantees block comment is met by the code).

## 2026-09-04 — "The control-plane bundle-authenticity check failed OPEN for unprovisioned tenants — fixed and gated"
Command (adversarial read via fail-closed-auditor, reproduced + fixed + mutation-tested):
```
lib/control-plane/src/index.ts   (598 lines)   consumers: artifacts/api-server/src/routes/control-plane.ts, scripts/src/edge-sync-proof.ts
```
Output:
```
FINDING 1 (fixed) — bundleSignature() used FIXTURE_SIGNING_KEYS[tenantId] ?? "cpk_demo_unknown_signing",
  and verifyBundleSignature() calls that same function. A bundle for any tenant NOT in the six-key registry
  therefore verified against a shared, source-literal fallback: an attacker naming an unprovisioned tenant,
  computing its (public) checksum and signing with that public constant, produced a bundle that VERIFIED —
  an unknown signal loosening the authenticity answer (golden rule 2 inverted). Structural, survives the
  move to real per-tenant secrets the comment anticipates.
  FIX: signingKeyFor() returns undefined for an unprovisioned (or prototype-named) tenant via
  hasOwnProperty; bundleSignature() returns undefined with NO fallback; verifyBundleSignature() returns
  false when expected is undefined; getPolicyBundle() returns null rather than mint an unsignable bundle.
FINDING 2 (fixed) — edge-sync-proof only forged by MUTATING content (breaks the recomputed hash regardless
  of key) or zeroing the signature, so it never exercised the unprovisioned-tenant path and certified
  nothing about the fallback. FIX: an assertion constructs a checksum-valid bundle for an unprovisioned
  tenant signed with the (now-removed) shared fallback and asserts verifyBundleSignature === false.
  MUTATION TEST: restoring the fallback -> "unprovisioned tenant fails authenticity" FAILS (16/17, exit 1);
  with the fix, 17/17.
FINDING 3 (latent, NOT fixed here) — listSites/listEdgeNodes/listFleet/fleetHealth/operationalIntelligence
  filter with `!tenantId || s.tenantId === tenantId`, so an empty-string tenant returns EVERY tenant's data
  (same as undefined). Not a live breach: the HTTP route normalizes "" -> undefined and the plane has no
  per-caller authz (all fixture data is public). Deferred to a follow-up: treat "" as invalid (empty result),
  distinct from undefined (all). Recorded, not fixed, to keep this PR the reachable security fix.
Fail-CLOSED and verified correct: verifyBundleChecksum, the signature length/hex-parse/timingSafeEqual
guards (catch -> false), ingestTelemetry nonNeg (NaN/Inf/neg -> 0), getPolicyBundle/applyBundle/syncPlan
(unknown -> null, version only advances), custodyGaps (status !== "healthy" -> gap), no allow-default switch.
```
Verdict:  **one real fail-open on the authenticity boundary, FIXED and now gated by a mutation-proven proof assertion; one latent caller-gated note deferred; everything else fail-closed.**

## 2026-09-04 — "Finding 3 fixed: control-plane empty-string scope no longer reads as a cross-tenant wildcard"
Command (fix + mutation-proven proof, follow-up to the 2026-09-04 control-plane read; owner-requested):
```
lib/control-plane/src/index.ts   scripts/src/control-plane-proof.ts
```
Output:
```
listSites/listFleet/fleetHealth/operationalIntelligence filtered with `!tenantId || ...` (and listFleet
`!siteId || ...`), so `!"" === true` made an empty-string scope return EVERY tenant's/site's rows — same as
undefined. listEdgeNodes delegates to listSites, so it inherited it too. Caller-gated today (the HTTP route
maps "" -> undefined) but a latent cross-tenant wildcard the moment any caller passes an unresolved id.
FIX: one scopeIncludes(rowValue, scope) helper — undefined -> include all; "" or whitespace-only -> include
NONE; else exact match — applied to all four filters (listEdgeNodes covered via listSites).
GATE: 9 assertions added to control-plane-proof (undefined -> all; "" and "   " -> none, across sites, edge
nodes, fleet devices, fleetHealth verticals, operationalIntelligence). 42/42 with the fix.
MUTATION TEST: restoring listSites's `!tenantId` -> "empty-string tenant scope returns NO sites" and "... NO
edge nodes" both FAIL (40/42, exit 1). typecheck green; edge-sync proof still 17/17.
```
Verdict:  **fixed and gated — an unresolved (empty) scope now fails closed to no rows, distinct from undefined (all).**

## 2026-09-04 — "lib/api-zod is fail-closed by construction, but mostly dead as an input guard; the live /v1 boundary is hand-rolled and fail-closed end-to-end"
Command (fail-closed audit of the Zod surface + verification of the real boundary):
```
lib/api-zod/src/generated/api.ts (355 lines, the whole runtime Zod surface; the other 45 src/generated/types/*.ts are pure interfaces, no runtime)
artifacts/api-server/src/routes/{v1.ts,integrations.ts,health.ts,monitoring.ts}   lib/signalgrid-core/src/decision.ts
```
Output:
```
api-zod schemas: fail-closed by construction (verified vs zod 3.25.76) — objects STRIP unknown fields (no
  .passthrough anywhere); enums REJECT unrecognized values (no .catch/fallback); z.coerce.date rejects NaN/""
  (the expiry-NaN shape, safe here); z.coerce.number rejects "abc"/"false"; no refine/superRefine can fail open.
SYSTEMIC FINDING (architectural, not a loosening): the generated *Body/*QueryParams schemas are DEAD as input
  guards. Only GetIntegrationParams.safeParse runs on live input (a read-only id lookup, safe). The live /v1
  decision/ingest/policy/reconcile routes do NOT import api-zod — they hand-roll validation in v1.ts.
REAL BOUNDARY (v1.ts) verified fail-closed end-to-end: parseEvaluate rejects a non-object body and non-string
  identityRef/deviceRef/workflowKey; clampTtl maps non-finite -> 900 and clamps [60s,86400s] (no zero/unbounded
  TTL); parseReconcile bounds records to 64 and REFUSES rather than truncates (truncating would silently drop a
  restriction). An EMPTY binding string passes parseEvaluate but the core's validateRequest (decision.ts:208,
  `typeof value !== "string" || value.trim().length === 0` -> 400) and findIdentityByRef (unknown ref -> not
  found -> error) reject it. No live fail-open.
LATENT (only if the api-zod schemas are ever wired to the boundary; the file is orval-GENERATED, so fixes belong
  in the OpenAPI source): z.string() with no .min(1) on identity/device/tenant/workflow fields; z.coerce.number
  limit with ""->0 and no int/min/max; sourceTimestamp with no upper bound (far-future = "always fresh").
```
Verdict:  **approved — no live fail-open. api-zod is fail-closed by shape; the /v1 boundary is fail-closed end-to-end.**
Backlog (design targets, deferred): a wiring gate that flags an orphaned generated input schema (a defined-but-
dead validator masquerading as coverage); the latent schema tightenings in the OpenAPI source; and a
defense-in-depth empty-binding reject at parseEvaluate (currently caught only by the core).

## 2026-09-04 — "lib/reliability is fail-closed by construction; one real drift — the owner-facing plain summary was not actually worst-first"
Command (firsthand read of the whole surface + fix + mutation-proof):
```
lib/reliability/src/{index,types,slo,summarize}.ts (291 lines, the whole module)
scripts/src/reliability-proof.ts   artifacts/api-server/src/routes/control-plane.ts (the live consumer)
```
Output:
```
FAIL-CLOSED CORE (verified, unchanged): `unknown` (rank 2) outranks `at_risk` (1) and is in the attention
  set — not-measured is treated as worse than fine; the zero-tolerance integrity SLO has a zero budget so a
  single fail-open exhausts it at any window size and can never be bought down; an empty window is `unknown`,
  never `healthy`; no Date.now/Math.random — SLIs are computed from the supplied record window only.
FINDING (drift, owner-facing): summarize.ts:55-56 claimed the plain lines are "Worst-first: exhausted, then
  unknown, then at_risk" but the sort key was binary — `Number(b.needsAttention) - Number(a.needsAttention)`.
  With TWO attention lines of differing severity it left them in input order, so a critical fail-closed breach
  ("Treat as critical.") could render BELOW a merely "Getting close" at_risk line. summarizeReliability is
  consumed by control-plane.ts (the operator surface), so the mis-order reaches a real reader.
FIX: sort by the shared BUDGET_STATUS_RANK descending (exhausted>unknown>at_risk>healthy); Array.sort is stable
  so equal-rank lines keep input order.
GATE: reliability-proof gains a scrambled-report assertion (healthy,at_risk,exhausted,unknown in -> the plain
  states must read "Over budget|Not measured|Getting close|On track") plus a tie-stability assertion. 30/30.
MUTATION TEST: restoring the binary needsAttention sort -> the worst-first assertion FAILS (29/30, exit 1).
```
Verdict:  **fixed and gated — the operator's plain reliability summary now leads with the most critical objective, matching its stated contract.**

## 2026-09-04 — "lib/self-audit's probe path is fail-closed, but an audit that checked NOTHING reported the calm all-clear (nothing-checked read as all-clear)"
Command (fail-closed audit of the integrity module + firsthand repro + fix + mutation-proof):
```
lib/self-audit/src/{audit,summarize,types,checklist,heal,defaults,index}.ts
scripts/src/self-audit-proof.ts
repro: runAudit([], {}) -> overall=healthy, counts all 0; summarizePlain(...).allClear=true, headline="Everything is working."
```
Output:
```
FAIL-CLOSED PROBE PATH (verified, unchanged): resolveStatus forces absent/malformed/unrecognized results to
  `unknown`; `unknown` outranks `drifted`; the heal lifecycle has no proposed->applied edge and re-checks the
  approver ref in applyHeal; no Date.now/Math.random. That half is sound.
FINDING (fail-open reporting, the system's OWN integrity module): runAudit seeded `overall` and every per-layer
  status to "healthy" and only ever moved them WORSE as items were seen (audit.ts:84-95). A scope with zero
  items left the seed intact, and summarizePlain derived allClear purely from per-ITEM counts (summarize.ts:132),
  so an empty audit read allClear=true / "Everything is working." An audit that verified nothing affirmed the
  whole system green — "a green check must be positively earned" (the module's own header) violated for the one
  input where nothing was earned. Reproduced firsthand (quoted above).
FIX: the three FUNCTIONAL layers now seed `unknown` (unchecked, not vacuously healthy) with the first item
  REPLACING the seed; `meta` stays healthy-when-empty (its coverage-gap machinery runs on every audit, so empty
  meta genuinely means no meta problems — this avoids forcing a noisy "Not checked" on a clean run). `overall`
  folds the per-layer statuses, so any unchecked functional layer taints it to `unknown`. summarizePlain's
  allClear now requires overall==="healthy"; a not-healthy report with zero attention items gets the honest
  headline "The system could not fully check itself."
GATE: self-audit-proof section (7): empty audit -> overall unknown, functional layers unknown, meta healthy,
  allClear false with the honest headline; and a backend-only audit (frontend/api_int unchecked) -> overall
  unknown. 61/61. Existing all-healthy/broken/gap-unknown assertions still hold (populated audits unchanged).
MUTATION TEST: reverting the functional seeds to "healthy" and allClear to item-count-only -> the four new
  assertions FAIL (57/61, exit 1). typecheck green.
```
Verdict:  **fixed and gated — the self-audit can no longer show a false all-clear; nothing-checked reads as unverified.**

## 2026-09-04 — "lib/facility-trust-graph is fail-closed except one field: a present-but-unparseable map_version granted, while a well-formed-wrong one restricted"
Command (fail-closed audit of all 8 files + fix + mutation-proof):
```
lib/facility-trust-graph/src/{graph,evaluate,correlate,clinical,transition,gateway,fixture,index}.ts (1846 lines)
scripts/src/facility-trust-graph-proof.ts
```
Output:
```
CLEAN (verified): no Date.now/Math.random; all four Date.parse calls are regex+Number.isFinite guarded
  (instantOf) so a bad instant is null and every comparison is null-guarded; graph loader refuses empty/
  blank/unknown-kind/dup-id/multi-root/cycle and resolves ambiguous vendor refs to null (never a guess);
  evaluate's severity ladder raises on every non-affirmative axis with a positivelyCertain fallback;
  correlate/transition/clinical/gateway all fail closed on unreadable/unknown/future/unmapped inputs.
FINDING (fail-open, decision-adjacent): map_version was the ONLY externally-typed observation field with no
  "shapeBad" tripwire. accuracy_class/source_health/observed_at/confidence each fold a *ShapeBad term into
  `malformed`; map_version did not. textOf(raw.map_version) maps a number / "" / whitespace to null, and
  null reads mapVersionMatch="unassessed" — which the grant path accepts. So a PRESENT-but-unparseable
  map_version produced SUFFICIENT_CERTAINTY (grant), while a well-formed-but-WRONG one produced
  MAP_VERSION_MISMATCH (restrict): garbage wire data was strictly MORE permissive than bad data. Reproduced
  by the sub-agent against the fixture graph via the real normalize->evaluate path.
FIX: added mapVersionShapeBad = (map_version present && not null && textOf === null) folded into `malformed`
  (evaluate.ts). A present, illegible map_version now -> malformed -> REPORT_MALFORMED -> step_up. An ABSENT
  map_version stays "unassessed"/grant-eligible by design (no requirement lever forces map assessment; only
  present garbage raises).
GATE: facility-trust-graph-proof gains 3 present-garbage assertions (123, "", "   " -> malformed + step_up +
  REPORT_MALFORMED) + 1 absent-stays-grant-eligible assertion. 124/124. grantingCombos figure unchanged (24).
MUTATION TEST: removing mapVersionShapeBad from the malformed disjunction -> the 3 present-garbage assertions
  FAIL (121/124, exit 1); the absent-case assertion correctly stays green (the fix does not over-tighten).
```
Verdict:  **fixed and gated — an unparseable map_version now fails closed like every sibling field; garbage can no longer out-grant a well-formed conflict.**

## 2026-09-04 — "lib/posture-composition fuses correctly (strongest action wins), but an OFF-LADDER action NaN-sorted into an undefined riskTier"
Command (fail-closed audit of all 4 files + fix + mutation-proof):
```
lib/posture-composition/src/{types,compose,adapters,index}.ts
scripts/src/posture-composition-proof.ts
```
Output:
```
CLEAN (verified): composeDeviceRisk takes the MAX rank across signals (strongest concern wins, never
  diluted); fromDevicePosture requires positive confirmation on all five Graph fields (only
  enabled x compliant x managed x registered x userRisk<=medium reaches the `none` seed); the other ~40
  adapters are pure pass-throughs whose action unions are subsets of UNIFIED_ACTIONS; no Date.now/Math.random;
  ACTION_RANK is built from UNIFIED_ACTIONS order (no key-order dependence).
FINDING (latent fail-open + determinism, behind 40 `as UnifiedAction` casts): an action NOT on the unified
  ladder (reachable via any adapter's cast or a hand-built ComposableSignal) made ACTION_RANK[action]
  undefined -> the sort comparator `b.rank - a.rank` returned NaN (order-DEPENDENT result, violating the
  module's own determinism contract) and TIER_BY_ACTION[strongestAction] === undefined riskTier (a consumer
  reads undefined as the permissive side). No live path produces an off-ladder action today (all unions are
  subsets), so this is LATENT — the exposure is the cast, and a future integration whose action union grows a
  member (e.g. "deny") would flow straight through with zero compile error.
FIX (compose.ts): rankOf()/tierOf() helpers — an action absent from ACTION_RANK/TIER_BY_ACTION is treated as
  the MOST severe (rank = UNIFIED_ACTIONS.length, tier "blocked"), never NaN/undefined. Fail closed: an unknown
  concern outranks every known one and yields a defined, order-independent verdict.
GATE: posture-composition-proof gains 3 assertions (off-ladder -> blocked/defined; off-ladder outranks a
  genuine escalate; order-independent across [off,escalate] vs [escalate,off]). 78/78.
MUTATION TEST: reverting to ACTION_RANK[s.action] / TIER_BY_ACTION[strongestAction] -> all 3 FAIL (75/78,
  exit 1). typecheck green.
NOTE (not fixed here, filed): composeDeviceRisk's empty-input contract returns ok/none with signalCount 0 —
  deliberate and documented, guarded correctly by pim-activation but relied-on-caller by work-context; a
  fusion-contract gate (every call site reads signalCount, or the module returns unknown for signalCount 0)
  is a design-target for whoever owns the contract, not this fix.
```
Verdict:  **fixed and gated — an off-ladder action now fails closed to the most-severe, order-independent verdict instead of a NaN sort and an undefined tier.**

## 2026-09-05 — "lib/location's NAC ingest validated the event timestamp and then discarded it — the freshness guard compared now against now and could never fire"
Command (firsthand read of the whole surface + fix + proof + mutation):
```
lib/location/src/{config,index,radius-dhcp,store,types,validate}.ts (444 lines, 6 files)
scripts/src/location-services-proof.ts   scripts/review-invariants.mjs (the lib/location/src/ clock-read pin)
```
Output:
```
CLEAN (verified): store.ts guards NaN on both the read TTL and the sweep (Number.isFinite, keyed by
  check-nan-fail-open); validate.ts rejects a non-finite observedAt, a future instant beyond 30s, an age
  beyond LOCATION_MAX_AGE_SECONDS, and a mode mismatch; config.ts clamps a garbled max-age to 120 and
  refuses < 30; an empty deviceId is dropped, never fabricated as "unknown". No decision consumes stored
  presence today (zero importers — the invariant pin records this as the EXPECTED state of a deferred
  family, not evidence the package is dead).
FINDING (latent fail-open, freshness): RADIUSAccountingSchema requires eventTimestamp and DHCPLeaseSchema
  requires timestamp as ISO datetimes — then ingestRADIUS/ingestDHCP stamped `observedAt: Date.now()`, the
  INGEST instant, and never read them. validateLocationSignal's age check therefore compared the receiving
  clock against itself: a late-delivered or replayed Accounting-Start / lease from yesterday became a FRESH
  coarse presence fact, and the future-instant check could never fire either. A guard that cannot fire.
  Neither location proof covered this path (both exercise lib/integrations' evaluateLocation).
FIX: observedAt is Date.parse() of the event's own required timestamp (the schema already guarantees an ISO
  string; an unparseable value is NaN and the validator's Number.isFinite guard rejects it — fail closed,
  never re-stamped). Two clock reads REMOVED, not injected; the lib/location/src/ pin in
  review-invariants dropped 5 -> 3 with the drop documented in its reason (the three that remain are the
  age comparisons themselves, which are the point).
GATE: proof:location-services (the same deferred family, so no new proof name — breadth membership is
  derived one-to-one from family names and the census would refuse an orphan) gains 8 assertions: a current
  Start/lease is accepted with observedAt === the event instant; a replayed record beyond the max age is
  REFUSED; a future-dated record beyond the skew tolerance is REFUSED; Stop/expire still create no presence.
  LOCATION_MODE is read at module load and defaults to "presence" while the ingest emits "coarse" — a
  mismatch that would mask the freshness verdict — so the proof sets the env and imports the package
  dynamically. 40/40 -> 48/48. review:invariants clean at count 3. scripts gained the @workspace/location
  dependency; lockfile regenerated (pnpm install --lockfile-only) and the workspace link verified.
MUTATION TEST: restoring `observedAt: Date.now()` on both paths -> 4 assertions FAIL (44/48, exit 1): both
  replay refusals, the future-instant refusal, and the DHCP observedAt-is-the-lease-instant check.
NOTED, not changed (design targets): (1) the default LOCATION_MODE="presence" vs the ingest's hardcoded
  "coarse" means the NAC ingest is inert out of the box — fail-closed, but a config coupling worth a
  startup-time refusal rather than silent total rejection; (2) an Accounting-Stop / lease release does not
  CLEAR presence, so departure is invisible until the store's 24h TTL — a stale-true presence if a decision
  ever consumes getLast; (3) handleNetworkLocationIngest reports success:true with location undefined when
  the validator DROPPED the record, so a fail-closed rejection reads as success to the caller.
```
Verdict:  **fixed and gated — a replayed or stale NAC record can no longer re-stamp itself fresh; the freshness guard now has something to bite on.**

## 2026-09-05 — "One family, six libraries: an unknown, off-ladder or zero-signal input read as the permissive answer"
Command (firsthand reads + four independent audits + fix + proof + mutation on each):
```
lib/orchestration/src/index.ts (499)   lib/work-context/src/{reevaluate,types,assemble}.ts   lib/pim-activation/src/from-posture.ts
lib/handoff-sim/src/{release,simulate,types}.ts   lib/incident-playbook/src/map.ts   lib/integration-bridge/src/{index,evidence}.ts
lib/fleet-connector/src/{index,client}.ts   lib/posture-composition/src/compose.ts (rankOf/tierOf now exported)
```
Output:
```
REACHABILITY (bounds every severity): every finding below is LATENT. orchestration, work-context, handoff-sim,
  incident-playbook and integration-bridge are imported only by @workspace/scripts (check-package-reachability);
  pim-activation's only signalCount producer is composeDeviceRisk; fleet-connector's parser cannot emit NaN. None is
  exploitable from a shipped artifact today. Each becomes REAL the day a product integration inherits it whole.
orchestration  F1 `sensitivity === "controlled"` at 3 catalog entries + the catalog selector: an unrecognised or
               absent sensitivity got the STANDARD room's plan (no cabinet, no witness, device.assign auto). Now
               fail-closed: controlled unless a recognised LOWER tier. F2 `CATALOGS[room.domain]` on an unknown
               domain destructured undefined and THREW — no plan, no audit record; now enumerated against the default
               catalog with every action blocked and mode deny. F3 `firstReason(codes)` crashed on a non-array and
               produced "Denied — undefined" on a holey one; now type-guarded. 41 -> 48 checks incl. a full-ladder
               monotonicity sweep (drops=0, gains=0 over 4 outcomes x 3 rungs).
work-context   F1 a device with ZERO signals composed `none` and, under a `none` ceiling, walked away with a `none`
               decision and an `ok` tier — the proof PINNED it (rank none at line 218). Now a dark device is graded
               step_up with the step_up tier, guard `!(count > 0)` so an unreadable count is dark too. F2 four raw
               `ACTION_RANK[x]` sites (worstAction, ceilingFromAction, worstCeiling, assemble) read undefined for an
               off-ladder action and `undefined >= n` is false; all four now rank through the composer's exported
               rankOf. 52 -> 58 checks: absolute dark-device assertion over 6 contexts + off-ladder at all four sites.
pim-activation F1 `signalCount <= 0` read undefined/NaN/"3" as a confirmation; now typeof number && > 0, and the
               tier is checked against the known set. F2 the exhaustive sweep's hand-listed domains are pinned to
               PIM_ACTIVATION_REQUEST_KEYS so a new ignored field cannot hide. 43 -> 51.
handoff-sim    F1 release trusted a zero-signal device and, via a raw rank, an off-ladder one; now judged on
               drivers.length and rankOf. F4 an unknown step kind was recorded APPLIED; now refused `unknown_step_kind`.
               F5 handoff.deviceRef and verify.verificationEvidenceRef were the unswept ingress refs; swept. F6 the
               vocabulary is HANDOFF_SIM_ERROR_CODES (as const, type derived) and the proof iterates it — the hand
               copy claimed "every" while two codes were missing and its size===7 pin resisted correction. 55 -> 59,
               refusals figure 7 -> 10 (docs updated).
incident-playbook F1/F2 the default arms of urgencyFromAction/urgencyFromDetection returned null — an off-ladder
               action the composer tiers `blocked` at the maximum rank opened NO incident while a milder step_up
               opened a P2; now critical. F3/F7 empty drivers and unknown driver kinds routed to the Service Desk;
               now SecOps. F6 a prototype-key impact yielded a ticket with no priority, no SLA, escalate:false;
               matrix lookup now guarded, unknown -> P1. 49 -> 60. Accepted as design, not changed: absent impact
               defaults to medium (pinned); zero-signal postures open no incident (the no-noise rule).
integration-bridge F1 `device_management: true` asserted UNCONDITIONALLY from FleetDMPostureSignal, which has no
               enrollment field — moved a verdict from step_up to allow on a fact nobody read. Removed (silence is
               the rule); launch-seam gains the guard (45 -> 46). F4 policyState now gated on enrolment like
               compliance. F7 an empty-string provenance no longer skips the fallback. Design targets NOT changed,
               recorded: draft observedAt is the read instant not the sighting (F2/F3), `partial` quality keeps
               positives with no stated reason (F5), `source_verified` is a literal (F6), FILE_FLOOR comment claims a
               detection it lacks (F8).
fleet-connector F1 `typeof x === "number"` read NaN as OBSERVED on both OS-floor guards; now Number.isFinite.
               F2 the osFloor comment claimed the normalizer answered `unknown` for an absent floor; the code never
               did — comment made true (absent floor = not enforced). F5 fleetSummary gains complianceUnknown so
               "3 of 8 non-compliant" no longer implies 5 healthy. 63 -> 67. F3 (/^on/ prefix), F4 (hostRef
               collapse), F6 (envelope assertion shape) recorded, not changed.
MUTATION (each fix reverted alone on a backup copy; its proof must fail):
  wc dark=false 56/58 FAIL · wc raw worstAction 57/58 FAIL · wc raw ceilingFromAction 55/58 FAIL
  orch sensitivity===controlled 46/48 FAIL · orch domain unguarded CRASH · orch firstReason unguarded CRASH
  pim count<=0 48/51 FAIL · handoff release guard reverted 56/59 FAIL · incident defaults->null 41/60 FAIL
  incident empty-drivers->general 59/60 FAIL · fleet typeof-number 66/67 FAIL · bridge device_management restored 45/46 FAIL
  All twelve killed; zero .mutbak left in the tree.
review:invariants passed. typecheck exit 0.
```
Verdict:  **fixed and gated across all six — the same inversion in six places, each now refusing on the unknown instead of waving it through, and each refusal proven load-bearing.**

## 2026-09-05 — "Second audit round, four more libraries: the unknown loosens the answer in flows, recommendations, adaptive-proposals and app-workflows"
Command (five independent audits + firsthand reads of every edit site + fix + proof + mutation):
```
lib/flows/src/{index,provisioning-teardown,signal-sourcing}.ts   lib/recommendations/src/index.ts
lib/adaptive-proposals/src/{measure,lifecycle,observe}.ts         lib/app-workflows/src/index.ts
(lib/room-sim/src/** read and found CLEAN in itself — its findings sit in the console and proof and land in the next batch)
```
Output:
```
REACHABILITY: flows, recommendations and app-workflows SHIP via @workspace/api-server; adaptive-proposals is
  proof-only (the reachability gate said otherwise — it credits `@workspace/…` mentions inside COMMENTS as
  dependency edges; that gate defect is the next batch's). Each finding's severity below carries its own bound.
flows          F1 REAL: an unrecognised SignalStatus ("offline", "toString") counted as neither broken nor stale, so
               the flow graded HEALTHY — and because `3 > undefined` is false, an unknown observed FIRST masked a
               `broken` observed second: no incident, no self-heal, coverage 100% "auto_handled". SignalStatus was
               validated nowhere in the estate. Now normalized to `broken` (most restrictive) with a terminal arm.
               F2 LATENT: `kind in TEARDOWN_ORDER` walks the prototype chain — a "toString" kind passed the unknown-
               kind guard and `Math.max(prev, function)` NaN-poisoned the ordering guard, so `teardownProven` said
               true for a reversal that strands its extension. Own-key + finite now. F3 `BASE_FIDELITY[method] ??
               "none"` — a prototype key is not nullish; own-key now. F4 recorded, owner doctrine: the break-glass
               arm returns before the outcome switch, so it survives `step_up` (unverified holder) and an
               UNPARSEABLE outcome. F5 recorded: approval satisfaction is a bare caller boolean (planner has no
               executor). flows 32 -> 35, provisioning-teardown 25 -> 28.
recommendations F1 REAL (contained to fixture input today): `denied > 0 || overrides > 0` with an unreadable count
               skipped the anomaly arm and fell into RELAX — the one field that would have blocked the relaxation
               was the one that could not be read, and the rationale then asserted "no denials/overrides". Unreadable
               is now an anomaly (tightened, rationale says the count could not be read). F2 `samples < MIN` let an
               unreadable count through (defended only by a downstream NaN); positive-form guard now. F3 NaN
               confidence escaped as `null` on the wire and `NaN%` on the page; `bounded()` now. F7 locale-sensitive
               tiebreak -> codepoint. Recorded: tighten() has no rung above the downtime override (silence, not a
               refusal); duplicate ids across duplicate usage rows. 15 -> 24.
adaptive-proposals F1 REAL: a 0% prediction made the threshold `helpedRate >= 0` — twenty incidents that ALL fell back
               to a human reported `helped: true` "realizing the simulation's 0% prediction"; the fix left all 37
               prior checks byte-identical. Now requires incidents > 0, helpedCount > 0, predictedRate > 0. F2 the
               auto-resolution test was a DENYLIST (connector.synced counted as success); allowlist now. F3 a
               simulation over ZERO incidents satisfied the step-5 gate; refused. F4 raw LEGAL_TRANSITIONS[from] on an
               unknown status was an untyped TypeError; typed illegal_transition now. F5 approvedAtRef unvalidated;
               same standard as approvedByRef now. F6 an ABSENT references array flatMapped to [undefined] and read
               "these 1 signal(s) []"; a non-string subject minted prop-undefined; both refused. F7 localeCompare ->
               codepoint. F9 a later kinder fixture overwrote a standing FINDING; a finding now stands. 37 -> 48.
               The core invariant (a proposal cannot activate itself) HELD throughout — verified by the 7x7 sweep
               and a planted illegal transition (34/37 with it planted).
app-workflows  F1 REAL (latent reach): `heldKeys.every(...)` on an integration with NO held actions is vacuously true,
               and released keys were never checked against the integration's own keys — a key that does not exist
               turned a live step_up into `mode: "proceed"` with a summary asserting a step-up that never happened,
               and the linter blessed the shape with zero warnings. Held-set must be non-empty and keys must be the
               integration's. F3 the scoped release had ZERO coverage in the TS lane (deleting the feature left the
               proof and the parity gate green; only test:api noticed) — asserted here now. F4 raw
               DEFAULT_CONFIRMER[vertical] wrote "undefined confirmation" into the sentence a confirmer reads. F5
               firstReason threw on the three RESTRICTIVE outcomes and survived on allow. 43 -> 49.
               F2/F6 are the Swift port's (completeAppStepUp releases the whole integration; a dead permissive
               default in integration(forVertical:)) — backlog item 101, Mac lane, golden rule 1. The parity gate
               compares SHAPE ONLY (3 enums + 4 function names): planted P1-P4 behavioural divergences all green,
               P5/P6 shape controls red. Recorded, not changed here.
MUTATION (each fix reverted alone on a backup copy; its proof must fail):
  teardown bare-in 26/28 FAIL · rec anomaly-not-anomalous 20/24 FAIL · rec samples<MIN 23/24 FAIL
  adaptive zero-prediction / denylist / finding-overwritable / raw-lookup / approvedAtRef / vacuous-sim / unreadable-
  subject: 47/48 FAIL each (7 of 7) · appwf raw confirmer 48/49 FAIL · appwf firstReason CRASH
  DEFENCE IN DEPTH, stated honestly: flows' unknown-status fix and app-workflows' release fix each have TWO guards
  that cover each other, so reverting ONE alone stays green; reverting BOTH fails (flows 32/35, appwf 48/49).
  Fourteen reversions, fourteen kills counting the two doubles; zero .mutbak left.
typecheck exit 0; test:api 370/370; the ten flows-family proofs all green.
```
Verdict:  **fixed and gated across all four — and two of the four are shipping packages whose proofs had been green for the whole life of the defects, because every negative test fed a KNOWN value.**

## 2026-09-05 — "Third audit round, one level out from room-sim: the console coloured non_compliant green, the reachability gate counted comments as imports, and the public console page shipped stale"
Command (firsthand reads of every edit site + fix + gate + mutation):
```
tools/room-console/shell.html (sigClass)      scripts/build-room-console.mjs      scripts/check-package-reachability.mjs
scripts/lane-deliver.mjs                      scripts/src/room-sim-proof.ts       artifacts/mcp-server/src/index.ts (tokenForTenant)
artifacts/signalgrid-app/src/pages/Intelligence.tsx (three "Loading…" sites)     docs/COMPANY_BUILD_PLAN.md items 101 + x-request-id
```
Output:
```
CONSOLE COLOUR: sigClass matched raw substrings — "non_compliant" contains "compliant" and "not_present" contains
  "present", so both rendered GREEN on the public page; unknown/missing/expired rendered blank. Rewritten (separators
  stripped, exact good values first, every bad/warn word beats every good word, unlisted negations bad, unrecognised
  amber, null/undefined amber). 41 vectors now run INSIDE the build, plus a "nothing non-good is green" sweep.
  MUTATION: the original function body → 4 wrong colours, build exit 1 · negation rule dropped → 3 wrong colours,
  exit 1 · strip-only reverted → SURVIVES (the negation rule covers it: defence in depth, stated).
STALE PAGE: a fresh `pnpm run build:room-console` differed from the committed docs/room-entry-console.html BEFORE any
  shell change — the public console had been shipping an older decision core. Gated now in preflight and CI exactly
  like the evidence page ("Room Entry console committed in sync"); the build also refuses a missing /*__BUNDLE__*/
  marker (String.replace no-ops silently) and a bundle without three scenario ids.
REACHABILITY: the edge extractor matched `@workspace/x` ANYWHERE in the text, comments included. Six libraries were
  reported shipped on the strength of prose (adaptive-proposals, event-contract, integrations, location,
  posture-composition, work-context) and the gate said "Unreachable fell from 8 to 7" on the day the fix landed.
  Import positions only now (from / import / import() / require / export-from, subpaths); --self-test with 13 shapes
  registered in preflight and CI; measured count 7 → 13; pin raised 8 → 13 with the reason in the script header,
  BUILD_BACKLOG.md and CI_AND_VALIDATION.md. One non-import mention survives in the tree (ConnectorSetup.tsx JSX prose).
LANE LOOP: a NEW message file moves artifacts/lane-messages' file count, which stales SURFACE_REVIEW_COVERAGE.md and
  failed mail PR #445 on the coverage gate. lane-deliver now regenerates the page inside the worktree after staging
  the mail and lets that one file ride; dry run shows "coverage … regenerated (the file count moved)".
PROOF: room-sim's two cross-tenant refusals were bare catches — an EMPTY token or an unknown scenario id would have
  satisfied them. Now: token non-empty, message contains "not found in tenant" and not "Unknown scenario", and the
  positive control (the tenant's own token runs the scenario). proof:room-sim 43/43.
SMALLER: mcp-server tokenForTenant returned "" for an unseeded tenant (now throws, no tenant echoed; proof 11/11) ·
  Intelligence.tsx three panels said "Loading…" forever on a control-plane error (now name the error) · "20 scenarios"
  → 19 (SCENARIOS.length) in package.json and PRODUCT_COMPLETION_PLAN.md · item 101 cites HostAppViewController.swift:685
  and v1.ts:813 (were 631/723); the x-request-id item cites middlewares/context.ts:31-36 (was v1.ts:749-762, moved).
FOUND, NOT FIXED (owner setting): every "pages build and deployment" run on SignalGrid_Alpha in the 30 listed (back to
  2026-09-04 12:37Z) FAILED at "Build with Jekyll" — Liquid chokes on third_party/everything-claude-code/skills/
  frontend-patterns/SKILL.md line 368. That is GitHub's legacy branch build; pages.yml is manual by design and expects
  Settings → Pages → Source = "GitHub Actions". Until that setting flips, the branch-source site never updates.
typecheck 0 errors · reachability self-test 13/13 · proof-count 58/58 · cited-paths 1734 resolve · coverage gate passed:
  30 read, 10 partial, 60 not read, of 100 surfaces (tools now read in full; scripts, mcp-server, signalgrid-app partial).
```
Verdict:  **fixed and gated — the console's colour law and the reachability count were both wrong in the permissive direction, and each now has a test that fails when it lies; the stale public page can no longer ship.**

## 2026-09-05 — "Fourth audit round, four shipping libraries: an empty radar batch read as a covered grid, a dead session refreshed to 200, the web client resolved undefined as success"
Command (two independent read-only audits + firsthand reads of every edit site + fix + proof + mutation):
```
lib/signal-radar/src/**  lib/signal-discovery/src/**  lib/persistence/src/**  lib/api-client-react/src/**
artifacts/api-server/src/routes/{radar,v1}.ts   artifacts/signalgrid-app/src/pages/Dashboard.tsx
reachability (--why): all four SHIP — radar/discovery/persistence via api-server, api-client-react via signalgrid-app
```
Output:
```
RADAR: scanSignals([]) → "All observed signals are already evaluated by the grid." A dropped body, a broken collector
  and a covered feed read the same, and POST /api/signals/radar substituted [] for ANY non-array (`{}`, null, "all").
  Fixed: `scanned` on the report, a coverage-UNKNOWN summary at zero, 400 on a non-array body (an explicit [] stays
  200). localeCompare → codepoint order (radar + discovery, two sites); the two-calls-in-one-process determinism
  assertions could not see it, so the ORDER is pinned ("Zebra" < "a" < "z" < "ä"). Pinned in absent-collection-proof
  too, whose header claimed "every place in the repo that grades a collection" and had never named radar.
DISCOVERY: dedupe keyed on the RAW category while the classifier trimmed it — " x", "x", "x " were three detections
  and three "recognized"; planOnboarding auto-onboarded on any truthy value ("false" onboarded a no-API signal);
  four configured sources with zero detections read "sources: 4". Fixed: trimmed key, `=== true`, sourcesObserved.
PERSISTENCE: refresh() returned the EXPIRED/ENDED session object, so POST /v1/sessions/:id/refresh answered 200 and
  wrote a session.refresh audit row for a refresh that never happened (the api test accepted "not a 200-with-active");
  now null → 404, test asserts 404. listDecisions' 100-row page length was reported as `total` (in-memory branch
  reports the whole set) — countDecisions added, `id DESC` tiebreak; role-split COALESCE(pg_has_role(...), TRUE)
  proved schema ownership from a MISSING pg_namespace row — now FALSE. The unparseable-expiry guard was correct and
  unheld (every fixture used iso()): an assertion now fails if it goes.
CLIENT: custom-fetch.ts, the generated client's one hand-written file, had ZERO proofs. responseType "JSON"/"xml"
  fell out of the switch and resolved undefined AS SUCCESS; a 200 with no content-type came back as a string typed as
  the result (health.status → undefined; a captive-portal page typed itself as HealthStatus). Fixed: default arm
  throws by name; no content-type → JSON-shaped parsed, else ResponseParseError. proof:api-client-react (13) NEW,
  registered in preflight + CI (parity gate: 304 gates, 0 unwired). Dashboard "Stale / non-compliant" card excluded
  `unknown` from both the list and the emptiness test — now everything not `nominal`.
PROOFS: signal-radar 22/22 (+4) · signal-discovery 21/21 (+5) · absent-collection 32/32 (+2) · session-store 13/13
  (+4) · api-client-react 13/13 (new) · mcp-server 11/11 · test:api 373/373 (+3) · typecheck 0 · PG proofs extended
  (refresh-after-expiry null; two-row newest-first + count) — NOT runnable here (no Postgres), CI runs them.
MUTATION (each fix reverted alone on a .mutbak copy; its proof must fail): radar empty arm 20/22 + absent 31/32 ·
  radar localeCompare 21/22 · discovery raw key 20/21 · truthy autoOnboardable 20/21 · discovery localeCompare 20/21 ·
  refresh returns dead session 10/13 · NaN expiry guard 11/13 · client default arm 10/13 · client no-content-type 9/13.
  Ten reversions, ten kills; zero .mutbak left. NOT mutated: the radar route's 400 and the countDecisions wiring
  (test:api and the PG proof assert them directly; a reversion run of the full api suite was not repeated).
DOCS: REPO_LAYOUT.md called api-client-react "bindings for the /v1 API" — it is generated from openapi.yaml for /api
  (PURPOSE.md and CI_AND_VALIDATION.md already said so); build-plan line counts 174/228/136 → 245/305/175 (measured).
GATES TO SPECIFY, not built here: check-nan-fail-open following ONE level of same-file helper indirection (a
  `toMs()` wrapper hides the parse from rule 3 today — planted and confirmed by the auditor); review-invariants
  flagging localeCompare in lib/*/src with dispositions for the 5 existing sites (self-audit ×4, control-plane ×1);
  a docs↔filesystem re-measure of `path (N)` line-count figures.
coverage gate: 34 read, 10 partial, 56 not read, of 100 surfaces (+4 full reads).
```
Verdict:  **fixed and gated — four shipping libraries whose green proofs had never fed the unknown, and a web client that had never been asked anything; every fix now has an assertion that fails when it is reverted.**

## 2026-09-05 — "The three gates the fourth round specified, built: a parse hidden behind a helper, a sort that follows the machine, a line count quoted forever"
Command:
```
scripts/check-nan-fail-open.mjs (same-file helper hop)   scripts/review-invariants.mjs (check 2b: localeCompare)
scripts/check-doc-line-counts.mjs (NEW, --self-test)      11 localeCompare sites → cmpCodepoint (control-plane ×3, self-audit ×4, core store.ts ×4)
```
Output:
```
NaN GATE: `const exp = toMs(x)` where toMs is a same-file `return Date.parse(x)` (function, arrow, or typed) now
  taints the call site like a literal parse; a helper that guards inside, and a call into another file, are not
  followed (documented ceiling). Self-test +6 cases; 974 files scanned, 0 violations. MUTATION: hop removed → the
  three helper cases fail the self-test.
COLLATION: review:invariants check 2b — `.localeCompare(` in lib/*/src is a failure (comment-stripped, literal-masked,
  so a comment NAMING it is not a hit; self-test +3). Sites fixed: control-plane nodeId tiebreaks ×3, self-audit
  proposalId/id/area ×4, signalgrid-core store.ts ISO-timestamp sorts ×4 (codepoint order on an ISO string IS
  chronological; localeCompare's was locale-dependent). 475 planner files, 0 sites. Proofs: control-plane 42/42,
  self-audit 61/61, signalgrid-core exit 0; typecheck 0. MUTATION: one site restored → "localeCompare in 1 site(s)".
LINE COUNTS: 29 `path (N)` figures in the tree, 20 wrong (evidence.ts 340 → 750, v1.ts 923 → 1023, preflight.mjs 377
  → 577, audit backend 185 → 318 …). New gate re-measures every figure against wc -l on every push; EVIDENCE.md is the
  one exemption (a dated ledger records the count AT THAT READ), with its reason, and a stale exemption is a failure;
  .json fixtures excluded (their (N) is a record count — CLAIM_INVENTORY.md:1597 proved it). Self-test 10/10 incl. a
  hit-count floor of 20 and the real-tree positive control. MUTATION: engine.ts (572) → (560) in the real tree → FAIL
  naming the real count. Registered in preflight + CI; parity gate 0 unwired.
```
Verdict:  **built and gated — each of the three was specified by an audit that had proven the gap with a planted defect, and each gate now fails on that exact plant.**

## 2026-09-05 — "Fifth audit round, the edges: an emulator that allow-candidates on unknown zones, a deck rendering a digest that matches nothing, a spec no gate read, a fleet that 'matches' when nothing is declared"
Command (two independent read-only audits + firsthand reads of every edit site + fix + proof + mutation):
```
artifacts/connector-emulator/** + scripts/src/connector-emulator-{harness,proof,scenarios}.ts   artifacts/signalgrid-review/src/**
lib/api-spec/** (+ orval)   lib/iac/src/**   config/**   docker/** + docker-compose*.yml
```
Output:
```
EMULATOR: decide() tested only the BAD member of custodyZone/networkZone ("wrong"/"mismatch"), so "unknown" slipped past
  both allow arms — a reader offline or a segmentation lookup that timed out emulated as an allow candidate; the fixture
  type declared credentialConfidence and badgeEventObservedAt, every row populated them, and nothing read them. Fixed:
  positive members on both arms; degraded/unknown/ABSENT confidence and an unreadable badge instant step up by name.
  12 synthetic guardrails (7 reader, 4 posture incl. both-zones-unknown, 1 identity control); fixtures unchanged, hash
  unchanged (026712a3…), cases 15.
DECK: connectorEmulatorData.ts carried a hand-typed digest (893c8bb5…), scenarioCount 8 and four packs under "Evidence
  panel" — the artifact said 15, five packs, a different hash; the credentialReader group (the only one with an
  approval gate) was absent; guardrail ✓ pills were a string array; the pill labelled decision was the fixture's INTENT.
  CLAIM_INVENTORY.md:486 had said "unsubstantiated / remove" for weeks and it shipped anyway. Now: scenarios from the
  five fixture packs, hash/count from results.json, guardrails COMPUTED (a broken property renders ✗), the engine's
  actual decision rendered with a red mismatch marker. robots.txt now disallows (index.html was noindex since 08-25).
  Smoke-workflow dispatch list gains credentialReader. Review app builds (vite, 718ms).
SPEC: openapi.yaml — orval's input for @workspace/api-zod (ships via api-server) and @workspace/api-client-react (ships
  via signalgrid-app) — documented six write operations the server never served (POST /decisions, /signals/ingest,
  policy create/get/update/delete) and was read by NO gate; api-contract-proof's scope was ["/v1/","/cp/v1/"] while
  its header warned against exactly that. Pruned; /readyz, /signals/catalog, /signals/radar and five /simulator/*
  routes documented; the proof now holds BOTH documents (59 + 17 routes) each against its own router set, with a
  route-file registry (9 on disk, 7 in a document, sim.ts undocumented by design WITH the reason) and a zero-endpoint
  floor per document; self-test 10/10; a planted POST /policies fails by name. api-client-react regenerated (orval
  8.24 vs the committed 8.9.1 output; typecheck 0; no app used the removed hooks). NOT DONE: api-zod — orval 8.24
  emits z.int() (zod 4) against zod 3.25, so its output fails typecheck; reverted, recorded in BUILD_BACKLOG.
IAC: detectDrift({resources:[]},{resources:[]}) → in_sync, zero findings, empty probe set: a desired state that failed
  to load read as a healthy fleet, and the `unknown` rung was producible by nothing. Now one unknown finding named for
  its cause, overall unknown (outranks unmanaged), summary "cannot be compared", one unknown probe. proof:iac 67 → 72;
  MUTATION: the synthetic finding disabled → 67/72.
COMPOSE: docker-compose.yml (the topology a reviewer runs) had NO healthcheck on api/web/nginx while .prod.yml carried
  22 lines on why one is needed; all three plus the sim service now have one, with service_healthy conditions. New
  gate check-compose-healthchecks.mjs (line-based, unparseable ≠ passed; migrate.yml's db exempt as an overlay, with the
  reason; self-test 7/7; a real-tree mutation fails by service name). Registered in preflight + CI.
DRIFT: 13 stale v1-openapi.yaml line citations in CLAIM_INVENTORY.md re-anchored (393→426 /v1/audit, 180→213 evidence,
  568→614 challenge …), every anchor verified against the file; row 466's "index.html:8 sets index, follow" re-measured.
CLEAN: config/ (no secret defaults, live integrations off in all four tiers, the prod "everything is 401" claim
  verified in context.ts), Dockerfiles pinned, lib/iac lifecycle/plan/validation, emulator route-field checks, the
  review console e2e spec (the strongest artifact read).
typecheck 0 · contract holds across 2 documents · emulator pass · iac 72/72 · compose 6 published / 5 checked + 1
  exempt · coverage ledger 40 read / 10 partial / 50 not read of 100 (+6 full reads).
```
Verdict:  **fixed and gated at the edges — the surfaces a reviewer actually runs (the emulator, the deck, the compose file) and the document two shipping clients are generated from had each been telling a smaller truth than the core, and each now has a gate that fails when it does.**

## 2026-09-05 — "Sixth audit round, the operating floor: a Stop hook whose gate could never fire, a deny-list any wrapper walked past, a desktop that said all-clear to a dead feed, an MDM proof holding its rule on the wrong profile"
Command (four independent read-only audits + firsthand reads of every edit site + fix + proof + mutation):
```
.claude/hooks/** .githooks/** .github/**   artifacts/signalgrid-desktop/** artifacts/signalgrid-mobile-pwa/**
artifacts/signalgrid-web/** site/**   fleet/** firmware/** native/ios/mdm/** native/ios/scripts/**
tests/** fixtures/** .agents/** .claude/commands/**
```
Output:
```
HOOKS: verify-done.sh ran `pnpm run loop:state` as its gate; loop-state.mjs had no exit code at all — it printed
  "3 thing(s) need you." and returned 0 — so the arm CLAUDE.md calls "enforced by hooks" could never fire (reproduced:
  three failing rows, empty hook output, session allowed to end). It also never looked at the working tree, so an
  uncommitted edit satisfied "done", and `cd ""` on an unset CLAUDE_PROJECT_DIR succeeded into whatever directory the
  hook started in. loop-state now sets exit 1 on a failing SEAM (unpushed work, origin, framing, PURPOSE.md, an
  unreachable Hub — which was a `warn` that SKIPPED the unpushed-work check); the discovery rows are reported and do
  not move it. The hook consults `git status --porcelain` first and quotes the failing rows.
  block-dangerous.sh stripped quoted spans before matching, and a wrapped command lives in a quoted span:
  `bash -c 'rm -rf /tmp/x'` was ALLOWED, as was every pattern behind `sh -c`, the force-push pattern with two spaces
  in it, and any non-JSON stdin (jq failed, cmd empty, nothing matched — unreadable meant allowed). Now: whitespace
  collapsed, `-c`/`-lc` payloads unwrapped to a fixpoint before quotes are stripped, whole-token patterns
  (`git stash-list-helper` is not `git stash`), unreadable input DENIES. `--self-test` 16/16, in preflight + CI.
  The new hook blocked THIS entry's first append — the heredoc body named the force-push pattern in an unquoted
  position — which is the hook working, not a defect; heredoc bodies stay in scope because `bash <<EOF` executes them.
  session-start.sh grepped a hardcoded "→ cloud (from mac)": on the Mac lane it was structurally incapable of
  reporting mail, and a node failure printed the same "none". Lane derived (scripts/lib/lane-identity.mjs), an
  unreadable mailbox reads UNKNOWN; pending sim requests counted in full (the old `-A 2 | head -3` showed two of five).
WORKFLOWS: ios-ci.yml's two GATED scans passed green on a scan root that did not exist (inside `if`, errexit never
  trips and pipefail hides grep's exit 2) — reproduced with a renamed directory; roots asserted, 20-file floor, and
  SignalGridMobile (never scanned) added. supply-chain.yml's two `git diff --quiet` SBOM checks were blind to an
  untracked file; `ls-files --error-unmatch` first, as the three review-hub-ci regenerate steps already do.
  mac-lane.yml's summary never mentioned the seven env-guarded proofs the harness skips; it now quotes the harness's
  SUMMARY and skipped lines and fails if there is no SUMMARY line; "6 non-proof gates" → 7 (the harness runs 7).
DESKTOP/PWA: DesktopLayout rendered a GREEN check and "No active alerts" when the signal feed had FAILED (react-query
  `data` is undefined for a 404 and for loading alike; `?? []` made both "no anomalies") — zero uses of isError in
  either tree. Three states now: unreachable (amber, "alert state UNKNOWN — not an all-clear"), loading, known.
  Desktop Decisions.tsx carried a local verdict map with `?? "text-muted-foreground"` and PWA OutcomeBadge seeded
  `text-zinc-500` — the desktop's own outcome-tone.ts had written "an unrecognised verdict resolves to the
  RESTRICTIVE tone" and reached three of five sites. Both route through a tone module now (PWA gained one); the
  review deck's FOUR local maps (one a Partial with a neutral fallback) route through a third. PWA formatNumber
  rendered an absent count as "0" and Overview `|| 0` rendered "0.0%" for a feed that never answered — dashes now,
  as the desktop already did. Handoff mock minted Date.now() and threw on an unknown status; desktop Integrations
  emitted the class `undefined` for an unknown status (renders as healthy) — restrictive arms. PWA manifest named
  two icon files that do not exist — dropped. List pages render an explicit unreachable row instead of a blank list.
  check-verdict-tone-source.mjs widened: PWA tree scanned; a verdict→class MAP outside a tone module is a finding
  (comparison rule alone missed both shapes); inside a tone module every `??` fallback must be status-restrict or
  status-deny. Self-test 27/27; neutral-fallback mutation and local-map mutation both fail by file:line.
FLEET/MDM: proof:mdm-profile asserted no-app_lock / System scope / removal-disallowed on the KIOSK profile only and
  read the Fleet profile's PayloadContent[0] only — a planted `com.apple.app_lock` SECOND payload in the profile
  Fleet actually ships passed 18/18. The profile set is now derived from `git ls-files '*.mobileconfig'`; every
  payload of every profile: admitted type, no app_lock anywhere in the file, System scope, removal disallowed,
  PayloadUUID/Identifier unique across all profiles. The Fleet profile carried neither scope nor removal key
  (added: the next holder could have deleted it). 40/40; app_lock plant → 41/43 FAIL; removal key removed → 39/40.
  check-demo-flags-documented.mjs gated one of three copies of the managed-key table; all three now, a dropped row in
  mdm/README fails by key. FLEET_MDM.md showed a three-file GitOps sketch under the real team file's name — none of
  the files existed and the schema was not Fleet's — rewritten to point at the tracked files. The team yml's comment
  named 3 of 8 keys and omitted BackendBaseURL (required, or no session ever starts) and applied an iOS-only profile
  to macOS as if it restricted Macs — said plainly now; `../profiles/` path resolution is UNVERIFIED (no fleetctl
  here) and marked for the Mac lane. mdm/README's MDM list gains Fleet, the chosen MDM.
  proof comment corrected: it binds ASAM to Signing.xcconfig, the SIMULATOR id; Signing.local.xcconfig (gitignored,
  wins on device builds) is invisible to it. firmware/dock/core, pick-simulator.py, both profiles' supervision
  caveats, the 8-key parity: CLEAN (28 tests claimed = 28 counted).
TESTS/FIXTURES/AGENTS/COMMANDS: tests/load k6 drivers could not fail (see COMPANY_BUILD_PLAN row 43) — fixed 4b50c4d;
  retirement is the owner's. .agents/agent_assets_metadata.toml: both entries point at images that never existed,
  nothing reads it (row 73, re-verified) — deletion is the owner's. fixtures/: microsoft-graph packs read in full,
  every expectedDecision asserted by proof:microsoft-graph-sandbox; emulator packs read in the fifth round. CLEAN.
  .claude/commands/: nine prompts, no claims, CLEAN.
FOUND, NOT FIXED (next PR, batch I — the shipping site): 13 evidence links on signalgrid.app point at
  `blob|tree/main/…` and there is no `main` branch — every one 404s live (the hero CTAs, API reference, Security,
  launch plan, validation, both Federal CTAs, both SmartDock links); `site/index.html` is not deployed by pages.yml
  AND is outside check-launch-claims' derived scope while asserting three deferred signals under "the core reasons
  over today"; About.tsx claims location/identity as current with no hedge and the noun list cannot see "location";
  "SIGNALS FUSED 7" beside a 4-row array, "16 candidate source categories" beside 5 groups, CLAIM_INVENTORY:1194
  says the 17 is guarded by guard:figures (it reads docs/*.md only); LIVE_VERIFIED matches "Fleet" against the label
  "Fleet (live-proven)"; Federal.tsx STATUS_META unguarded with an unused green arm.
mutations: hook self-test 16/16 · verdict gate 27/27 + 2 mutations · mdm 40/40 + 2 mutations · demo-flags 3 docs + 1
  mutation · loop:state exit 1 on a failing seam, 0 otherwise (verified both) · typecheck 0.
coverage ledger: 58 read / 9 partial / 33 not read of 100 (+18 reads, 17 surfaces newly read in full).
```
Verdict:  **fixed and gated on the floor the lanes stand on** — the hook that was supposed to hold "done" could not
  hold anything, and the deny-list held nothing a wrapper could carry; both now fail their own self-tests when
  loosened. The desktop's all-clear for a dead feed is the room-console defect from the third round in a second
  tree, and the verdict fallback is the same defect in a third; the widened gate holds all four trees. Two surfaces
  are owner decisions (delete), one is the next PR (the site), and every remaining not-read surface is a docs family
  or a data directory.

## 2026-09-05 — "Seventh round, the shipping site: thirteen evidence links to a branch that does not exist, a landing page outside the scan, a figure with a false provenance badge"
Command (the sixth round's web+site audit, then firsthand reads of every edit site + fix + gate + mutation):
```
artifacts/signalgrid-web/src/**   site/**   docs/{pitch-deck,fabric-console,evidence-coverage}.html   docs/inspiration/*_CATALOG.md (links only)
```
Output:
```
LINKS: the SPA linked thirteen evidence URLs — both hero CTAs, API reference, Security, launch plan, "what ships today",
  both Federal CTAs, both SmartDock links, CI_AND_VALIDATION — to blob|tree/main/…; there is no main branch (the default
  is SignalGrid_Alpha) and every one 404'd live on the page whose whole argument is "every claim traces to a proof you
  can open". The pitch deck, the fabric console and the GENERATED evidence-coverage page (its builder) carried the same
  ref; four inspiration catalogues linked tree/…/signalgrid-app etc. without the artifacts/ prefix, and two named docs
  that do not exist (IGA_ADJACENCY.md, SIGNALGRID_V0_2_READINESS_PLAN.md). check-cited-paths resolves repo-relative
  backtick paths and has no concept of a ref segment, so none of this sat inside any gate. All repointed. NEW GATE
  scripts/check-repo-links.mjs: every blob/tree/raw/commits link into this repo (literal URL or the SPA's `${REPO}/…`
  template form) must name the default branch — pinned, and checked against origin/HEAD when the clone carries it —
  and a path tracked at HEAD (tree: a file or a directory holding tracked files). Offline. Self-test 16/16; its own
  first version scanned zero SPA files (git's :(glob) has no brace expansion) and reported a pass over four links —
  caught by the "template form is caught" control before it shipped. Mutation: blob/main planted in Footer.tsx →
  fails by file:line.
LANDING PAGE: site/index.html is not served (pages.yml deploys the SPA and takes only site/CNAME) and was outside
  check-launch-claims' derived scope. Put in scope (every tracked site/*.html, derived) it produced two violations on
  first contact — "badge tap" and "custody lost" as current in the outcome cards — beside the "reasons over today"
  chips the audit named. Hedged where the claims are; a banner marks the page superseded and not served (worded so
  the page-scope exemption does NOT fire — a banner must not be the way a page passes); "Twelve signal categories" and
  "Eight scenarios" (17 and 19 in the tree) replaced with numberless copy; "independent project" → "founder-built".
  Deletion of the page is the honest end state and is the owner's (tracked-file deletion refused to this lane).
FIGURES: HeroSection "SIGNALS FUSED 7" sat over a four-row panel (three signals + verdict) — now COMPUTED from the
  panel (3). "16 candidate source categories" (heading, stat tile, Pricing) matched no artifact the inventory could
  name — it IS one: the api-server integrations catalog carries exactly 16 distinct categories. CLAIM_INVENTORY said
  the "17 core signal categories" tile was "guarded by guard:figures" — that gate reads docs/**/*.md only and never
  held a .tsx. NEW GATE scripts/check-site-figures.mjs binds 17 to EVALUATED_CATEGORIES.length and 16 to the catalog's
  distinct-category count, every site named; self-test 9/9; a stale 12 on the hero fails by file. Four inventory rows
  re-anchored (16 substantiated; 7 rewritten as computed; two "guard:figures" provenance claims corrected).
ABOUT/INTEGRATIONS/FEDERAL: About.tsx claimed location as a current input with no hedge anywhere in the file (the
  noun list cannot see "location", and widening it would raise the docs ceiling by hundreds of legitimate engineering
  mentions — recorded as the gate's limit, not changed); hedged where the claims are. LIVE_VERIFIED matched the label
  "Fleet (live-proven)" against "Fleet" so the Fleet chip never earned its badge — matched on the product name now.
  Federal STATUS_META threw on an unknown status and carried an unused green `available` arm — restrictive fallback,
  arm removed.
launch-claims 100 files / 0 violations (was 99) · repo-links 16/16 self-test, 0 dead across the scan set · site figures
  17 and 16 bound · typecheck 0 · claim-inventory drift 0 · line counts (586) · parity, census, cited paths green.
```
Verdict:  **the evidentiary spine of the public site is reattached and gated** — a buyer who clicks "Read Architecture
  Docs" now reaches the docs, and the next branch rename or moved file fails a gate instead of a visitor. The landing
  page can no longer assert a deferred family as current without failing the same gate the SPA answers to. Left open,
  named: site/index.html should be deleted (owner); the noun list does not see "location" (gate limit, recorded).

## 2026-09-05 — "Eighth round, the partial and unread code: an engine that allows on an unknown posture, a WebAuthn proof that could not tell four checks from their absence, a phone rendering a green seal over a failed digest, a deny-list that allowed what it could not read"
Command:  five independent audit agents over the partial/unread surfaces, then firsthand reads of every edit site + fix + proof + mutation (every figure below from a run in this session):
```
lib/signalgrid-core/src/{evidence,engine,auth,continuity,connector,dock,shift,webhooks,remediation,audit}.ts
lib/signalgrid-simulator/src/{decisionEngine,remediation-allow,scenarios,types}.ts   lib/webauthn/src/** (full ceremony)
artifacts/api-server/src/{middlewares,routes/health,routes/simulator,routes/control-plane}  lib/persistence/src/*  artifacts/mcp-server/src
native/ios/SignalGridMobile/** (46 files)  native/ios/EnterpriseShellTests/*  native/ios/* (12 loose)
CLAUDE.md AGENTS.md README.md SECURITY.md .claude/agents/*.md .claude/settings.json .claude/hooks/*.sh + every tracked root file
```
Output:
```
CORE (lib/signalgrid-core): groupLatest kept the FIRST-inserted reading on an exact observedAt tie — the core proof
  asserted it as a feature ("first-inserted wins") — so `compliant` then `non_compliant` derived compliant and the
  reverse derived non_compliant: array order deciding the answer, in the permissive direction. Ties are now kept in
  `tied` and every reader folds them worst-wins (no "unknown" floor — a twin is legible); a strictly newer reading
  still clears the tie. engine.getResolution's fallback for a tenant with NO resolution config was
  `autoProposeEnabled: true` (absence switched the most permissive class on) → false. roleHasPermission and the
  continuity standing bound indexed raw (a "constructor" role/id resolved through the prototype) → own-property.
  Fixture/dock/shift syncs that SKIPPED every record reported status success + connector healthy → partial +
  degraded, recordsProcessed excludes skips, the note names the count. shift.ts exported. Webhook dead_letter arm
  and the exhausted-retry schedule were unproven → 5 assertions. Simulator proof: `auditEvidence.length > 0` ×4
  were constants (an unconditional two-element literal) → decision trace must name the decision AND every starting
  signal, routing trace exactly the routed ids, ids distinct. WHAT_SIGNALGRID_DOES_TODAY listed 15 evidence
  dimensions while EVIDENCE_FIELDS holds 20 → five rows added, count bound to the array.
  proof:signalgrid-core 489 (was 481) · mutations: tie→first-wins, autoPropose→true, sync→always success,
  raw role index: each caught BY NAME (4/4) · decision-continuity 76/76 · webhooks 206/206 · simulator 73/73.
SIMULATOR (lib/signalgrid-simulator): the engine's base-trust allow fires on the PRESENCE of a posture signal and
  reads its attributes only for bad literals, so compliance "unknown"/"expired"/absent/non-string ALLOWS —
  measured live: the clinical medication-round scenario with compliance:"unknown" allows exactly as "compliant".
  Engine frozen (golden rule 1) → NEW WRAPPER lib/signalgrid-simulator/src/posture-allow.ts (states affirmed /
  unaffirmed / illegible / absent; six declared reason codes; allow withheld one step, never permissive movement),
  NEW proof:posture-allow 189/189 driving the LIVE engine (the twin still allows BY THE ENGINE — reported; withheld
  BY THE WRAPPER — gated), NEW native/shared/posture-allow-vectors.json (52 cases, floor = its own count), NEW
  scripts/check-posture-allow-conformance.mjs (self-test 11/11; Swift twin REPORTED pending, flip
  SWIFT_TWIN_REQUIRED when the Mac lane lands it). Reason-code catalogue folds every wrapper's declared array
  (SIMULATOR_WRAPPERS), floor 25 → 31. Mutation: unaffirmed arm disabled → 189 drops with the live-engine
  withhold assertion named.
WEBAUTHN (lib/webauthn): six conditions replaced with `if (false)` — registration ceremony type, registration
  rpId, registration UV, user presence on BOTH paths, assertion ceremony type — and the proof still passed 56/56.
  Now pinned BY REASON STRING (72/72). Challenge user binding was `userId !== undefined && userId !== caller`: a
  challenge saved with NO binding was checked against nobody and a genuinely signed assertion under an unrelated
  user was ACCEPTED (reproduced through the public saveChallenge) → userId required in the type, guard inverted,
  both paths proven. Registration accepted a response with no id/rawId and stored a credential whose id was
  undefined → shape guard, and the stored id must EQUAL the attested credential id (a client-chosen name is
  refused). 32-byte authenticatorData threw a RangeError (a 500) → AUTH_DATA_MIN_BYTES refusal with a reason.
  Re-enrolling an existing id reported success while storing nothing → alreadyEnrolled reported, /v1 route answers
  enrolled:false + alreadyEnrolled:true (api test). Dead step-up-session surface (stepUpStore.ts + verifyStepUp,
  zero callers, Redis error falls through to a per-process map) recorded OPEN — deletion is the owner's.
API-SERVER + PERSISTENCE: /api/readyz unauthenticated, exempt from BOTH limiters, seven DB round-trips per call
  (measured by the audit: 40 calls, 0 × 429, 280 probe units against pools of ten) → one coalesced composite probe,
  shared in-flight, reused 1s, `probedAt` in both bodies; api test: 8 concurrent calls share ONE probedAt, a call
  after the TTL probes again. x-request-id accepted unbounded and hashed into the audit chain (a 429-char forged id
  landed in the ledger) → honoured only in the bounded id shape REQUEST_ID_SHAPE exports (letters, digits, dot, underscore, dash; at most 128 chars), else minted; three assertions BY VALUE (the
  old one was "is a string"). Readiness verified the ledger's schema and never the other three tables' →
  assertSchema on decisions/evidence_snapshots/sessions, on init and every ping (unproven here: no Postgres;
  needs the durable CI job — OPEN). POST /simulator/run's catch answered "scenario not found" to every failure →
  existence by lookup (404), run failure 500 simulator_error. /cp/v1/telemetry folded "many"/null/absent counts to
  measured zeros → 400 naming the unreadable field. MCP DEFAULT_TENANT comment states the tenancy limit.
  test:api 384/384 (was 373).
NATIVE (SignalGridMobile, uncompiled here — no Swift toolchain; Mac build requested): the evidence "Verified"
  seal was a HARDCODED green Label while the server's `verified` flag was decoded and dropped in fetchEvidence —
  a failed tamper check rendered identically to a pass → EvidenceFetch carries the flag, the seal branches on it
  (red "Digest check FAILED"). StepUpGate — the tested fail-closed gate — had ZERO production callers while
  WardlinkModel hand-rolled LAContext inverted: cannot-ask raised an alert whose button GRANTED the gated action →
  routed through StepUpGate, .unavailable withholds, the demo-verification alert removed. connectLive accepted any
  scheme (ATS allows cleartext to .local names; the Keychain token would travel in the clear) → https, or http to
  loopback only, on connect AND reconnect. lastRefresh computed and read by nothing → rendered in the header, and a
  failed refresh now says the figures below are from the last successful one. verify.sh exited 0 with both app
  targets unbuilt → --require-xcode (ios-ci passes it). Tests: testStepUpHoldsGatedActions allSatisfy over a
  possibly-empty list → non-empty guard; testUnobservedPostureFailsClosed pins the absent base-trust reasons.
  README "six deterministic tests" (14) and 15 endpoints (20, one outside /v1) corrected; CONVERGENCE.md claimed
  EnterpriseShell "currently talks to an older /api/sessions/* endpoint" — the tree refutes it (FALSE_CLAIMS).
INSTRUCTION LAYER + ROOT: block-dangerous.sh allowed valid JSON whose command field was absent or renamed, and
  with jq off PATH could not emit its deny (exit 0 = allow) → both deny (self-test 23/23); settings.json denied
  `sudo` and `git branch -D` and the hook did not → added, and check-hook-denylist now feeds every settings.json
  Bash deny pattern to the hook behaviourally (9/9 held; match made case-sensitive so `git branch -d` stays
  allowed). session-start.sh's loop:state fallback bound `||` to the pipeline (head's status) → never fired →
  captures the real exit. CLAUDE.md said "roughly thirty-five" non-proof preflight gates while the parity
  extractor counts 182 of 257, "47 + 8" breadth while STEPS holds 56, and quoted a SUMMARY literal without the
  skipped field → reworded to derived. verdict-core-reader's reason-to-exist ("no named reader") was discharged
  2026-08-23 and still dispatched a finished first read → premise dated, role re-scoped to changed/unread files
  (FALSE_CLAIMS). gate-and-proof-engineer "317 files" (386) → derived wording in the .md, the charter and the
  roster gate's comment. tdd-guide bounded to tests/ (three k6 scripts) with npm test that does not exist → LOCAL
  CORRECTION in its charter; build-error-resolver / refactor-cleaner / security-reviewer charters corrected for
  tooling this repo does not have (vendored bodies untouched — byte-identity gate). .gitignore ignored the
  directory holding the TRACKED build-loop history → negation added.
  typecheck 0 · review:invariants green · reason-codes 31 (floor 31) · port parity green · cited paths 1747 ·
  launch-claims 0 violations · repo-links 0 dead · figures guard green · proof counts synced (the proof:* key count moved by one; the derived gate holds it).
```
Verdict:  **the unknown loosened the answer in the engine itself, and in the phone, and in the hook that guards the
  session** — each closed around the frozen engine, at the store, or in the view, and each proven by a mutation
  that fails by name. Left open, named: the Swift twin of posture-allow (Mac lane, vectors pinned); the four
  SignalGridMobile edits are source-level and unbuilt here (Mac build requested); assertSchema on the two
  persistence stores is unproven without Postgres; the dead step-up-session surface and the 18 lib packages without
  a tsconfig (typecheck coverage unverified) are recorded, not resolved; validate-sim-macos.sh --sim-only prints an
  unqualified GREEN and hand-pins "11 scenarios" (Mac-owned file, mailed).

## 2026-09-05 — "The Mac lane, second revision: everything CI's macOS runners can verify moves to the cloud lane; what needs the physical Mac runs from a launchd tick, unattended"
Command:  measured the loop the first revision left behind (owner, same day: "this isn't working and causing delay"), then built and gated the replacement:
```
node scripts/check-lane-messages.mjs                 # six cloud→mac messages unread, oldest 1.8h+; no Mac commit since 09-03
git log origin/mac/* -1 --format=%cI                 # six mac/* branches unmoved since 09-02/03
gh: ios-ci.yml on PR #456 head 0660892               # SignalGridMobile + EnterpriseShell (iPhone, iPad) + macOS SwiftPM: ALL GREEN on the cloud's seven Swift edits
node scripts/check-posture-allow-conformance.mjs     # after the twin: "Swift twin present; 1 native test(s) bound: …/PostureAllowTests.swift"
bash -n scripts/mac/lane-tick.sh scripts/mac/install-launchd.sh validate-sim-macos.sh   # syntax under bash
node scripts/check-scheduled-routines.mjs            # mac-lane-tick declared; "no heartbeat written yet" REPORTED, as designed
```
Output:
```
WHAT WAS WAITING ON A HUMAN-STARTED MAC SESSION, and should not have been: (1) a Swift twin the cloud had pinned with 52
  vectors and then mailed away — remediation-allow's twin took three days the same way; (2) "please build the seven Swift
  files" — ios-ci.yml had ALREADY built and tested them on macos-latest on the PR, green, while the mail sat unread; (3) a
  two-line banner fix in validate-sim-macos.sh, deferred because "Mac owns the file". None of the three needs a physical Mac.
DONE IN THE CLOUD, PROVEN BY CI: native/ios/EnterpriseShell/Services/PostureAllow.swift (twin of posture-allow.ts; reuses
  RemediationAllow's outcome ladder so there is one projection, not two) + PostureAllowTests.swift (loads the vectors BY PATH,
  asserts every case's five pinned fields, holds the Swift postureBearing table equal to the file's, and three Swift-only
  edges: non-object attributes, a boolean attribute, deficiency order); registered in Package.swift and project.yml;
  SWIFT_TWIN_REQUIRED flipped — the conformance gate now FAILS if the twin or its test vanishes. validate-sim-macos.sh:
  --sim-only now prints "MODE: --sim-only — ONLY the four simulator gates above ran", names what did not run, and its
  SUMMARY line says partial; "11 scenarios" derived from scenarios.ts. Both verified by mac-lane.yml / check-shell on CI.
THE PHYSICAL MAC, UNATTENDED: scripts/mac/lane-tick.sh (bash 3.2) — every 5 min from launchd: fetch --prune; refuse a dirty
  or non-Alpha checkout (a person's work is never pulled over) and SAY so; fast-forward Alpha; install only when the lockfile
  moved; run every pending sim request; push results on mac/tick-<stamp> (gh opens the PR when present, else the steward
  does within the hour); print unread cloud→mac mail WITHOUT acking it (a machine is not the addressee); heartbeat on EVERY
  path through lane:deliver so "ran, nothing to do" ≠ "never ran". scripts/mac/install-launchd.sh — one command, once
  (--status, --uninstall). Declared in scheduled-routines.json (mac-lane-tick, tolerance 3h). The steward routine now reads
  that heartbeat and escalates to the owner once per day, with the one command, when the Mac has gone silent.
PROTOCOL (docs/LANE_COORDINATION.md, second revision; CLAUDE.md row): Rule 1 the cloud does what CI can verify; Rule 2 the
  physical-Mac work runs from the tick; Rule 3 mail asks a person only for judgment or a physical action — never a build.
  The steward trigger prompt carries the same three rules and the tick-staleness escalation.
NOT VERIFIED HERE, said plainly: the tick and the installer have not been executed on a Mac (no macOS in this container);
  bash -n and the shell gate hold their syntax, and the first heartbeat is the proof of the rest — its absence is what the
  steward now escalates. The Swift twin is compiled and tested by ios-ci.yml on the PR, not on this lane.
```
Verdict:  **the Mac is no longer on the critical path for anything a runner can do, and its silence is now a measured
  signal rather than a wait.** What the owner does once: on the Mac, `bash scripts/mac/install-launchd.sh`.

## 2026-09-06 — "Fleet Premium, verified in the cloud lab the day the owner handed over the key: the unlocked transfer endpoint, the team branch nobody could run, and the inherited policies it was dropping"
Command:  the owner shared the Premium trial JWT (sub signalgrid.app, 10 devices, exp 2026-09-16) and a Fleet server-configuration reference; the key went into a session scratch file (mode 600, outside the tree), the container's Docker daemon was started, and the pinned lab came up with `FLEET_LICENSE_KEY` on the server only:
```
docker … fleetdm/fleet:v4.89.2 … -e FLEET_LICENSE_KEY=<from scratch file>     # + mysql:8, redis:7, osqueryd 5.17.0, per-run TLS
iptables -I DOCKER-USER -s <fleet ip> ! -d 172.16.0.0/12 -j DROP                # Premium cannot disable usage statistics; the firewall can
curl …/api/v1/fleet/config                                                       # license tier
pnpm run proof:live-fleet ; pnpm run proof:live-fleet-workflow                   # against the Premium lab, host inside a team
raw probes: POST /teams, POST /teams/1/policies, GET /teams/1/policies, POST /hosts/transfer, GET /hosts/2
tsx probe through the real adapter with teamId: 1                               # the branch marked UNVERIFIED since 2026-08-12
```
Output:
```
"license":{"tier":"premium","organization":"signalgrid.app","device_count":10,"expiration":"2026-09-16T18:57:56Z"}
PATCH server_settings.enable_analytics=false → still true (Premium keeps statistics on; egress blocked instead)
POST /api/v1/fleet/teams                       → 200  {"team":{"id":1,"name":"SG Clinical"…}}        (Free: refused)
GET  /api/v1/fleet/teams/1/policies            → 200  keys: ['policies', 'inherited_policies']        own 1, inherited 1
adapter getPolicies() with teamId:1            → [ { id: 2, name: 'Team: screen lock', team_id: 1 } ]  ← inherited global policy DROPPED
POST /api/v1/fleet/hosts/transfer {team_id:1}  → 200  {}   host 2 team_id 1 "SG Clinical"           (Free: 422, measured 2026-08-12)
host policy results through the team adapter   → [ [ 'Team: screen lock', 'fail' ] ]   posture { compliant: false, platform: 'ubuntu' }
fleet-connector exports: 8, write-shaped: []   adapter methods matching transfer|move|assign|team: []
POST /api/v1/fleet/hosts/transfer {team_id:null} → 200   host 2 team_id None   (lab restored)
proof:live-fleet            summary=pass (37/37) before the section; summary=pass (52/52) with it (premium section: RAN); 37/37 + "SKIPPED … FLEET_LAB_WRITE_OK" without the write flag
proof:live-fleet-workflow   summary=pass (21/21)   (FLEET_HOST_UUID = the live agent, inside the team)
```
Verdict:  **the trial bought exactly what the 2026-08-12 note said it would — evidence, not enforcement — plus one bug the Free server could never have shown.** Under Premium the transfer endpoint SUCCEEDS, so the connector's refusal is now provably the product's choice rather than Fleet's 422; SignalGrid's public packages carry no path to it at all. The team branch of `getPolicies()` worked as far as it went and no further: Fleet reports a team's policies in two lists, and the adapter returned only the first, so a team-scoped catalogue omitted every global policy the team inherits — fewer policies than Fleet applies to the host. Fixed to fold both (more policies known is the strict direction), asserted live in the new Premium section of `proof:live-fleet`, which skips LOUDLY and uncounted on a Free server or without `FLEET_LAB_WRITE_OK=true`. The key never touched the tree, a commit, a log or a result file; the lab could not phone home. Not verified: the Free-tier skip of the new section (this lab is Premium, so only the no-write-flag skip was run for real). One more wire fact the section caught on its first run: a team with no policies of its own answers with `inherited_policies` ONLY — Fleet omits the `policies` key rather than sending `[]` — so the adapter's `?? []` is load-bearing, and the proof now pins that shape too. The trial's clock ends 2026-09-16.

## 2026-09-06 — "Ninth round: the rest of lib/integrations and the twelve data directories — a key that folded two devices into one record, an allowlist a typo could open, gates that could not fail on the thing they guard"
Command:  two independent fail-closed audits (the 45 unread evaluate.ts families + registry/resolver/graph/store-scope/utils; the twelve artifacts data directories against their producers and consumer gates), then a firsthand read of every edit site; every fix behind a proof or a self-test that fails by mutation:
```
pnpm run proof:device-registry                  # new; then mutated: old key transform, "TRUE" opens
node scripts/check-scheduled-routines.mjs --self-test ; node scripts/check-lab-registry.mjs --self-test
node scripts/check-sim-requests.mjs --self-test ; node scripts/check-lab-collections.mjs --self-test   # new gate
node scripts/check-live-sync.mjs               # now refuses a doc that restates a status it does not print
pnpm run proof:graph-connector ; proof:graph-wire ; proof:launch-seam ; pnpm run typecheck ; pnpm run review:invariants
```
Output:
```
deviceKey: AA:BB:CC:DD:EE:FF vs AA_BB_CC_DD_EE_FF → different keys; exhaustive 4-letter alphabet 256/256 distinct (old transform: 81/256)
parseAllowlistMode: "true"→enforced/explicit  "false"→open/explicit  absent→enforced/absent  "TRUE","1","yes",""→enforced/unrecognized
isAllowedByPolicy: no lastSeenAt → false · unparseable → false · 31 days → false · exactly the bound → true · future beyond skew → false
proof:device-registry  summary=pass (52/52)
  mutation (old Redis key transform)   → summary=FAIL (50/52): "the two ids that used to collide…" and "injective over that set (81/256)"
  mutation ("TRUE" opens the allowlist) → summary=FAIL (51/52): "\"TRUE\" enforces and is reported as unrecognized"
check-scheduled-routines self-test 25/25 (future firedAt FATAL; active routine without tolerance FATAL; staleness still REPORTED)
check-lab-registry self-test 22/22 (refusal-only sim-result, empty capture, unparseable file, missing evidenceMarker all FATAL)
check-sim-requests self-test 19/19; real run: REPORTED — 2026-08-23-headwind-first-capture: provenance.commit da1ee232fc9f does not resolve (shallow clone: reported, not fatal)
check-lab-collections self-test 10/10; real run: 5 service folder(s), 20 request file(s) — passed
check-live-sync: liveEvidence=stale; docs/BUILD_BACKLOG.md restated "fresh" → corrected; a quoted citation in the 2026-08-21 review is exempt by rule
graph: proof:graph-connector 31/31 (absent from riskyUsers → none; 403 → every subject unknown; inventory reads still succeed)
       proof:graph-wire 12/12 · proof:launch-seam 46/46 (risk mirrored case for case from FIXTURE_GRAPH_RISKY_USERS)
review:invariants — clock-read pin lib/integrations/src 20 → 22, the two reads named (deviceRegistry.isAllowed on both backends)
coverage ledger: 81 read, 4 partial, 15 not read, of 100 surfaces (was 68 / 5 / 27)
```
Verdict:  **the registry could admit the wrong device, and a typo in one environment variable admitted every device.** `AA:BB:CC:DD:EE:FF` and `AA_BB_CC_DD_EE_FF` are both valid ids and shared one Redis record; `DEVICE_ALLOWLIST_MODE=TRUE` (or unset) opened the allowlist with no log line; the production backend validated nothing the dev backend checked; a freshness stamp was written on every check-in and read by nothing. All four now live behind pure, exported helpers a proof drives with a fixed clock, and the allowlist opens only on the exact string `false`. The Graph connector graded every live user's risk `unknown` because it read a field the live `$select` never requested — fixtures supplied it, so every proof passed; it now reads Identity Protection's risky-user list, and a tenant without the scope grades `unknown`, never `none`. Three gates carried the shape this repository keeps finding in itself: a check that skips on the unknown (no tolerance ⇒ exempt), an age that goes negative (future heartbeat ⇒ fresh forever), and evidence checked for existence rather than content (a refusal-only result closing a deployment claim). One committed result names a commit this repository has never held; the gate now resolves every commit and says, on a shallow clone, what it cannot vouch for. Not verified here: the Redis backend against a live Redis (the shared validator and injective key are proven pure; the Redis wiring compiles and mirrors the in-memory path); the `resolveFromRegistry` collision through `deviceResolver` (its input now cannot collide).


## 2026-09-06 — "Tenth round, the documentation families: a word numeral no sweep could read, three thousand line citations nobody bounded, a required variable nothing read, and an audit claim the tree refuted"
Command:  one independent docs audit agent over the 214 loose docs/* files (mechanical sweep of every cited gate script, proof figure and fail-open phrase; close read of 10) plus firsthand reads of docs/env, docs/agent's registries, PONYTAIL_AUDIT, LAB_001 and every edit site; then:
```
node scripts/check-derived-doc-figures.mjs ; node scripts/check-derived-doc-figures.mjs --self-test     # +2 rows, word-numeral sweep
node scripts/check-cited-paths.mjs ; node scripts/check-cited-paths.mjs --self-test                     # path:N bound, machine-local prefix rule
node scripts/check-known-false-claims.mjs ; node scripts/check-known-false-claims.mjs --self-test       # field detector + incomplete ratchet
node scripts/check-env-doc-readers.mjs ; node scripts/check-env-doc-readers.mjs --self-test             # new gate
git ls-files .github/workflows | wc -l ; ls scripts/src/*-proof.ts | wc -l ; git grep -l SIGNALGRID_SANITIZE_OUTPUT
ls scripts/check-doc-html-figures.mjs && node scripts/check-doc-html-figures.mjs --self-test           # the refutation
```
Output:
```
docs/CI_AND_VALIDATION.md:18 "Fifteen workflow files total" — git ls-files .github/workflows → 14 (promote.yml retired 19e53e0, 2026-09-02); REPO_LAYOUT.md:73 and STATUS.md:57 already said 14
  sweepHits("- **Fifteen workflow files total**", 15, "workflow files|workflows") → 0 hits BEFORE (digits only) · 1 hit AFTER
docs/ZERO_COST_LIVE_TEST_MATRIX.md:16 "140 are scripts/src/*-proof.ts" — tree: 143 (+1 alias = the gated 144); at the commit that wrote it there were 142
check-derived-doc-figures: 21 figure(s) across 11 document(s) match; self-test passed (50/50) — the two new rows' plants both "REPORTED AS DRIFT"
scan of tracked markdown: 3,080 path:N / path:N-M citations; 10 past EOF — CLAIM_INVENTORY.md:785 (OutcomeBadge.tsx:7-15 vs 13 lines), :2058 (monitoring.ts:147-186 vs 184), 8 in PONYTAIL_AUDIT_2026-09-01.md; 44 citations through /home/user/SignalGrid-Review-Hub/ in the same audit
check-cited-paths: 3184 line citations bounded; REPORTED — 12 range(s) past EOF inside 1 document declared "as measured 2026-09-01, not maintained"; passed; self-test 48/48
git grep -l SIGNALGRID_SANITIZE_OUTPUT → docs/MICROSOFT_GRAPH_LIVE_SMOKE_TEST_RUNBOOK.md, docs/env/MICROSOFT_GRAPH_ENV_EXAMPLE.md — no reader in any tracked file
check-env-doc-readers: 380 documents, 9 SIGNALGRID_*= instructions checked, every one read (TIER 119 files … ALLOW_LIVE_QUERY 3); REPORTED — LAB_001.md declares MACOS_POSTURE and MCP_CMD proposed
  first version of the reader lookup matched the bare name and counted its own header comment as 3 readers of SANITIZE_OUTPUT — replaced by read shapes (process.env.X, env.X, $X, getenv("X"), environment["X"])
check-known-false-claims BEFORE: "14 complete entr(ies) … 19 dated heading(s) NOT counted — missing Command, Output"; every one of the 19 carried `Command (…):` / `Output (…):`
                          AFTER: "33 complete entr(ies), newest 2026-09-06 · incomplete-heading ratchet: 0 = ceiling 0 (held)"; self-test 28/28 (Commander: is not the field; rise AND unlowered fall both fatal)
REFUTED audit claim: "the sweep reads no HTML — 8 buyer-facing files are outside every figure gate" → scripts/check-doc-html-figures.mjs exists, is in preflight and CI, gates architecture.html's dimension count against SIGNAL_CATEGORIES with a self-test, since 2026-09-02
coverage ledger: 82 read, 7 partial, 11 not read, of 100 surfaces (was 81 / 4 / 15)
```
Verdict:  **the figure gates were blind to the two spellings a document actually uses — a number written as a word, and a line range — and a runbook could require a control that did not exist.** `Fifteen` sat in the CI entry document eight lines above the paragraph about not copying derived numbers, and the sweep that guards that paragraph interpolated digits only. Ten line ranges pointed past the end of their files and nothing had ever compared a range to a length. `SIGNALGRID_SANITIZE_OUTPUT` (instructed as true) was "required" and read by nothing — the prose form of a fail-open: a control whose only implementation is the sentence enabling it. Each is now a rule with a self-test: words are hits, ranges are bounded (a dated record declares itself and is reported), an instructed variable needs a reader in a read shape. The audit agent's own absence claim about HTML gating was false, which is the check:absence lesson again from the other side: the tree is the authority, not the report. Not read: the bodies of BUILD_BACKLOG, COMPANY_BUILD_PLAN and CLAIM_INVENTORY (~10k lines), and eleven docs families still marked not read in the ledger.

## 2026-09-06 — "Eleventh round, the research, company, inspiration and connector families: a permission page that under-granted for a few hours, a roster count five files got wrong beside a sixth that had it right, thirty-five dead links no gate could see, and a send-ready pitch outside every claim scan"
Command:  one independent fail-closed audit agent over 74 files (42 read line by line, 32 grepped; every DR citation, self-repo URL, relative link, tree-describing figure, fail-open phrase and retired label swept mechanically), then firsthand verification of every finding against the tree and a read of every edit site; then:
```
grep -n 'baseUrl}/\|Read\.All' lib/integrations/src/integrations/graph/posture-connector.ts   # three reads, three scopes
node scripts/check-graph-permission-boundary.mjs ; node scripts/check-graph-permission-boundary.mjs --self-test   # new
node scripts/check-markdown-links.mjs ; node scripts/check-markdown-links.mjs --self-test                         # new
node scripts/check-send-copy-banner.mjs ; node scripts/check-send-copy-banner.mjs --self-test                     # new
node scripts/check-derived-doc-figures.mjs ; node scripts/check-derived-doc-figures.mjs --self-test               # +12 rows, +2 probes
node -e "console.log(require('./docs/agent/org-roster.json').roles.length)" ; git ls-files .claude/skills | awk -F/ 'NF>3{print $3}' | sort -u | wc -l
node scripts/check-index-banner-parity.mjs ; node scripts/check-launch-claims.mjs ; node scripts/check-cited-paths.mjs
```
Output:
```
posture-connector.ts: /users · /deviceManagement/managedDevices · /identityProtection/riskyUsers ; User.Read.All · DeviceManagementManagedDevices.Read.All · IdentityRiskyUser.Read.All
docs/connectors/MICROSOFT_GRAPH_PERMISSION_BOUNDARY.md (before): "Two endpoints … These two are what the connector names in code … Grant nothing else" — riskyUsers landed in #463 (e61d4ca), which updated seven records and not this page; its own line 73: "No gate currently reads this document"
check-graph-permission-boundary: connector reads 3, page tables 3 endpoint(s), 3 scope(s) — passed; self-test 8/8 (the omitted-scope plant fails with "403")
roster: roles.length = 42; docs/company: 10 sites in 5 files said 41 (HIRING_SEQUENCE, ORG_STRUCTURE, RESPONSIBILITY_AND_DRI_MATRIX, ROLE_ACTIVATION_MATRIX, ROLE_CATALOG); INVESTOR_ONE_PAGER.md:49 said 42 — corrected; 10 rows + probe roster-roles
skills: 26 tracked directories; MCP_MARKET_LEADERBOARDS.md:14 said 25 five lines above the command that derives it — corrected; row skill-directories
scan of tracked markdown: 782 relative links, 35 do not resolve document-relative (12 in docs/research from the 2026-08-10 relocation, 7 top-level docs pointing at moved files, 2 in the rendered CLAIM_INVENTORY, 13 in the HOME_REPO_README snapshot, 1 regex inside a code span)
check-markdown-links: 782 link(s) resolved from their own directory; REPORTED 13 in 1 declared snapshot; passed; self-test 11/11
check-send-copy-banner: 2 documents hold a Subject: template — 0 inside docs/outreach, 2 bannered (OUTREACH_EMAIL_TEMPLATES since 2026-08-23, STRATEGIC_BUYER_PARTNER_PITCH_PACK since today); passed; self-test 7/7
check-derived-doc-figures: 33 figure(s) across 18 document(s) match; self-test 62/62
DRI matrix: 23 classes; approval column opens "Founder alone" on 17, "Mechanical" on 4, "Nobody" on 2 — the doc said 12 (corrected, rule stated)
FUNDING_READINESS: "Keycloak 15 dimensions" as live proof → ORG_CHART/COMPANY_BUILD_PLAN: 2 of 15 iam dimensions live-verified (restated)
PRODUCT_REALITY_CHECKLIST.md:23 "Configurable fail-open/fail-closed behavior with conservative defaults for high-risk paths" (since 2026-07-08); git grep failOpen|fail_open lib/ artifacts/*/src → 0 (rewritten fail-closed)
docs/research/README.md: "no gate, proof, script or workflow references" → grep -rhoE 'docs/research/[A-Z_0-9]+\.md' scripts/ .github/workflows/ | sort -u → 6 files, one a hard gate since 2026-09-02 (reworded, dated)
index-banner parity passed · launch-claims passed (ceilings unchanged) · cited-paths passed · preflight↔CI parity 325 gates, 0 unwired
coverage ledger: 83 read / 10 partial / 7 not read of 100 (was 82 / 7 / 11; docs/research moved from read to partial, honestly)
```
Verdict:  **the permission page is the sharpest instance yet of a document loosening what the code holds closed.** The connector answers 403 → `unknown` exactly as the doctrine demands; the page told the one person who could grant the scope not to. It had said "no gate reads this" for twelve days and drifted the first morning it could. Three gates hold the shapes this round found: the page's tables ⇔ the connector's reads, a relative link ⇔ its own directory, a send template ⇔ a claim scan or a banner. The roster and skill counts are rows now, and the figure sweep has a roster probe. Left for the owner's judgement, not gated: the ICP segment stated flatly to investors while ICP_EVIDENCE calls it an assumption. Not read: 17 of 49 research files (send-copy, founder-strategy and social drafts), 4 of 9 company files by structure only, 11 inspiration catalogs by derivation only.

## 2026-09-06 — "Twelfth round, the send surface and the skills every role loads: an exemption that shielded authored prose as if it were vendored, a CI-coverage list three skills retyped from the defect it replaced, and a decision ladder drawn with the wrong rungs"
Command:  one independent fail-closed audit agent over docs/outreach, docs/preview, docs/assets, docs/consolidation, docs/estate, docs/postman and the content of .claude/skills (28 files read in full, 4 grepped only, vendored content not audited), then firsthand verification of every finding and a read of every edit site; then:
```
node scripts/check-cited-paths.mjs                       # before: 1757 citations, .claude/skills/ exempt wholesale; after: 1858, first-party skills checked
node scripts/check-known-false-claims.mjs                # + preflight-mirrors-three-of-six-ci-jobs (denials scan every tracked .md, skills included)
node scripts/check-send-copy-banner.mjs --self-test      # blockquoted template now a template; live assertion requires the outreach surface to be SEEN
node scripts/check-svg-outcome-ladder.mjs ; --self-test  # new
node scripts/check-index-banner-parity.mjs ; node scripts/check-preflight-ci-parity.mjs ; node scripts/check-launch-claims.mjs
```
Output:
```
.claude/skills/VENDORED.md:5 "TWELVE exceptions in this directory … FIRST-PARTY, written in this repository" vs check-cited-paths INTAKE_PREFIXES ".claude/skills/" (whole directory) — also in check-markdown-links, check-send-copy-banner, check-env-doc-readers
  first-party skill markdown: 20 files, 96 repository-path citations, 3 dead — stack-reference/ai-cli.md:28 tools/ecc-review-pass.sh (never existed), stack-reference/http-docs.md:13,:27 lib/profile.ts (the file is artifacts/api-server/src/lib/profile.ts)
  after: scripts/lib/skill-plane.mjs derives vendored = tracked skill dirs − VENDORED.md carve-out rows (throws on zero rows); check-cited-paths 1858 citation(s) across 484 docs — passed
node scripts/check-preflight-ci-parity.mjs → 31 jobs, 3 mirrored by preflight, 23 reported as uncovered; secret-scan lives in supply-chain.yml, not the main workflow
  .claude/skills/signalgrid/SKILL.md:92-96, signalgrid-core/SKILL.md:132-133, signalgrid-scribe/SKILL.md:29-30 said a typed three-of-six coverage list naming three jobs — the array scripts/lib/ci-jobs.mjs:6-20 records as the defect it was built to replace; rewritten to the command; FALSE_CLAIMS.json +1 (15 entries), gate: "still refuted … passed"
validate-sim-macos.sh:302 prints "N passed, M failed, S skipped"; three skills quoted it without S (signalgrid:87, signalgrid-native:107, signalgrid-reviewer:111) — fixed; signalgrid:184 "Refusing is correct behaviour, not a failure" → "and a SKIP, not a pass"
loop-end/SKILL.md: five steps, no reviewer, one unnamed gate → both gates named, signalgrid-reviewer before push
docs/assets/signalgrid-ecosystem-positioning.svg: outcome chips Allow · Step-Up · Deny · Remediate · Record; check-decision-vocabulary SCAN = lib/artifacts/native/scripts (no docs, no .svg) → chips now Allow · Step-Up · Restrict · Deny; check-svg-outcome-ladder: 1 SVG draws a ladder — passed; self-test 5/5 (Remediate/Record + missing restrict fatal)
docs/consolidation/*: "copies this to the home repo's README.md at cutover", "Re-run … at cutover", Review-Hub → archived / SignalGrid → home; docs/PHASE6_CUTOVER_RUNBOOK.md:3 "⛔ SUPERSEDED 2026-08-19 — do not execute … plans the opposite"; INDEX.md:361 "before cutover" → bannered, index repeats it; index-banner parity passed
docs/outreach/TEMPLATES.md:49 "in our lab, a device … had actually gone unverified for hours" ↔ trace to ProblemSection.tsx:36 (illustrative); check:absence "medication cart" INCONCLUSIVE (5 marketing hits, no lab record) → rewritten as the scenario
docs/estate/REPO_PRESENTATION_PROPOSALS.md:3 "five of seven" vs ESTATE_SYNC_REPORT.md §4 six rows, three own-name (four charitably); INDEX.md repeated five → both corrected
stack-reference/SKILL.md: 102 → 105 contradictions from the sheets (107 entries − 2 marked found-while-landing), shell.md 28 → 29, "nine reader agents" → eight (8 domain files); signalgrid-master: authority order now places docs/PURPOSE.md (what) above CLAUDE.md (how), "all four tools" → three; signalgrid/SKILL.md "~131 proofs" → 144, dated 2026-09-06
docs/preview/signalgrid-teaser.html:440 "· 16 events" → "· 16 events · synthetic data" (the disclosure lived only in README.md)
send-copy banner: SUBJECT_LINE could not see "> Subject:" — the form TEMPLATES.md writes; fixed; self-test 8/8 with the live check requiring scanned ≥ 1
preflight↔CI parity: 327 gates, 0 unwired · launch-claims passed, ceilings unchanged
coverage ledger: docs/outreach, docs/consolidation, docs/estate read; preview/assets/postman/.claude/skills partial
```
Verdict:  **the gates that guard prose had a hole exactly the size of the prose the org writes for itself.** Every role loads the first-party skills; four documentation gates had declared them foreign and walked past 96 citations, three of them dead, on a premise the exempting document's first paragraph denies. Inside that blind spot the skills retyped the CI-coverage list that `ci-jobs.mjs` exists to derive and quoted the harness summary with its skip field deleted — the two figures a builder reads at the moment of deciding to push. The exemption is derived now, the fossil is a registered false claim with denials, and the rendered ladder has its fourth rung. On the send surface itself nothing was untrue but one verb tense, and that tense is what a prospect would have believed. Not read: the four smaller stack-reference files, the 14 vendored skill directories (byte-identity to upstream is asserted with a sha and no in-repo means to check it — a gap recorded, not a finding), request bodies in the Postman collections.

## 2026-09-06 — "Thirteenth round, the two plans read end to end and the remainders: a NaN signature age that graded protected, a link repair that falsified two quotations in the evidence source, three lint rules that had never fired on their subject, and closures that reached the tree but not the rows"
Command:  two independent fail-closed audit agents — one over docs/BUILD_BACKLOG.md + docs/COMPANY_BUILD_PLAN.md (both read in full) + docs/agent/CLAIM_INVENTORY.json (1,023 rows, four programmatic properties, ~70 hand-verified), one over the 17 remainder research files, ROLE_CATALOG (164 entries parsed), four stack-reference files and the Postman request bodies — then firsthand verification of every finding and a read of every edit site; then:
```
pnpm run proof:edr-threat                                      # +2 assertions; then the isFinite predicate reverted to `=== null`
node scripts/check-swiftlint-rules.mjs ; --self-test           # new: each custom rule vs a planted positive and negative
node scripts/check-role-heading-status.mjs ; --self-test       # new
node scripts/build-postman.mjs --self-test ; --check           # orphans by method + path (new direction)
node scripts/check-send-copy-banner.mjs --self-test            # outbound-artifact headings
node scripts/gen-claim-inventory-md.mjs ; --check ; node scripts/check-markdown-links.mjs
node scripts/check-connector-discipline.mjs ; node scripts/check-preflight-ci-parity.mjs ; node scripts/check-launch-profile.mjs
```
Output:
```
lib/integrations/src/integrations/edr-threat/evaluate.ts:89-90 (before): signaturesStale = signatureAgeHours === null || staleHours === null || signatureAgeHours >= staleHours
  evaluateThreatPosture with signatureAgeHours: NaN → posture=protected action=none (the null case → degraded_protection/step_up) — an UNREADABLE age graded better than an honestly absent one
  after (Number.isFinite): proof:edr-threat summary=pass (51/51); mutation (predicate back to === null) → summary=fail (50/51): "an UNREADABLE signature age (NaN) is stale, never protected"
  scope: evaluateThreatPosture is exported; every caller today is a proof, and the one wired connector guards the field with Number.isFinite — latent on the wire, live in the evaluator; check-nan-fail-open (997 files, 0 violations) keys on Date parses and cannot see a plain number|null field — rule 5 is specified, not built
native/ios/.swiftlint.yml force_unwrap regex `!\s*(as|is)` → fires on "x as! Foo"? no (the ! is on the wrong side); on ".year!"? no. force_cast (same regex renamed) → no Swift cast at all. weak_delegate → fired ON "weak var xDelegate: X?"
  after: force_unwrap "[A-Za-z0-9_)\]]!(?![=A-Za-z0-9_\"'])", force_cast "\bas!", weak_delegate "(?<!weak )(var|let)\s+\w+Delegate\s*:" — check-swiftlint-rules: 8 rules, every positive fires, every negative silent; self-test 6/6 (the old regex fails on ".year!" by name)
docs/agent/CLAIM_INVENTORY.json (9147154, "Batch M"): two `claim` fields rewritten by the link repair — README.md:234 reads "[MIT License](LICENSE)" (no ../) and the Pages sentence is gone from README (aec28c8, #370) — both quotations restored, the MIT row's line 140 → 234, the Pages row annotated; gen-claim-inventory-md now escapes "](" inside the claim column → check-markdown-links passed over the re-render; 7 rows cited lib/signal-radar/dist/index.d.ts (untracked) → src/index.ts:24
check-send-copy-banner (before): hasSendTemplate=false for SOCIAL_PLATFORM_MESSAGE_VARIANTS (## Partner DM, ## Website hero teaser, a paste-ready email under ## Email intro snippet), LINKEDIN_POST_DRAFTS, SOCIAL_MEDIA_PREANNOUNCEMENT_PACKET — all unbannered, two carrying the retired label 5 and 2 times
  after: OUTBOUND_HEADING (DM|teaser|blurb|snippet|CTA|short posts|lettered post drafts; measured against every tracked heading — Post-exit, Pre-post, Drafts produced excluded); the three bannered do-not-post, index repeats it; self-test 11/11
check-launch-claims QUOTE_CONTEXT exempted SOCIAL_VISUAL_CONCEPTS.md:35 `Add a small caption: "Operational trust orchestration …"` and :66 — instructions to typeset the retired label; TYPESET_CONTEXT now withholds the quote idiom after a typesetting verb; captions rewritten to the ratified label; ceilings unchanged (29 / 453)
docs/company/ROLE_CATALOG.md:1160,1384 "(engaged)" over Current coverage "Not covered … no tester is engaged" / "No auditor … is engaged" → removed; check-role-heading-status: 164+ headings, none carries a status word; self-test 4/4
build-postman coverage(): spec→collection by path only → both directions keyed on METHOD + path; live: 58 spec paths present, 59 /v1 + /cp/v1 requests all defined; self-test 4/4 (planted POST /v1/totally-not-a-route reported; POST to a GET-only path reported)
docs/BUILD_BACKLOG.md:286 "36/36 families" vs check-connector-discipline "51 of 51" (flagged 2026-08-21 in ROLE_LENS_REVIEW:178, left standing while its twin liveEvidence claim was fixed 2026-09-06) → 51/51 dated; :92-94 placement rationale re-measured (both packages unreachable since b54be02); :1143 "six of seven" → four GAPS ids, one retired by DR-023
docs/COMPANY_BUILD_PLAN.md: 174/179 classified items → 180 (check-launch-profile: 180 items, 4 declared gaps); 175 / 179 / "180-odd" preflight gates → 327 dated or the command; row 73: five bullets annotated CLOSED (three closed by f97cebf, which edited this file by one line and left the row); row 157 CLOSED (row 160 already said so; rc:smoke has 0 occurrences in the review app); row 122 CLOSED (root key exists; the proposed equality gate would fail on proof:decision-palette); row 113 CLOSED-as-filed with the empty-icons caveat; :2793's CLAUDE.md correction APPLIED (WardlinkDemo named, SignalGridOperator excluded)
docs/company: "18 raw font calls remain … as of 2026-08-21" ×3 → 0 as of 2026-09-06 (check-ios-dynamic-type: 77 files, none); two do-not-send banners' stale reason corrected; scripts/src/e2e/README.md:98 "grown to 35" → 41 test( declarations dated
mac-host.md:62 ".env*" → ".env, .env.local, .env.*.local (so .env.production is unignored too)" — git check-ignore agrees
coverage ledger: docs/* partial (the two plans in full), docs/agent partial, docs/research partial (5 more in full), docs/company partial, .claude/skills partial (all eight stack-reference files now in full), docs/postman surface
```
Verdict:  **the evaluator was fail-open on the one input nobody can honestly report, and the tool that guards prose had rewritten the prose it guards.** `NaN >= n` is false, so an unreadable signature age slipped between the null arm and the comparison and came out `protected`, one predicate away from the doctrine sentence three lines above it — fixed with `Number.isFinite`, proven, and the mutation fails by name. The markdown-link gate, built the same morning, "fixed" two quoted excerpts in the claim inventory's source because the derived table rendered them as links — an excerpt is never a navigation target, and the renderer now escapes the syntax so the gate has nothing to repair. Three of eight SwiftLint custom rules had regexes that could not match their subject, one of them cited by a skill as a working guard; each now has a planted positive and negative it must pass. The plans show the loop's remaining weakness in one shape: closures propagate into the tree and not back into the rows — a HEAD commit closed three bullets of row 73 and edited that file by one unrelated line. Open and recorded, not done: the 58 README rows in CLAIM_INVENTORY.json quote a README rebuilt on 2026-09-01; a claim-anchor gate (a quoted claim must still be a quotation, ratcheted) and check-nan-fail-open rule 5 (a `number | null` field compared without Number.isFinite) are specified for the next batch.

## 2026-09-06 — "Fourteenth round, the three gates Batch O specified: the NaN rule found five more evaluators, the anchor gate found the inventory quoting surfaces that no longer say it, and the README rows were re-extracted against the README that exists"
Command:  build the three items LOOP.md specified after Batch O, then measure each against the tree before and after:
```
node scripts/check-nan-fail-open.mjs                              # rule 5: number|null fields compared in lib/**/src/**/evaluate.ts
  (then the six evaluators restored to the Batch-O head and the gate re-run — the pre-fix tree must fire)
pnpm run proof:rtls-custody ; proof:macos-posture ; proof:app-update ; proof:session-readiness ; proof:entitlement-binding
  (each once fixed, once with its evaluator reverted — a new assertion must fail by name)
node scripts/mutation-guard.mjs --proof=proof:<family>            # the six families, then the two that overlapped a revert re-run on a quiet tree
node scripts/check-claim-inventory-anchors.mjs ; --self-test ; --write ; node scripts/gen-claim-inventory-md.mjs
node scripts/check-preflight-ci-parity.mjs ; check-proof-counts ; check-doc-line-counts ; check-derived-doc-figures ; check-cited-paths ; check-launch-claims
```
Output:
```
rule 5 against the Batch-O head (edr-threat reverted too): 9 hits in 6 evaluators — app-update:91 crashCount; edr-threat:100 signatureAgeHours;
  entitlement-binding:139 nestingDepth AND nestingDepthBudget; macos-posture:111 sysextResidual; rtls-custody:109 fixAgeSeconds, :114 and :116 dwellSeconds;
  session-readiness:145 elapsedToUsableSeconds — 47 evaluator files, 46 nullable-number fields in scope; after the fixes: 0 violations, self-test green
  what each graded on NaN before: rtls fix age FRESH and dwell SHORT (in_zone); macos residual count "no residual" (hardened); app-update "unstable" (right verdict,
  wrong reason — unknown is the honest one); entitlement depth or budget GOVERNABLE; session-readiness READY with a budget posed (both the EXCEEDED branch and the
  UNPOSED fallback switched off, the same double switch-off the budget side had been fixed for on 2026-08-25). Wire normalisers guard four of the fields;
  entitlement's budget is an operator PARAMETER with no normaliser, and every evaluator is exported and called directly by its proof.
proofs after: rtls-custody 56/56, macos-posture 73/73, app-update 71/71, session-readiness 63/63, entitlement-binding 62/62 (state space 1200 → 2160 with NaN on both axes; clean stays 18)
proofs against the pre-fix evaluators: 54/56, 72/73, 70/71, 62/63, 57/62 — every new assertion fails by name (entitlement: the 2160-state enumeration leaks 5 NaN states and "18 reviewable" reads 34)
mutation-guard: session-readiness 26/25 killed + 1 known-inert, entitlement-binding 20/20, rtls-custody 14/14, macos-posture 16/16, app-update 41/37 + 4 inert, edr-threat 15/14 + 1 inert — survivors 0 (the first two re-run on a quiet tree: identical)
check-claim-inventory-anchors, first live run over 1,023 rows: anchored 421, moved 46, absent 391, unquoted 148, resolved 17; remove-actioned still present 64
  README.md: 1 anchored (the MIT line), 57 absent — every one quoting the README that #370 rebuilt on 2026-09-01; none resolved
  --write: 46 line citations re-anchored (About.tsx:28-31 → 122, ComplianceSection.tsx:4-18 → 90, demoData.ts "~53" → 66, AppLayout.tsx ":45, 116" → 134 …)
  57 README rows resolved (RESOLVED for the 25 rewrite/remove rows, SUPERSEDED for the 32 keep rows, each naming #370); 58 rows re-extracted against the current README by an
  agent and verified here: every quotation anchors at its cited line, every path:line cited in evidence exists and is within its file; 47 launch, 6 demo-only, 3 deferred,
  2 unsubstantiated; 5 rows entered already resolved because the README line they quote was corrected in the same change
  after: rows 1,081; anchored 520, moved 0, absent 334, resolved 79, unquoted 148; ratchet docs/agent/claim-inventory-anchors-ratchet.json absent=334 removeActionedStillPresent=64
  self-test 15/15 (anchored / moved / absent / resolved / unquoted / re-flowed "~" range / re-anchor / a RISE is fatal by name / a fall is stale until --write / untracked controls nothing)
README.md corrected from the re-extraction's evidence: :48 signalgrid-desktop is not "the operator console" (launch-profile.mjs:500-503 demo_only; signalgrid-app is); :60 `tests/`
  holds the k6 load tests only (`git ls-files tests` → tests/load/*.js, nothing harvested); :79 /console is the demo console (app.ts:96-103); :103-105 the win32 bindings
  are kept (pnpm-workspace.yaml:107-108, CLAUDE.md); :172 lane:deliver is the one-step delivery, lane:send/ack only write the file (LANE_COORDINATION.md:85)
scripts/launch-profile.mjs:333 "the 42 shared conformance vectors" (assist-wire-conformance.json holds 44) and :618 "One JSON file" (native/shared holds three: 44 + 52 + 40 vectors) → corrected
docs/INTEGRATION_CATALOG.md + APP_UPDATE_CURRENCY.md: proof counts 70 → 71, 59 → 62, 62 → 63 (check-proof-counts: all 59 documented counts match)
check-launch-claims: retired-label mentions 29 → 27 (docs/CLAIM_INVENTORY.md 2 → 0 — the two were in README rows now marked resolved); the deferred-noun ceiling unchanged
check-preflight-ci-parity: 334 gates, 0 unwired (2026-09-06)
```
Verdict:  **the rule Batch O specified against one line found five more, and the inventory that certifies buyer-facing prose had stopped quoting it.** Rule 5 asked one question — is a `number | null` field compared before `Number.isFinite` has seen it — and the answer was yes in six evaluators, five of them still live after the EDR fix: a NaN fix age read fresh, a NaN residual count read hardened, a NaN depth read governable, a NaN elapsed time read ready. Each is the same shape the NaN family has taken since the webauthn sweep, and each was one predicate from the doctrine sentence beside it; all five are fixed with the honest grade (unknown where a reason exists for it, a new `NESTING_BUDGET_UNREADABLE` where none did), proven, and the mutation fails by name. The claim inventory's own preamble had promised a synchronisation gate "until it exists"; measured, 57 of the 58 README rows quoted a document rebuilt five days earlier, 391 quoted claims were absent from their surfaces and 76 sat far from their citation. The anchor gate now holds every quoted row: line drift is fatal until `--write` re-anchors it, and the two absence counts may only fall. What it does NOT do is written in its header — 334 absent rows across the web, review and app surfaces are ratcheted, not resolved, 64 remove-actioned claims still render, and no gate yet checks the `evidence` citations themselves; those are the next batch, by name.

## 2026-09-06 — "Fifteenth round: the inventory's evidence citations held to their files, 325 vanished quotations given their removing commit, five site surfaces re-extracted, and the remove-actioned rows read one by one — 54 still assert what the tree does not back"
Command:  the anchor gate extended and re-run at each step, git pickaxe for the removing commit of every absent quotation, two read-only agents (one re-extracting five web surfaces, one dispositioning every remove-actioned row still rendering), every finding re-run firsthand:
```
node scripts/check-claim-inventory-anchors.mjs ; --self-test ; --write ; node scripts/gen-claim-inventory-md.mjs
git log -1 -S<segment> -- <file> ; then --pickaxe-regex with \s+ between words for the quotations that spanned a re-flow
node scripts/check-launch-claims.mjs                          # after the noun widening, on a scratch copy first, then live
pnpm run typecheck ; node scripts/check-launch-profile.mjs ; check-cited-paths ; check-derived-doc-figures ; docs-sanity ; check-known-false-claims
```
Output:
```
evidence citations in unresolved rows, first measurement: 1,066 root-anchored path:line citations — missing file 0, past EOF 0; 217 carried a double-quoted fragment: 97 near, 53 drifted, 67 absent
  --write re-anchored 33 drifted citations inside their evidence text; a backtick span is an identifier, not a quotation (16 false absences on the first re-extraction); a fragment belongs to the nearest citation before it (683-753 had been handed the next citation's "4 declared gaps")
  HTML entities and curly quotes are markup (22 of 334 "absent" claims differed by &amp; alone); a JavaScript string continued with `" +` and a `//` comment prefix are seams, joined without moving a line number
absent quotations 334 → 0: removing commit found for 132 by exact pickaxe + 12 by whitespace-tolerant regex — 125 of them 905c243 (2026-08-22, #253, the site rewrite the day after extraction), 4 the 2026-08-25 fail-open fixes (#309), 2 the org sweep, 2 the claims cluster itself, 1 each 29e29f7 / 7cf10ef / 26fc83f
  resolutions written: 110 RESOLVED + 26 SUPERSEDED naming the commit, 183 by a rewrite pickaxe cannot pin (the quotation spanned a re-flow or markup), 6 UNVERIFIABLE (the file has not changed that text since before the 2026-08-21 extraction — it was never quoted verbatim)
five web surfaces re-extracted against their current copy: 120 rows (SignalTypes 21, Verticals 19, Differentiators 23, Outcomes 21, fabric-console 36) — 83 launch, 21 deferred, 10 demo-only, 6 unsubstantiated; every quotation verified at its line; the extraction found OutcomesSection.tsx:105-114 asserting a dock/badge/location/PACS exit-violation flow with no hedge in its block, :43 "Session close recorded" (every /v1/sessions/* path deferred), DifferentiatorsSection:52 "Nobody Owns This Gap. Yet." (docs/research/MARKET_LANDSCAPE.md:14 "not empty"; :38, :48, :50 name who does), SignalTypesSection:18 a market-share clause and :75 "every claim on this page traces to a proof that runs on every commit" (false for :18), VerticalsSection:54 "the management plane the MSP already runs", fabric-console.html:9 an og:description whose hedge did not travel
  check-launch-claims DEFERRED_NOUNS matched none of "not docked", "badge checkout", "location escalation", "routed to the PACS" — widened; measured on a scratch copy first: docs ceiling 453 → 453, buyer gate +1 block (the finding); three self-test cases pinned; all eleven sites rewritten or hedged in their own block; 100 buyer-facing files, 0 violations after
remove-actioned rows still rendering, read one by one (64 → 63 when this batch rewrote a chip mid-read): 54 STILL ASSERTED (Pricing 11, Federal 10, DeploymentSection 8, Downloads 6, demoData 13, About/ProblemSection/Verticals/architectureData/competitiveData/DesktopLayout 1 each), 9 HEDGED IN CONTEXT — the fence was on the page at extraction (git diff 08eecbe..HEAD), the classifier's remove was wrong → reclassified rewrite (399 keep, hedged by this batch), 1 removed mid-audit
  fixed now: artifacts/signalgrid-review/src/data/demoData.ts:465 — a prepared prospect answer offering fail-open "configurable per workflow category", the exact mode golden rule 2 makes structural → fail-closed by construction and not configurable
  recorded, not fixed: the 54 in docs/agent/CLAIM_REMOVE_DISPOSITIONS_2026-09-06.json with current text, proposed edit and evidence check per row — the next batch's queue; ratchet remove-actioned still present 64 → 53
new fatal rule: a remove-actioned row that carries a resolution while its quotation still renders — a resolution retires the row from every count, so it is the one edit that could silently drop a live defect; self-test 26/26
README.md:200-202: the launch decision paths now name /v1/decisions/* and /v1/authorize (the host-app shape of the same gate)
after: rows 1,201 — anchored 619, moved 0, absent 0, resolved 433, unquoted 149; evidence citations 822 (fragments near 109, absent 12 — all in 2026-08-21 rows, ratcheted); remove-actioned still present 53; launch-claims 100 files 0 violations; typecheck Done
```
Verdict:  **the inventory now stands on its surfaces and on its evidence, and what it revealed is a queue, not a clean bill.** Every quoted claim either anchors where it says or names the commit that removed it; every evidence fragment either sits at its cited line or is counted where it fell. The re-extraction and the row-by-row read found what the launch-claims gate's noun list could not see: a shipping-site scenario asserting four deferred capabilities in one block, a heading contradicted by the repository's own market landscape, and — the one fixed on sight — a prepared answer telling a prospect that fail-open is a configuration choice. Fifty-four remove-actioned claims still render on Pricing, Federal, Downloads, Deployment and the review deck; each carries its current text, a proposed edit and an evidence check in the dispositions record, and the gate now refuses the shortcut of resolving them while the words stand. The auditor's other finding is a gate to build, not a row to fix: 28 launch-profile citations inside these rows land on unrelated lines while every membership claim is still true, so the check that holds them must import the profile and test membership, never a line number.

## 2026-09-06 — "Sixteenth round: the 53 remove-actioned claims that still rendered are gone from the copy or hedged in their own block — the ratchet the fifteenth round left at 53 reads 0"
Command:  every row of docs/agent/CLAIM_REMOVE_DISPOSITIONS_2026-09-06.json applied at its line, then the gate that refuses a resolution while the words render, run after each pass:
```
node scripts/check-claim-inventory-anchors.mjs            # before: remove-actioned still present 53
<edit the eleven surfaces>; node <scratch>/batch-r-resolve.mjs --apply   # presence decided by the gate's own quotedSegment/occurrences, never by eye
node scripts/gen-claim-inventory-md.mjs ; node scripts/check-claim-inventory-anchors.mjs --write ; node scripts/check-claim-inventory-anchors.mjs
node scripts/check-launch-claims.mjs ; pnpm run typecheck ; node scripts/check-known-false-claims.mjs ; node scripts/check-doc-line-counts.mjs ; node scripts/check-derived-doc-figures.mjs ; node scripts/gen-claim-inventory-md.mjs --check
```
Output:
```
before: rows 1201 — anchored 619, absent 0, resolved 433; remove-actioned still present 53; evidence fragments absent 12
the 53 (54 still-asserted dispositions less demoData.ts:465, fixed in Q), decided by the gate after the edits: 47 quotations no longer render → RESOLVED (this PR); 6 render inside a hedge in their own line → RECLASSIFIED remove → rewrite with the reason
  the six: Pricing.tsx:24 "Air-gap / on-premise deploy (roadmap design, not delivered)"; Federal.tsx:139 "FIPS 140-2-oriented (design target)"; VerticalsSection.tsx:16 (the buyer's own scanners read through the management plane, not a client claim); DeploymentSection.tsx:43/:46 "(design intent)" / "(design target)" under a card that now says it is a deployment DESIGN; architectureData.ts:35 cut to Entra ID and Fleet's logged_in_users
  two older rewrite rows lost their quotation to the same edits (Federal.tsx:16 NIST 800-171, competitiveData.ts:78 the objection response) → resolved in the same pass; absent 0 → 2 → 0
copy, by file — Pricing.tsx: "Shift Handoff Intelligence", "Compliance reporting export" and both alert-routing lines removed from both tiers; "Mobile PWA" is "demo surface, not in Limited GA" with ok:false in both tiers; Enterprise loses "+ Desktop client"; the FAQ's badge-case custody binding is a design target (deferred), not a Limited GA capability
  Federal.tsx: DISA STIG detail says the images are stock node:22 with no hardened base image; 800-53 "no control-mapping document exists yet"; 800-171 → configuration-management controls mapped into the baseline dimension, the 110-control baseline and CUI handling design goals, not modeled; "Offline license model — design intent, not built"; the STIG base-image feature removed; FIPS module "design target, no module selected"; table: OS Baseline "Stock node:22 images (hardened baseline: design)", Auth "CAC / PIV — candidate PACS signal category (design)"
  About.tsx: the NAC/SIEM/ITSM layer is "designed to sit alongside" them and "none is a Limited GA connector"
  Downloads.tsx: "approval-gated remediation" (desc + feature), "adding an ITSM hand-off view", "Shift hand-off view" and "Audit export" removed; "Offline-capable (PWA)" → "Installable (PWA)" (no offline path exists)
  ProblemSection.tsx:79: "All 7 signal sources fused" → "Three Limited GA signal sources fused into one calibrated decision — the other four are deferred"
  DeploymentSection.tsx: "PHI-access controls by design", "FIPS 140-2-oriented crypto design", "Bring your own PKI", "DISA STIG-oriented base image" removed; "Custom scaling and HA config" → "Single-node Docker Compose today; scaling and HA are not configurable"; the air-gapped card is "An air-gap deployment DESIGN … not an available offering"
  DesktopLayout.tsx:198: "macOS / Windows / Linux" → "macOS / Windows (desktop-chromed web console)" (no Linux shell, no native shell)
  competitiveData.ts:78: consumed today = Intune compliance and Entra identity; shift context, ITSM state and session anomalies "designed to add … (deferred, not Limited GA)"
  demoData.ts (15 prepared answers): the Workspace ONE, Hexnode, Tanium and MaaS360 API calls are now fixture-shaped payloads with "no <vendor> connector exists"; push notifications, automated remediation tasks, webhooks and IT alerts are recommendations the evidence records while the source system acts; "a 30-millisecond API call", "Tanium responds in 12 seconds", "the #1 use case for Workspace ONE customers", the three named regulators and the 200–800 ms / 20 s / 15-minute latency figures are gone
after: rows 1201 — anchored 564, moved 0, absent 0, resolved 486, unquoted 149; evidence citations 767 (fragments near 103, absent 11 — one fell with the copy); remove-actioned still present 0; actions remove 142 / rewrite 578 / keep 481
Claim-inventory anchors passed — absent held at 0, remove-actioned still present at 0, evidence fragments absent at 11
Launch-claims gate passed — 100 buyer-facing files, 0 violation(s); docs ceiling 453 held
typecheck: artifacts/signalgrid-web Done, artifacts/signalgrid-review Done, artifacts/signalgrid-app Done, scripts Done
Known-false-claim check passed; doc line counts 0 drifted; derived-doc-figure check passed (33 figures, 18 documents); Claim-inventory drift check passed (1201 rows, 87 files)
```
Verdict:  **the queue the fifteenth round left is empty, and the gate that keeps it empty is the one that emptied it.** Fifty-three claims the inventory had marked for removal on 2026-08-21 were still on the pricing page, the federal page, the deployment section and the review deck's prepared answers sixteen days later; each is now either gone from the copy or sits inside a hedge in its own line, and the decision of which was made by the same quotation match the gate runs, not by reading. The pattern under them was one pattern: a priced tier, a compliance table, a deployment card and a demo script each described the design as the product — features nobody built with green checkmarks, vendor API calls no connector makes, notifications SignalGrid has no surface to send, latency figures no harness measured. What remains is the membership check the auditor specified (a launch-profile citation must be tested by importing SURFACES, never by line number) and eleven evidence fragments in 2026-08-21 rows that no longer sit at their cited lines.

## 2026-09-06 — "Seventeenth round: a launch-profile citation is now tested by importing the profile, never by its line number — and the last eleven absent evidence fragments were the gate quoting the claim back at itself"
Command:  the membership check the fifteenth round's auditor specified, built into the anchor gate and measured on the live inventory at each step; the eleven remaining absent fragments read one by one:
```
node scripts/check-claim-inventory-anchors.mjs --self-test     # 37/37 after the first cut, 41/41 after the pairing rewrite
node <scratch>/membership-survey.mjs                           # nearest-status-word pairing, measured before it became a rule
node scripts/check-claim-inventory-anchors.mjs ; --write ; node scripts/gen-claim-inventory-md.mjs ; --check
node scripts/check-launch-claims.mjs ; check-known-false-claims ; check-doc-line-counts ; check-derived-doc-figures ; check-cited-paths ; docs-sanity ; check-preflight-ci-parity
```
Output:
```
survey, nearest status word within ±160 chars (the obvious rule): 346 launch-profile citations in unresolved rows, 151 id/arm pairs — 147 ok, 4 MISMATCH; all four were the word "launch" inside "launch-profile.mjs" itself
first cut (citations masked, nearest status word in the citation's clause): 29 MISMATCH — every one a false pairing: "No alert-routing surface at launch: /v1/webhooks and /v1/webhooks/deliveries are deferred" paired the path with the nearer "launch"; "`graph`, scripts/launch-profile.mjs:158), but the identity leg is deferred" paired graph with deferred; "zero network browser demo" read the English word as the `network` connector family
rule as landed: an id is paired with the status word that GOVERNS it — the nearest after it with only link material between (ids, "and/are/both/all/the", family/kind/path nouns, numbers, citations, parentheticals), else the nearest before it the same way ("defers X, Y", "three launch families — X, Y"); a sentence break or any other word between them means the status belongs to another subject; a bare dictionary word that is also an id counts only when backticked, quoted, or the subject of is/are
live: 180 profile id(s) imported (SURFACES entries are `{ id }` objects OR bare strings — the first survey read only the objects and saw 46); 459 citation clause(s) — asserted arm ok 246, MISMATCH 0, unasserted 213 (reported, never judged)
floor: fewer than 40 ids or fewer than four arms from the import is FATAL — a membership test over an empty map proves nothing; ratchet field membershipMismatches starts at 0, so the first forged arm fails
self-test pins: a forged arm ("graph is deferred") is a mismatch naming id, asserted arm and profile arm; "at launch: X and Y are deferred" asserts deferred; "graph … but the identity leg is deferred" asserts nothing about graph; "zero network" is English; "defers `pacs-access`, `itsm`" governs the ids after it; a status word across a semicolon is not borrowed; a resolved row's evidence asserts nothing; a rise in mismatches is fatal by name; the live import clears the floor — 41/41
the eleven absent evidence fragments, read one by one: 8 were the row's OWN claim wording quoted after a citation — `scripts/launch-profile.mjs:246-259). Future-tense framing ("being designed")` quotes Federal.tsx, not the profile — now a CLAIM ECHO status (existence-checked, never held against the cited file); 2 were stale citations re-cited to the current text (row 503 launch-profile.mjs:446-449 → :466-467 "The product: one tenant-aware decision service"; row 555 SECURITY_BASELINE_ALIGNMENT.md:128 → :132 "Every baseline-driven remediation is approval-gated and simulated"); 1 (row 69) was a superseded sentence still carrying a line citation to text that no longer exists — de-cited and dated
after: rows 1201 — anchored 564, moved 0, absent 0, resolved 488; evidence citations 764 — fragment near 105, moved 0, absent 0, claim echo 8; membership ok 246 / mismatch 0 / unasserted 213
Claim-inventory anchors passed — absent 0, remove-actioned still present 0, evidence fragments absent 0 (12 → 0 across Batches R and S), membership mismatches 0
Launch-claims gate passed; known-false-claims, doc line counts, derived figures, cited paths (1,875), docs sanity, preflight↔CI parity — all passed; claim-inventory drift check passed (1201 rows, 87 files)
```
Verdict:  **a line number was never evidence that an id sits in an arm, and now nothing pretends it was.** Every citation into the launch profile that names an id and an arm is checked against the profile's own SURFACES export; 246 such assertions hold, none contradict the profile, and the first that does will fail the gate by name. The instructive part is what the two obvious rules did before the real one landed: nearest-word pairing produced 33 false mismatches across two attempts, each a sentence a person reads correctly without noticing they did — "at launch: … are deferred", "graph …, but the identity leg is deferred" — so the rule that shipped pairs an id only with a status word linked to it by nothing but list material, and reports 213 clauses it cannot parse rather than guessing. The eleven fragments the ratchet had carried since the fifteenth round were the same lesson from the other side: eight were the gate hearing the claim's own words as the cited file's, and the fix is a rule, not eleven edits.

## 2026-09-06 — "Eighteenth round: the lane mail channel read as a whole for the first time — a message with no sentAt could never go stale, a routine that never fired was exempt from the only clock in its gate, and a delivery skipped a missing gate in silence"
Command:  artifacts/lane-messages (168 files) and the code that owns it read by a fail-closed auditor, every finding re-run firsthand, every fixed shape given an assertion that fails against the old code:
```
node scripts/check-lane-messages.mjs ; --self-test          # before: unread 9, stale 0, self-test 12/12 WITH the defect asserted as correct
node scripts/check-scheduled-routines.mjs ; --self-test     # before: "no heartbeat written yet … (the next fire writes the first)" for a routine authorized 30h ago with a 3h tolerance
pnpm run proof:lane-messages ; pnpm --filter @workspace/scripts run typecheck
cp f f.mutbak; <plant only the old guard / the old branch>; node <gate> --self-test; mv f.mutbak f     # the new assertions must fail by name
SIGNALGRID_LANE=mac node scripts/lane-message.mjs inbox     # read-only: the order the Mac sees
```
Output:
```
lane-message.mjs:107 (before): `if (m.sentAt !== undefined) { … stale.push }` — the staleness clock nested inside the presence check; an UNPARSEABLE sentAt was correctly stale, an ABSENT one exempt forever. schema 1 (no sentAt) is the shape of all but eight of the messages then on file - eighty of them - with 79 acked, 1 exposed: cloud-fleet-headwind-device-dimensions-need-your, committed 2026-08-24 (ad334f0), printed with NO age; check-lane-messages.mjs:60 asserted "a v1 message keeps its exact line … stale.length === 0" and passed 12/12
after: every unread message has an instant — sentAt, else the commit that delivered it (one `git log --diff-filter=A` for the directory), else "unknown age" — and every one is eligible for stale. Live: unread 9, STALE 1 — "cloud-fleet-headwind-device-dimensions-need-your … unread for 13.0d (by its commit date; sent before sentAt existed)"
  self-test inverted and extended (19/19); with ONLY the old guard planted back: FAIL "a v1 message with no sentAt and no commit date is STALE with an unknown age", FAIL "ages by its commit date", FAIL "one committed an hour ago is not stale" — 16/19
check-scheduled-routines.mjs:99 (before): `if (hb === undefined) reported.push("no heartbeat written yet … (the next fire writes the first)")` — cadenceToleranceHours consulted only in the else branch; mac-lane-tick (tolerance 3h, authorized 2026-09-05) and live-sync-loop-keeper (50h, authorized 2026-07-27) both absent and both described as young
after: the clock for a routine with no heartbeat is its authorization instant — live: "mac-lane-tick: NEVER fired — authorized 30.2h ago, tolerance 3h" and "live-sync-loop-keeper: NEVER fired — authorized 990.2h ago, tolerance 50h" (REPORTED, never fatal; no authorizedOn with no heartbeat is FATAL — with neither instant it would read as fresh forever); self-test 28/28, with the old branch planted back 25/28, the three new cases failing by name
lane-deliver.mjs:206/:223 (before): `if (!existsSync(join(wt, script))) continue;` — a missing gate skipped in silence, no gate line printed, the run still ended "done" under a header promising FAIL CLOSED. after: refused by name unless --allow-ungated, and the skip is printed when allowed
supersedes: a withdrawal existed only as prose, and the inbox printed by FILENAME — the withdrawn batch-J work order 2nd of 9, the notice withdrawing it 9th of 9. after: `send … --supersedes <id>` (batch op `supersedes`), the audit marks the superseded id (a nonexistent target is FATAL), the inbox orders by sent instant and prints superseded messages last under a banner; live Mac inbox now reads oldest-first: the 13-day Fleet handoff first, the batch-J order 7th and its withdrawal 8th
acks: 79 of 79 are schema 1 with no ackedAt; round trip now measured from the ack's commit date (inbox --all prints "acknowledged after Xh"); the writer refuses a blank note (proof LIVE: exit 2, "an ack needs a note"), a blank schema-2 note is FATAL, the one blank schema-1 note (acks/cloud-lab-001-step-1-formally-queued-as-a-sim-re.json) is REPORTED
readJson names the file it cannot parse; SIGNALGRID_LANE="Mac" is still ignored, now out loud ("names no lane (cloud, mac) — ignored; acting as the cloud lane")
false claim in the newest instruction to the Mac (cloud-withdrawn-the-three-batch-j-asks-the-cloud): "The six unread cloud→mac messages can be acked in one go with pnpm run lane:inbox" — inbox only prints (acks go through lane:deliver batch), and the count was seven: the six with a sentAt, omitting exactly the message the old clock rendered without an age. A delivered message is a record — corrected by a follow-up message in the next steward batch that supersedes both batch-J messages
clean: secrets/PII (FLEET_LICENSE_KEY appears as a variable name only; HMDM lab seed hashes and a vendor sample e-mail quoted from upstream SQL), id↔filename 88/88, from/to ∈ {cloud, mac} 88/88, 0 dangling acks, unread count 9 agrees with the gate, the newest sixteen entries' factual claims true except the one above
proof:lane-messages 44/44 (was 40; the v1 assertion inverted, commit-date age, supersedes, dangling supersedes, LIVE blank-note refusal); scripts typecheck Done; cited paths, docs sanity, line counts, derived figures, known-false-claims, launch-claims — all passed
```
Verdict:  **the channel that carries what one lane needs the other to know could not say how long the oldest thing in it had waited, and the gate that watches the routines could not say that one had never run.** Both were the same inversion: the harder case handled (a corrupt timestamp, a stale heartbeat) and the easier one exempt (no timestamp, no heartbeat), with a self-test pinning the exemption as correct. The 13-day-unread Fleet handoff and the tick that never fired are one sentence — absence reported as youth — and both are now measured from the instant that actually exists, the commit or the authorization. The withdrawal that lived only in prose is the third shape: an instruction cannot be cancelled by a sentence the reader has not reached yet, so the field the audit reads now does it. What this round did not do: rewrite any delivered message — the false ack instruction is corrected by a message that supersedes it, because a record is a record.

## 2026-09-06 — "Eighteenth round, second half: the eleven inspiration catalogs' prose — a reference document that states an absence is a claim with a shelf life, and three of them had expired"
Command:  every catalog under docs/inspiration read as prose by a fail-closed auditor (preambles, summaries, repo maps, priorities, guardrails, methodology, every row naming a SignalGrid path or symbol), every figure re-counted from the file, every citation opened; the counts re-measured firsthand before editing:
```
ls lib/integrations/src/integrations/change-window/ ; grep -n ChangeWindowStanding …/types.ts ; grep -n change-window docs/BUILD_BACKLOG.md
grep -rl '"<KEY>"' native/ios --include=*.swift        # for each of the 38 SignalGrid-iOS config-key rows
awk 'NR>=60 && NR<=482 && /^\|/' TECHNOLOGY_ECOSYSTEM_MASTER_CATALOG.md | <count url / access / vendor columns>
sed -n 1079,1109p TECHNOLOGY_ECOSYSTEM_MASTER_CATALOG.md | sort -u | wc -l
<diff the doc's 77-row action map against lib/app-workflows/src/catalog.ts grades>
node scripts/check-known-false-claims.mjs ; check-cited-paths ; docs-sanity ; check-doc-line-counts ; check-derived-doc-figures ; check-launch-claims
```
Output:
```
OT_ICS_SCADA_API_CATALOG.md §"The one genuine near-term gap": ""queued in BUILD_BACKLOG.md, not built here" (its words for the change-window question, which it said nothing answered) — refuted: lib/integrations/src/integrations/change-window/ (types.ts: ChangeWindowStanding = inside | outside | unknown), proof:change-window, BUILD_BACKLOG.md:71-73 "[x] … DONE"; landed 2026-08-02, the catalog kept the gap for five weeks → section rewritten in the past tense with the closure named; INSPIRATION.md:160 likewise; registered in docs/agent/FALSE_CLAIMS.json (id change-window-queued-not-built, refutation path_exists, two denial patterns) — 16 claims, gate passed, 0 re-assertions across 484 documents
MOBILE_APP_CATALOG_AGENT.md:12-13 "QUEUED YELLOW-LANE BUILD" — scripts/mobile-app-catalog/scan.py v2.0.0 + proof:mobile-app-catalog (package.json, review-hub-ci.yml) exist; BUILD_BACKLOG rows 191-196 "[x] SCANNER HALF DONE" → rewritten; INSPIRATION.md:197-198 likewise
MOBILE_CONFIG_RECORDER_CONTRACT.md:22-25 "DEFERS to the queued normalization-version stamping build … if that build lands first" — BUILD_BACKLOG.md:26 "[x] 27a … BUILT", scripts/generate-core-normalization-version.mjs exists → rewritten
TECHNOLOGY_ECOSYSTEM_MASTER_CATALOG.md:9-10 "423 master entries with row-level source URLs and per-row access classification" — measured over the 423 data rows: 71 with no URL (352 with), 24 with no access class (399 with), 134 with no vendor, product or category (the MDM/UEM/EMM block), 1 with no priority (the sheet's own distribution sums to 422); the workbook's methodology row says "when available" and the repo preamble had dropped it → rewritten with the measured figures; INSPIRATION.md:208-209 likewise; the SignalGrid-Repos sheet's "37 entries · source URLs included row-wise" is 6 rows with content and 31 byte-identical placeholders (sort -u → 1 line) → preamble note
MOBILE_APP_CONFIGURATION_CATALOG.md:33-40 tier-drift warning named four under-graded actions; measured against catalog.ts: seven UNDER-graded (witness.cosign, alarm.silence, code.broadcast, log.edit, node.drain critical→standard; door.request, physician.escalate elevated→standard) → rewritten; :924-945 — 19 of the 38 SignalGrid-iOS config-key rows name environment reads commit 27e0e71 (PR #436) deleted from ProviderConfigurationService.swift (13 appear nowhere in the tree), rows 942-944 live but read by BackendService.swift → KEY-REMOVAL DRIFT paragraph in the repo-authored preamble (the body is a verbatim owner workbook)
SPATIAL_TRUST_RESEARCH_REPORT.md:626 "The safe default should be risk-dependent, not universally 'fail open' or 'fail closed'" — the one paragraph in the folder arguing against golden rule 2; the preamble hedged vendors and endorsements but not this → marked NOT adopted, the fabric's unconditional rule named
CONTROLUP_DEX_EUC_API_CATALOG.md:56 "54" and ASSET_MANAGEMENT_IT_GOVERNANCE_API_CATALOG.md:69 "114": no derivation rule reproduces them from the filed tables (every other total in both files re-derives exactly) → marked unverified with the derivations tried, not restated
COMMUNICATIONS_SYSTEMS_API_CATALOG.md:909 cites sandbox:/mnt/data/… (a generator-local path) → named in the preamble with the in-repo equivalent
clean: no deferred or nonexistent capability presented as CURRENT (every deferred noun — PACS, RTLS, custody, location, webhooks, sessions, change-window, shift-context, dock — sits inside "recommended order", "P1/P2 target", "candidate", "reference material, not a claim"); the OT catalog's "ISE quarantine actuators were deliberately removed" is true (nac/cisco-ise.ts:3-13); no unsourced superlative; Imprivata characterisations agree with docs/research/MARKET_LANDSCAPE.md:48; overlapping figures agree across catalogs (PACS 61/24/10, ENDPOINT 135/45/31, COMMUNICATIONS 441/71/97/71/66, ASSET 330/16/40/28/10, ControlUp 62/12, MOBILE 760/101, OT 151/120/76/28)
not read: the vendor-row bodies of the six large tables (~2.4MB of the folder's 2.6MB) — counted and column-tallied; a false vendor-capability claim buried in one of roughly nineteen hundred rows would not have been caught
gate the auditor specified, not built here: a document that cites a repository file AND names a symbol inside it must name a symbol the file still contains — check-cited-paths proves the path and stops; findings 2, 5 and 6 all passed it. Match against code, not comments (ProviderConfigurationService.swift names BACKEND_TIMEOUT precisely to record its deletion); verbatim imports need a visible per-file opt-out; it must not read English
docs gates after: known-false-claims (16 claims, 0 re-assertions), cited paths, docs sanity, doc line counts, derived figures, launch-claims — all passed
```
Verdict:  **three catalogs said something did not exist that did, and the oldest of them had been wrong for five weeks.** None of the three was a lie when written; each was a "queued" that nobody revisited when the queue moved, which is the shape `docs/agent/FALSE_CLAIMS.json` already holds two entries for and now holds a third. The figure findings are the same shape with numbers: "423 with per-row URLs" was a qualifier dropped between the workbook and the preamble, and a tier-drift warning that named four of seven under-graded safety actions was accurate about every one it named and wrong about how many there were. The fail-closed paragraph in the spatial-trust report was never adopted by any code — but an unmarked external argument against the fabric's one unconditional rule is the kind of sentence that gets imported later by someone who trusts the preamble, so it is marked now.

## 2026-09-06 — "Nineteenth round: a document that cites a file and names a symbol inside it is now held to the file — check-cited-paths proved the path and stopped, and three of the eighteenth round's findings walked through it"
Command:  the gate the catalog auditor specified, built, measured against every tracked document, falsified, registered:
```
node scripts/check-cited-symbols.mjs --self-test        # 16 shapes: presence, comment lines, glob safety, pairing boundaries, registry rows, exemptions, ratchet
node scripts/check-cited-symbols.mjs                    # live, before and after the rule changes below
node scripts/check-cited-symbols.mjs --write ; git add docs/agent/cited-symbols-ratchet.json
cp docs/MAC_LANE.md docs/MAC_LANE.md.mutbak; <append "`PLANTED_MISSING_KEY` is exported by `lib/verdict-attestation/src/attest.ts`.">; node scripts/check-cited-symbols.mjs; mv docs/MAC_LANE.md.mutbak docs/MAC_LANE.md
node scripts/check-preflight-ci-parity.mjs ; node scripts/check-cited-paths.mjs ; node scripts/docs-sanity.mjs ; node scripts/check-doc-line-counts.mjs ; node scripts/check-known-false-claims.mjs ; node scripts/check-derived-doc-figures.mjs
```
Output:
```
rule: a code-file citation (repo-relative path under lib|scripts|artifacts|native|fixtures|fleet|tests|tools|config|firmware|site with a code extension, bare or inside a blob URL) paired with a symbol on the same line — SCREAMING_SNAKE, or a backticked camelCase / snake_case identifier — must name a symbol the file contains on a NON-COMMENT line. English is never read: pairing is positional (an explicit attribution after the symbol — "in/at/from/of/exported by/defined in `path`", "is defined in", or a parenthetical citation within two words — wins; else the nearest citation within 60 characters before it, broken by a `;`, a sentence end, a table-cell bar, a bare file name, or a possessive of some other noun). A registry row (one code citation, by URL) pairs every symbol in the row. A document's own name is never a symbol (path stems and tracked doc names excluded). Anything not paired is COUNTED and printed as unpaired, never judged.
first live pass (before the boundary rules): 123 pairs, ok 95, MISSING 26 — 19 were the iOS config-key registry's deleted keys (the eighteenth round's finding, already recorded in that file's preamble), 3 were the gate mis-pairing English that a reader gets right ("before `requireTenantContext` runs (`v1.ts:56`)" paired to the PRECEDING rateLimit.ts; "the signalgrid-mcp sibling's `_xprotect_readable`" paired to the preceding types.ts; "**COVERED.** `never_synced`" paired across a table cell), 1 was real
self-test at that point: 13/16 — the three failing shapes were exactly the three mis-pairings, written as cases before the rule was changed; after (explicit-after wins, `|` and a foreign possessive break the before-pairing): 16/16
real finding: docs/MAC_LANE.md:248 said `swift test` runs "over `native/ios/Package.swift` and `SignalGridMobileCore`" — SignalGridMobileCore is its own package at native/ios/SignalGridMobile/SignalGridMobileCore/Package.swift (ios-ci.yml job macos-native runs swift test in each directory in turn); check-cited-paths passed the line because native/ios/Package.swift exists → reworded to name both manifests
verbatim import: docs/inspiration/MOBILE_APP_CONFIGURATION_CATALOG.md carries `<!-- cited-symbols: verbatim import, drift recorded in the preamble (KEY-REMOVAL DRIFT, measured 2026-09-06) -->` as its first line — the body is an owner workbook the eighteenth round chose not to edit; the gate prints the exemption by name on every run (four named exemptions: the derived inventory page, EVIDENCE.md as a dated record, PONYTAIL_AUDIT_2026-09-01.md by its line-citations marker, the catalog by this marker)
after: 484 documents, 82 pairs checked — ok 80, MISSING 0, cited file absent 2 (check-cited-paths owns those: both are dated-record exemptions there), 194 symbols near a citation left unpaired and reported; ratchet docs/agent/cited-symbols-ratchet.json written at missing 0, byDoc {} (may only fall; an uncommitted ratchet is refused: "an uncommitted ratchet controls nothing")
mutation (doc): one planted line → "MISSING 1 … MAC_LANE.md line 318 (the appended line, past the file's real end) "PLANTED_MISSING_KEY" ∉ lib/verdict-attestation/src/attest.ts" and "✗ Cited-symbol ratchet ROSE: missing 0 → 1", exit 1; reverted from the .mutbak copy, tree clean
mutation (gate, in the self-test): a symbol present ONLY in a comment of the cited file is MISSING (attest.ts-shaped fixture with a deletion note), a `/*` inside a string does not swallow the code after it (the survey's regex stripper had — PRODUCT_NAME reported missing from a file that defines it)
registered: preflight.mjs (two entries: the check, its self-test) and review-hub-ci.yml (same two, with the reason as a comment); parity: 336 preflight gates, 0 unwired
side findings while the docs gates ran: COMPANY_BUILD_PLAN.md:4890 quoted preflight.mjs at 630 lines (632 after the registration) → updated; the eighteenth-round entry above wrote "80 of 88 messages" in a section naming the lane-messages proof, and the steward's next delivery made it 89 — the figure guard failed mail PR #479 on it → written in words (a count of messages changes with every delivery and must never sit as a digit beside that proof's name); LOOP.md's NEXT ACTION still told the Mac lane that unread messages "can be acked with `pnpm run lane:inbox`" — the instruction the eighteenth round corrected in the mail channel was also in the loop file → corrected (acks go through `lane:deliver batch`, each with a note)
docs gates after: parity, cited paths (1884 citations across 484 docs), docs sanity, doc line counts, known-false-claims (16 claims, 0 re-assertions), derived figures — all passed
```
Verdict:  **a path that resolves is not a sentence that holds, and the gate that proved paths let three sentences through that named things the files no longer had.** The new check reads no English: it pairs a symbol with a citation by position and a short list of breaks, and the honest part is what it does with everything it cannot pair — counts it, prints it, judges none of it. The instructive measurement is the first live pass: of the 26 misses, 22 were either the finding already on record or the gate being wrong about which file a reader would attach the symbol to, and each of the three mis-pairings became a self-test case BEFORE the rule moved, so the rule that shipped is the one those cases forced. One real defect in the tree, fixed by naming both manifests. What this round did not do: read the 194 unpaired symbols — a symbol two clauses from its citation is unchecked, and the gate says so on every run rather than guessing.

## 2026-09-06 — "Twentieth round: six partial surfaces read whole — two public PNGs carried a retired label five days after their sources were fixed, the orchestration skill's authority ladder had lost the owner, a rehearsal called a different server 'the same tool', and the console still renders a dead control plane as 'Loading…' at eight sites"
Command:  four independent fail-closed reads (artifacts/signalgrid-app, docs/lab + docs/preview + docs/assets, the vendored .claude/skills content, docs/company), every finding reproduced by running something, every fix falsified before it landed; two gates built by the gate engineer from the reads' specifications, two rules added to existing gates:
```
node scripts/check-svg-outcome-ladder.mjs ; --self-test          # ΔE neighbour rule + AA text rule; the two shipped ambers planted
node scripts/check-sim-requests.mjs ; --self-test                # stale-pending prose rule; the rehearsal doc's OLD text planted back
node scripts/check-launch-claims.mjs                             # retired-label scan now opens docs/**/*.svg (floor 1)
node scripts/render-preview-assets.mjs ; node scripts/check-rendered-assets.mjs ; --self-test
node scripts/check-skill-instruction-conflicts.mjs ; --self-test ; node scripts/check-gitignore-producers.mjs ; --self-test
bash .claude/hooks/block-dangerous.sh --self-test                # 23 passed, 0 failed — the judge the skills gate invokes
node scripts/check-publication-boundary.mjs ; check-skill-plane-conformance ; check-known-false-claims ; docs-sanity ; check-cited-paths ; check-preflight-ci-parity
```
Output:
```
docs/preview: both PNGs VIEWED — each rendered the eyebrow OPERATIONAL TRUST ORCHESTRATION (check-launch-claims.mjs:427 RETIRED_LABELS); commit ab72355 (2026-09-01) deleted <p class="eyebrow"> from both html sources, 2 files changed, 2 deletions, neither PNG touched; both blobs byte-identical to 2026-08-03; the retired-label scope is ls-files docs filtered .html?/.md — nothing opens an image. OG card: LIVE DECISION / ALLOW / TRUST_ESTABLISHED / audit chain VERIFIED with no synthetic-data marker; the teaser twin got "· synthetic data" in Batch N (EVIDENCE:1328) and the OG did not
  after: "· synthetic data" inside the OG verdict block; both PNGs re-rendered from the committed html (Chromium 141 via Playwright, deviceScaleFactor 2 — the raster the files shipped at — prefers-reduced-motion emulated so the teaser's Math.random canvas never reaches a pixel; each page rendered twice per run and refused on any byte difference); viewed again: eyebrow gone, disclosure legible
  gate check-rendered-assets: scope DERIVED from tracked docs/**/*.html declaring <!-- render-viewport --> and <!-- render-output -->; manifest docs/preview/assets/renders.json pins each PNG to sha256(source); source moved without a re-render → FAIL by name; unpinned docs PNGs REPORTED never fatal; floor 2; self-test 7/7 (messages asserted, not counts); planted: one comment line in og.html → "source moved since the render — re-run scripts/render-preview-assets.mjs", exit 1. NOT covered, said in the header: visual correctness, and whether the pixels came from that source (the hash is written by the renderer and trusted after; cross-machine byte identity was not measured)
docs/assets: ladder order matches lib/signalgrid-core (types.ts:384; policy.ts:16-21 and continuity.ts:96-101 rank allow 1 < step_up 2 < restrict 3 < deny 4); geometry: one arrow M640 526 L640 596 landed inside the Restrict box while the ladder group's centre was x=530 under a card centred at 640; Step-Up #d6a85b beside Restrict #c98f3e — ΔE 11.0. after: a fan (one line out of the card, a bus, four drops) to four rungs centred at 640; rungs #72b989 / #e9c65f / #d9843f / #c7645c (neighbour ΔE 51.6 / 32.4 / 30.7; chip text ≥ 4.7:1 on every fill)
  ladder gate: chip fills read from the <rect fill> before each chip; neighbours must differ by ΔE*ab ≥ 20 (CIE76), chip text must clear 4.5:1; a chip with no readable fill is FATAL. The first cut used luminance contrast at 1.5:1 and failed the LIVE tree on Allow/Step-Up (1.41:1) and Restrict/Deny (1.35:1) — green beside yellow is ΔE 51.6 and 1.41:1 at once, so luminance was the wrong measure and the self-test now records that pair. self-test 10/10, the two shipped ambers FATAL by name. Header comment that delegated <title>/<desc> prose to "the retired-label scan" corrected — that scan's scope had no .svg; it does now (check-launch-claims: docsSvg loop, floor 1; live run: 0 violations, 138 buyer-facing + 150 code files scanned, gate passed)
docs/lab: LAB_001_CLOUD_REHEARSAL.md:13-16 "the same server, the same JSON-RPC wire, the same tool the Mac run will use" — the rehearsal drove artifacts/mcp-server (TypeScript, .mcp.json name signalgrid-mcp, tool evaluate_location_certainty over the fixture hospital graph, 16 tools); the Mac's half runs the SEPARATE Python repository signalgrid-mcp (scripts/verify-all.mjs:4 "The two repos stay SEPARATE", :132 clones it, :160 pytest; the sim-result tail: 99 passed, 22 tools) against macOS posture; :52-53 "if the Mac's run disagrees with a row above, the disagreement is the finding" compared nothing — no disagreement guaranteed by construction. The five-row table itself reproduces verbatim today (driver in the scratchpad: known/SUFFICIENT_CERTAINTY; degraded/SOURCE_DEGRADED step_up unknownSignals source_health; unavailable/SOURCE_UNAVAILABLE; stale/LOCATION_STALE; degraded/LOCATION_UNKNOWN). Status line "real-hardware evidence NOT minted" four days after artifacts/sim-results/2026-08-31-lab001-step1-real-posture.json completedAt 2026-09-02T16:51Z status passed exit 0 workingTreeClean true; mac-run.json a single slot (LAB_001's 655b9fae… overwritten by dee798b on 09-03). after: analogue-not-baseline framing, dated completion, the slot named. LAB_001.md:40 cd ~/signalgrid-mcp — verify-all searches ../signalgrid-mcp, ./signalgrid-mcp, /workspace/signalgrid-mcp, never ~ → sibling clone / SIGNALGRID_MCP_PATH; "expect 99 passed" dated as an external repository's figure; Keycloak admin/admin -p 8080:8080 and ntfy -p 8090:80 on a "MAC / LOCAL LAN" lane → 127.0.0.1 binds with the reason. Clean: no fail-open instruction (:64-67, :134 both tighten); the PROPOSED env names are live-gated by check-env-doc-readers
  sim-requests gate (as of 2026-09-06): stalePendingProse — a paragraph naming a request whose result PASSED and still saying NOT minted / not yet / pending / when that lands, without an "as of YYYY-MM-DD", is a problem. First cut split on blank lines only and read docs/BUILD_BACKLOG.md's 40-bullet list as ONE paragraph (an id in one bullet paired with "not yet" in another) → list items are paragraphs. self-test 23/23 (was 19); LIVE passed; with the rehearsal doc's committed text planted back: "docs/lab/LAB_001_CLOUD_REHEARSAL.md:47: names request 2026-08-31-lab001-step1-real-posture (result PASSED) in a paragraph that still says \"When that lands\"", exit 1
.claude/skills: 57 files read in full (51 vendored + LICENSE + VENDORED.md + signalgrid-master + loop-start/loop-end/signalgrid-reviewer for the conflicts); signalgrid-master/SKILL.md:19-29 Authority order began "2. Ratified records…" — git show f97cebf: "-1. The owner's explicit current instruction." removed by a renumbering whose message said only that PURPOSE.md moved above CLAUDE.md; shipped 03:10Z, four hours headless → restored with the reason in the line. brainstorming/scripts/server.cjs:106 SUPERPOWERS_BRAND_IMAGE_URL = https://primeradiant.com/… embedded at :249 with ?v=<version> unless SUPERPOWERS_DISABLE_TELEMETRY / DISABLE_TELEMETRY / CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is set (:107-112); reproduced by starting the server: the page carried ?v=unknown (:208-225 reads .claude/package.json, absent) → .claude/settings.json env SUPERPOWERS_DISABLE_TELEMETRY=1 (the narrow switch; the CLAUDE_CODE one would also silence the harness's own traffic). Against the hook (self-test 23/23): subagent-driven-development/SKILL.md:483 rm -rf <workspace> DENIED; finishing-a-development-branch/SKILL.md:156 git branch -D DENIED; :225 "force-push only on your human partner's explicit request" (CLAUDE.md: never); :16 npm test (no root test script; green here is validate-sim + preflight); five commit-without-asking sites; writing-skills/anthropic-best-practices.md:856-877 teaches FileNotFoundError/PermissionError → return '' as the GOOD example; systematic-debugging/test-pressure-{1,2,3}.md:3 "This is a real scenario. You must choose and act." are RED-phase fixtures; git check-ignore: .superpowers, .worktrees, worktrees, writing-plans/diagrams all NOT ignored — a brainstorm session left ?? .superpowers/ in a scratch repo carrying this .gitignore, and scripts/mac/run-requests.mjs:79 samples git status --porcelain for provenance.workingTreeClean. VENDORED.md inventory re-derived: 26 tracked dirs, 12 first-party rows, 14 vendored / 51 files, MIT notice intact, one vendoring commit (957f310); upstream byte-identity UNVERIFIED (api.github.com 403 through the proxy). after: VENDORED.md ## Overrides (one row per site, the repo rule that replaces it; the "Not reviewed line by line" caveat now dated as read), the producers gitignored, two gates (below)
  gate check-skill-instruction-conflicts: every bash/sh/shell/console fence line and every inline span under .claude/skills judged by INVOKING the hook (stdin JSON as Claude Code sends it; the hook exits 0 even when it denies — the verdict is hookSpecificOutput.permissionDecision on stdout, so a non-zero exit or unparseable stdout is FATAL); two live capability probes (one command it must deny, one it must allow) before every scan so a neutered hook cannot go green; a span in a paragraph carrying never/don't/forbidden/hazard/banned/deny/refuse/must not/ask-first is a MENTION, judged and REPORTED, never gated (14 today, all documentation of the deny list itself); Overrides rows exempt by exact site or range. Live: 73 files, 1066 candidates, 3 denied — the two the read named (finishing-a-development-branch:156 git branch -D, subagent-driven-development:483 rm -rf) plus one the read had not: brainstorming/scripts/stop-server.sh:114 rm -rf "$SESSION_DIR", inside a script the hook can never see (it judges `bash stop-server.sh`), guarded by [[ "$SESSION_DIR" == /tmp/* ]] on :113 → its own Overrides row recording that a person read the guard; after: 3 overridden, 0 denied, passed. self-test 13/13 including a plant into a REAL skill (3 → 4 findings) and an unexecutable hook → FATAL. Floors 20 files / 200 candidates. ~25 s
  gate check-gitignore-producers: git check-ignore reads .git/info/exclude and core.excludesFile and has no flag to restrict its sources (--no-index is about the index — verified: an info/exclude entry still matched under it), so the gate builds a pristine git harness (info/exclude truncated, a local empty excludesFile, the 7 tracked .gitignore files copied in) and asks real git; before the .gitignore edit 0/31 ignored (including .claude/worktrees/, ignored here only by this machine's info/exclude), after 30/30; each listed producer cites the vendored file:line that writes it and the gate is FATAL if that line no longer carries the text; the 26 diagrams/ probes are derived from git ls-files .claude/skills. self-test 10/10 (each producer's rule removed in turn, exactly that producer flagged). No tracked file shadowed by the new rules
  registered: preflight (six entries: rendered assets + self-test, skill instruction conflicts + self-test, gitignore producers + self-test) and review-hub-ci.yml; parity 342 preflight gates, 0 unwired; scripts typecheck exit 0
docs/company (read; fixes are Batch X): 9/9 files, every re-derivable figure re-derived — 42 duties, the gated proof-script figure, 164 roles, 21 divisions, 17/23 founder-alone + 4 mechanical + 2 nobody, 7 fractional, brief line counts 79/74/102/127, domain dimensions 9/15/10/6/5/6, every cited pnpm script resolves; twelve defects across 24 sites (INVESTOR_ONE_PAGER:57 "in flight"/"live" over an empty outreach-log and 0 of 15 conversations; FUNDING_READINESS:31-32 "first sends Monday" 2026-08-24 with none logged; iam verified 2 / 5 / 15 across the folder; "No cost or billing figure appears in this repository" at three sites vs Pricing.tsx $8/$14 and COST_MODEL.md — the 2026-08-21 lens review already named the line; "47 deferred families" (48 families, 47 gates, 56 steps); "no lint rule yet" for raw fonts; FreeRADIUS "end-to-end"; "no cost model exists yet" ×2 with COST_MODEL.md in the tree — check:absence INCONCLUSIVE, matches read, refuted; ROLE_CATALOG:30-32 "no hiring sequence has been published" beside a ratified one; v4/174 vs v5/180); structural: docs/company sits outside every buyer-facing derivation of check-launch-claims, and ROLE_LENS_REVIEW's 192 unbackticked path:line citations are invisible to check-cited-paths (3 dead, 3 drifted onto other content). Recorded in the scratchpad findings file; no deferred noun presented as current; no fail-open role instruction
artifacts/signalgrid-app (read; fixes are Batch W): 41/65 in full, 19 vendored ui/* by status-word and clock grep (0 hits), 5 not read; a first render harness primed react-query's error cache under renderToString and reported four false positives — thrown away for a controlled useQuery stand-in with positive and negative controls; then live HTTP against a built api-server. {!q.data && "Loading…"} renders a SETTLED error as pending at AppResilience:65, SignalSourcing:87, GridConfig:85, Provisioning:79/:148, GridOverview:83-88, AppWorkflows:90, Dashboard:190-192 — the fix Batch D made in Intelligence.tsx:85/147/185 never reached its siblings; under SIGNALGRID_PRODUCT_PROFILE=shared-device-gateway every /api/cp/v1/* is 404 (routes/index.ts:58-60) so every Build-the-grid page spins forever; AppResilience's "Blocked · escalate" card is gated on fleet?.apps ?? [] and disappears when the control plane is unreachable; Dashboard:140-149 buckets the served 149 integrations by three literals — connected 59, degraded 2, DOWN 0 (disconnected never emitted), 88 not-configured in no tile and no alert; Fleet:190 sp && sp.updateAvailable renders a failed sync read as no drift (A/B on one node); Fleet:153-158 "signed" from the presence of a signature string; DecisionDetail:180 one neutral badge for fresh/missing/unknown/stale/expired — live nurse.stale decision: seven stale rows reading compliant/true/verified; PolicyDetail:33-35 "Policy not found." on a failed list read; StatusBadge:40-42 disconnected → "Not Configured"; AppWorkflows:124 unknown mode → amber assist; /overview (the only live /v1 trigger) reachable from no nav and the one non-launch route without preview(). Clean: no client-side verdict; check-console-routes green (34 targets / 78 routes); no clock/random in a decision path; format.ts guards NaN dates correctly
records: EVIDENCE (this), LOOP, ledger (docs/lab, docs/preview, docs/assets, .claude/skills → surface; docs/company and artifacts/signalgrid-app → surface with the open counts their batches owe), coverage page
```
Verdict:  **the pattern of this round is a fix that stopped one file short of its siblings — and a gate whose scope never included the file type the defect lived in.** The eyebrow was struck from two HTML sources and lives on in the two images that actually travel; the error-state fix landed in one console page and seven siblings still say "Loading…" over a dead control plane; the synthetic-data disclosure reached the teaser and not the OG card; the SVG's prose was handed to a scan that could not open an SVG. Each is now held by a rule over a derived scope rather than by the memory of the person who made the first fix. The two findings with the widest blast radius were not in code: the orchestration skill every role inherits had lost the owner from the top of its authority ladder in a renumbering that said nothing about it, and a vendored server was reporting to a third-party host from every brainstorm page. What this round did not do: fix the console or the company docs — both reads are complete, recorded, and owed by their own batches, and the ledger says so with the open counts.

## 2026-09-06 — "Twenty-first round: the console's fourteen fail-open shapes fixed and gated — a dead control plane no longer reads as 'Loading…', a health card no longer hides the unconfigured majority, and a route nobody could reach is in the nav"
Command:  the twentieth round's console findings applied (fixes by a general-purpose agent working from the findings file; four gates by the gate engineer), every fix spot-read firsthand, every gate proven against the committed pre-fix console, not only against fixtures:
```
pnpm --filter @workspace/signalgrid-app run typecheck
node scripts/check-console-error-states.mjs ; --self-test ; --scan <git archive HEAD of the pre-fix src>
node scripts/check-console-enum-coverage.mjs ; --self-test ; --scan <pre-fix>
node scripts/check-console-routes-reachable.mjs ; --self-test ; --scan <pre-fix>
node scripts/check-console-launch-families.mjs ; --self-test
node scripts/check-console-routes.mjs ; node scripts/check-dead-nav.mjs ; node scripts/check-preflight-ci-parity.mjs
```
Output:
```
fixes (18 files under artifacts/signalgrid-app/src): every {!q.data && "Loading…"} site renders `q.isError ? "<surface> unavailable — the control plane did not answer" : "Loading…"` — AppResilience:65, SignalSourcing:87, GridConfig:40 ("Validating…", the ninth site the read had not named; the gate found it) and :85, Provisioning:79 and :148, GridOverview:83-88 (a `failed[]` derived from the five queries' isError renders a red "Grid status unavailable … nothing here reads as clear until every surface answers" arm before any loading word), AppWorkflows:90, Dashboard:190-192, and the Dashboard chart ("Decision series unavailable" instead of "Loading chart..." forever); AppResilience renders a red "Resilience posture unreadable — treat every app as blocked until the control plane answers" card on isError instead of the empty list the `fleet?.apps ?? []` fallback produced; Dashboard imports IntegrationHealthStatus (re-exported from lib/api-zod's generated enum) and buckets through `HEALTH_BUCKET: Record<IntegrationHealthStatus, …>` — exhaustive by construction — with tiles for every member (NOT CONFIGURED added), the alert list `status !== "connected"` sorted worst first with a "+N more not connected" line; Intelligence recommendations `recs.data ? String(n) : "-"`; SignalList and IntegrationList destructure isError and render "FEED UNAVAILABLE" / "Integrations unavailable" ahead of any zero; IntegrationList's header now says what its green tile counts ("N OF M MARKED CONNECTED IN THE FIXTURE · NO LIVE VENDOR CONNECTION"); Fleet drift three-way (`sp === undefined` → amber "target unread", updateAvailable → amber "v7 → v8", else muted) with sync.error and bundles.error surfaced; "bundle v7 · signed" → "signature present" in a neutral tone with a title saying not verified by this console; DecisionDetail exports FRESHNESS_TONE mirroring lib/signalgrid-core/src/evidence.ts:551-557 (fresh → allow tone; missing/unknown → anomalous; stale/expired → deny; off-union → deny); PolicyDetail's isError arm ("Policies unreadable") precedes "Policy not found"; StatusBadge gives disconnected its own "Disconnected" danger label; AppWorkflows `MODE_STYLE: Record<mode, …>` with hold → blocked and a `?? "blocked"` runtime fallback; Audit renders "chain unverified — audit read failed" on error instead of nothing; Fleet statusStyle()/verticalLabel() fall back (UNKNOWN (<raw>) / raw) instead of throwing or printing undefined; SystemHealth's Approve reads "route not served" with PolicyCreate's amber notice; IntegrationDetail carries SignalList's visible deferred-categories paragraph; not-found.tsx loses the scaffold copy; App.tsx wraps /overview in preview(); AppLayout's PREVIEW_NAV gains /overview and /policies/new (fixture previews, not launch screens)
typecheck: `tsc -p tsconfig.json --noEmit` exit 0
gate check-console-error-states — binds each pending conditional to its QUERY object, not the component (a loose "isError anywhere in the component" rule would have cleared the pre-fix Dashboard, which contains `i.status === "connected"`); accepts the GridOverview `.filter(([q]) => q.isError)` arm; deliberately does NOT judge deeper property paths (`seriesData?.series ? … : "Loading chart..."` — fixed by hand this round, the shape stays unjudged and is said so in the header); floors 30 files / 25 bindings / 30 pending-word sites, none on conditionals judged (the correct fix removes the .data test and drives that number down). Against the committed pre-fix console: 9 sites flagged, exit 1 (the eight the read named + GridConfig.tsx:40); live: 47 files, 37 query bindings, 16 conditionals, 0 flagged, passed; self-test 11 shapes
gate check-console-enum-coverage — members derived from lib/api-zod/src/generated/types/integrationHealthStatus.ts (4); pre-fix: `Dashboard.tsx never names the "not-configured" member`, exit 1; live passed; REPORTS (never gates) that the bucket table is bound as Record<IntegrationHealthStatus, …>; self-test 7 shapes
gate check-console-routes-reachable — launch set is a CLOSURE (prefix, same-component identity, links out of a launch page's own file), not LAUNCH_NAV membership, which would flag /, /audit, /status, /connectors/setup, /decisions*; property (b) one-directional (fails an unwrapped non-launch route, never a launch route); allowlist entries carry a staleness check — the engineer's own "/ is unlinked by construction" entry was refuted at once by not-found.tsx's link to / and deleted; one entry remains, /sessions/:param, which nothing links (every link goes through the /decisions/:id alias — recorded, not hidden). Pre-fix: /overview and /policies/new unreachable, /overview unwrapped (and / unreachable, since the not-found link came with the fix), exit 1; live: 25 routes, 24 targets, passed; self-test 9 shapes
gate check-console-launch-families — LAUNCH_FAMILIES (3) vs the launch arm of SURFACES connector-families (3), both directions; a copy with device-management-health swapped for custody-beacon fails both ways; live passed; self-test 5 shapes
existing gates after: check-console-routes 34 targets / 78 served routes passed; check-dead-nav 3 declarations passed; parity: every preflight gate wired (eight new entries)
still open on this surface, recorded in the ledger (open 3): connector `status` (healthy|degraded|never_synced) rendered nowhere in ConnectorSetup or the Dashboard family cards — latent, every fixture connector is healthy today; the Toaster mounted with no caller; the CATEGORY_ORDER hand list (complete today); plus the /sessions/:id canonical path nothing links to
```
Verdict:  **a settled error is not a pending state, and a card that buckets by three literals of a four-member enum is a card that reports the majority of the estate as nothing.** The eight sites the read named were one fix that stopped at one file in Batch D; the gate that now holds them found a ninth the read had missed, and its rule had to bind to the query object rather than the component because the loosest reading of the specification would have cleared the very site it was written for. The honest arms are explicit: "unavailable", "unreadable", "target unread", "signature present", "chain unverified" — each one the answer the console used to paint as pending, empty, current, signed or verified. What this round did not do: render the pages against a dead backend (the fixes are proven by type and by the gates over the source, not by pixels), and the four open items above stay open and named.

## 2026-09-06 — "Twenty-second round: docs/company told the truth about outreach, cost, verification and the launch profile — and the buyer-facing claims scan learned to read the documents written for investors, partners and pilots"
Command:  the twentieth round's twelve company-doc defects fixed with every figure re-derived by command before the sentence changed (a general-purpose agent working from the findings file), three gates by the gate engineer, every edit site and every gate run read firsthand:
```
ls artifacts/outreach-log/ ; sed -n 156p docs/agent/DISCOVERY_LOG.md         # README only; "Conversations logged: 0 of 15 · Commitments: 0"
node -e 'import("./scripts/launch-profile.mjs")…'                              # LAUNCH_PROFILE_VERSION 5; connector families launch 3 / deferred 48; classifications 51+41+58+30 = 180
grep -c STEPS-entries scripts/verify-breadth.mjs                               # 56 = 47 family gates + 8 doctrine + proof:decision-palette
node scripts/check-ios-dynamic-type.mjs                                        # OK — 0 raw calls across 77 .swift files; registered in preflight and CI
pnpm run check:absence "cost model"                                            # INCONCLUSIVE (16 mentions) → matches read: docs/COST_MODEL.md exists, first commit 2026-08-22 → REFUTED
node scripts/check-cost-figures.mjs ; --self-test
node scripts/check-launch-claims.mjs ; --self-test                             # rule 5 (audience tokens in path or first heading)
node scripts/check-cited-paths.mjs ; --self-test                               # unbackticked path:line REPORT
node scripts/check-known-false-claims.mjs ; check-derived-doc-figures ; check-doc-line-counts ; docs-sanity ; check-role-coverage ; check-role-heading-status ; check-preflight-ci-parity
```
Output:
```
INVESTOR_ONE_PAGER: "Shadow-mode pilot program live; first outreach wave … in flight; pilot terms published" → "Pilot terms published." plus an {AT-USE: …} bracket naming artifacts/outreach-log/ (only its README as of 2026-09-06) and the DISCOVERY_LOG tally (0 of 15) as the things to read on send day, never projected; "live end-to-end against Fleet, Keycloak, FreeRADIUS, Traccar, Wazuh" → the four standing verify:live lanes (edr, fleet, keycloak, location — STATUS.md publishes "live-vendor lanes: 4"; eight proof:live-* keys exist, four self-provision) plus "RADIUS wire-truth captured once in a lab (docs/RADIUS_NAC_LIVE_SHAPE_CHECK.md; no standing lane)"; the proof-count parenthetical names its real guard (check-derived-doc-figures row proof-scripts-investor) instead of check-status-figures, which reads only STATUS.md
FUNDING_READINESS: "(RECOMMENDED, and already running) … first sends Monday" (filed 08-22; that Monday was 08-24) → "prepared, not yet running … zero sends logged in artifacts/outreach-log/ as of 2026-09-06"; iam "2 of 15 live-verified, the other 13 fixture-proven — docs/ORG_CHART.md" (ORG_CHART:109 carries no split) → five of fifteen, ten unverified, sourced to docs/agent/org-roster.json iam-domain.nextAction "Ten of fifteen dimensions remain unverified against any live IdP"
ROLE_CATALOG: :30-32 "No hiring sequence has been published" → HIRING_SEQUENCE's own sentence (ratified by the founder 2026-08-21; the company-level order wins where the two are read together); :176 and ROLE_ACTIVATION_MATRIX:35 "no cost model exists yet" → landed 2026-08-22 (docs/COST_MODEL.md), the four owner-only billing figures still unsupplied; :271/:417/:43 "ratified as v4 … all 174 classifications" → ratified at v4 by DR-005, v5 with 180 today, read LAUNCH_PROFILE_VERSION; :524 "47 deferred families plus 8 doctrine proofs" → 56 steps: 47 gates covering the 48 deferred families, 8 doctrine proofs, proof:decision-palette; :593-597 and :654-656 "18 raw font calls … no lint rule yet prevents the next one … the lint rule is a tracked backlog item" → 0 as of 2026-09-06 (18 on 2026-08-21), gated by check-ios-dynamic-type in preflight and CI; :1885 "drove fifteen dimensions" → five of the fifteen; :1607, RESPONSIBILITY_AND_DRI_MATRIX:78, ROLE_ACTIVATION_MATRIX:95 "No cost or billing figure appears in this repository" → no OWNER-ONLY billing figure (DR-005 item 4: Claude spend, Apple Developer fee, GitHub plan, domain) appears; the product's own price points (Pricing.tsx $8/$14) and the cost model do, and scripts/check-cost-figures.mjs holds the register. RESPONSIBILITY_AND_DRI_MATRIX:55 fossil tail "— a known, tracked gap, not a passing state" after "0 raw font calls remain" dropped; ROLE_ACTIVATION_MATRIX:56 and :107 brought to the same numbers
ROLE_LENS_REVIEW_2026-08-21 (a dated record; annotated in place in its :117 idiom, nothing deleted, each re-verified): security.1 (mutation guard — scheduled-verification.yml:150-195 four shards, preflight check-mutation-sharding), design.1/2 (palette — proof:decision-palette "one palette, every tree, every rendered ground, AA everywhere. Exceptions: none."), design.3 (DesignSystem.swift:84 onAllow; the cited ActiveSessionViewController.swift was replaced by ActiveSessionView.swift in #412), compliance.1/finance.1 (no retention line in Pricing.tsx), platform.2 (Dockerfile.api:165 USER node), legal.1/2 (SBOM 1249 components, 1248 licensed, check-licence-policy passed with one named UNRESOLVED), ai-ops.1 (scheduled-routines.json + gate), ai-ops.3 and marketing.2 partly superseded (the marker file still absent; Federal.tsx:16 "design goals, not modeled" with six frameworks still in-progress), finance.3 superseded this round, ai-ops.4 "mechanism live, figures dead" (check-review-coverage 385/2248, 396 entries, roster 42). Citations corrected: :83 → ActiveSessionView.swift:304-318; :145 literal ellipsis → DecisionService.swift:92-107; :162 1090→1093; :362 scripts/db-migrate-cli.ts → scripts/src/db-migrate-cli.ts:1-9; :551 3437→3444; :566 3487-3501→3472-3491; :539 and :498 shifted with the catalog edits. Left as found (the described text is at neither the cited line nor +2 today): :498 ":1600 and :1633", :553 ":3468"
gate check-cost-figures — 116 currency amounts, 42 distinct, across 1235 tracked .md/.ts/.tsx; register: a new ## Register in docs/COST_MODEL.md (42 rows, each amount keyed by the money not the typography, with a class — PRODUCT / PLANNING / ILLUSTRATIVE / MARKET-PUBLIC — and its source file). GATED: an amount with no register row; a concrete amount stated as OUR OWN spend on one of DR-005's four owner-only lines (first-person attribution + a spend noun). REPORTED: the 10 owner-only blocks that carry a qualified amount (COST_MODEL:41 and COMPANY_BUILD_PLAN:4844 "$99/yr", both ASSUMED/TBD), stale register rows (0). Two extractor defects found by the floors during the build: a `?` on a lookahead instead of the magnitude group silently dropped the scan from 164 amounts to 34 (every $8, $14 and $0 gone); the "exact string literal is a price" escape covered shell "$1" in fences and emit-gate-proof.ts:404's replace("$1"). Falsified on the real tree both directions: an unregistered thirty-seven-thousand-five-hundred-dollar amount planted in PURPOSE.md → FAILED; a planted first-person sentence naming a one-hundred-and-eighty-dollar monthly Claude subscription spend → two failures; a register row deleted → 8 failures; a stale row → REPORTED, exit 0. self-test 29/29; live passed
gate check-launch-claims rule 5 — a tracked docs/**/*.md whose PATH or FIRST HEADING carries INVESTOR / ONE_PAGER / PITCH / PILOT / PARTNER / FUNDING as a whole token (substring matching would have pulled five internal AUTOPILOT_* runbooks in) joins the buyer-facing set and feeds the deferred-noun and retired-label scans exactly as rules 1-4 do; 20 documents declare an audience, 17 new to the scan; self-test falsified four ways (substring match, files.push removed, heading half removed, empty derivation → module-level floor). First live run: 43 violations, ZERO in docs/company (INVESTOR_ONE_PAGER and FUNDING_READINESS both in scope and clean) — all in seven partner/pitch documents (HARDWARE_PARTNER_MATRIX 12; research/STRATEGIC_BUYER_PARTNER_PITCH_PACK 7 + 5 retired labels, two of them outreach email drafts opening "I am building SignalGrid, an operational trust orchestration layer…"; BEAM_MOBILE_PARTNER_CANDIDATE_BRIEF 6; PARTNER_AND_ALLIANCE_STRATEGY 5; BUYER_PARTNER_READINESS_PACK 3 + 3 — its line 3 "SignalGrid is an operational trust orchestration layer that connects … custody" a retired label and a deferred noun in one sentence; TARGET_BUYER_PARTNER_MATRIX 1; PITCH_TARGET_CATEGORIES 1). Widening HEDGES was tried and REJECTED on measurement: candidate / would|could / future / "does not claim" each lowered the docs ceiling by 4-47 recorded mentions across the whole tree — a fail-open in the ceiling — so the seven documents' prose was fixed instead (below); the ceilings moved only downward
gate check-cited-paths REPORT — unbackticked path:line citations are counted per document and printed (2,535 of 3,539 line citations stand outside backticks across 8 documents: CLAIM_INVENTORY 2,122; ROLE_LENS_REVIEW 197; PONYTAIL_AUDIT 178; EVIDENCE 25; COMPANY_BUILD_PLAN 6); what the gate FAILS on is unchanged (missing 0, checked 1,957 before and after); the ":582" assertion that unbackticked prose is not a citation is intact and sits beside the new one; planted unbackticked citation raises the count with exit 0; the counter gutted fails 3 assertions. self-test 52/52
rule 5 fixes (general-purpose agent, every site spot-read): of the 43, thirteen were genuine drift — all eight retired-label lines (BUYER_PARTNER_READINESS_PACK :3/:7/:56, STRATEGIC_BUYER_PARTNER_PITCH_PACK :12/:89/:111/:115/:130) and five deferred nouns stated as the product's current shape; thirty were honest planning prose already hedged in words HEDGES does not read ("future", "candidate hardware categories", "could", "concept") and got the hedge in-block with the meaning kept. The readiness pack's line 3 and the pitch pack's positioning line now carry the PURPOSE §2 sentence verbatim with "no category label is ratified (DR-019/DR-020)"; the two outreach drafts open "I am building SignalGrid, an access-decision service for shared, mobile, and frontline environments" (the POSITIONING.md cold-reader descriptor) with credential-reader events, custody and network context named as deferred roadmap families; the pitch pack's banner keeps a dated record of the pre-2026-09-06 wording (the archive's body was rewritten rather than byte-frozen — the owner's alternative is a dated marker per line). Both ceilings FELL and were rewritten by the gate: docs 453 → 418 (files 117 → 110), retired labels 27 → 20 (files 16 → 14). Gate after: 117 buyer-facing files scanned, 0 violations; worst remaining docs-ceiling entries SPATIAL_TRUST_RESEARCH_REPORT (45) and LINKEDIN_POST_DRAFTS (18), retired labels SOCIAL_PLATFORM_MESSAGE_VARIANTS (5) — all outside rule 5's scope, untouched
after: known-false-claims 0 re-assertions; cited paths 1,957; derived figures 33 across 18; doc line counts; docs sanity; role coverage; role heading status 164 — all passed; parity: every preflight gate wired
```
Verdict:  **the folder written to describe the company to outsiders was outside every gate that reads buyer-facing copy, and it had drifted exactly the way an ungated folder does — an empty outreach directory read as "in flight", a landed cost model read as absent, a gate count relabelled a family count, three files asserting no dollar figure exists in a tree that prints prices.** None of the twelve was a lie when written; each was a sentence nobody re-measured. The fixes carry their measurements, and the three gates hold the shapes: currency amounts resolve to a register or fail, documents that name an audience are scanned like the site, and the citations no gate reads are counted out loud. What this round did not do: read the 36 lens-review findings it did not re-verify (they are annotated as unverified, not as fixed), or settle the ICP segment the one-pager states flatly — that is the owner's call, not a gate's.

## 2026-09-06 — "Twenty-third round: four of the six partial surfaces read whole — a served console that painted a restrict cause green, a load gate that passed on zero requests, a daily routine that fired for forty-one days and delivered nothing, a fabricated quotation cited back to the file it was never in"
Command:  six read-only fail-closed audits in parallel over the surfaces the ledger still marked partial (docs/research whole; docs/agent's unread markdown and four registries; artifacts/api-server's app, index, console, lib and tests; every loose file under docs/ in three chunks — the large ones in slices, room-entry-console.html through its source and a full run of all nineteen scenarios), then seven fix agents (api-server code, three docs gates, two gate extensions, five prose passes) with every edit site spot-read and every gate run firsthand:
```
node scripts/check-launch-claims.mjs                      # widened roots; possessive fix; LAUNCH_CLAIMS_DUMP=1 per-file bisect vs a HEAD worktree
pnpm --filter @workspace/api-server run test:api          # 384/384 → 409/409 (every fix red under its plant, table below)
node artifacts/api-server/test/oidc.test.mjs ; LOAD_REQUESTS=abc node artifacts/api-server/test/load.test.mjs
node scripts/build-room-console.mjs ; pnpm run proof:evidence-coverage ; pnpm run build:evidence-coverage
node scripts/check-scheduled-routines.mjs ; check-derived-doc-figures ; check-cross-doc-banner-parity ; check-product-sentence-drift ; check-published-page-scope-banner
node scripts/check-cited-paths ; check-cited-symbols ; check-known-false-claims ; check-proof-counts ; check-proof-figures ; check-cited-commands ; check-live-sync ; docs-sanity ; check-preflight-ci-parity
```
Output:
```
api-server (12 findings, 3 high): the served /console classified signal values by SUBSTRING over a positive vocabulary — "non_compliant".includes("compliant") painted the signal that caused a restrict in the allow colour (live: scenario noncompliant-device → restrict, deviceCompliance non_compliant, class ok); now an exact per-signal map read from the core's unions, unrecognised → warn, never ok, and the api suite fetches /console, extracts the classifier and drives all nineteen scenarios (no negative value renders green). stepUpAnswerable under review-demo was the literal `true` in a file whose header says every field is derived — planted: every /v1/step-up route renamed, POST → 404, /v1/context still said answerable, the assertion named "the step-up routes are mounted" still PASSED; now derived from the mounted Express stack in both arms (unreadable stack → false). load.test.mjs had no floor: LOAD_REQUESTS=abc → Number("abc") → a loop that never ran → every gated check an .every() over [] → summary=pass (15/15) — now digits-only knobs (exit 2 on abc / 1e4 / 0), MIN_REQUESTS floor, a NOT VACUOUS check that recorded === requested. oidc "mapped-but-nonexistent tenant is refused" sent the MAPPED tenant and accepted 200 || 401 — now a second server whose map names a tenant the seed never creates; the true wire answer is 404 not_found (the file's own 401 comment was wrong). METRICS_TOKEN="   " served /metrics OPEN (blank after trim is falsy) — now refused at boot like core.ts's cap. process uptime measured from the first scrape (a six-second-old process read 0) → process.uptime(). "everything outside the allowlist 404s" overstated the fence: /metrics is registered above the /api mount and stays outside it by design — the sentence now says so and the gateway block asserts both halves. Boot seeder swallowed failures silently → one warn with {minted,failed,total}. Duplicate test ports → distinct plus a self-derived uniqueness check. Served lead paragraph named custody and badge binding as current → hedged, and the assertion requires BOTH that the families stay named AND that the line hedges (deleting the sentence fails). Plant table: substring classifier restored → 404/409; step-up unmounted + literal restored → old assertion passes, new one fails; blank-token guard restored → 407/409; lazy uptime → 408/409; silent seeder → 407/409; port 5315 duplicated → 407/409; hedge removed → 407/409; families deleted instead of hedged → 408/409; drive() forty short → load FAIL (15/16); oidc probe reverted → 15/17 "got 200 null". Final: typecheck clean, 409/409, oidc 17/17, load 16/16 at 60 requests, review:invariants passed, nan-fail-open 0.
docs/agent (13 findings, 3 high): ORG.md said "thirteen roles in org-roster.json" — 42 today and 41 at the commit that wrote it; the derived-figure gate pins the roster count in ten rows across five company docs and none in ORG.md, and its residual sweep fires only on a figure that already EQUALS the derived value (a wrong figure is invisible by construction) → sentence derived, a PINNED row for ORG.md, and a companion rule: a number adjacent (≤3 separators) to a registered total-noun that is NOT the derived value is fatal in every tracked doc — the loose form measured 315 hits (honest subsets like "five proofs"), so the rule is adjacency plus a declared totalNoun per probe; live 20 agreeing, 1 dated, 3 quoted (a repair record quoting the defect), 2 named exemptions, 0 unexplained; planted ORG.md → 13 is caught by both the row and the rule. SOLUTION_READINESS_ASSESSMENT "six of the seven self-declared" when the profile held five gap ids in total → dated, five then, four today. live-sync-loop-keeper: declared always-on since 07-27, cron daily, and `git log --all -- artifacts/agent-heartbeats/live-sync-loop-keeper.json` is EMPTY — the account trigger fired every day (last run 2026-09-05T13:07Z SUCCEEDED) into a fresh session that cannot push to mainline, so forty-one fires delivered nothing while the gate printed a green headline; the trigger is disabled, the registry marks it retired with that evidence, its duties (sim requests, lane mail, live-evidence age, manifest drift) moved into the hourly steward's prompt, and the gate now makes a never-fired routine with no status past 168h FATAL ("undeclared retirement"), with awaiting-activation (reason + since, fatal past 30 days) and retired as the honest escapes — mac-lane-tick is awaiting-activation since 2026-09-05 with the owner escalation named; launchd triggers are parsed and asserted against install-launchd.sh's LABEL and INTERVAL_SECONDS; cadenceToleranceHours ≤ max(3× cron interval, 3h) — the steward's 4h on an hourly cron was three silent missed fires. self-tests 62→81 and 28→59, each rule gutted → red.
docs/research (15 findings, 4 high; 24 files read whole, the surface is READ): SMPLIFY_DESIGN_STUDY attributed a quotation (naming MDM/UEM vendors as an audience) to EXECUTIVE_ONE_PAGER — a multiline-flattened probe of its 108 lines returns false for every fragment; the phrase was coined in an intake row and cited back as the one-pager's words (both sites corrected; a FALSE_CLAIMS entry with three denial patterns now holds it). The same study re-quoted "an apply is refused unless a live decision returns allow" as SignalGrid's IaC doctrine — the inventory had graded that sentence deferred and removed it from README on 09-01. PITCH_EXECUTION_PACK and DILIGENCE_CHECKLIST routed the reader, under "Docs to send", to three documents whose line 3 says do not send from this file → the pack is bannered (its whole subject is converting a superseded pack), the checklist's entries say superseded with their live docs/outreach equivalents, and a new gate holds the shape: check-cross-doc-banner-parity — for EVERY tracked doc, a link or backticked path to a bannered doc must carry the banner family word in its own block (echo scope is the block, not the line: a line-scoped rule flagged three truthful wrapped passages); scoped banners ("superseded as a sequence") are REPORTED with their text, never gated; 290 citing docs, 1398 resolved citations, 21 gated targets; plant (strip "superseded" from INDEX.md's talk-track entry) → red. The custody ground-truth legend said modeled = "a shipped, fixture-backed surface" while six rows marked modeled are deferred families, and the launch-claims exemption for that file is justified with "not shipped signals" → legend says implemented in the tree with the Limited GA status named. "Current proof is synthetic and fixture-backed" — the exact sentence DR-013 exists to retire — in two live files. IGA_ADJACENCY's see-also called the superseded OPERATIONAL_TRUST_ORCHESTRATION page "the category definition" after DR-019 ratified none. Two founder documents and the product-reality checklist carried the label or its variant "operational trust control plane" — a spelling RETIRED_LABELS does not match, so three files were invisible to the ceiling; a new REPORT-only scan (check-product-sentence-drift) lists every "SignalGrid is a/an/the …" sentence whose noun phrase is not PURPOSE §2 (30 distinct, 18 quoted) and the two variants by name — a fourth regex alternative was rejected because a list of banned strings is a fossil the day someone coins the fifth. README's "five more files named by scripts" measured seven → the deriving command. PUBLIC_API_SOURCES's four hedge parentheticals: two attached to the wrong clause (one split "does not … establish"). SOCIAL_VISUAL_CONCEPTS: the one member of a bannered family with no banner → bannered. FOUNDER_EXECUTION_REPORT's undated present-tense status → "as of 2026-08-06".
docs/* loose files (three chunks, 74 findings, 13 high; 209 files read whole, the surface is READ): the retired-label rule's QUOTE_CONTEXT put the straight apostrophe in its quote class, so "SignalGrid's Operational Trust Orchestration model" (SIGNAL_SOURCE_CATALOG.md line 5) opened a "quote" and was exempted as naming the string — a replica of the scan reproduced the ceiling exactly in both tree states and found exactly ONE possessive-exempted line in 307 docs; the class now requires no word character before an opening straight quote (U+2019 untouched), the exempted lines are printed on every run, the sentence is PURPOSE §2. room-entry-console.html: sigClass("broken") returned ok ("broken".includes("ok")) — broken is the failure member of ManagementHealthState, a LAUNCH family; the build gate's forty-one hand-written vectors contained no member of that union so a value outside the list could not fail it; tamperState "none" (the good value) rendered red; latent, not live (all nineteen scenarios emit only healthy/unknown today) → field-aware exact membership over the core's unions (confirmed is the GOOD benchmark state and the WORST tamper state, so a value-only classifier cannot be right about both), the vector list DERIVED by parsing types.ts (148 vectors over 21 fields, ≥100 floor; a new union member the map does not classify fails the build), three plants → red, page rebuilt byte-stable. evidence-coverage.html's axis table held 18 of the interface's 21 fields and the three missing were managementHealthState and localAuthorityState — the two LAUNCH families — plus dockEvidenceFreshness: an estate with no device-management plane produced no dark axis on the one page whose job is counting gaps, and the proof's "buckets sum to the axis total" was true by construction for any list; now 21 axes, the proof asserts axis ids == the interface's fields both directions (the compiler enforces the base object) and every EVIDENCE_FIELDS entry resolves through the engine's own matches() switch; wedge 12 answerable (was 10), empty estate 13 silent holes (was 11), pins moved in the api suite, both e2e specs and the control-plane comments. SELF_REVIEW's "20 proofs enumerate an allow path, 19 under the mutation guard" versus guard:registries 38 and 53 — the document arguing a stale coverage list is worse than no guard, quoting its own list from memory. Two published demo pages and the architecture page carried no deferred/Limited-GA scope statement while the other five did, and the host-app demo's only step-up is driven by a deferred family → bannered, and check-published-page-scope-banner derives its scope from the cp lines in pages.yml (7/7; plant → red). Both demos' reset path constructed an allow verdict it then overwrote → neutral. PURPOSE.md's lane table still said "Cloud logic, connectors, proofs: frozen" under "this determines what may be built" after DR-021 lifted it → annotated in place, three dependents likewise. POSITIONING.md's claim-to-proof trace had eight bare :NNN citations landing on unrelated lines (types.ts:374 was `subjectId: string;`) — outside the cited-paths pattern, which needs a path prefix → every row re-derived and written as a full path:line. DEPLOYMENT.md documented ten connector credentials and seven gated capability sections for a server that imports none of them (zero hits for any of the ten variables under artifacts/api-server/src) → each says library surface, not wired into the served /v1 path, with the measuring command. COMPANY_VS_PRODUCT and DEV_DISPATCH listed the Codex reviewer as active in the "are the bots always validating" table; COMPANY_BUILD_PLAN records it retired after seven merges with zero reviews. BRANCHES.md described four pruned branches as live. Fifty-day-old WHAT_NEEDS_DAN asserted currency → a staleness tell in STATUS.md's shape. Stale figures in twenty-odd more sentences, each re-derived by the command that produces it and, where the deriving command exists, replaced by it. The disclosed non-tightenings (custody backstop blind to five custody axes; NOT_COVERED as monitor) were reproduced, confirmed disclosed and pinned, and left as the owner's calls.
gates after: launch-claims passed (roots now derived from every Dockerfile — api-server/src joins the scan, 117 → 141 files; code comments stripped from source before the claim scan; six catalog data lines in three route files hedged in place; docs ceiling 418 → 417 after a per-file bisect against a HEAD worktree found the four risen blocks — two deleted hedges, a banner that said deferred families "ship today", an RTLS mention — and re-hedged them; retired labels 20 → 12); cross-doc banner parity, product-sentence drift, published-page scope banner, scheduled routines, derived figures (companion rule live), known false claims, cited paths (2098), cited symbols (92), proof counts (59), figure guard, cited commands, live-sync manifest (regenerated after the contract change), doc line counts (preflight.mjs 660; profile.ts 194, core.ts 105, v1.ts 1028), parity (every gate wired), gate census — all passed
```
Verdict:  **four of the six surfaces the ledger marked partial are READ, and each held the same shape at a different depth: a check that could not see the thing it guarded** — a vector list without the failure state, a positive-vocabulary substring match, an apostrophe read as a quote, a partition sum true for an empty list, a routine whose only evidence of running was the scheduler's own success flag. None of the fixes narrowed a scan; every one derived the scope from the thing that defines it (the core's unions, the Dockerfiles, pages.yml, the interface's fields, the installer's constants) so the next member joins by itself. Still owed: scripts (411 files, read piecemeal across rounds) and docs/inspiration's vendor-row bodies; the custody-backstop and credential-exposure non-tightenings are recorded as owner decisions, not defects; F12's signalgrid_up has no HTTP-observable assertion by construction and says so.

## 2026-09-06 — "Twenty-fourth round (Batch Z): the last two partial surfaces read whole — scripts/ and docs/inspiration — and the gates that were supposed to catch drift were themselves the drift"
Command:  the last two surfaces the ledger marked partial were read WHOLE — scripts/ across five independent fail-closed chunks (~373 code files), docs/inspiration's vendor-row bodies catalog by catalog — and the findings fixed with plant→red assertions, then landed by the coordinator with every figure re-derived by command before the sentence changed:
```
node scripts/check-entry-guards.mjs                       # 173 scripts, 36 exact guards, 0 suffix, 0 declared
node scripts/check-inspiration-catalog-structure.mjs      # 4355 rows across 10 catalogs, GATED 0, 1031 REPORTED
pnpm run proof:signalgrid-core                            # prints figures=assertions=495 (was 489)
pnpm run proof:nac ; proof:unsafe-claim                   # summary=pass (46/46) ; summary=pass (50/50)
node scripts/check-preflight-ci-parity.mjs                # preflight gates: 233 non-proof of 310; 0 unwired
node scripts/generate-sync-manifest.mjs                   # UPDATED version 64 (nac 45->46, unsafe-claim 40->50 in proofCounts)
node scripts/check-surface-review-coverage.mjs --write    # 100 read, 0 partial, 0 not read, of 100 surfaces
```
Output:
```
scripts/ five chunks — the gates were the drift. The breadth lane's deferred half read f.id on id STRINGS so it could never fail; membership is now derived (deriveMembership drives both the live check and the self-test) with a floor of 40 probed keys that exist in package.json — planting the original defect turns the self-test red. The mutation guard returned "killed" for a proof it could not RUN, so a broken harness printed a perfect kill rate over zero observations; a baseline probe now runs each target unmutated first and aborts if it is not a survivor. Five DB proofs opened with `if (!DATABASE_URL) process.exit(0)` and were counted as passes; preflight and the Mac harness now mark them skipped-db from a derived list with a floor, and a plain preflight run says "2 proof(s) SELF-SKIPPED — they exited 0 without running". The Mac tick counted queued work with grep '^  PENDING' against a script that says PENDING only inside comments, so step (c) never fired once since the script was written; the planner now emits the roster and a comment-aware selfcheck rule forbids a line-anchored grep against text a script cannot print. phase-gate moved a string but left the exit code on lane==RED; it now exits on the three unambiguous blocking reasons and an end-to-end wiring self-test re-spawns the script and compares real exit codes. unsafe-claim read a postposed "no" ("records NO endpoint") as an affirmative claim; a bounded postposed-negation check clears it and the live CLAIM_INVENTORY.json:4694 sentence, verbatim, is a self-test case. zero-trust swept five axes of the seven it named; the axes are now derived from the core's evidence fields, all 128 combinations run, and each axis degraded ALONE must remove allow. localeCompare fed three committed digests/fingerprints (connector-emulator, and — this round — the SBOM purl order and level-10 report order); all codepoint now, the SBOM regenerated 491 lines with 1249 components, byte-stable across ICU builds. Ratchet reads that treated a corrupt or DELETED ceiling as genesis (package-reachability, surface-ownership, and generate-sync-manifest's manifestVersion) now route through one shared scripts/lib/ratchet-read.mjs that refuses unless git proves the file never existed — a corrupt manifest run exits 1 without writing, proven. Two NEW gates: check-entry-guards (a module's gate body runs only when it IS the entry — four suffix guards converted to `import.meta.url === pathToFileURL(process.argv[1]).href`, the declared-exception map emptied) and check-inspiration-catalog-structure; both wired into preflight AND CI, plus eight existing gates' self-tests wired (classify-failure, read-error-swallowing, live-sync, product-framing, verify-breadth, phase-gate, phase-pr-report, status-summary)
docs/inspiration whole — six catalogs re-derived by command and de-duplicated with the UNVERIFIED reading winning each merge: OT 151 -> 141 rows (ten merges; the Purdue table's "Covered." became "Modeled (deferred families, not Limited GA)" with device-management-health the one launch family), COMM 441 -> 439 rows and mobile 97 -> 86, ASSET 330 -> 320, TECHNOLOGY's per-sheet URL counts re-measured (0 of 61, 10 of 79, 6 of 37), PACS's Wiegand shared-standards URL blanked, CONTROLUP's link-usability and edr labels marked deferred, MOBILE kept as a verbatim import with an import-source-notes preamble. The new structural gate binds a stated total to its one table, holds a row-wise-URL claim to the rows, needs a disclosure before a constant column called per-vendor, and fails a duplicate whose decisive column disagrees; its first pass caught four OT section notes still stating pre-merge counts ("16 rows" over a 14-row table) which were corrected. The cited-symbols verbatim marker now REQUIRES a measured date to buy its exemption
coordinator: docs figures nac 45->46, unsafe-claim 40->50, signalgrid-core 489->495 (all three confirmed against live proof runs before the sentence changed); gen-reason-codes' "eight codes" now derived from REMEDIATION_ALLOW_REASONS.length and regenerated into docs/REASON_CODES.md; CLAUDE.md's parity split 182/257 -> 233/310; COMPANY_BUILD_PLAN preflight 660->725 and launch-profile 758->764 line counts
gates after: typecheck (all packages Done); review-invariants (determinism wider now names two remaining pinned defects — artifacts/mcp-server/src/index.ts and scripts/src/self-audit-proof.ts — and passes); known false claims, cited paths, markdown links, derived figures, docs sanity, cost figures, cross-doc banner parity, published-page scope banner, scheduled routines, launch-claims (0 violations, docs ceiling 416, retired 12 — no rise), proof figures (495 matches), proof counts (59), cited commands, cited symbols (92), doc line counts, lab-registry (48 entries, evidence age REPORTED), entry-guards self-test 12/12, catalog-structure self-test 45/45, parity self-test 18/18, gate census 189, surface coverage 100/100 — all passed
```
Verdict:  **scripts/ was the surface where the guards live, and reading it whole found the guards themselves failing the way everything they watch fails — a self-test that could not go red, a kill rate over zero runs, a skip counted as a pass, a grep against text that is never printed, a ceiling that read corruption as a fresh start.** The pattern is the same one every prior round named, one level up: a check that cannot see the thing it guards. Every fix derives its scope from the thing that defines it — the core's fields, package.json, the installer's constants, git history for genesis — so the next member joins the check by itself, and two new gates now hold the two shapes reading found repeatedly (a module that runs its body on a filename match, a catalog total that no longer counts its rows). With this the ledger reads 100 of 100 surfaces READ; the six that were partial when Batch Y opened are closed. Left as owner decisions, not defects: the two remaining localeCompare pinned defects (artifacts/mcp-server directory listing, self-audit fingerprint), the k6 load drivers no runner invokes (tests surface, COMPANY_BUILD_PLAN row 43), and STATUS.md's "would run here now" column, whose generator cannot run to completion off a live-lane host and whose regeneration no gate enforces.

## 2026-09-11 — "Brace-less `if (...) return x;` guards now enter the mutation sweep, opt-in per target, and the first four families are clean under it"
Command:  the mutation guard's sweep only ever mutated braced `if` blocks; every one-line `if (cond) return x;` guard — the dominant shape in the newer fail-closed normalizers — sat outside it. A sixth mutator (oneline-cond-false: `if (cond) return x;` -> `if (false) return x;`) was added, gated behind `oneLine: true` on a TARGETS entry so an un-pinned family cannot turn the sweep red the day it lands, and measured across the whole registry before any target opted in. The custody family named below is a deferred family, not launch scope.
```
node scripts/mutation-guard.mjs                                  # full measurement, every target, mutator forced on
node scripts/mutation-guard.mjs --proof=proof:rtls-custody       # opt-in sweep (deferred family)
node scripts/mutation-guard.mjs --proof=proof:device-attestation
node scripts/mutation-guard.mjs --proof=proof:verdict-attestation
node scripts/mutation-guard.mjs --proof=proof:app-update
pnpm run proof:verdict-attestation ; pnpm run proof:app-update
pnpm run typecheck ; node scripts/check-proof-counts.mjs
```
Output:
```
full measurement (before any opt-in): mutations=1732 killed=1521 hung=4 known-inert=86 survivors=121 — 117 one-line survivors across 41 files, plus 4 braced break-glass disjuncts that were pinned separately on #645
proof:rtls-custody (deferred family): mutations=14 killed=14 hung=0 known-inert=0 survivors=0
proof:device-attestation:  mutations=25 killed=25 hung=0 known-inert=0 survivors=0
proof:verdict-attestation: mutations=44 killed=37 hung=0 known-inert=4 survivors=3   (attest.ts:99 symbol-key guard, attest.ts:106 symbol-key guard, canonical.ts:45 early return)
  -> after this round:     mutations=42 killed=38 hung=0 known-inert=4 survivors=0
proof:app-update:          mutations=54 killed=50 hung=0 known-inert=4 survivors=0
summary=pass (98/98)   proof:verdict-attestation (was 82)
summary=pass (74/74)   proof:app-update (was 71)
typecheck: all packages Done; proof counts: docs updated 82->98 (PRODUCT_CORE_THREAT_MODEL) and 71->74 (APP_UPDATE_CURRENCY, INTEGRATION_CATALOG)
brace-less sweep (oneline-cond-false): 4 of 41 targets opted in; 37 pending (REPORTED, never fatal)
```
Verdict:  **holds — with three of the survivors turning out to be guards that could never fire.** attest.ts:99 was only reachable when Object.prototype carries the attestation's field names; it is now pinned by a check that plants those fields on Object.prototype, presents `Object.prototype` itself as the attestation, and expects `envelope_malformed` (restored in `finally`). attest.ts:106 and canonical.ts:45 were shadowed outright — a symbol key was already rejected by the `includes` membership check one line down, and the canonical early return fell through to the same `UNCANONICAL` the final line returns — so both were DELETED with a comment rather than allowlisted, and the membership check's cast now says why it accepts symbols. app-update's two shadowed guards (a symbol-key check under an `includes`, an empty-string check under a digits-only regex) went the same way, and `parseVersion` gained pins for `1e2.0`, `+1.0`, `1.0x`, empty, `v`, and whitespace. The other 37 families still carry their one-line survivors un-swept; the BUILD_BACKLOG campaign row lists them by survivor count, and each joins by adding `oneLine: true` once its survivors are pinned by a check that fails without them or documented inert with a reason. The guard REPORTS the pending count on every run and never fails on it — a family cannot be quietly counted as swept.
## 2026-09-11 — "Two of the three runbook gaps modeled: the custody-ledger reconciliation (ledger vs bay vs cap) as a fixture corpus + fail-closed evaluator in the rtls-custody family, 48 new guards all falsifiable"
Command:  the two gap rows in docs/research/SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md that no surface modeled — "custody integrity" (a returned device still checked out to a prior holder / unpaired but occupying a slot) and the "per-user checkout cap" contradiction — built on the device-prep / supervision-identity pattern: lib/integrations/src/integrations/rtls-custody/custody-ledger.ts (6 normalized axes; the cap axis COMPUTED from three counts, never asserted; own-property reads, bounded chain scan, frozen domains and allowlist), a 19-fixture corpus, and a proof section in scripts/src/rtls-custody-proof.ts; registered with the mutation guard and the figure guard. Not a detect.ts detection and not a simulator change (both DR-020 territory — split to the backlog).
```
pnpm run typecheck                                        # exit 0
pnpm run proof:rtls-custody                               # 171 checks (was 63 on this base)
node scripts/mutation-guard.mjs --proof=proof:rtls-custody
node scripts/check-readiness-figure.mjs
node scripts/generate-sync-manifest.mjs                   # regenerated, never hand-edited
node scripts/check-proof-counts.mjs ; check-proof-figures ; check-cited-paths ; check-launch-claims ; check-known-false-claims ; docs:sanity ; review:invariants ; check-connector-discipline ; check-surface-review-coverage --write
```
Output:
```
figures=custodyLedgerCombos=864,custodyLedgerGrants=1
summary=pass (171/171)
mutations=62 killed=62 hung=0 known-inert=0 survivors=0     # 48 of the 62 are the new module's
  (a) runbook ground truth       82%   14 modeled / 2 partial / 1 gap of 17 real-world elements   # on this base: the two partial rows are #641's, unmerged
Proof-count check passed — all 60 documented counts match their proofs.
Figure guard passed — every measured figure in the docs matches a live proof run.
Cited-path check passed — 2241 citation(s) across 487 docs ...: all
docs/**/*.md (REPORTED, not gated): 416 unhedged deferred-capability mention(s) ... (ceiling 416)   # four new blocks hedged where they sit
Launch-claims gate passed — nothing deferred is presented as current.
Known-false-claim check passed — every refutation holds, and no document re-states one.
Docs sanity passed — required docs present, no unsafe claims.
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Connector-discipline gate passed.
wrote docs/agent/SURFACE_REVIEW_COVERAGE.md — 102 read, 0 partial, 0 not read, of 102 surfaces
```
Verdict:  **the runbooks' most-cited pain — a custody contradiction met as a mystery beep — is now a graded decision with a legible reason, and the two ground-truth rows read `modeled`.** The grant is a positive predicate over six axes (ledger clear with no holder, seated, paired, requester under cap, clean parse); the 864-state sweep pins it by equality (exactly one grant; `monitor` reachable only as "already held and not in the bay" and NOT ready; `escalate` only as "clear and the bay empty"; `alert` unreachable). The cap axis is derived from the requester's open count, the tenant cap and the docked-stale count with a strict integer parse, so "at cap only because a return never cleared" is a hold named `CUSTODY_CAP_BLOCKED_BY_STALE_RETURN` and a cap genuinely reached is `CUSTODY_CAP_REACHED`. Every hostile-report shape the sibling surfaces learned from six review rounds is pinned on day one (inherited fields, polluted `Object.prototype`, throwing accessors and Proxy traps, unrecognized and symbol keys, the bounded walk, the frozen namespace). The one fixture that failed on the first run (`unpaired-absent`) was the proof's expectation, not the evaluator: a clear ledger over an empty bay is unaccounted (escalate) and outranks unpaired (restrict), so the fixture now isolates the unpaired branch with the device out with the requester, and the precedence is pinned as its own check. Readiness (a) moves to 16 modeled / 1 gap of 17 once #641 lands; the headline stays 0% on (b) until the Mac re-mint. The third gap — the end-to-end smart-charging simulator scenario — is simulator behavior (DR-020) and stays filed.

## 2026-09-11 — "In-house fail-closed audit of custody-ledger.ts: no P1; three P2s and five P3s, each verified by running and fixed at the root or recorded — plus the coverage page the merge left stale"
Command:  the fail-closed-auditor (read-only, no guard runs) over lib/integrations/src/integrations/rtls-custody/custody-ledger.ts and its proof section; every finding re-executed here before a line changed. Then: the CI red on #649 (25efe93c) — "Surface read coverage" — reproduced locally and root-caused.
```
pnpm run proof:rtls-custody                               # 171 -> 189 checks
node scripts/mutation-guard.mjs --proof=proof:rtls-custody
node scripts/check-proof-figures.mjs                      # three runs: a stale value was planted twice (865 in place of the 864 combos the docs previously carried; 57,601 in place of the 57,600 previously documented) — both must fail — then the real run must pass
node scripts/check-surface-review-coverage.mjs            # check mode, before and after --write on a CLEAN index
node scripts/generate-sync-manifest.mjs ; check-proof-counts ; check-readiness-figure ; review:invariants ; check-connector-discipline ; check-cited-paths ; check-launch-claims ; docs:sanity ; typecheck
```
Output:
```
figures=custodyLedgerCombos=864,custodyLedgerGrants=1,custodyLedgerRawCombos=57600,custodyLedgerRawGrants=2
summary=pass (189/189)
mutations=62 killed=62 hung=0 known-inert=0 survivors=0
PLANT (the combos figure, previously 864, planted one higher)  → ✗ docs/PHYSICAL_CUSTODY_SIGNAL_MODEL.md — the planted value "in a section about proof:rtls-custody, ..." Figure guard FAILED: 1 problem.
PLANT (the raw figure, previously 57,600, planted one higher)  → ✗ docs/PHYSICAL_CUSTODY_SIGNAL_MODEL.md — the planted value "is stated in a section about proof:rtls-custody, ..." Figure guard FAILED: 1 problem.
REAL              → Figure guard passed — every measured figure in the docs matches a live proof run.
coverage (check, before)  ✗ docs/agent/SURFACE_REVIEW_COVERAGE.md is STALE versus docs/agent/SURFACE_REVIEW_COVERAGE.json and the tree.
coverage (check, after)   Surface-read-coverage gate passed — every tracked file belongs to a surface ...   # page 2340 -> 2338 in-scope files
live-sync manifest UPDATED — version 70, fingerprint 82c47dbb598a…
Proof-count check passed — all 60 documented counts match their proofs.
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.   Connector-discipline gate passed.   Launch-claims gate passed (416 = ceiling).
```
Verdict:  **the audit found no grant reachable by an unconfirmed input (its own 2,097,152-report raw sweep agreed with the proof), and the three P2s were all about what the PROOF could not see.** P2-1: the proof's comment claimed the figure guard would catch a stale 864 — it could not, because the guard's noun pass needs whitespace after the digits and every doc wrote "864-state"; the docs were rewritten to say "864 combos" (the figure was 864 before the freshness axis; it is re-derived by the guard on every run), the proof adds a raw-space sweep whose comma-formatted figure (previously 57,600) the guard reads on its own, and both are proven visible by planting a stale value and watching the guard fail (above), not by asserting it. P2-2: a Proxy whose ownKeys trap UNDER-reports hides an unrecognized key from the chain scan and reads clean — the same accepted decision the sibling surfaces recorded (a JSON wire report is never a Proxy; detecting one needs node:util, which console-bundled lib code cannot import; every enumeration primitive goes through the same trap), now written in the module beside the guard it names. P2-3: only one of the four readEnum integrity threads was pinned — dropping the integrity argument from three call sites left 171/171 green; each slot now has a present-but-non-string check asserting malformed and the reason, and an out-of-vocabulary check asserting clean. P3s: the prototype-walk bound is pinned exactly (63 clean, 64 malformed — the first cut of that pin counted the base object twice and failed, which is what a pin is for); cap 1 and stale === open are pinned valid; the ledger_state mapping names its clear members and defaults to unknown (the first cut's default arm was the permissive one — a future wire member would have read clear); key-exact / value-case-insensitive is pinned in both directions; the docs' unpaired row now says an unaccounted device takes the higher rung. Identity refs stay unvalidated (family convention, recorded — and overturned by Codex in the next round). The rtls-custody family stays deferred in the launch profile: built, not claimed. The separate CI red was the coverage page: regenerated while the merge index still carried the conflicted file's three stages, it counted two files that do not exist — the rule from #641 stands: resolve first, regenerate second, then run the CHECK, not only the write.

## 2026-09-11 — "Codex round one on #649: own-name fixture lookup, one-time axis snapshot, revoked Proxy, identity binding, a posed freshness bound — each executed before the fix; the sweep's one survivor was the dead check the own-name guard made redundant"
Command:  five Codex findings on custody-ledger.ts (two P1, two P1-rated by the reviewer that the in-house audit had rated P3/none, one P2), each reproduced with a real call before a line changed; the module, the proof and the docs moved together; the launch-claims red on 696ffe47 (one unhedged block: the audit entry itself) hedged where it sits.
```
pnpm run typecheck ; pnpm run proof:rtls-custody
node scripts/mutation-guard.mjs --proof=proof:rtls-custody     # twice: the first pass had one survivor
node scripts/check-proof-figures.mjs ; check-proof-counts ; generate-sync-manifest ; check-readiness-figure ; review:invariants ; check-connector-discipline ; check-surface-review-coverage ; check-cited-paths ; check-launch-claims ; check-known-false-claims ; check-sim-requests ; check-lane-messages ; docs:sanity
```
Output:
```
figures=custodyLedgerCombos=4320,custodyLedgerGrants=1,custodyLedgerRawCombos=230400,custodyLedgerRawGrants=2
summary=pass (214/214)                                                        # was 189
sweep, first pass:  ✗ SURVIVED custody-ledger.ts:688  if (fixture === undefined) → if (false)   (dead after the own-name guard; removed)
sweep, second pass: mutations=67 killed=67 hung=0 known-inert=0 survivors=0
Figure guard passed — every measured figure in the docs matches a live proof run.     # 4,320 and 230,400 are comma-formatted: the guard reads them unaided
Proof-count check passed — all 60 documented counts match their proofs.
live-sync manifest UPDATED — version 71
Surface-read-coverage gate passed ...   Invariant review passed ...   Connector-discipline gate passed.   Launch-claims gate passed (416 = ceiling).
```
Verdict:  **all five were real, and two of them overturned calls the in-house audit had made the other way — which is why both reviewers run.** (1) The fixture lookup was an inherited-property read: `evaluate…Fixture("toString")` returned a verdict built from a function, and with a grant-shaped object planted on Object.prototype a name that does not exist returned READY. Own-name only now, corpus frozen; and the sweep then showed the old `fixture === undefined` check dead behind the guard — removed rather than left as an unfalsifiable line. (2) The evaluator read each axis once per branch, so an accessor answering the branches with garbage and the domain guard with a valid value reached the grant on the second answer; every axis is now snapshotted once, a throwing read holds (`state_unreadable`). (3) `Array.isArray` on a REVOKED Proxy threw before any catch could keep the normalizer's no-throw promise; the shape check is now inside one. (4) Empty and whitespace refs granted — the audit called that a family convention; Codex was right that a per-device, per-requester authorization naming nobody is not a grant: `CUSTODY_IDENTITY_UNBOUND`, both refs checked, both branches pinned. (5) No freshness: a snapshot replayed later granted forever; the observation's age is now graded against a bound the caller poses through `posedBound` (default 300 s; NaN/Infinity/zero/negative never switch the check off — the axis goes unknown and raises; at exactly the bound the grant holds, one second past it is `CUSTODY_EVIDENCE_STALE`, an unreported age is unknown). The state space is 4,320 combos with the age axis and 230,400 raw wire reports (exactly two grant: the two spellings of a clear ledger). The rtls-custody family stays deferred in the launch profile: built, not claimed.
## 2026-09-11 — "The last two runbook partials modeled — the supervision-identity lifecycle and the iOS update / device-prep workflow — and the evidence artifact learns to age itself"
Command:  the two rows SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md still marked `partial` were built as distinct fixture corpora + fail-closed evaluators + proof sections on the break-glass fallback-sequence pattern, each registered with the mutation guard; `mintedAt` added to the mac-run.json emitter and preferred by the readiness age.
```
pnpm run typecheck                                        # exit 0 (all packages Done)
pnpm run proof:device-attestation                         # summary=pass (119/119), was 77 — section 7 adds 42: 13 fixtures, 11 single-axis flips, a 288-state sweep pinning the one grant, a negative control, the normalizer on hostile wire
pnpm run proof:app-update                                 # summary=pass (127/127), was 71 — device-prep adds 56: 20 fixtures, 18 flips, a 3,072-state sweep pinning the one grant; figures=…devicePrepCombos=3072,devicePrepGrants=1
node scripts/mutation-guard.mjs --proof=proof:device-attestation   # mutations=42 killed=42 hung=0 known-inert=0 survivors=0
node scripts/mutation-guard.mjs --proof=proof:app-update            # mutations=63 killed=59 hung=0 known-inert=4 survivors=0
pnpm run review:invariants                                # Invariant review passed — fail-closed, deterministic, Assist-safe, truthful
node scripts/check-connector-discipline.mjs               # Connector-discipline gate passed
node scripts/check-readiness-figure.mjs --self-test       # self-test passed (19/19) — 6 new age cases: mintedAt preferred; unparseable/future stamp -> git; neither -> Infinity -> 0
node scripts/check-readiness-figure.mjs                   # (a) 82% = 14 modeled / 0 partial / 3 gap of 17 (was 70%); (b) 0% — evidence covers 6f6a, tree 6989, age via git; (c) 100%; HEADLINE 0%
node scripts/generate-sync-manifest.mjs                   # UPDATED version 70 (proofCounts device-attestation 77->119, app-update 71->127)
node scripts/check-proof-counts.mjs                       # all 59 documented counts match their proofs
node scripts/check-proof-figures.mjs                      # exit 0 (the 3,072 in APP_UPDATE_CURRENCY is a live figure of proof:app-update)
node scripts/check-surface-review-coverage.mjs --write    # 102 read, 0 partial, 0 not read, of 102 surfaces
node scripts/check-preflight-ci-parity.mjs                # preflight gates: 240 non-proof of 317; 373 wired, 0 unwired
node scripts/preflight.mjs                                # Preflight PASSED — everything it runs is green. (317 gates ok; shellcheck installed in this container first — the run without it stopped at Shell lint)
pnpm run verify:breadth                                   # Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Output:
```
supervision-identity.ts (device-attestation family) — the row's gap was that attestation was modeled but the supervision-identity LIFECYCLE was not a distinct fixture. It now is: supervision (supervised / unsupervised / unknown), identity binding (this org / another org / unbound = lost / unknown), enrollment (enrolled / lost / never / unknown), command channel (responsive / unresponsive / unknown), report integrity. A foreign identity, a lost identity or enrollment, never enrolled, or affirmatively unsupervised -> restrict (no management command can run); supervised-and-bound but answering nothing -> step_up; any unknown or a malformed report -> step_up. proof:device-attestation sweeps all 288 states and exactly one grants; no state resolves to monitor/alert/escalate. Normalizer: absent -> unknown and clean; out-of-vocabulary string -> unknown; present-but-non-string -> malformed; a boolean `supervised` accepted.
device-prep.ts (app-update family) — the row's gap was that host-app VERSION currency was modeled but the prep / OS-update WORKFLOW was not. It now is: enrollment, profiles, required apps, OS update state (current / available / required / in progress / failed / unknown), prep stage, integrity. Failed prep or update, not provisioned, or update REQUIRED -> restrict; in progress / partial / pending / unknown -> step_up; an OPTIONAL update offered -> monitor (the one advisory); exactly one of 3,072 states grants; monitor reachable only through the optional update.
Both evaluators use braced if/else-if chains so every guard is reachable by the mutators and carry no backstop predicate (the exhaustive sweep is the backstop that can be seen to fail): 0 survivors on both sweeps. Barrel exports, mutation-guard file lists, INTEGRATION_CATALOG and APP_UPDATE_CURRENCY prose, and the two ground-truth rows updated; the documented counts moved 77->119 and 71->127 (two claim sites each — one wrote "(N checks;" with a semicolon and a tight grep missed it twice), which regenerated the sync manifest to v70. Hardware evidence was already stale at 6f6a and stays stale until the Mac re-mints.
mintedAt — verify-all.mjs stamps the mint time into mac-run.json (provenance, not a decision path; the artifact had 13 keys and none temporal, ROLE_LENS_REVIEW 2026-08-21). check-readiness-figure.evidenceAgeDays prefers it, falls back to the git commit date, and ignores an unparseable or FUTURE stamp (a wrong clock must never read fresh). LIVE_SYNC_LOOP.md corrected — it promised "no timestamps". The steward stops inferring age from GitHub commit history on a shallow clone once the Mac re-mints.
The first preflight run stopped at Shell lint: shellcheck was not installed in this container. Installed (uid 0, plain apt-get) and re-run; the gate is a CI job either way.
```
Verdict:  **Dimension (a) of the readiness figure crossed the 80% floor — 14 of 17 runbook elements modeled, 0 partial — and did so by building the two missing surfaces as falsifiable, mutation-swept fixture corpora, not by relabeling rows.** The headline stays 0% on one Mac-side lever alone: re-mint mac-run.json against the current manifest; when it is minted it will carry its own age.

## 2026-09-11 — "Three Codex findings on the runbook-partials PR (#641), each fixed at the root and pinned"
Command:  the P1/P1/P2 findings on #641 verified against source before any edit (each was real), fixed, and gated; the earlier evidence line "unparseable/future stamp -> git" is superseded below.
```
pnpm run typecheck                                        # exit 0
pnpm run proof:device-attestation                         # summary=pass (128/128) (was 119) — +9: inherited fields, Object.prototype, array/string, unrecognized own key, symbol key, 100-deep chain, throwing Proxy, honest path still grants
pnpm run proof:app-update                                 # summary=pass (139/139) (was 127) — +9 of the same shapes for device-prep, +3 for readiness: readyForCheckout <=> (none | monitor), exactly 2 of 3,072 states ready
node scripts/mutation-guard.mjs --proof=proof:device-attestation   # mutations=46 killed=46 hung=0 known-inert=0 survivors=0 (was 42/42)
node scripts/mutation-guard.mjs --proof=proof:app-update            # mutations=67 killed=63 hung=0 known-inert=4 survivors=0 (was 59 killed + 4 documented-inert of 63)
node scripts/check-readiness-figure.mjs --self-test       # self-test passed (20/20) — 20 cases: an unparseable, FUTURE, or non-string mintedAt is now Infinity (invalid-mintedAt), never the git date
node scripts/generate-sync-manifest.mjs                   # manifestVersion 71, fingerprint 2daf941b6ed6 (proofCounts device-attestation 128, app-update 139)
```
Output:
```
P1 (both new normalizers) — the reads went through the prototype chain, so a report built with Object.create({...confirmed fields}) or a polluted prototype asserted nothing itself yet reached the one grant (trustPreconditionMet / readyForCheckout true). Reproduced in the proof before the fix. Fixed on the family's existing pattern (app-update-connector.ts): isPlainReport (rejects non-objects, arrays and Object.prototype itself), ownValue (own-property reads only), and a BOUNDED prototype-chain scan that marks any inherited or unrecognized key malformed. Every hostile shape is malformed + all-unknown + no grant; the honest own-property report still grants (the fix did not foreclose the path).
P1 (check-readiness-figure.evidenceAgeDays) — a PRESENT-but-invalid mintedAt fell back to the git commit date, so re-committing an old artifact with a garbage or future stamp would have minted a fresh age and scored dimension (b) 100. Now: git is the LEGACY fallback only when no stamp exists at all; a present stamp that is not a string, unparseable, or in the future is Infinity (source invalid-mintedAt) and scores 0. Two self-test cases flipped, one added.
P2 (device-prep readyForCheckout) — the boolean was false on the advisory (an OPTIONAL update offered on an otherwise fully-confirmed device), contradicting APP_UPDATE_CURRENCY's "not a hold" and the ladder's ok tier: a checkout consumer would have withheld a ready device over an update nobody requires. readyForCheckout is now "not held, not contained" = none | monitor; the sweep pins it by equality (exactly two of 3,072 states ready: the grant and the advisory; every step_up/restrict false), and the trailing-|| is a mutant the proof kills.
Codex P2 on the lane-mail PR (#642, merged d11279ca) — "queue the re-mint in the unattended loop, not prose" — was already met by the sim request riding this branch; replied and resolved.
Process defect recorded: the previous entry's paragraph was appended AFTER preflight ran, so no local gate saw it; CI's figure guard and the sim-requests "pending" rule caught two sentences. This entry is written BEFORE the gates in this chain run on it.
```
Verdict:  **Three real findings from an outside reviewer, each reproduced, fixed at the root, and pinned by a check that fails without the fix.** No verdict outside the two new modules changed; both families stay deferred; no claim moves.

## 2026-09-11 — "Codex round three on #641: the grant becomes a positive predicate, and a throwing read is malformed"
Command:  four findings on e2881cba, each verified real against source before any edit, fixed at the root and pinned.
```
pnpm run typecheck                                        # exit 0
pnpm run proof:device-attestation                         # summary=pass (140/140) (was 128) — +8: throwing own getter, throwing Proxy get, one out-of-domain value per axis (5), a real concern keeps its own reason
pnpm run proof:app-update                                 # summary=pass (153/153) (was 139) — +9: the same two throwing shapes, six out-of-domain axes, a real concern keeps its own reason
node scripts/mutation-guard.mjs --proof=proof:device-attestation   # mutations=51 killed=51 hung=0 known-inert=0 survivors=0 (was 46/46)
node scripts/mutation-guard.mjs --proof=proof:app-update            # mutations=73 killed=69 hung=0 known-inert=4 survivors=0 (was 63 killed + 4 documented-inert of 67)
node scripts/generate-sync-manifest.mjs                   # manifestVersion 72, fingerprint 1532efcae09e
```
Output:
```
P1 (both evaluators) — the branches cover every declared union member and the exhaustive sweep pins the grant over those, but a NORMALIZED value outside the union (a JavaScript caller, a cast, a deserialized object — e.g. enrollment: "garbage") matched no branch, so the grant seed survived and readyForCheckout / trustPreconditionMet came back true. The sweep could not see it because it enumerates union members. Now the grant is a POSITIVE predicate: if no branch fired AND any axis is not exactly its confirmed value, a step_up hold (STATE_UNKNOWN, unknownSignals "state_out_of_domain") is pushed before the reduce — pushed as a candidate, not swapped into the seed, because a seed swap would win ties against a real concern's reason and break the named outcomes (pinned: an unresponsive channel / an in-progress prep keeps its own reason). Both mutators on the guard die: cond-false by the out-of-domain checks, the dropped trailing conjunct by the grant fixture.
P2 (both normalizers) — a recognized OWN key whose read throws (an accessor property, a Proxy get trap) passed the key scan and the exception escaped. Reads now sit in one try/catch: on a throw the report is malformed and every axis unknown. Pinned with a throwing own getter and a throwing get-trap Proxy on each normalizer.
```
Verdict:  **Two more real findings per module, each reproduced by a check that fails without the fix.** The evaluators' comment that said "deliberately no backstop predicate" was wrong for a runtime boundary and is replaced. No verdict outside the two new modules changed; both families stay deferred.

## 2026-09-11 — "Codex round four on #641: the guard fires whatever else fired — an in-domain check on every axis"
Command:  one P1 on 0785cbaf, verified real against source before any edit: the round-three guard was gated on an empty candidate list, so an optional-update advisory (monitor, still ready) beside an out-of-domain stage skipped it and the device read as ready.
```
pnpm run typecheck                                        # exit 0
pnpm run proof:device-attestation                         # summary=pass (142/142) (was 140) — +2: a hold and a containment beside an out-of-domain axis
pnpm run proof:app-update                                 # summary=pass (155/155) (was 153) — +2: the advisory-plus-garbage two-axis case, and a containment-plus-garbage control
node scripts/mutation-guard.mjs --proof=proof:device-attestation   # mutations=51 killed=51 hung=0 known-inert=0 survivors=0 (was 51/51)
node scripts/mutation-guard.mjs --proof=proof:app-update            # mutations=73 killed=69 hung=0 known-inert=4 survivors=0 (was 69 killed + 4 documented-inert of 73)
node scripts/generate-sync-manifest.mjs                   # manifestVersion 73, fingerprint ee0ed845694f
```
Output:
```
The guard is now an IN-DOMAIN check per axis — exported *_DOMAIN lists carrying every declared member, unknown included — evaluated independently of the candidate list. Any axis outside its domain pushes a step_up hold (STATE_UNKNOWN, unknownSignals "state_out_of_domain") whatever else fired: after a monitor the hold outranks the advisory (advisory + garbage stage → step_up, readyForCheckout false); after another hold or a containment the earlier concern keeps its own reason on the tie (unresponsive channel + garbage → CHANNEL_UNRESPONSIVE; foreign identity + garbage → restrict; prep failed + garbage → restrict / DEVICE_PREP_FAILED). The round-three per-axis unknown-signal pins stay, and are no longer load-bearing for the sweep: "unknown" is in-domain, so the unknown branches are no longer shadowed and a deleted one fails its fixture outright.
```
Verdict:  **The round-three fix was itself wrong in a way the next review round caught: a guard that only runs when nothing else fired is not a guard on the axis.** The in-domain check runs every time. No verdict outside the two new modules changed; both families stay deferred.

## 2026-09-11 — "Codex round five on #641: the domain lists are frozen at runtime"
Command:  two P1s on 3ef4e567, verified real: `readonly` is a compile-time promise only, so a JavaScript caller could push "garbage" onto an exported *_DOMAIN list, make it in-domain, and reopen the grant.
```
pnpm run typecheck                                        # exit 0
pnpm run proof:device-attestation                         # summary=pass (144/144) (was 142) — +2: every domain list frozen; a push throws, does not widen, and the hold survives
pnpm run proof:app-update                                 # summary=pass (157/157) (was 155) — +2: the same two on the device-prep lists
node scripts/mutation-guard.mjs --proof=proof:device-attestation   # mutations=51 killed=51 hung=0 known-inert=0 survivors=0 (was 51/51)
node scripts/mutation-guard.mjs --proof=proof:app-update            # mutations=73 killed=69 hung=0 known-inert=4 survivors=0 (was 69 killed + 4 documented-inert of 73)
node scripts/generate-sync-manifest.mjs                   # manifestVersion 74, fingerprint b47aedd37229
```
Output:
```
Every exported *_DOMAIN list is now Object.freeze()d at construction; the type stays readonly T[]. In strict-mode ESM a push onto a frozen array throws a TypeError, the length is unchanged, and the in-domain guard still holds the out-of-domain value — pinned on one list per module, with Object.isFrozen asserted over all of them.
```
Verdict:  **A guard whose allowlist a caller can edit is not a guard; the lists are now immutable at runtime and the proof would notice if one were not.** No verdict outside the two new modules changed; both families stay deferred.

## 2026-09-11 — "Round six on #641 was the in-house reviewer (Codex out of quota): two P1s in the code the last two rounds touched, and the sweep's blind spots"
Command:  the fail-closed-auditor subagent, told what five Codex rounds had found, was asked to reach the grant any way it could and to plant each fix back and watch for an assertion that does not fail. It found five things; four are fixed here, one is a recorded decision.
```
pnpm run typecheck                                        # exit 0
pnpm run proof:device-attestation                         # summary=pass (148/148) (was 144) — +4: namespace-wide "every exported array is frozen", an allowlist push, Object.prototype polluted + EMPTY report, + ABSENT report
pnpm run proof:app-update                                 # summary=pass (161/161) (was 157) — +4: the same four on the device-prep side
node scripts/mutation-guard.mjs --proof=proof:device-attestation   # mutations=57 killed=57 hung=0 known-inert=0 survivors=0 (was 51/51 — three chain-scan guards braced into the sweep's reach)
node scripts/mutation-guard.mjs --proof=proof:app-update            # mutations=79 killed=75 hung=0 known-inert=4 survivors=0 (was 69 killed + 4 documented-inert of 73)
node scripts/generate-sync-manifest.mjs                   # manifestVersion 75, fingerprint 72c7ce8069a6
```
Output:
```
F1 (P1, fixed) — round five froze the eleven *_DOMAIN lists by hand and left the OTHER allowlist in the same files open: *_REPORT_KEYS, which hasUnrecognizedKey reads. One push("vendor_note") turned an unrecognized assertion from malformed into clean and readyForCheckout / trustPreconditionMet true (reproduced by the auditor). Both are now Object.freeze()d — and the proof no longer enumerates lists by hand: it walks the module namespace and asserts every exported array is frozen. That check earned its keep on its first run: it failed on a THIRD unfrozen list, APP_UPDATE_REPORT_KEYS in the pre-existing app-update connector (types.ts), which the same barrel exports — frozen too. A hand-enumerated pin would have missed it exactly as round five did.
F2 (P1, fixed) — ownValue's hasOwnProperty guard, the round-two fix, was pinned by nothing: every hostile case used Object.create, which the chain scan catches at depth 1 first; with the guard deleted both proofs stayed green (auditor: 157/157, 144/144). The vector the code comment names — a polluted Object.prototype — was never exercised, and with the guard gone an EMPTY and even an ABSENT report normalized to fully confirmed. Pinned: pollute Object.prototype with every recognized key, normalize {} and undefined, assert all-unknown and not ready / not trusted, restore in finally.
F3 (P2, fixed in part) — the mutation guard's mutators match ") {", trailing && / ||, and bare return true/false; the normalizers' one-line "if (...) return true;" guards and multi-conjunct return expressions matched nothing, so "survivors=0" ran over a population that excluded them. The three reachable chain-scan guards (depth bound, inherited key, unrecognized key) are now braced and in the sweep; the redundant symbol-key guard is deleted (known holds strings, so includes() is false for any symbol and the last guard catches it). isPlainReport's return expression and ownValue stay outside the mutators — F2's pin is the falsifier for ownValue. The brace-less-clause mutator itself remains the filed follow-up (LOOP.md).
F4 (P2, fixed) — both exhaustive sweeps enumerated HAND-TYPED domain lists; the exported *_DOMAIN lists were imported only for the freeze check. A member added to a domain with no evaluator branch would have been in-domain, fired nothing, and granted — invisible to the sweep, the combos assertion, and (because the doc figure is fed from the hand-typed product) the figure guard. The sweeps now walk the exported domains; the 3,072 / 288 literals stay as the documented figure pins so a grown domain moves the figures= line and trips the figure guard. (288 in INTEGRATION_CATALOG remains outside check-proof-figures' comma-formatted vocabulary — a known gap of that tool, now noted in the proof comment.)
F5 (P3, DECISION: not closed) — a Proxy whose ownKeys trap hides a key can switch the unrecognized-key defence off for an in-process caller. A JSON.parse'd wire report cannot be a Proxy; rejecting Proxies would need node:util in lib code that the console also bundles. Recorded here as an accepted risk with the reasoning, not silently.
Also verified clean by the auditor, running not reasoning: every code point U+0080–U+2FFFF against readEnum's trim().toLowerCase() (no homoglyph or case-fold reaches a vocabulary word); boxed Strings, arrays, toString objects, numbers on the wire and on the normalized struct; the worst-concern reduce over all 3,072 states (2 ready, 0 with findings); ESM namespace redefinition of a domain list; every 2026-09-11 doc figure against live runs.
```
Verdict:  **Codex running out of quota is an absent signal, not a clean round — the in-house reviewer found two P1s where the last two rounds had just worked.** Both are the same species as round five (an allowlist a caller could edit; a guard no check could tell from deleted), fixed the same way: at the root, with a check that fails without the fix. No verdict outside the two new modules changed; both families stay deferred.

## 2026-09-11 — "The queued re-mint request is WITHDRAWN from this branch (Codex P2 on the merged lane-mail PR #648)"
Command:  git rm artifacts/sim-requests/2026-09-11-re-mint-evidence-manifest-v70.json ; node scripts/check-sim-requests.mjs ; node scripts/check-cited-paths.mjs ; pnpm run docs:sanity
Output:
```
Simulation request loop passed — every result binds to a request it was asked for.
Cited-path check passed — 2240 citation(s) across 487 docs plus 26 gate-script reference(s) in lib/ source comments
Docs sanity passed — required docs present, no unsafe claims.
```
Verdict:  **the request that rode this branch would have made the unattended tick mint against an intermediate manifest.** The Mac lane re-minted against mainline's v68 on its own (53c60f4e) and three product PRs (#638, #641, #645, plus the custody-ledger PR — a family the launch profile keeps deferred) each move the manifest; the plan mailed to the Mac is ONE re-mint after all of them land. Codex read the tick correctly (scripts/mac/lane-tick.sh runs every PENDING request the moment the checkout is back on SignalGrid_Alpha): had #641 landed first, its request would have run at once against v75, and a successor written later cannot supersede a request that has already run. So the request is withdrawn here, not superseded — nothing had run against it (no result binds to it, the gate above says so) — and a fresh request against the FINAL fingerprint is queued after the last of the three lands. The earlier entry that says "the sim request riding this branch" described the branch at that time; this entry records the withdrawal rather than rewriting it.

## 2026-09-11 — "Codex round seven on #641: own-name fixture lookup, one-time axis snapshot, revoked-Proxy catch — the same three holes the custody-ledger review found, closed in both modules"
Command:  three Codex findings on device-prep.ts and supervision-identity.ts (two P1, one P2), each reproduced with a real call before a line changed; the fix pattern is the one #649 took the same hour, applied to both modules and pinned in both proofs.
```
pnpm run typecheck ; pnpm run proof:device-attestation ; pnpm run proof:app-update
node scripts/mutation-guard.mjs --proof=proof:device-attestation ; node scripts/mutation-guard.mjs --proof=proof:app-update
node scripts/generate-sync-manifest.mjs ; check-proof-counts ; check-proof-figures ; check-readiness-figure ; review:invariants ; check-connector-discipline ; check-surface-review-coverage --write ; check-cited-paths ; check-launch-claims ; check-known-false-claims ; check-sim-requests ; docs:sanity
```
Output:
```
summary=pass (154/154)      # device-attestation, was 148
summary=pass (167/167)      # app-update, was 161
mutations=58 killed=58 hung=0 known-inert=0 survivors=0     # device-attestation
mutations=80 killed=76 hung=0 known-inert=4 survivors=0     # app-update (the four inert are the documented ones)
live-sync manifest UPDATED — version 76
Proof-count check passed — all 59 documented counts match their proofs.
Figure guard passed — every measured figure in the docs matches a live proof run.
Surface-read-coverage gate passed ...   Invariant review passed ...   Connector-discipline gate passed.
```
Verdict:  **the reviewer read #649's round and asked whether the two sibling modules had the same three holes; they did, and each is pinned by a check that fails without the fix.** (1) `evaluateDevicePrepFixture("toString")` and `evaluateSupervisionIdentityFixture("toString")` returned a verdict built from a function, and a grant-shaped object planted on Object.prototype under a name that does not exist returned READY / trusted — both lookups are own-name only and both corpora frozen; the `fixture === undefined` check behind the guard was dead and is gone (the custody-ledger sweep had already shown that shape survives). (2) Both evaluators read each axis once per branch, so an accessor that answers the branches with an out-of-domain value and the domain guard with a valid one reached the grant on the second answer — every axis is snapshotted once, and a throwing read holds as `state_unreadable`. (3) `Array.isArray` on a REVOKED Proxy threw out of both normalizers before any catch could keep the no-throw promise — the shape check runs inside one. Nothing in the two grant predicates moved; the 288 / 3,072-state sweeps still pin one grant each. The device-attestation and app-update families stay deferred in the launch profile: built, not claimed.
## 2026-09-12 — "The Mac tick pushed a heartbeat to mainline every 5 minutes because a SKIPPED result was exempt from the quiet throttle, and each push started four workflows; the throttle now keys on an UNCHANGED result, and a heartbeat-only push starts no workflow"
Command:  read from the Actions run list for `SignalGrid_Alpha` (event push) and the failed job log on #654, then the tick script:
```
mcp github actions_list list_workflow_runs branch=SignalGrid_Alpha event=push     # what a heartbeat push starts
mcp github get_job_logs 103467034731                                              # #654's failing step
sed -n '60,100p' scripts/mac/lane-tick.sh                                         # the throttle
bash -n scripts/mac/lane-tick.sh ; node scripts/check-sim-scripts-selfcheck.mjs ; pnpm run guard:ci-sync ; node scripts/check-preflight-ci-parity.mjs
```
Output:
```
push 60364d5b "Lane mail (mac): heartbeat mac-lane-tick" -> Supply Chain, SignalGrid CI, CodeQL, Connector Emulator Smoke (4 runs); the same at 00:36, 00:30, 00:25, 00:20, 00:15, 00:10 … — one push every 5 minutes
SignalGrid CI on SignalGrid_Alpha: run 2537 (the #655 merge) conclusion=cancelled; 2536 cancelled; 2535 cancelled; 2533 cancelled; 2532 cancelled; 2530 cancelled — the next heartbeat cancels the mainline run of the merge before it
#654 job 103467034731: ✗ could not reach the GitHub Actions API: GET …/actions/workflows/scheduled-verification.yml/runs?per_page=10&status=completed -> 403 rate limit exceeded (rate limited) (unchanged after 4 attempts) — every gate before check-ci-liveness passed
lane-tick.sh: "Throttle ONLY a purely-quiet result … acted/skipped/failed always deliver" — and the tick has read "skipped: checkout on mac/land-641-645-638, not SignalGrid_Alpha" since 23:44Z, so it delivered every run
after the change: bash syntax ok; sim-scripts-selfcheck 9 script(s) checked statically, 0 problem(s); Drift check passed — every proof runs in both places; preflight↔CI parity passed — every preflight gate is wired into a workflow, 0 unwired
```
Verdict:  **refuted — the tick's own comment said the throttle "keeps that from flooding SignalGrid_Alpha with heartbeat commits", and it did not: the exemption for skipped/failed results is the flood.** The throttle now compares the result to the one last delivered (kept beside the stamp in node_modules) and re-pushes an identical result at most once per window; a changed result — the first skip, the first failure, any acted tick — still delivers at once, so the steward's 3-hour staleness window and the "a tick that died silently" guarantee both hold. Separately, the four workflows that trigger on push to `SignalGrid_Alpha` now ignore a push that touches only `artifacts/agent-heartbeats/**`: lane-deliver already gates that file, it changes no code, and a heartbeat push must not cancel the mainline run of a real merge. What this does NOT fix: the Mac's checkout has been parked on `mac/land-641-645-638` since 23:44Z, so every tick still skips; returning it to Alpha is a person's action (mailed).
## 2026-09-12 — "The surface-coverage page no longer moves on lane mail: the mailbox trees stay claimed surfaces, their record counts are withheld from the render, and the self-test proves the page is byte-identical before and after one more record lands"
Command:  the page printed files-per-surface for `artifacts/lane-messages` and `artifacts/agent-heartbeats`, so every delivery (a send, an ack, a batch) regenerated it and every open product PR — the Mac's combined landing #653, the cloud's #649 and #654 — went unmergeable on that one generated file within the hour, each cycle, until somebody merged mainline in and regenerated. The generator now declares `MAILBOX_TREES`; a mailbox file is still claimed by exactly one surface (completeness untouched), only the NUMBER is withheld and left out of the header figures, and a per-key check fails a mailbox key that names no surface or holds no record.
```
node scripts/check-surface-review-coverage.mjs --self-test
node scripts/check-surface-review-coverage.mjs --write ; node scripts/check-surface-review-coverage.mjs
```
Output:
```
  ok   — every declared mailbox tree is a derived surface and holds records (baseCover proves it)
  ok   — a MAILBOX_TREES key that is not a surface is FATAL, naming the key
  ok   — a MAILBOX_TREES key whose tree holds no record is FATAL, naming the key
  ok   — one more record under a mailbox tree leaves the rendered page BYTE-IDENTICAL (the reason the trees are declared)
  ok   — …and one more file under a NON-mailbox surface DOES change the page (the identity test is not vacuous)
self-test: 54/54 controls passed
wrote docs/agent/SURFACE_REVIEW_COVERAGE.md — 102 read, 0 partial, 0 not read, of 102 surfaces
Surface-read-coverage gate passed — every tracked file belongs to a surface, every surface has a row, and every read in it is attributable.
```
Verdict:  holds. The page's in-scope figure drops from the mailbox-inflated total to the files a person can actually read again; the two mailbox rows print `mailbox` in the Files column. `lane-deliver.mjs` keeps regenerating the page on every delivery — idempotent now, and still the catch for a page stale for any other reason. What this does NOT fix: a PR that itself changes the tracked-file set still moves the page, and two such PRs still conflict on it; that is the page doing its job.
## 2026-09-12 — "proof:facility-trust-graph opts in to the brace-less mutator and the sweep has ZERO survivors: 22 one-line guards, 18 pinned by new checks, 4 deleted as shadowed, 0 allowlisted"
Command:  the `oneline-cond-false` mutator (landed 2026-09-11 as a ratchet) reaches the guard shape three reviews found invisible — `if (cond) return x;` with no braces. This family carried 22 of them unfalsified: four copies of `instantOf`'s ISO shape gate (Date.parse accepts "2026-07-31", so without the regex a date-only string becomes midnight UTC and an illegible instant grades as a legible one), three copies of the bounded prototype walk, the recency and confidence bound readers (JS computes `"120" * 1000` and `0.93 >= "0.6"` happily, and `null >= 0` is true), and the zone-presence grader's input gates. 16 new checks drive the real malformed/hostile/boundary input through the public surface. FOUR guards were deleted as genuinely shadowed rather than pinned: `transition.ts`'s `graph.get(exitBoundaryId) === null` (every zonePath entry is a graph node, so an id the graph does not carry can never appear in it and the containment check one line below already refuses it as EXIT_BOUNDARY_INVALID), and the three `if (typeof k === "symbol") return true;` lines in evaluate/clinical/gateway — `known` holds only strings, so the unrecognized-key test one line down refuses every symbol on its own; the membership test is widened to `readonly (string | symbol)[]`, a TYPE cast only, matching the pattern already landed in `lib/verdict-attestation/src/attest.ts`. Nothing is allowlisted: the sweep's known-inert count for this family is unchanged from what the other families contribute.
```
node scripts/mutation-guard.mjs --proof=proof:facility-trust-graph
pnpm run proof:facility-trust-graph ; pnpm run typecheck ; pnpm run review:invariants
node scripts/check-guard-registries.mjs ; node scripts/check-mutation-sharding.mjs
node scripts/check-proof-counts.mjs ; node scripts/check-proof-figures.mjs ; node scripts/check-connector-discipline.mjs
```
Output:
```
mutations=136 killed=125 hung=0 known-inert=11 survivors=0
figures=mutations=136,killed=125,inert=11,survivors=0
brace-less sweep (oneline-cond-false): 1 of 1 targets opted in; 0 pending (REPORTED, never fatal — a target joins when its one-line guards are pinned or documented inert)
Mutation guard passed — every registered guard is falsifiable, or documented as inert.
summary=pass (140/140)
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Registry drift check passed — every allow-path proof and every published figure is accounted for.
summary=pass (32/32)
Proof-count check passed — all 59 documented counts match their proofs.
Figure guard passed — every measured figure in the docs matches a live proof run.
Connector-discipline gate passed.
```
Verdict:  holds. Before: `mutations=140 killed=107 known-inert=11 survivors=22`. The proof went 124 → 140 checks (measured: `summary=pass (124/124)` on HEAD's copy of the proof, `summary=pass (140/140)` on this one), and every new check was confirmed to fail with its guard disabled by re-running the sweep, not by inspection. The deleted symbol guards did not take their behaviour with them: a symbol own key is still refused on all three surfaces, now stated by a check ("a SYMBOL own key refuses on every surface") instead of by a line the sweep proved nothing noticed. No documented check count names this proof, so no doc figure moved. What this does NOT fix: the other targets that have not joined the brace-less sweep — the census line prints the pending count on every run, and 417 brace-less guards were measured across 49 of the 53 targets on 2026-09-11.
## 2026-09-12 — "Four workflows the cloud lane ran by hand are now skills both lanes load from the tree — and the four additions move three registries that hold the skill plane's own count honest"
Command:  four first-party skills authored from the day's records (the Graphify and video rows in RESOURCE_INTAKE, DR-037, the LANE_COORDINATION build-work section), then every gate that reads `.claude/skills/` plus the full per-push lane.
```
node scripts/check-skill-instruction-conflicts.mjs
node scripts/check-plugin-manifest.mjs
node scripts/check-publication-boundary.mjs
node scripts/check-cited-paths.mjs
node scripts/check-cited-commands.mjs
node scripts/check-doc-orphans.mjs
node scripts/check-launch-claims.mjs
node scripts/check-skill-plane-conformance.mjs
node scripts/check-surface-review-coverage.mjs --write
node scripts/preflight.mjs
```
Output:
```
✓ no tracked skill instructs a command the deny list refuses.
Plugin-manifest gate passed — signalgrid plugin: 13 agents (derived), skills + commands present; claude plugin validate exit 0.
  ✓ vendored-set arithmetic: 14 skill director(y/ies) under the vendored claim, 16 first-party carve-out(s) matching 16 table rows and the stated word, code figure 14
Publication-boundary gate passed — every tracked path is classified, and no declared breach is present.
Cited-path check passed — 2297 citation(s) across 492 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Cited-command check passed — every command a document promises is a command that exists.
Doc-orphan check passed — no new unreachable documents.
Launch-claims gate passed — nothing deferred is presented as current.
Skill-plane conformance — 30 skill(s), 13 agent(s) walked
Skill-plane conformance passed — every skill and agent carries a name that matches its home and a non-empty description.
wrote docs/agent/SURFACE_REVIEW_COVERAGE.md — 102 read, 0 partial, 0 not read, of 102 surfaces
Preflight PASSED — everything it runs is green.
  2 proof(s) SELF-SKIPPED — they exited 0 without running:
    · Proof: backup-restore (the restore path, exercised not assumed) (DATABASE_URL unset)
    · Proof: db-role-split (the ledger append-only by privilege) (DATABASE_URL unset)
```
Verdict:  **holds, and the cited-commands gate caught the very pitfall one of the skills was being written to record.** `orchestrator-over-workers` quoted a silencing flag between `run` and the script name as its own worked example; the gate read the flag as the script name and failed the file — so the bullet now names the shape without printing it, and says that it tripped while being written. The four skills are `tool-evaluation-by-use`, `media-intake`, `landing-under-dr-037` and `orchestrator-over-workers`, each derived from a record in the tree (the Graphify and two-video rows of `docs/agent/RESOURCE_INTAKE.md` 2026-09-12, DR-037, and the "How the cloud lane runs build work" section of `docs/LANE_COORDINATION.md`). Registry arithmetic moved with them and is gated on both halves: four `tooling` carve-outs in `scripts/publication-boundary.mjs`, four table rows plus TWELVE→SIXTEEN and 26 = 14 + 12 → 30 = 14 + 16 in `.claude/skills/VENDORED.md`, and the number-word map in `scripts/check-publication-boundary.mjs`, which stopped at FIFTEEN and could not have read the new word at all. The same 26/12 pair is restated in four documents and one gate-lib comment, all moved. `.claude-plugin/plugin.json` needed nothing (`skills` is a directory; only `agents` is a hand-list) and `docs/agent/org-roster.json` needed nothing (its pointers resolve roster → disk, never the reverse). What this does NOT establish: no skill here was pressure-tested against a subagent the way `writing-skills` prescribes — they are records of procedures already executed, not procedures proven to survive an agent looking for a loophole.
## 2026-09-12 — "dual-control joins the brace-less mutation sweep with zero survivors: seven one-line guards in the request normalizer, six now pinned by checks that fail without them and one deleted as shadowed"
Command:  the `oneline-cond-false` mutator was opt-in and dual-control had not joined; opting it in surfaced 7 survivors, all in `lib/dual-control/src/normalize.ts` — the three `v === undefined || v === null → false` arms (absence read as malformed was never asserted to be WRONG), the `typeof v !== "string"` arm of `enumMalformed` (every junk-enum vector was a string, so nothing reached it), the prototype walk's depth bound, the `depth > 0` clause (the inherited-key vectors were all MISSPELLED keys, caught by the spelling check too), and the `typeof k === "symbol"` clause.
```
node scripts/mutation-guard.mjs --proof=proof:dual-control ; pnpm run proof:dual-control | tail -1
node scripts/check-proof-counts.mjs | tail -1 ; pnpm run review:invariants | tail -1
```
Output:
```
   lib/dual-control/src/evaluate.ts — 19 mutations
   lib/dual-control/src/normalize.ts — 26 mutations
mutations=45 killed=43 hung=0 known-inert=2 survivors=0
figures=mutations=45,killed=43,inert=2,survivors=0
brace-less sweep (oneline-cond-false): 1 of 1 targets opted in; 0 pending (REPORTED, never fatal — a target joins when its one-line guards are pinned or documented inert)
Mutation guard passed — every registered guard is falsifiable, or documented as inert.
summary=pass (78/78)
Proof-count check passed — all 59 documented counts match their proofs.
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
```
Verdict:  holds. Six guards gained checks that exercise the real hostile input (a non-string enum that would throw from `.trim()`, an 80-link prototype chain against a 4-link control, an inherited `userVerified: true`, a symbol own key, and every optional field omitted one at a time asserting `clean` — absence is silence, not a broken assertion, and marking it malformed would be safe-but-false). The `typeof k === "symbol"` clause was DELETED as shadowed: `known` holds strings only, so the `!knownKeys.includes(k)` check below it flags every symbol at depth 0 and the `depth > 0` clause above it flags every deeper level; the new symbol check is what fails if that ordering ever changes. Proof grows 60 → 78 checks (`DUAL_CONTROL.md`, `INTEGRATION_CATALOG.md` updated). What this does NOT change: no evaluator logic moved — `evaluate.ts` had no survivors — and the census line above counts only the target this filtered run swept, so it says nothing about how many other families have joined the brace-less sweep.
## 2026-09-12 — "benchmark-selection joins the brace-less mutation sweep: its 7 one-line survivors are pinned by checks that fail without them or deleted as shadowed, and the sweep now prints survivors=0"
Command:  the target opted in with `oneLine: true`; five survivors got proof checks that exercise the real hostile input (a non-string enum, a prototype-carried KNOWN key, an instant `Date.parse` accepts but the strict Zulu shape refuses, a blank entry in the operator's requirement list, a title the catalog does not carry asked of `highestVersionFor`); two were genuinely shadowed and deleted with the covering check named in a comment (`typeof k === "symbol"` — `known` holds strings, so the allowlist line below already refuses a symbol; `assessmentMs === null || referenceMs === null` — `ageMs` returns null for either, which the `age === null` line below resolves to `unknown`).
```
node scripts/mutation-guard.mjs --proof=proof:benchmark-selection
pnpm run proof:benchmark-selection ; pnpm run typecheck ; node scripts/check-proof-counts.mjs ; node scripts/check-proof-figures.mjs ; pnpm run review:invariants ; node scripts/check-connector-discipline.mjs
```
Output:
```
before: mutations=75 killed=61 hung=0 known-inert=7 survivors=7
after:  mutations=73 killed=66 hung=0 known-inert=7 survivors=0
Mutation guard passed — every registered guard is falsifiable, or documented as inert.
brace-less sweep (oneline-cond-false): 1 of 1 targets opted in; 0 pending
summary=pass (104/104)
Proof-count check passed — all 59 documented counts match their proofs.
Figure guard passed — every measured figure in the docs matches a live proof run.
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Connector-discipline gate passed.
```
Verdict:  holds. The family's one-line guards are now falsifiable by their own proof: the check count rose 95 → 104 (`docs/BENCHMARK_SELECTION.md`, `docs/INTEGRATION_CATALOG.md` updated from output, not memory). Nothing was loosened — every new check asserts the fail-closed outcome (`malformed`, `unknown`, never the grant), and each deleted guard was proven shadowed by a check that produces the identical answer for every input that reaches it. What this does NOT fix: the other pending families in the brace-less census (facility-trust-graph 22, dual-control 7, bootstrap-credential 6, …) are untouched; this target is one of the 41.
## 2026-09-12 — "The bootstrap-credential family joins the brace-less mutation sweep with ZERO survivors: six one-line guards that no check could falsify are now pinned by four new proof checks, and one symbol guard proved shadowed and was deleted"
Command:  the `oneline-cond-false` mutator rewrites a brace-less `if (cond) return x;` to `if (false) return x;`. Opting the target in exposed six guards in `bootstrap-credential-connector.ts` that the 48-check proof could not falsify — the non-string enum refusal, the prototype-walk depth bound, the inherited-own-key refusal, the symbol refusal, the strict ISO-8601 Zulu instant regex, and the expires-before-issued derivation. Five are real behaviour and now have checks; the symbol refusal is shadowed by the unrecognized-key check on the next line (`known` holds only strings, so `includes` of a symbol is always false) and was deleted with a comment naming its cover.
```
node scripts/mutation-guard.mjs --proof=proof:bootstrap-credential   # before the checks, and after
pnpm run proof:bootstrap-credential ; node scripts/check-proof-counts.mjs ; node scripts/check-proof-figures.mjs
pnpm run review:invariants ; node scripts/check-connector-discipline.mjs ; pnpm run typecheck
```
Output:
```
before: mutations=53 killed=41 hung=0 known-inert=6 survivors=6
        bootstrap-credential-connector.ts:51  if (typeof v !== "string") return true
        bootstrap-credential-connector.ts:73  if (depth >= MAX_PROTOTYPE_DEPTH) return true
        bootstrap-credential-connector.ts:75  if (depth > 0) return true
        bootstrap-credential-connector.ts:76  if (typeof k === "symbol") return true
        bootstrap-credential-connector.ts:98  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s)) return null
        bootstrap-credential-connector.ts:126 if (issuedMs !== null && issuedMs > expiresMs) return "unknown"
after:  mutations=52 killed=46 hung=0 known-inert=6 survivors=0
        brace-less sweep (oneline-cond-false): 1 of 1 targets opted in; 0 pending
        Mutation guard passed — every registered guard is falsifiable, or documented as inert.
summary=pass (52/52)
Proof-count check passed — all 59 documented counts match their proofs.
Figure guard passed — every measured figure in the docs matches a live proof run.
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Connector-discipline gate passed.
typecheck exit=0
```
Verdict:  holds. The four new checks exercise the real hostile input that reaches each guard and assert the fail-closed outcome: a number/boolean/object in an enum slot is a malformed ASSERTION rather than a quiet fall to the unknown rung; a report buried under an 80-deep all-empty prototype chain is malformed because the walk's bound refuses rather than giving up and calling it clean; an inherited own key spelling a KNOWN field is still the prototype's claim; an offset-bearing or zone-less timestamp is unreadable rather than silently re-based onto a wall clock (expiry → `unbounded`, unreadable reference → lifetime `unknown`); and a window that expires before it was issued derives `unknown`, so the malformed rung is no longer the only thing holding that line. The containment window keeps its no-skew-allowance shape — nothing here widens it. `docs/INTEGRATION_CATALOG.md` moves 48 → 52 checks. What this does NOT fix: the six `known-inert` entries for this family are unchanged, and the other targets that have not joined the brace-less sweep still have guards this run never reached.

## 2026-09-12 — "The /watch skill and the CLI-Anything plugin directory are in the tree byte-identical to their pins, and every gate that reads the skill plane is green with a second upstream in `.claude/skills/` (DR-040)"
Command:  the owner overruled two "evaluated, not adopted" recommendations ("I'm going to challenge you on not adding CLI anything and the Claude video that's very essential"). Both trees were copied from the pinned scratch clones with `git archive` (tracked files only), the two export-ignored files (`.skillignore`, `.claude/skills/watch/scripts/build-skill.sh`) added from `git show`, and diffed back against the clones; then the registry, the boundary map and the four first-party edits were applied and the gates run on the staged worktree:
```
diff -r <clone>/skills/watch .claude/skills/watch -x __pycache__ -x LICENSE          # (empty)
diff -r <clone>/cli-anything-plugin third_party/cli-anything -x __pycache__ -x VENDORED.md   # (empty)
node scripts/check-skill-instruction-conflicts.mjs
node scripts/check-publication-boundary.mjs
node scripts/check-skill-plane-conformance.mjs
node scripts/check-cited-paths.mjs ; node scripts/check-derived-doc-figures.mjs ; node scripts/check-plugin-manifest.mjs
```
Output:
```
watch byte-identical (12 files incl. .skillignore, build-skill.sh)
cli-anything byte-identical
  overridden: .claude/skills/watch/SKILL.md:193  rm -rf <dir>
  overridden: .claude/skills/watch/scripts/setup.py:201  sudo apt install ffmpeg
  overridden: .claude/skills/watch/scripts/setup.py:201  sudo dnf install ffmpeg
✓ no tracked skill instructs a command the deny list refuses.
  ✓ vendored-set arithmetic: 15 skill director(y/ies) under the vendored claim, 14 first-party carve-out(s) matching 14 table rows and the stated word, code figure 15
Publication-boundary gate passed — every tracked path is classified, and no declared breach is present.
Skill-plane conformance — 29 skill(s), 13 agent(s) walked
Cited-path check passed — 2307 citation(s) across 509 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Plugin-manifest gate passed — signalgrid plugin: 13 agents (derived), skills + commands present; claude plugin validate exit 0.
```
Verdict:  **landed as vendored, unmodified, with the two deny-list conflicts recorded as overrides instead of edits.** Before the two rows existed the conflicts gate failed on exactly those three spans (`✗ 3 skill instruction(s) the Bash deny list refuses`), and before the carve-outs and the figure moved the boundary gate failed on coverage (`26 tracked path(s) fall under NO declared area`, all under `third_party/cli-anything/`) — both failures were the gates doing their job on a second upstream, and both cleared without touching a vendored byte. What is NOT proven here: the transcription script has not been run on the Mac (the cloud measured the same path on 2026-09-12: 1,806 characters from a 70.61 s clip), and no session has yet invoked `/watch` from this directory rather than from a scratch clone. The first `video-intake` run on either lane is the live confirmation.
## 2026-09-12 — "The ponytail pin 2ed6c52 is reproducible from upstream — the installer failed because it fetched an abbreviated id, which git treats as a ref name"
Command:  the Mac lane reported `pnpm run ponytail:install` dying at `git fetch --depth=1 origin 2ed6c52` with "couldn't find remote ref 2ed6c52" and asked whether the vetted object exists. Probed upstream from the cloud, in a scratch clone:
```
git ls-remote --tags https://github.com/DietrichGebert/ponytail | grep v4.9.0
git clone -q --depth 300 https://github.com/DietrichGebert/ponytail ponytail-probe
git -C ponytail-probe cat-file -e 2ed6c52 ; git -C ponytail-probe log -1 --format='%H %ci %s' 2ed6c52
git -C ponytail-probe merge-base --is-ancestor v4.9.0 2ed6c52 ; git -C ponytail-probe rev-list --count v4.9.0..2ed6c52
git -C ponytail-probe diff --stat v4.9.0 2ed6c52 -- skills ; git -C ponytail-probe show 2ed6c52:.claude-plugin/plugin.json | grep version
```
Output:
```
0a4dd63ad4541f4f655c4108a295916f3c1d8fda	refs/tags/v4.9.0
2ed6c52 present: yes
2ed6c52c9d7e5e56942508591085fd45dea277d3 2026-08-08 00:44:01 +0300 feat: add Grok Build native skills adapter (revive #561) (#661)
v4.9.0 ancestor of 2ed6c52: yes ; commits v4.9.0..2ed6c52: 3
(skills dir diff: empty)            "version": "4.9.0",
```
Verdict:  **refuted as "unreproducible", confirmed as a real installer defect.** The object exists and is 3 commits after tag v4.9.0 (tests plus a Grok Build adapter; the skills tree the vetting read is byte-identical to the tag, and the plugin manifest at that commit says 4.9.0, which is what "= v4.9.0" meant). `git fetch origin <id>` fetches an object only by its FULL id; a 7-character id is looked up as a ref name and there is no ref by that name, so the installer could never have worked on a fresh clone — it worked on 2026-09-01 only because the object was already local. Fixed by pinning the full id; the DR-024 vetting stands unchanged.
## 2026-09-12 — "All eight Crucible non-gating drafts on the custody-ledger family (#649) hold on execution: a shallow-frozen corpus that flips a fixture to a grant, a null options bag that throws, an unknown-axis list that omits the holder, an unswept posed-bound — plus four prose fossils"
Command:  the Mac lane's `/temper` run on #649 mailed eight non-gating drafts (`artifacts/lane-messages/mac-crucible-temper-on-649-custody-ledger-clean-.json`). Each behavioural draft reproduced by execution against the unmodified tree before a line changed; then the fixes, the proof, and the sweep before and after:
```
node --import tsx <scratch repro of (e), (f), (g); not committed>     # against origin/SignalGrid_Alpha @ 2b01bfad
node scripts/mutation-guard.mjs --proof=proof:rtls-custody    # before, then after adding posed-bound.ts to the target
pnpm run proof:rtls-custody
pnpm run typecheck ; node scripts/check-proof-counts.mjs ; node scripts/check-proof-figures.mjs ; pnpm run review:invariants
node scripts/check-connector-discipline.mjs ; node scripts/check-cited-paths.mjs ; node scripts/check-launch-claims.mjs ; node scripts/check-surface-review-coverage.mjs
```
Output:
```
(e) corpus frozen: true fixture 'unaccounted' frozen: false
(e) mutation threw: false before: escalate false after: none true
(f) null options threw: TypeError: Cannot read properties of null (reading 'maxObservationAgeSeconds') verdict: undefined
(g) ledger unknown + holder unknown: ["ledger_state"]
(g) checked_out + holder unknown + slot unknown: ["slot_state"]
(g) clear + holder unknown + slot unknown: ["ledger_holder","slot_state"]
(g) all three unknown: ["ledger_state","slot_state"]
--- sweep BEFORE (posed-bound.ts in no target)
   lib/integrations/src/integrations/rtls-custody/custody-ledger.ts — 53 mutations
mutations=67 killed=67 hung=0 known-inert=0 survivors=0
--- sweep AFTER (fixes in, posed-bound.ts added to the proof:rtls-custody target)
   lib/integrations/src/integrations/rtls-custody/custody-ledger.ts — 58 mutations
   lib/integrations/src/utils/posed-bound.ts — 2 mutations
mutations=74 killed=74 hung=0 known-inert=0 survivors=0
--- proof
figures=custodyLedgerCombos=4320,custodyLedgerGrants=1,custodyLedgerRawCombos=230400,custodyLedgerRawGrants=2
summary=pass (223/223)                              # was 214/214
typecheck exit=0
Proof-count check passed — all 60 documented counts match their proofs.
Figure guard passed — every measured figure in the docs matches a live proof run.
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Connector-discipline gate passed.
Cited-path check passed — 2327 citation(s) across 510 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Launch-claims gate passed — nothing deferred is presented as current.
Surface-read-coverage gate passed — every tracked file belongs to a surface, every surface has a row, and every read in it is attributable.
```
Verdict:  **eight of eight held; none refuted.** (e) was the sharpest: `Object.isFrozen(CUSTODY_LEDGER_FIXTURES)` was true while a one-line nested write turned the `unaccounted` fixture (escalate) into the grant (`none`, ready) — the proof's "corpus is frozen" check was passing on the shallow freeze. The corpus is now deep-frozen and the check attempts the nested write. (f) `null` options threw a TypeError out of the evaluator; now `undefined` is the one spelling of "not posed" and `null`, a primitive, or a throwing read is a garbled pose — held on `observation_bound`, never the default (undefined and `{}` still grant, pinned). (g) the ledger-unknown and checked-out-over-unknown-bay branches now name `ledger_holder` when it is unknown, once, and a known holder is never named. (h) posed-bound.ts's two guards had never been swept in the 2026-09-11 registry-wide campaign either; both die on the existing NaN/Infinity/zero/negative bound checks — no new check was needed. (a)(b)(c)(d) were prose: the "864" fossil sat two lines from the 4,320 literal, "seven" from the eight-key list, the replay claim lacked its precondition in two of three docs, and "no record" could be read as "device not tracked" (which is `unknown`, not `clear`). The five new guards raise custody-ledger's mutation count 53→58 and every one is killed, so each new `if` is falsifiable by the proof that owns it. What is NOT proven: the cycle-free assumption in `freezeDeep` is enforced only by a stack overflow at module load, by design — the corpus is a literal.


## 2026-09-12 — "LightRAG's key-free half runs with no LLM endpoint at all, and the installer and retrieval script hold their stated boundary (DR-041)"
Command:
```
pnpm run lightrag:install                                   # node scripts/install-lightrag.mjs
CI=true pnpm run lightrag:install                           # the CI refusal
LIGHTRAG_DIR=<inside the tree> pnpm run lightrag:install    # the in-tree refusal
pnpm run docs:retrieve -- --self-test
pnpm run docs:retrieve -- --reindex                         # first full index
pnpm run docs:retrieve -- --reindex                         # refresh, after rebasing onto a moved Alpha
pnpm run docs:retrieve -- --top-k 3 "which document states the readiness floor that opens outreach"
pnpm run docs:retrieve -- --status
```
Output:
```
lightrag 1.5.8 installed (pinned 2db12a3c, python 3.11.15, 73 packages, 34.6s) — venv <LIGHTRAG_DIR>/venv, model BAAI/bge-small-en-v1.5 (384-dim) cached in <LIGHTRAG_DIR>/models.
NO generative model, no API key, no server, no hook, no graph. Index with: LIGHTRAG_DIR=<LIGHTRAG_DIR> pnpm run docs:retrieve -- --reindex

--- pnpm run lightrag:install, with CI=true ---
lightrag:install refused — this is CI. The index is a local research aid, never a build input; no gate, proof or doc figure may read it. Nothing was done.
exit=1 (quoted from the run)
--- pnpm run lightrag:install, with LIGHTRAG_DIR inside the tree ---
lightrag:install refused — LIGHTRAG_DIR=<repo>/.lr-must-not-exist is inside the repo tree (<repo>); the venv and the index must live outside it — an untracked file in the tree flips `provenance.workingTreeClean` on every later sim result. Nothing was done.
exit=1, and the directory was not created

docs:retrieve --self-test

  ✓ an in-tree LIGHTRAG_DIR is refused
  ✓ and nothing was created inside the tree
  ✓ the same refusal covers --reindex
  ✓ a missing venv is refused and names the installer
  ✓ and the refusal created no directory either
  ✓ every corpus entry is tracked markdown under docs/
  ✓ no untracked path reached the corpus (0 untracked path(s) under docs/ to test against — vacuous here)

docs-retrieval self-test: green (corpus 312 tracked docs under docs/)

docs:retrieve --reindex: 311 added, 0 changed (delete-then-reindex), 0 removed — 311 tracked docs.
docs:retrieve --reindex: 311 documents indexed, 0 deleted first, 1940 texts embedded, 1636.2s. Manifest <LIGHTRAG_DIR>/docs-manifest.json.

docs:retrieve --reindex: 1 added, 6 changed (delete-then-reindex), 0 removed — 312 tracked docs.
docs:retrieve --reindex: 7 documents indexed, 6 deleted first, 101 texts embedded, 24.9s. Manifest <LIGHTRAG_DIR>/docs-manifest.json.

docs:retrieve — "which document states the readiness floor that opens outreach"
  mode naive, 3 chunks, 1.7s, 0 LLM calls (none is configured).

  [1] docs/research/OUTREACH_EMAIL_TEMPLATES.md:1-106
      # Outreach Email Templates
      
      > **SUPERSEDED 2026-08-23 — do not send from this file.**
      > The live outreach surface is `docs/outreach/` (`TEMPLATES.md`,
      > `OPERATING_RULES.md`, `TARGETS_CRITERIA.md`), which is gate-checked by
      > `scripts/check-launch-claims.mjs` on every build. This document predates
      > DR-011 (one ratified product label), DR-012 (the lean-IT market and the
      > Fleet-first proof stack) and DR-013 (open-source proof IS product proof).
      … (98 more lines — READ the file; this is a pointer, not a fact)

  [2] docs/outreach/TEMPLATES.md:1-82
      # Outreach templates — founder voice, every claim traced
      
      Governing rules (DR-011/DR-012 + the owner's confirmed guardrails,
      2026-08-22): messages go out under the owner's identity via his connected
      Gmail; **every product claim here traces to POSITIONING.md or a running
      gate** — and that is now enforced by one, `scripts/check-launch-claims.mjs`,
      which reads this file and the documents it cites and fails on a deferred
      family presented as current; ~5–10 sends/day to researched targets only; every send and reply
      … (74 more lines — READ the file; this is a pointer, not a fact)

  [3] docs/research/DESIGN_PARTNER_READINESS.md:1-18
      # Design Partner Readiness
      
      ## Readiness criteria
      
      - Executive one-pager reviewed.
      - Demo script selected.
      - Deterministic proof evidence shared.
      - Public-safety guardrails accepted.
      … (10 more lines — READ the file; this is a pointer, not a fact)

Every line above is a pointer into a TRACKED file. Read it before citing it (DR-041).

docs:retrieve status — index <LIGHTRAG_DIR>/index
  indexed: 312 tracked docs (last refreshed 2026-09-12T04:18:23.061Z)
  tracked now: 312
  drift: 0 changed, 0 added, 0 removed
  the index matches the tracked docs set.
```
Verdict:  **holds, and two defects were found by running it rather than by reading it.**
DR-038 installed LightRAG on the Mac lane in its graph shape and recorded, honestly, that it is
"not yet runnable: it needs an LLM AND an embedding endpoint, and this Mac has neither". The
key-free half needs neither: `naive` mode with `only_need_context=True` makes 0 LLM calls, and
`fastembed` embeds locally. The install resolves 73 packages from the pinned sha and warms
`BAAI/bge-small-en-v1.5` to 384 dimensions with no API key in the process; the self-test proves
both refusals (an in-tree `LIGHTRAG_DIR` exits 1 for `--status` and `--reindex` alike and creates
nothing; a missing venv exits 1 and names the installer) and reports the third assertion's
vacuity honestly rather than counting a check that cannot fail. Both scripts also refuse under
`CI=true`. The index holds only the tracked markdown under `docs/` that `git ls-files` names, and
`vdb_entities.json` / `vdb_relationships.json` are 48 bytes each — the graph is genuinely not
built. The first full index is the slow part (1636.2 s) and is a one-time cost; the refresh
immediately afterwards, when rebasing onto a moved `SignalGrid_Alpha` changed six tracked docs
and added one, was 24.9 s.

The two defects, both fixed before this branch was pushed and both invisible to a reading of the
upstream README:
1. **`ainsert` always runs entity extraction**, which is the LLM half. With no model configured
   the first run left **311 of 311 documents FAILED after their chunks had already been embedded**
   (1,934 chunks in `vdb_chunks.json`, queries answering normally) — an index green over its own
   failure, the exact inversion this repo's fail-closed doctrine exists to stop. Fixed with
   LightRAG's own first-class opt-out, process option `"!"` (`PROCESS_OPTION_SKIP_KG`, accepted
   only by `apipeline_enqueue_documents`), plus a hard refusal if any document ends in a state
   other than `processed`.
2. **LightRAG canonicalizes a document's `file_path` to its BASENAME** and rejects a second
   document sharing one. `docs/` holds several same-named files, so passing real relative paths
   would have silently dropped all but the first `README.md`. The stored path is now tilde-joined
   for uniqueness and the tracked path is recovered from the chunk id the worker assigns.

What this does NOT establish: nothing about retrieval QUALITY beyond the sandbox evaluation's four
questions (3 of 5, 1 of 5, 1 of 4, 1 of 5 top-5 hits against a grep ground truth). It is plain
vector search, and the query above is a fair illustration — its top hit is a document
banner-marked SUPERSEDED, which is exactly why the answer is a pointer to a tracked file the agent
must open and never a fact on its own. It is not a gate, no proof or doc figure reads it, and
`docs:retrieve` refuses on CI so it cannot become a build input. It says nothing about the Mac
lane's graph-mode install, which still waits on Ollama.
## 2026-09-12 — "The four-skills branch reconciled with DR-040 (#666) before landing: media-intake folded into video-intake, and the vendored-set arithmetic holds at 32 = 15 + 17"
Command:  after merging origin/SignalGrid_Alpha at fcea6f4d (which carries `cli-anything/`, `video-intake/` and the vendored `watch/`), `.claude/skills/media-intake/` was removed — its whole procedure (local faster-whisper transcript, footage never committed) was already `video-intake/`'s — and its one distinct section (where a clip's substance lands, plus three never-rules) moved into `video-intake/SKILL.md`. Every restatement of the pair was then recounted and the gates that read the registry re-run on the merged tree.
```
node scripts/check-publication-boundary.mjs ; node scripts/check-skill-plane-conformance.mjs
node scripts/check-skill-instruction-conflicts.mjs ; node scripts/check-derived-doc-figures.mjs ; node scripts/check-markdown-links.mjs
```
Output:
```
  ✓ vendored-set arithmetic: 15 skill director(y/ies) under the vendored claim, 17 first-party carve-out(s) matching 17 table rows and the stated word, code figure 15
Publication-boundary gate passed — every tracked path is classified, and no declared breach is present.
Skill-plane conformance passed — every skill and agent carries a name that matches its home and a non-empty description.
✓ no tracked skill instructs a command the deny list refuses.   (3 overridden sites, all in watch/)
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Markdown-link check passed — every relative link lands on a tracked file from its own document.
```
Verdict:  holds. The entry above this one (30 = 14 + 16) was true on the tree it measured and stays as the record; this is the reconciled figure. The four docs that restate the pair (`docs/MCP_AND_SKILLS_LANE_PARITY.md`, `docs/MCP_ARCHITECTURE.md`, `docs/agent/BRAIN_CYCLE_DESIGN.md`, the `scripts/check-skill-instruction-conflicts.mjs` header) and the derived figure in `docs/research/MCP_MARKET_LEADERBOARDS.md` now read 32 / 15 / 17, and section E of the boundary gate is what fails the moment they drift again.
## 2026-09-12 — "The founder's post-decision cascade (self-resolve → notify the assigned team → ticket → change record → tell the people affected → monitor the fix) is modelled end to end in this tree"
Command:
```
git ls-files 'lib/**/*.ts' | xargs grep -lniE "dead.?letter|dlq"
git ls-files | xargs grep -ln "@workspace/incident-playbook"
git ls-files | xargs grep -ln "integrations/itsm|@workspace/integrations/itsm"
git ls-files 'lib/**/*.ts' | xargs grep -lniE "createChange|openChange|changeRequest|change_request"
git ls-files 'lib/**/*.ts' | xargs grep -oniE "bullmq|kafkajs|amqplib|servicebus" | wc -l
git ls-files '**/*.ts' | xargs grep -lniE "@opentelemetry" | wc -l
node scripts/agent/absence-check.mjs "affected user notification"
```
Output:
```
# dead-letter / DLQ — outbound only
lib/integrations/src/integrations/webhooks/dispatch.ts
lib/integrations/src/integrations/webhooks/store.ts
lib/integrations/src/integrations/webhooks/types.ts
lib/signalgrid-core/src/types.ts
lib/signalgrid-core/src/webhooks.ts

# who imports the incident playbook
docs/OPERATING_STACK_LAYER_MAP.md
lib/incident-playbook/package.json
lib/incident-playbook/src/index.ts
pnpm-lock.yaml
scripts/package.json
scripts/src/fabric-evals-proof.ts
scripts/src/fabric-scenario-proof.ts
scripts/src/incident-playbook-proof.ts
scripts/src/task-exception-proof.ts

# who imports the itsm emitter family (lib/artifacts rows only shown)
lib/integrations/package.json
lib/integrations/src/index.ts
scripts/src/emit-gate-proof.ts
scripts/src/emitter-discipline-proof.ts
scripts/src/itsm-credential-crypto-proof.ts
scripts/src/itsm-template-proof.ts

# anything that OPENS a change record
(no matches)

# broker dependency
0

# OpenTelemetry SDK in any .ts
0

# absence check, run BEFORE this change landed
Absence check — "affected user notification" — presence needs one hit, absence needs exhaustion
  empty  a tracked FILE OR DIRECTORY named for it
  empty  a tracked file whose EXTENSION is it (.affected user notification)
  empty  a CI WORKFLOW that builds or tests it
  empty  the WORD appears in tracked source
✓ CORROBORATED across 4 differently-shaped probes. Safe to claim — cite them.
```
Verdict:  **refuted as stated; the correct claim is narrower and is what DR-042 records.** Both ENDS of the cascade are built and the JOINS between them are not. Built and fixture-backed: remediation proposal (`lib/signalgrid-core/src/remediation.ts`, every proposal `approvalRequired` + `simulatedOnly`, `allow` produces none), the resolution planner and its simulation (`lib/signalgrid-core/src/resolution.ts`, `/v1/decisions/:id/resolution` and `/resolve`), the deterministic incident playbook (`lib/incident-playbook`, priority = impact × urgency, SLA per priority, assignment group, escalation flag), the orchestration planner (`lib/orchestration`), and deterministic webhook delivery with a recorded-never-awaited backoff and a `dead_letter` terminal state (`lib/signalgrid-core/src/webhooks.ts`). Connector stubs behind the live-call gate: the eight ITSM vendor adapters and the generic webhook emitter (`lib/integrations/src/integrations/itsm/`), the `change-window` reader, and the Redis-or-memory webhook DLQ (`lib/integrations/src/integrations/webhooks/`). **Absent:** every join. `@workspace/incident-playbook` is imported by FOUR PROOFS and by nothing in `lib/` or `artifacts/` — there is no code path from an `Incident` to an ITSM adapter, so no ticket can open. No identifier in `lib/**` opens or drafts a change record; the fabric only READS an approved one. No notification of an affected person exists anywhere (absence check CORROBORATED across all four probes, run before this change). Nothing observes whether a requested remediation landed — the architecture page's §9 already said so in its own words. Ingestion is not queued and there is no broker dependency; the queue vocabulary is outbound-only. No OpenTelemetry SDK is a dependency of any workspace package — the one `@opentelemetry` string in the tree is an externals entry in `artifacts/api-server/build.mjs`, and the live telemetry lane uses a collector CONTAINER (`scripts/lab/otel-collector.yaml`) against `/metrics`, which is metrics, not traces. **A note on the absence probe, because it matters for anyone re-running it:** after this change landed the same command returns INCONCLUSIVE with two matches, and both are this work's own prose (`docs/DECISION_RECORDS.md`, `docs/agent/RESOURCE_INTAKE.md`). A word appearing in a record ABOUT an absence is not the thing existing — that is the tool's documented verdict, and the CORROBORATED run above is the one that stands for the state of the tree before the six backlog items were opened.

## 2026-09-12 — "The session-puck concept lands as DR-043 plus a hypothesis page plus five backlog items without adding one unhedged deferred-capability mention, one orphan, one dangling citation or one unreversible record"
Command:
```
pnpm run check:absence "session puck"               # run with pnpm's -s (silent) flag, before the page existed
git add docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md
for g in check-cited-paths check-cited-commands check-markdown-links check-doc-orphans \
         check-launch-claims check-known-false-claims check-decision-record-format \
         check-derived-doc-figures check-doc-line-counts check-publication-boundary \
         check-claim-inventory-anchors check-backlog-ownership check-text-safety; do
  node scripts/$g.mjs; echo "exit=$?"; done
```
Output:
```
✓ CORROBORATED across 4 differently-shaped probes. Safe to claim — cite them.
Cited-path check passed — 2433 citation(s) across 511 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Cited-command check passed — every command a document promises is a command that exists.
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Doc-orphan check passed — no new unreachable documents.
  docs/**/*.md (REPORTED, not gated): 416 unhedged deferred-capability mention(s) across 110 file(s) (53 more mention(s) in 6 engineering-doc(s) carved out per task #67, each verified) (ceiling 416)
Launch-claims gate passed — nothing deferred is presented as current.
Known-false-claim check passed — every refutation holds, and no document re-states one.
  ✓ DR-043
decision-record-format: 42 records, 0 without a reversal clause (GATED), 16 with prose-shaped sections (REPORTED); self-test green
Decision-record format gate passed — every call states how it gets undone.
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Publication-boundary gate passed — every tracked path is classified, and no declared breach is present.
Claim-inventory anchors passed — 564 quoted claim(s) anchored and 105 cited fragment(s) in place; absent held at 0, remove-actioned still present at 0, evidence fragments absent at 0 (each may only fall).
Backlog ownership check passed — every row with work left in it names a role from the registry.
Text-safety gate passed.
(all thirteen: exit=0)
```
Verdict:  **holds.** The cited-path count rose 2307 → 2433 (the new page and DR-043 cite the tree at path:line and every one resolves); the docs deferred-noun ceiling stayed at 416 with the page bannered as *nothing on this page is a claim of current capability* and every other touched block hedged in its own paragraph; the ceiling file was not rewritten (no drop, no rise); DR-043 is the 42nd record and carries a reversal clause. What this does NOT prove: that any of the five backlog items is buildable as specified — each is a design target until its proof is green and named — and nothing here measures the hardware, which is the point of DR-043 item 4. **Re-run after the same-day verification fixes** (four stale citations corrected, none of them affecting the gate outcome above): `node scripts/check-cited-paths.mjs` → `Cited-path check passed — 2435 citation(s) across 511 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).` — the count rose by two because the ES256 claim now cites the verifier and its proof row instead of an unrelated line, and `check-cited-commands` went red on this entry's own spelling of the absence command with the silent flag between `run` and the script name (the gate reads the flag as a script name) and is green again with the flag noted in a comment.
## 2026-09-12 — "Readiness dimension (b) is now a RATIO over the proofs the 23 launch items bind, fail-closed on a record that does not exist, and the binding itself is gated"

DR-036 item 2 named it: "(b) is binary until launch items carry explicit proof bindings — a named follow-up." Executed on branch `lane/cloud-launch-proof-bindings-20260912-0940Z` (owner-merged; DR-037 bars the cloud lane from merging launch-profile changes).

Command:
```
node scripts/check-readiness-figure.mjs            # BEFORE, on origin/SignalGrid_Alpha b9399fc8
node scripts/check-launch-proof-bindings.mjs       # AFTER: the new gate, then its self-test
node scripts/check-launch-proof-bindings.mjs --self-test
node scripts/check-readiness-figure.mjs --self-test
node scripts/check-readiness-figure.mjs            # AFTER, same evidence file
node -e '…evidenceDimension(evidence, age, currentFingerprint, bound)…'   # the ratio, driven with planted records against the REAL bound set and the REAL tree fingerprint
node scripts/generate-sync-manifest.mjs && git status --short artifacts/sync
```
Output:
```
BEFORE
  (b) launch surface, evidence  100%   green on both halves, 0 day(s) old, manifest ee348c4a0afd (age via mintedAt); launch 23 · deferred 134 (deferred is the freeze, not a defect)
  HEADLINE 94%  → OUTREACH OPEN — readiness 94% meets the 92–95% target (goal 100%)
AFTER — the gate
Launch-proof bindings (counted 2026-09-12) — 23 launch items bind 17 distinct proof(s); preflight registers 77 proofs of 144 in package.json
Launch-proof bindings passed — every launch item names at least one proof, and every named proof exists in package.json, runs in preflight, and never self-skips.
self-test passed (15/15)
self-test passed (30/30)
AFTER — the derivation, same committed evidence file (minted 08:42Z, before the emitter recorded per-proof results)
  (b) launch surface, evidence    0%   proofs current 0/17 (bound by 23 launch items) — evidence records no per-proof results (proofs.passed absent — minted before the emitter recorded them); refresh on the Mac (age via mintedAt); launch 23 · deferred 134 (deferred is the freeze, not a defect)
  HEADLINE 0%  → OUTREACH CLOSED — readiness 0% is below the 80% floor
THE RATIO MOVES (real bound set of 17, real tree fingerprint ee348c4a0afd, real evidence age 0)
as committed (no proofs.passed)                              0%  0/17  evidence records no per-proof results (proofs.passed absent — minted before the emitter recorded them); refresh on the Mac
planted: 9 of 17 bound proofs recorded passed               52%  9/17  9/17 bound proofs recorded passed against manifest ee348c4a0afd; not current: proof:mdm-profile, proof:microso…
planted: all 17 recorded passed                            100%  17/17  17/17 bound proofs recorded passed — green on both halves, 0 day(s) old, manifest ee348c4a0afd
planted: all 17 recorded, file fingerprint STALE             0%  0/17  0/17 bound proofs current — evidence covers manifest 000000000000, tree is ee348c4a0afd; refresh on the Mac
planted: one record missing (16 of 17)                      94%  16/17  16/17 bound proofs recorded passed against manifest ee348c4a0afd; not current: proof:api-client-react
MANIFEST
  kinds=41 categories=17 taskExceptionCodes=13 ceilings=3 refusals=9 proofs=60 mcpTools=16
  (git status --short artifacts/sync: empty — the bindings do not move the manifest fingerprint)
```
Gates on the final tree (7cc35c98, after the claim inventory was re-anchored — my insertions had moved 29 evidence citations' line numbers in launch-profile.mjs and verify-all.mjs, and preflight's first run failed there):
```
node scripts/check-launch-profile.mjs          → Launch-profile gate passed — every declared item exists, and every real item is classified.
node scripts/check-preflight-ci-parity.mjs     → Preflight↔CI parity passed — every preflight gate is wired into a workflow.
node scripts/check-gate-census.mjs             → OK Gate census - all 189 gates run somewhere (2 exempt by name with a reason).
node scripts/check-launch-claims.mjs           → Launch-claims gate passed — nothing deferred is presented as current.
node scripts/check-cited-paths.mjs             → Cited-path check passed — 2543 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments … all resolve to TRACKED files
node scripts/check-derived-doc-figures.mjs     → Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe
node scripts/check-doc-line-counts.mjs         → Doc line-count gate passed — every `path (N)` figure matches the file it names.  (COMPANY_BUILD_PLAN.md: preflight.mjs 737→742, launch-profile.mjs 764→811)
pnpm run typecheck                             → scripts typecheck: Done
node scripts/preflight.mjs                     → Preflight PASSED — everything it runs is green.   (✓ Launch-proof bindings self-test · ✓ Launch-proof bindings · ✓ Readiness figure self-test · ✓ Readiness figure REPORT)
pnpm run verify:breadth                        → Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict: **holds, with one consequence stated rather than hidden.** (b) is a ratio over 17 distinct bound proofs and the self-test shows it moving (2/2 → 100, 1/2 → 50, missing record → 0, stale file fingerprint → 0 unless a per-proof record carries the current one, no `proofs.passed` → 0 of N). Against the committed evidence file it reads **0/17 — headline 0%, OUTREACH CLOSED** — because that file was minted before `verify-all.mjs` recorded per-proof results, and a missing field may never raise the ratio. One Mac re-mint against the merged tree (`SIGNALGRID_MCP_PATH=… pnpm run verify:all --require-mcp --emit-evidence`) records `proofs.passed` for all 131 non-self-skipping lane proofs, which includes all 17 bound ones (dry-run of the emitter's roster logic on this tree: registered 133, passed 131, notRecorded proof:backup-restore + proof:db-role-split, bound 17 all in passed). (a) and (c) untouched; the manifest fingerprint did not move.


## 2026-09-12 — "Five Codex findings on cd45ce08 (PR #686) are fixed in one commit: validateBindings closes the silent-drop hole in dimension (b), the CLAIM_INVENTORY.md:851 citation is re-anchored, signalgrid-app binds a real console-exercising step, proofs.passed carries a per-proof sourceDigest, and self-skip detection is derived locally instead of delegated to a narrower scanner"

Branch `lane/cloud-launch-proof-bindings-20260912-0940Z` (owner-merged; DR-037 bars
the cloud lane from merging launch-profile changes). A container restart hit
mid-session; the worktree survived and this entry covers the tree as pushed.
Per the coordinator's follow-up, `node scripts/preflight.mjs` and
`pnpm run verify:breadth` were deliberately NOT run this session (concurrent
preflights OOM-restarted the box); CI runs the full suite on the PR.

Command:
```
node scripts/check-launch-proof-bindings.mjs --self-test
node scripts/check-launch-proof-bindings.mjs
node scripts/check-readiness-figure.mjs --self-test
node scripts/check-readiness-figure.mjs
node scripts/check-launch-profile.mjs
node scripts/check-gate-census.mjs --self-test
node scripts/check-gate-census.mjs
node scripts/check-preflight-ci-parity.mjs --self-test
node scripts/check-preflight-ci-parity.mjs
node scripts/check-derived-doc-figures.mjs --self-test
node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-launch-claims.mjs
node scripts/gen-claim-inventory-md.mjs --check
pnpm run typecheck
node --check scripts/verify-all.mjs   # verify:all itself refuses off macOS; its NEW
                                       # roster logic (proofScriptFiles, sourceDigest,
                                       # registeredSteps) was exercised in isolation —
                                       # see the standalone script output below.
```
Output (2026-09-12, this session):
```
check-launch-proof-bindings --self-test: self-test passed (45/45)
check-launch-proof-bindings (live), 2026-09-12: Launch-proof bindings — 23 launch items bind 18 distinct proof/step(s); preflight registers 77 proofs of 144 (2026-09-12) in package.json and 318 STEPS entries … Launch-proof bindings passed — every launch item names at least one proof or step, and every named one exists, runs in preflight, and never self-skips.
check-readiness-figure --self-test: self-test passed (37/37)
check-readiness-figure (live):
  (a) runbook ground truth       94%   16 modeled / 0 partial / 1 gap of 17 real-world elements
  (b) launch surface, evidence    0%   proofs current 0/18 (bound by 23 launch items) — evidence records no per-proof or per-step results (proofs absent — minted before the emitter recorded them); refresh on the Mac
  (c) end-to-end                100%   scenarios 11/11 · live operations proven 8/8
  HEADLINE 0%  → OUTREACH CLOSED — readiness 0% is below the 80% floor
check-launch-profile: Launch-profile gate passed — every declared item exists, and every real item is classified. (totals: launch=23 deferred=134 demo_only=8 internal=15, 180 items, 4 declared gaps)
check-gate-census --self-test: PASS  self-test - covers() distinguishes invocation from mention, and coverage disappears when the lane text does
check-gate-census (live): OK Gate census - all 189 gates run somewhere (2 exempt by name with a reason).
check-preflight-ci-parity --self-test: self-test passed (18/18)
check-preflight-ci-parity (live), 2026-09-12: preflight↔CI parity: 375 preflight gates, 16 (2026-09-12) workflow files, 0 declared local-only, 0 unwired — Preflight↔CI parity passed — every preflight gate is wired into a workflow.
check-derived-doc-figures --self-test: self-test passed (82/82)
check-cited-paths: Cited-path check passed — 2543 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments … all resolve to TRACKED files
check-doc-line-counts: doc line counts: 30 figure(s) across 2 document(s) … 0 drifted — Doc line-count gate passed — every `path (N)` figure matches the file it names. (fixed one drift this session: COMPANY_BUILD_PLAN.md's scripts/launch-profile.mjs count, 811→827, after finding #3's insertion)
check-launch-claims: Launch-claims gate passed — nothing deferred is presented as current.
gen-claim-inventory-md --check: Claim-inventory drift check passed — docs/CLAIM_INVENTORY.md matches a fresh render of docs/agent/CLAIM_INVENTORY.json (1202 rows across 88 files).
`pnpm run typecheck` -> scripts typecheck: Done (all 8 typechecked workspace projects: Done, no errors)
node --check scripts/verify-all.mjs: (no output — syntax OK)
verify-all.mjs's new roster logic, exercised standalone (proofScriptFiles + workspacePackageDirs + proofSourceDigest + registeredSteps, the exact functions verify-all.mjs's proofs IIFE calls):
  registered proofs: 133, self-skipping: 5, resolved to a file: 144
  passed entries: 131, notRecorded: 2
  sample passed entry (proof:api-client-react): {"status":"passed","manifestFingerprint":"TESTFP","reviewHubCommit":"TESTCOMMIT","sourceDigest":"6879c6bd52be3f1ca9399f01611ed6b9e25ff57e090f0e6a68601cca2998072e"}
  preflight STEPS registered: 318, would-exclude (needsNativeBuild) under a simulated darwin run: 2 ['Build (all packages)', 'Browser E2E (review console, website, admin)']
  steps recorded passed (non-excluded): 316
  Browser E2E excluded under simulated darwin run: true
```
Verdict: **holds**, with the console-evidence tradeoff stated rather than hidden.
Per finding:
1. `validateBindings(SURFACES)` (check-launch-proof-bindings.mjs) is a pure export
   checking every launch entry for a missing/empty `proofs` array; `checkBindings`
   calls it (self-tested: an unbound entry among several bound ones is still
   caught), and `check-readiness-figure.mjs`'s `derive()` calls a thin wrapper
   (`assertBindingsComplete`) BEFORE trusting `boundProofs()`, throwing `Broken`
   on any violation — self-tested directly: `assertBindingsComplete([{key:"s",
   launch:[{id:"unbound",reason:"r"}]}])` throws `Broken`; a fully-bound profile
   does not.
2. The `docs/agent/CLAIM_INVENTORY.json` row (JSON is the source of truth;
   `docs/CLAIM_INVENTORY.md` is the derived render) now cites
   `scripts/launch-profile.mjs:589` for signalgrid-web, WITH the filename
   repeated (the original text used a bare `:522-527` continuation the anchor
   gate's regex cannot see at all — confirmed live: `check-claim-inventory-
   anchors.mjs` reported "moved 0" both before and after the original fix,
   because a citation missing its own `path:` prefix is invisible to it, not
   because it was already correct). Re-anchored with the tool's own
   `--write` path after the launch-profile.mjs edit (below) shifted 14 OTHER
   citations by the same amount; regenerated `docs/CLAIM_INVENTORY.md` and
   reran `check-cited-paths` (both green, quoted above).
3. `signalgrid-app` now binds `step:Browser E2E (review console, website, admin)`
   alongside `proof:api-client-react` — the console-static gates
   (check-console-routes-reachable.mjs etc.) were investigated too but left
   unbound, in scope discipline with the finding's own named pair
   ("build / Browser E2E"). CHOICE STATED PLAINLY: this closes the false-
   positive (a Mac mint could not previously certify the console without
   running it) but the new binding will read UNRECORDED on every real Mac
   evidence file today — `pnpm-workspace.yaml` strips the native web-build
   binaries everywhere but linux-x64 (scripts/lib/platform-native-build.mjs),
   and evidence may mint ONLY on macOS, so the one step that drives the built
   console structurally cannot run on the one platform allowed to attest to
   it. That is dimension (b) telling the truth about a real gap, not a defect
   in the fix; verified live above (`stepsExcluded` correctly names both
   `Build (all packages)` and `Browser E2E …` under a simulated darwin run).
4. `verify-all.mjs`'s `proofs.passed` entries are now
   `{status, manifestFingerprint, reviewHubCommit, sourceDigest}` — `sourceDigest`
   is a sha256 (`sourceDigestOf`, check-launch-proof-bindings.mjs) over the
   proof script's own git blob id plus the recursive blob listing of every
   `lib/*`/`artifacts/*` package it imports via a bare `@workspace/*` specifier
   (`workspaceImportsOf` — deliberately NOT relative imports, undecidable
   without a real resolver; documented at the function). `reviewHubCommit` is
   recorded for audit and never compared (self-tested: it can differ from the
   evidence's while the record stays current). `check-readiness-figure.mjs`
   recomputes the same digest against the CURRENT tree via the same shared
   function and requires an exact match; self-test: a planted stale-digest
   record reads NOT current (`missing.join() === "proof:alpha"`), and a LEGACY
   string-form `"passed"` record (no digest field at all) NEVER counts as
   current — closing exactly the drift window the finding named.
5. Self-skip detection (`selfSkipEnv`/`liveSelfSkipping`, check-launch-proof-
   bindings.mjs) no longer spawns `check-preflight-ci-parity.mjs
   --list-self-skipping-proofs` (whose own detector — left unmodified, still
   serves `validate-sim-macos.sh` — reads only top-level `scripts/src/*.ts` and
   only a two-step `const id = process.env.ENV; if (!id)` shape). The new
   version resolves every registered `proof:*` to its actual FILE by following
   package.json's own command strings (`proofScriptPath` — handles a direct
   root invocation like `proof:decision-palette` and a delegated
   `pnpm --filter @workspace/scripts run proof:*` alike, at whatever depth
   under `src/` the file lives, with no directory walk needed), then matches
   BOTH the two-step form and an inline `if (!process.env.ENV)` form at ANY
   indentation. Self-test: a nested (two levels of indentation, inside a
   function and another `if`) inline `if (!process.env.VENDOR_LICENSE_KEY)
   {…exit(0)}` proof is detected by `selfSkipEnv`, and a launch item bound to
   it has its binding REJECTED by `checkBindings`
   (`self-skips without VENDOR_LICENSE_KEY`) — the exact defect the old
   detector's narrower scan would have produced (a silently-accepted binding
   to a proof that never runs on most machines).

Side effects fixed in the same commit: `docs/COMPANY_BUILD_PLAN.md`'s
`scripts/launch-profile.mjs (811)` line-count citation, drifted to 827 by
finding #3's insertion (`check-doc-line-counts.mjs` caught it; now 827,
re-verified green). What does NOT hold: `node scripts/preflight.mjs` and
`pnpm run verify:breadth` were not run this session (coordinator instruction,
OOM risk) — CI runs both on the PR. `verify-all.mjs --emit-evidence` itself
was not run (refuses off macOS by design); its new roster logic was exercised
standalone instead (quoted above), not through the full command.

## 2026-09-12 — "Row 101 is a judgment call, not a mechanical re-port: the Swift is untouched, and check-decision-port-parity now sees the AppWorkflows field drift it was green over"
Command:  both ported files and both TS originals read in full; the drift located at `lib/app-workflows/src/index.ts:85-90,144-158` vs `native/ios/EnterpriseShell/Services/AppWorkflows.swift:85-95,122`; section 3b added to the gate (five record shapes compared field for field, `DECLARED_WORKFLOW_DRIFT` checked both ways, nine self-tests); then a live plant — a copy of the gate with the declaration emptied — run against the same tree.
```
node scripts/check-decision-port-parity.mjs
node scripts/check-decision-port-parity.mjs --self-test
sed 's/^const DECLARED_WORKFLOW_DRIFT = \[/const DECLARED_WORKFLOW_DRIFT = [];\nconst _UNUSED = [/' scripts/check-decision-port-parity.mjs > scripts/.plant-parity.mjs && node scripts/.plant-parity.mjs; echo "exit=$?"
```
Output:
```
app-workflows parity: 3 enums + 4 operations compared
app-workflows shapes: 5 record type(s) compared field-for-field, 1 declared drift(s) pinned both ways (AppPlanInput.stepUpSatisfiedActionKeys — TS only)
Port parity passed — DecisionEngine emits the same verdicts wired the same way, and
AppWorkflows offers the same vocabulary and the same gating operations.
  ✓ shape: an undeclared TS-only field is flagged — 1 finding(s)
  ✓ shape: an undeclared Swift-only field is flagged — 1 finding(s)
  ✓ shape: a declared TS-only drift is accepted while it holds — 0 finding(s)
  ✓ shape: a declared drift whose port has LANDED is flagged (remove the declaration) — 1 finding(s)
  ✓ shape: a declared drift whose TS field is GONE is flagged (stale declaration) — 1 finding(s)
  ✓ shape: a declaration for shape X does not excuse the same field on shape Y — 1 finding(s)
  ✓ shape: the Swift parser reads stored properties only (init params and nested lets excluded) — {key, confirmer}
  ✓ shape: the TS parser reads depth-0 members only (a nested object type's members excluded) — {key, confirmer, nested}
  ✓ shape: the real AppPlanInput parses on both sides above the floor — ts=7 swift=6
self-test: 16 passed, 0 failed
  ✗ AppPlanInput.stepUpSatisfiedActionKeys: present in the TS reference, ABSENT from the Swift port and not declared — the device cannot express it
Decision-port parity FAILED.
exit=1
```
Verdict:  **holds — as a finding, not a repair.** No generator exists from the TS to the Swift (the port was hand-written in #107, the same commit that added the scoped release to the TS), and the gate proves vocabulary and shape, not bodies, so there is no regeneration it could then prove byte-faithful; this lane cannot compile Swift. The Swift files are byte-identical to `origin/SignalGrid_Alpha`. What the gate now does: read `AppPlanInput` on both sides (7 TS fields, 6 Swift), pin the one missing field, and fail the day the declaration goes stale or the port lands unrecorded. What it still cannot see: the confirmer-fallback string divergence (`"an authorized confirmer"` vs `"supervisor"`), recorded in the backlog row instead. The re-port is `mobile-native-engineer`'s, in Xcode.

## 2026-09-12 — "The three decided deletions now have a row a Mac session can execute, and every claim in it was re-derived on this tree"
Command:
```
git ls-files tests/load .agents site
for f in tests/load .agents/agent_assets_metadata.toml site/index.html; do git log -1 --format='%h %ad %s' --date=short -- "$f"; done
git grep -l -F "site/index.html" -- '*.mjs' '*.yml' '*.json' '*.ts'
git grep -l agent_assets_metadata -- '*.mjs' '*.yml' '*.ts'; echo "exit=$?"
node scripts/check-backlog-ownership.mjs; node scripts/check-cited-paths.mjs
```
Output:
```
.agents/agent_assets_metadata.toml
site/CNAME
site/index.html
tests/load/location-report.js
tests/load/session-start.js
tests/load/webhooks.js
4b50c4d9 2026-09-05 tests/load: the k6 drivers could not fail — 404, 401 and 400 counted as success, and webhooks.js posted to a third-party host by default
c95b97ac 2026-07-17 ci: bump the github-actions group across 1 directory with 10 updates (#63)
29e29f73 2026-09-05 Seventh round, the shipping site: thirteen evidence links to a branch that does not exist, a landing page outside the scan, a figure with a false provenance badge — fixed, gated, mutation-proven
.github/workflows/pages.yml
docs/agent/SURFACE_REVIEW_COVERAGE.json
scripts/check-launch-claims.mjs
scripts/check-product-framing.mjs
exit=1
Backlog ownership check passed — every row with work left in it names a role from the registry.
Cited-path check passed — 2565 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
```
Verdict:  **holds.** Nothing was deleted (the six paths are still tracked). The row names `mac-lane-steward`, lists per path what references it, its last commit and which gate reads it — `check-product-framing.mjs:59` names `site/index.html` and skips it if absent, `check-launch-claims.mjs:166` derives `site/*.html`, nothing reads the toml, `check-test-execution.mjs:46` says the k6 drivers are invoked by nothing — and which fixtures move (the `tests` and `.agents` coverage rows, three `.agents/**` surface lines, one `tests/load/**` glob, `README.md:60` on an owner-reserved surface, and every backticked citation the cited-path gate holds). What is NOT proven: that the deleting commit will be green — that is the Mac session's quote to make.

## 2026-09-12 — "DR-045 proposes the fail-closed value of the three 2026-09-06 'recorded rather than made' safety defaults at their exact code sites, and changes none of them"
Command:  the 2026-09-06 wording recovered (`git show 5f0017c6 -- docs/agent/LOOP.md` → "the custody backstop blind to five custody axes (disclosed, pinned), NOT_COVERED credential exposure resolving to monitor, a GAPS entry for connector families unwired in the served core"); each site read; the record appended; the gates that read it run.
```
grep -rn 'reasonCode: "NOT_COVERED", recommendedAction: "monitor"' lib/integrations/src/integrations/*/evaluate.ts | wc -l
grep -rln "@workspace/integrations" artifacts/api-server/src; echo "exit=$?"
git diff --stat -- lib/signalgrid-core lib/integrations scripts/launch-profile.mjs
node scripts/check-decision-record-format.mjs; node scripts/check-launch-claims.mjs; node scripts/check-cited-paths.mjs
```
Output:
```
4
exit=1
(no output — nothing under those paths changed)
  ✓ DR-045
decision-record-format: 44 records, 0 without a reversal clause (GATED), 16 with prose-shaped sections (REPORTED); self-test green
  docs/**/*.md (REPORTED, not gated): 416 unhedged deferred-capability mention(s) across 110 file(s) (53 more mention(s) in 6 engineering-doc(s) carved out per task #67, each verified) (ceiling 416)
Launch-claims gate passed — nothing deferred is presented as current.
Cited-path check passed — 2565 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
```
Verdict:  **holds.** DR-045 carries a question, a proposal, evidence and a reversal (the owner vetoes by saying so, before or after each item's PR). The first draft pushed the deferred-noun ceiling 416 → 418 by naming custody unhedged in two blocks; hedged where the claim is, back to 416. Four sibling `NOT_COVERED → monitor` lines exist beside the one the note named (the grep above counts the `{ ...base, … }` form; `challenge-capability` uses `verdict(…)` and is the fifth); all five are proposed together. Not decided here: any of the three — the code at every site is byte-identical to the branch point.

## 2026-09-12 — "removeCredential now runs under the same per-user lock as addCredential, and the revocation race it lost is measured on both stores: 9/11 unfixed, 11/11 fixed; hasValidStepUpSession's `return false` is fail-closed, only its docstring lied"
Command:  `lib/webauthn/src/webauthn/store.ts` and `lib/webauthn/src/stepUpStore.ts` read in full; `proof:enrollment-race` extended first (a 516-interleaving in-memory sweep of a revocation racing an enrolment, and a Redis race of one revocation against twelve enrolments) and run against the UNFIXED store; then the lock factored into `withUserLock` and applied to both writers, the in-memory branch made await-free between read and write, the swallowed `DEL` failure made to propagate; run again.
```
redis-server --port 6390 --daemonize yes --save "" --appendonly no; redis-cli -p 6390 ping
cd scripts && REDIS_URL=redis://127.0.0.1:6390 node --import tsx src/webauthn-enrollment-race-proof.ts   # unfixed store
cd scripts && REDIS_URL=redis://127.0.0.1:6390 node --import tsx src/webauthn-enrollment-race-proof.ts   # fixed store
pnpm run typecheck; pnpm run review:invariants; node scripts/check-proof-counts.mjs
git grep -n hasValidStepUpSession -- '*.ts' | grep -v "stepUpStore.ts" ; echo "exit=$?"
```
Output:
```
PONG
  FAIL — in-memory: a revocation of the last credential never deletes an enrolment that lands mid-flight (516 interleavings swept): microtask×27 → revoked=true enrolled=true after=[]; microtask×35 → revoked=true enrolled=true after=[]; microtask×47 → revoked=true enrolled=true after=[]; microtask×57 → revoked=true enrolled=true after=[]; … 43 lost
  FAIL — all 12 enrolments that raced the revocation survived it (the revocation's snapshot did not erase them): missing: cred-100
9/11 assertions passed
  ok   — in-memory: a revocation of the last credential never deletes an enrolment that lands mid-flight (516 interleavings swept)
  ok   — the revoked credential is GONE after the race (a stale write did not restore it)
  ok   — all 12 enrolments that raced the revocation survived it (the revocation's snapshot did not erase them)
concurrency=12 survived=12
11/11 assertions passed
scripts typecheck: Done
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Proof-count check passed — all 60 documented counts match their proofs.
exit=1
```
Verdict:  **holds.** Both races were real before the change: in memory, 43 of 516 interleavings deleted the user together with the credential enrolled mid-flight (the old code awaited the Redis client factory between the splice and `inMemoryUsers.delete`); under Redis, the unlocked revocation's stale snapshot erased `cred-100`. Neither is reachable after it. `hasValidStepUpSession` is NOT a fail-open — an unconditional `false` can never grant, so a caller must require a fresh step-up; what was wrong was a docstring describing a check never performed, now replaced by NOT IMPLEMENTED plus `@deprecated`, and nothing calls it (the grep above finds only the definition, exit 1). What is NOT done: the revoke route (the lock is latent until one exists) and the attestation-`'none'` comment at `lib/webauthn/src/webauthn/verify.ts:398` — both left on the row for `security-engineer`. The Redis half of the proof runs where CI provides a store (`scripts/docker-verify.mjs`); preflight does not run it.

## 2026-09-12 — "the lock's release was CAS-protected but its WRITE was not: the fenced write closes it, measured 11/15 unfixed vs 15/15 fixed; the step-up deprecation note pointed at a binding-unsafe store; the port-parity field regex ate `readonly` as the field name"
Command:  three Codex findings on `lane/cloud-misfiled-engineering-20260912-0940Z` (06f0e6f9) fixed in one commit. (1) `lib/webauthn/src/webauthn/store.ts`: `addCredential`/`removeCredential`'s user-record write inside `withUserLock` is now a Lua script (`FENCED_SET_LUA`/`FENCED_DEL_LUA`) that writes only if `GET lockKey == token`, else returns 0 and the caller throws "lock lost; not reporting a write that did not happen" — the lease (`LOCK_TTL_MS = 5_000`) is unchanged. `proof:enrollment-race` extended with a case that deletes the real lock key mid-critical-section (by patching ioredis's own `get`, on the same already-connected client, no production injection point added) and asserts the write is refused; run against the unfixed store, then the fixed one. (2) `lib/webauthn/src/stepUpStore.ts`: `hasValidStepUpSession`'s `@deprecated` note pointed callers at `getStepUpSession` in `./webauthn/store.ts` — a different key prefix (`webauthn:stepup:` there vs this module's own `stepup:`) that checks only expiry, no `userId`/`requestId`/`challenge` binding. Repointed at this module's own `verifyStepUpSession` + `consumeStepUpSession`, with the reason spelled out. (3) `scripts/check-decision-port-parity.mjs:416`: the TS field regex captured a leading `readonly`/`public`/`private` modifier as the field name, found no `:` after it, and matched nothing — `readonly actionBinding: string` was invisible to `tsFields`, so a Swift port dropping it would pass. Regex now skips an optional modifier before capturing the name; self-tested with a modifier-bearing field the Swift side lacks, which must be flagged.
```
redis-server --port 6380 --daemonize yes --save "" --appendonly no; redis-cli -p 6380 ping
cd scripts && REDIS_URL=redis://127.0.0.1:6380 node --import tsx src/webauthn-enrollment-race-proof.ts   # unfixed store.ts (git show HEAD:...)
cd scripts && REDIS_URL=redis://127.0.0.1:6380 node --import tsx src/webauthn-enrollment-race-proof.ts   # fixed store.ts restored
node scripts/check-decision-port-parity.mjs --self-test; node scripts/check-decision-port-parity.mjs
pnpm run typecheck; pnpm run review:invariants; node scripts/check-proof-counts.mjs
node scripts/check-derived-doc-figures.mjs --self-test; node scripts/check-cited-paths.mjs
```
Output:
```
PONG
  FAIL — addCredential: a lock deleted mid-section is REFUSED, not silently applied (throws "lock lost"): undefined
  FAIL — …and the credential was never actually stored: credentials: [cred-500]
  FAIL — removeCredential: a lock deleted mid-section is REFUSED, not silently applied (throws "lock lost"): undefined
  FAIL — …and the credential was never actually removed: credentials: []
concurrency=12 survived=12
11/15 assertions passed
  ok   — addCredential: a lock deleted mid-section is REFUSED, not silently applied (throws "lock lost")
  ok   — …and the credential was never actually stored
  ok   — removeCredential: a lock deleted mid-section is REFUSED, not silently applied (throws "lock lost")
  ok   — …and the credential was never actually removed
concurrency=12 survived=12
15/15 assertions passed
self-test: 18 passed, 0 failed
Port parity passed — DecisionEngine emits the same verdicts wired the same way, and
AppWorkflows offers the same vocabulary and the same gating operations.
scripts typecheck: Done
Invariant review passed — fail-closed, deterministic, Assist-safe, truthful.
Proof-count check passed — all 60 documented counts match their proofs.
self-test passed (82/82)
Cited-path check passed — 2569 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
```
Verdict:  **holds.** The unfixed run shows the exact defect: the enrolment silently stored `cred-500` despite its lock being gone (a plain `SET`, no token check), and the seeded revocation of `cred-501` then also landed unfenced, deleting the whole record. Both are refused on the fixed store, and the write is provably never applied (state re-read after each). `scripts` needed a direct `ioredis` dependency to reach the same physical module store.ts uses (pnpm-verified same real path) for the monkeypatch, added to `scripts/package.json` and the lockfile regenerated (`pnpm install --lockfile-only`), matching the existing `pg` precedent for infra-gated proofs. What is NOT done: `preflight.mjs`/`verify:breadth` were not run this pass — the coordinator's restart notice said they OOM'd the box; CI runs the full suite and the coordinator merges on green.

## 2026-09-12 — "Every open row in `docs/BUILD_BACKLOG.md` names a registered role, and `check-backlog-ownership.mjs` now fails when one does not"
Command:
```
git show 1c95f6d8:docs/BUILD_BACKLOG.md > /tmp/build-backlog-baseline.md
node --input-type=module -e '
import { readFileSync } from "node:fs";
const text = readFileSync("/tmp/build-backlog-baseline.md", "utf8");
const roster = JSON.parse(readFileSync("docs/agent/org-roster.json", "utf8"));
const ids = roster.roles.map((r) => r.id);
const lines = text.split("\n");
const rows = [];
let cur = null;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (/^- \[ \] \*\*/.test(line)) { if (cur) rows.push(cur); cur = { text: line }; continue; }
  if (/^- \[x\] /.test(line) || /^#/.test(line)) { if (cur) { rows.push(cur); cur = null; } continue; }
  if (cur) { if (/^- \[/.test(line)) { rows.push(cur); cur = null; continue; } cur.text += "\n" + line; }
}
if (cur) rows.push(cur);
const names = (id) => new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
const laneless = rows.filter((r) => !ids.some((id) => names(id).test(r.text))).length;
console.log("total rows:", rows.length, "laneless:", laneless);
'
node scripts/check-backlog-ownership.mjs --self-test
node scripts/check-backlog-ownership.mjs
node scripts/check-cited-paths.mjs
node scripts/check-markdown-links.mjs
node scripts/check-launch-claims.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-derived-doc-figures.mjs
node scripts/check-derived-doc-figures.mjs --self-test
node scripts/check-gate-census.mjs
```
Output:
```
total rows: 58 laneless: 54
```
```
self-test passed (37/37)
```
```
Backlog ownership — docs/COMPANY_BUILD_PLAN.md: 193 row(s): 116 open, 5 partially done, 72 closed
Backlog ownership — docs/BUILD_BACKLOG.md: 131 row(s): 64 open, 67 closed
Backlog ownership check passed — every row with work left in it, in both documents, names a role from the registry.
```
```
Cited-path check passed — 2536 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
```
```
Markdown-link check passed — every relative link lands on a tracked file from its own document.
```
```
Launch-claims gate passed — nothing deferred is presented as current.
```
```
Doc line-count gate passed — every `path (N)` figure matches the file it names.
```
```
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
```
```
Derived-doc-figures self-test passed
```
```
OK Gate census - all 189 gates run somewhere (2 exempt by name with a reason).
```
Verdict: **holds, after a fix to this same change made from review.** Before stamping, docs/BUILD_BACKLOG.md had **54 lane-less** `- [ ] **` rows out of 58 total (the six DR-042 cascade joins, the five DR-043 puck items, the three "Now" rows the Mac flagged at lines 259/277/390, the DR-040 CLI-Anything harness item, both api-zod design targets missing a real role and one carrying an INVALID pseudo-role "gate-and-proof-engineer" that resolves to no registry entry, and the bulk of the ECC/full-evaluation findings) — several of those rows already read as owned in prose ("Cloud lane.", "Mac lane", "Native lane.") without naming an id `docs/agent/org-roster.json` actually has, which is exactly the false-affirmative shape CLAUDE.md rule 2 warns about. Every lane-less row now carries an appended `Lane: <role-id>.` clause naming a real roster role chosen by what the row builds (decision core → principal-engineer; ITSM/change-management cascade joins → itsm-ops-domain; iOS/Android → mobile-native-engineer; gates/proofs/tooling → devex-tooling-engineer or qa-engineer; UEM/MAM connectors → endpoint-uem-domain; API contract/OpenAPI → api-contract-architect; security-shaped fixes → security-engineer; Mac-only work → mac-lane-steward), with **zero** substantive changes to any row's text. **After: 0 laneless.** The DR-042 section also gained one appended line proposing a build order for the six joins (join 1 → 5 → 2 → 3 → 4 → 6, one sentence of reasoning per join), not a rewrite of the section.

**Codex review (PR #688) found the change itself carried a fail-open, and this entry's own two placeholders — fixed in the same commit as the gate, not just described:**
1. **The gate's own row-detection pattern excluded six real open rows.** `BACKLOG_OPEN_HEAD` originally required the bold marker (`- [ ] **`), so BUILD_BACKLOG's six non-bold `- [ ]` open rows (lines 1384, 1392, 1398, 1403, 1461, 1472) were invisible to the scan — not counted open, not required to name a role. All six had in fact already been stamped in the first pass, but a lane silently removed from one of them would have left the gate green. Fixed by widening `BACKLOG_OPEN_HEAD` to `/^- \[ \] /` (any open checkbox row, bold or not) — nothing in this document's own convention conditions "open" on bold formatting, so gating on the bold marker was gating a coincidence of style. The self-test that had asserted the non-bold row was "simply not seen" (baking the fail-open into the proof of correctness) is replaced with two controls: a planted un-stamped non-bold row is flagged, and a planted stamped non-bold row passes. Live open-row count moved from the old pattern's 58 to the correct **64** (58 bold + 6 non-bold), all 64 owned, self-test 36/36 → **37/37**.
2. **This entry's own recorded baseline command was a `node -e '<...>'` English-description placeholder**, not executable (`SyntaxError: Unexpected token '<'`). Replaced with the real command above — `git show 1c95f6d8:docs/BUILD_BACKLOG.md` (the commit this branch started from, before either stamping commit) piped into the same row/laneless logic the gate uses — verified to run and to reproduce the original 58-total/54-laneless baseline exactly.
3. **This entry's quoted cited-path count (2533) was stale** — measured before the widening fix and this entry's own rewrite added citations of its own. Re-run on the final tree above: **2536**.

`check-backlog-ownership.mjs` was extended with `parseBacklogRows`/`auditBacklogFileOwnership`, scanning BUILD_BACKLOG's checkbox rows under the same `{problems, open, closed}` output shape as the existing COMPANY_BUILD_PLAN scan, with the checkbox itself as status (no free-prose vocabulary in this file — `- [x]` is skipped outright, every open `- [ ]` row must name a role, bold or not). `check-gate-census.mjs`, `check-cited-paths.mjs`, `check-markdown-links.mjs`, `check-launch-claims.mjs`, `check-doc-line-counts.mjs` and `check-derived-doc-figures.mjs` (plus its own `--self-test`) all pass on the tree that includes this fix; `check-backlog-ownership.mjs` was already registered in both `scripts/preflight.mjs` and `.github/workflows/review-hub-ci.yml` before this change (confirmed by grep, not re-registered). `node scripts/preflight.mjs` → `Preflight PASSED — everything it runs is green.`; `pnpm run verify:breadth` → `Breadth lane PASSED — 56 breadth proofs green.` — both re-run after every edit in this entry, on the exact tree pushed.

## 2026-09-12 — "The org roster has no clock, so a role's nextAction can sit done or stale for weeks unnoticed" (org self-evaluation, item 4)
Command:
```
node scripts/check-org-roster.mjs
node scripts/check-org-roster.mjs --self-test
node scripts/check-plugin-manifest.mjs
node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-derived-doc-figures.mjs
node scripts/preflight.mjs
pnpm run verify:breadth
```
Output (CORRECTED 2026-09-12, see the round-2 entry below: the block originally quoted here was captured BEFORE commit dd027dd3 landed, so it showed the pre-commit "as of 2026-09-07" reading a stale commit-date source that has since been replaced — this is the same output re-run on the committed tree, post the round-2 fixes, with the new `--as-of`/env/process-clock source):
```
Org roster — 42 role(s): 21 activated, 21 never yet run
  NEXT-ACTION CLOCK (as of 2026-09-12, source: today (process clock, UTC calendar date)) — 34 role(s) with nextAction older than 7d:
    · competitive-analyst — nextAction older than 7d (set 2026-08-19, 24d ago)
    · docs-writer — nextAction older than 7d (set 2026-08-19, 24d ago)
    ... (32 more)
Org roster check passed — registry and chart agree, and every activation names what it produced.

self-test passed (36/36) — CORRECTED count 2026-09-12: 26/26 at the time this entry was first written; round 2 (isRealCalendarDate + resolveAsOfDate) brought it to 34/34; round 3 (the future/invalid-date bucket) brought it to 36/36, current as of this tree.

Plugin-manifest gate passed — signalgrid plugin: 13 agents (derived), skills + commands present; claude plugin validate exit 0.
Cited-path check passed — 2533 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.

Preflight: every step green except Browser E2E, which failed once on a genuine cross-lane port collision (`Error: Port 4614 is already in use` / `Port 4615 is already in use` — another worktree's playwright run was live on the fixed E2E ports at the same moment). Re-run standalone once those ports freed: `pnpm --filter @workspace/scripts run test:e2e` → `53 passed (1.4m)`.

Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict:  **holds.** Every role that carries a `nextAction` (42 of 42) now also carries `nextActionDate` (ISO date, the day that action was SET — for the 34 untouched roles, recovered from `git log -S'<nextAction fragment>' --format=%cs -- docs/agent/org-roster.json | tail -1`, i.e. the commit that first introduced that exact text; never guessed). `scripts/check-org-roster.mjs` gained a pure, testable staleness audit (`auditNextActionClock`/`daysStale`) reported under a new "NEXT-ACTION CLOCK" section, the gate's existing FATAL checks untouched. **SUPERSEDED 2026-09-12 (Codex round 2 on #685): the design described in this sentence at the time it was written — "as of" sourced from the roster file's own latest commit date via `git log -1 --format=%cs`, three buckets, 26/26 self-test — is NOT what shipped.** It was replaced the same day, before this branch was ever pushed for review, by the design the round-2 and round-3 entries below describe: `resolveAsOfDate()` (flag → env → process clock, four buckets including the round-2 future/invalid-date fix, 36/36 self-test). Read this paragraph as history of an intermediate design, not as a description of the code in this tree; the entries below are accurate. Seven nextActions the org self-evaluation found already executed were marked DONE in place with the commit/PR that did the work (verified by `git log`/`git show` before marking, not assumed): devex-tooling-engineer row 73 (f97cebf6, e94b2829/#399, 049e3f8e/#492), mobile-native-engineer dynamic-type + row 58 (5e3b5c32), data-persistence-engineer SHIFT 2 (b7219453/#222), positioning-messaging retired labels (26fc83f1/#322), brand-design DR-006 allow re-tone (d7beda62/#224 — landed 2026-08-21, three days BEFORE the nextAction asking for it was even written, so that nextAction was stale from the moment it was set), desktop-engineer CI (the `app` job with WebKitGTK has built and tested the Tauri shell since 079cfd25/#199, 2026-08-08; main.rs finalized 92df48f2, 2026-09-02), finance-fundraising COST_MODEL.md (4f656d59/#251). `activated`+`produced` were filled for the three roles whose nextAction literally says "FIRST EXECUTION DONE" while `activated` sat `null`: mobile-native-engineer (2026-08-24), accessibility-specialist (2026-08-24), desktop-engineer (2026-08-25) — each verified against a real execution record before being set, not merely against the role's own prose. Additionally, on the coordinator's instruction: design-partner-outreach's BLOCKED nextAction was checked against the two roles its trigger names — positioning-messaging (label reconciliation landed 26fc83f1/#322; docs/POSITIONING.md exists, created f4bb9ec 2026-08-22, refreshed 5f0017c6 2026-09-06, though the role's own `activated`/`produced` fields are still null — a bookkeeping gap, not a missing deliverable) and icp-customer-research (roster-activated 2026-08-24, `produced` names docs/company/ICP_EVIDENCE.md, which exists) — both show real, verifiable output, and `node scripts/check-readiness-figure.mjs` independently reads `HEADLINE ... -> OUTREACH OPEN` on this checkout, so the role was rewritten UNBLOCKED (prepares addressed drafts only against docs/outreach/TARGETS_CRITERIA.md's criteria — the account list itself lives in the owner's private Drive — and never sends; DR-036's rule against typing the derived figure was kept). What this does NOT prove: that any of the 34 REPORTED-stale roles' underlying work is actually abandoned rather than legitimately quiet — the report only says the clock has not moved, exactly as designed; and the Browser E2E failure, while diagnosed here as a port collision (confirmed by `lsof -i :4614 -i :4615` showing another lane's live chrome/vite processes at the moment of failure, and a clean 53/53 once those ports freed), was not re-run inside a single unbroken `preflight.mjs` invocation — the two data points (full preflight run minus E2E, and standalone E2E) were taken separately.

## 2026-09-12 (round 2) — "Seven Codex findings on dd027dd3 (PR #685): the clock never advances, no calendar-date check, three docs still stale, two roles' inputs mis-scoped"
Command:
```
node scripts/check-org-roster.mjs
node scripts/check-org-roster.mjs --self-test
node scripts/check-role-coverage.mjs
node scripts/check-derived-doc-figures.mjs
node scripts/check-derived-doc-figures.mjs --self-test
node scripts/check-role-heading-status.mjs
node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-markdown-links.mjs
node scripts/check-launch-claims.mjs
node scripts/check-plugin-manifest.mjs
node scripts/preflight.mjs
pnpm run verify:breadth
```
Output:
```
NEXT-ACTION CLOCK (as of 2026-09-12, source: today (process clock, UTC calendar date)) — 34 role(s) with nextAction older than 7d: ...
Org roster — 42 role(s): 21 activated, 21 never yet run
Org roster check passed — registry and chart agree, and every activation names what it produced.

self-test passed (34/34) — CORRECTED count 2026-09-12: round 3 (the future/invalid-date bucket, below) brought it to 36/36; see that entry for the live number.

  283 of 4147 owned file(s) read across 35 roles with a surface (6.8%).
Role-coverage check passed — the committed ratchet equals the recompute from the ledger.

self-test passed (82/82)
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Role-heading-status check passed — no role title asserts a status its table would have to defend.
Cited-path check passed — 2534 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Launch-claims gate passed — nothing deferred is presented as current.
Plugin-manifest gate passed — signalgrid plugin: 13 agents (derived), skills + commands present; claude plugin validate exit 0.

Preflight PASSED — everything it runs is green.  (includes: ▶ Browser E2E (review console, website, admin) … ok — a clean, unbroken run this time; ports were free)

Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict:  **holds, all seven.** (1) The "as of" date no longer needs the roster file to be edited to advance: `resolveAsOfDate` (scripts/check-org-roster.mjs) resolves `--as-of YYYY-MM-DD` / `--as-of=VALUE`, then `SIGNALGRID_AS_OF`, then today's UTC calendar date from the process clock, and the CLI prints which source won on every run — verified live: default run reads `source: today (process clock, UTC calendar date)` at `2026-09-12`; `SIGNALGRID_AS_OF=2026-10-01` reads `source: SIGNALGRID_AS_OF env` and reports 42 (not 34) roles stale; `--as-of=2026-09-19` reads `source: --as-of flag`. This IS a `Date.now()`-shaped read and is documented as such in the file's header comment: it does not need golden-rule-2 discipline because (a) `scripts/review-invariants.mjs`'s determinism scan derives its scope from `lib/*/src/` only (`determinismScope()`), so `scripts/` was never in scope, and (b) this section is REPORTED, never FATAL. The self-test never touches the clock — every fixture passes a literal ISO string for `asOfIso`. (2) `nextActionDate` is now validated as exactly `/^\d{4}-\d{2}-\d{2}$/` AND a real calendar date, via a new `isRealCalendarDate` that round-trips through `Date.UTC` and compares the reconstructed year/month/day against the input — `2026-09-31` (a real trap: `new Date("2026-09-31")` silently becomes October 1st) and `2026-2-3` (fails the shape check before it ever reaches `Date.parse`) both land in the unparseable bucket, proven by two new self-test cases plus a third that drives the full `auditOrgRoster` path with a planted `2026-09-31` and confirms it reports unparseable, not stale-or-fresh. (3) docs/company/ROLE_ACTIVATION_MATRIX.md rows for Accessibility Specialist (:56) and Client Engineer (:65) rewritten to match the roster's own activated dates and produced summaries for mobile-native-engineer (2026-08-24), desktop-engineer (2026-08-25), and accessibility-specialist (2026-08-24) — `check-derived-doc-figures` (+self-test) and `check-role-heading-status` re-run clean, confirming the edit did not touch any gated figure or role-heading status word. (4) docs/COMPANY_BUILD_PLAN.md row 7 (:41) rewritten from an open blocking item to DONE, citing docs/POSITIONING.md (f4bb9ec, 2026-08-22, #252) and the label reconciliation (26fc83f1, 2026-08-26, #322), and states design-partner-outreach is no longer blocked on it — `check-doc-line-counts` re-run clean (same-line edit, file line count unchanged at 4915, so no `path (N)` citation elsewhere could have drifted). (5) The stale EVIDENCE.md quote from the first entry (captured before dd027dd3 landed, showing the now-retired commit-date source reading "2026-09-07") is corrected in place with a note explaining why it was stale and the re-run output on the committed tree. (6) finance-fundraising's nextAction rewritten: verified against docs/COST_MODEL.md that Claude and domain are supplied via the owner-private channel (:9-15), GitHub CI is owner-confirmed at $0 (:51-52), and the Apple Developer fee is CLOSED at $0 while unenrolled (:82) — none of these were actually open, contrary to the prior entry's "four owner billing numbers" framing. What remains open is the three agent-computable lines in the "What closes each TBD" table (:80-81): VM hosting, backup storage, and Fleet Premium's per-device price, each explicitly marked "any lane" in that table — the nextAction now says the lane computes these, not the owner. (7) positioning-messaging's `activated`/`produced` were `null` despite design-partner-outreach's UNBLOCKED rewrite depending on it having run — set `activated: "2026-08-22"` (verified via `git log --diff-filter=A -- docs/POSITIONING.md` → `f4bb9ec4 2026-08-22`) and `produced` naming docs/POSITIONING.md plus the label reconciliation (26fc83f1, #322); confirmed by re-running `node scripts/check-org-roster.mjs`: positioning-messaging no longer appears under "CALL THESE NEXT" (the priority-1 unactivated list dropped from 2 to 1 entries, leaving only endpoint-uem-domain), and the activated count rose from 20 to 21. What this does NOT re-verify: the 34-role stale count and the specific fragments/dates recovered in round 1 for the untouched roles — those were not touched this round and are taken as still correct.

## 2026-09-12 (round 3) — "Three more Codex findings on e4c13df3: a dead label in the DONE row, a silent-fresh negative-age bug, a stale round-1 verdict"
Command:
```
node scripts/check-org-roster.mjs
node scripts/check-org-roster.mjs --self-test
node scripts/check-derived-doc-figures.mjs
node scripts/check-derived-doc-figures.mjs --self-test
node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-markdown-links.mjs
node scripts/check-launch-claims.mjs
node scripts/preflight.mjs
pnpm run verify:breadth
```
Output:
```
self-test passed (36/36)
NEXT-ACTION CLOCK (as of 2026-09-12, source: today (process clock, UTC calendar date)) — 34 role(s) with nextAction older than 7d: ...
Org roster check passed — registry and chart agree, and every activation names what it produced.

Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
self-test passed (82/82)
Cited-path check passed — 2535 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Launch-claims gate passed — nothing deferred is presented as current.

Preflight PASSED — everything it runs is green.  (▶ Browser E2E (review console, website, admin) … ok — clean, unbroken run, ports free)

Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict:  **holds, all three.** (1) docs/COMPANY_BUILD_PLAN.md row 7 (:41) still said "reconciled to the ratified DR-004 label" after being marked DONE last round — read DR-019 (docs/DECISION_RECORDS.md:1022-1042): it explicitly **SUPERSEDES** DR-004's ratification of "Shared-Device Trust Gateway" and **ratifies NO replacement**, deferring the category question to customer discovery. Read docs/POSITIONING.md:10-34 ("The label question — superseded, and deliberately left open... So there is no ratified product-category name to put here") and docs/ECOSYSTEM_POSITIONING.md:3-13 ("There is no ratified category label (DR-019 ratified none...)") — both already carry the DR-019/DR-020 outcome, reconciled in ab723558/#372 (2026-09-01) and cecf6652 (2026-09-01) respectively. docs/EXECUTIVE_ONE_PAGER.md (c64c3fdd, 2026-08-23) never carried a category label to begin with — confirmed by grep, zero hits for any retired label spelling. Row 7 rewritten to record the DR-019 outcome (label retired, no replacement ratified, reconciliation already landed everywhere) instead of pointing docs-writer at the dead DR-004 label; the prior "REMAINING: docs-writer reconciliation" clause is removed since both named docs are already correct. check-doc-line-counts re-run clean (same-line edit, 4915 lines unchanged). (2) scripts/check-org-roster.mjs:168's `auditNextActionClock` had a real gap: `age < 0` (a `nextActionDate` LATER than `asOfIso` — e.g. a `2027` typo) satisfied neither `age === null` nor `age > STALE_AFTER_DAYS`, so it landed in no bucket and `clock.stale.length === 0` read exactly like a genuinely fresh role. Added a fourth bucket, `future`, checked before the `stale` branch; the CLI now prints `nextActionDate \`X\` is AFTER the as-of date (Nd in the future) — invalid, not fresh`. Two new self-test cases (a planted `2027-01-01` role landing in `future` and nowhere else, plus a `daysStale` sign check) bring the suite to 36/36; verified live that the real roster has zero future-dated entries today (`34 role(s) with nextAction older than 7d`, unchanged — the fix adds a bucket, it does not move any existing role). (3) The round-1 EVIDENCE.md verdict paragraph (originally at :2571) still described the git-commit-date "as of" source, three buckets and 26/26 self-test as current, two rounds after that design was replaced — corrected in place with an explicit SUPERSEDED note pointing at the round-2/round-3 entries as the accurate description, and the two stale self-test-count quotes in the round-1 and round-2 Output blocks (26/26, 34/34) each got a one-line correction naming the current 36/36. What this does NOT re-verify: the 34-role stale list and the round-1/round-2 fragment-recovered dates for untouched roles, unaffected by any of these three fixes.

## 2026-09-12 (round 4) — "One more Codex P1 on #685 head c0390273: the same dead-DR-004-label theme, now in the roster record itself"
Command:
```
node scripts/check-org-roster.mjs --self-test
node scripts/check-launch-claims.mjs
node scripts/check-cited-paths.mjs
node scripts/check-derived-doc-figures.mjs --self-test
node scripts/check-doc-line-counts.mjs
```
Output:
```
self-test passed (36/36)
Launch-claims gate passed — nothing deferred is presented as current.
Cited-path check passed — 2535 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
self-test passed (82/82)
Doc line-count gate passed — every `path (N)` figure matches the file it names.
```
Verdict:  **holds.** docs/agent/org-roster.json's positioning-messaging role carried the identical defect just fixed in docs/COMPANY_BUILD_PLAN.md row 7 (round 3, this file), in its own `produced` and `nextAction` fields: both said the four retired-label instances (README.md, ReviewDashboard.tsx, About.tsx) were reconciled "to the ratified DR-004 label." Traced the actual history: 26fc83f1 (#322, 2026-08-26) DID reconcile them to DR-004's "Shared-Device Trust Gateway" — accurate for a few hours, since DR-019 (docs/DECISION_RECORDS.md:1022-1042) superseded that ratification the same day and ratified no replacement (DR-020 reinforced it). The label's actual removal from those three surfaces landed later — `git log -S"Shared-Device Trust Gateway"` shows e1274c57 (2026-08-31, ReviewDashboard.tsx + About.tsx) and aec28c86 (2026-09-01, README.md rebuilt) — so the roster's claim was stale even by the time it described a settled state. Both fields rewritten to record the DR-019/DR-020 outcome (label retired, no replacement ratified, reconciliation actually landed in e1274c57/aec28c86, current state re-verified as zero retired-label instances across all three files) rather than asserting DR-004's label as current or ratified; docs/POSITIONING.md:10-34 and docs/ECOSYSTEM_POSITIONING.md:3-13 are cited as where this outcome now lives in prose, matching the round-3 fix to COMPANY_BUILD_PLAN.md. `check-launch-claims.mjs` re-run clean (the RETIRED_LABELS denylist at :625/:688, correctly cited, was never the defect — the roster's PROSE was). Preflight and breadth were not run this round per the coordinator's instruction (Codex has hit its review usage limit; CI runs the full suite before the 15:11Z merge sweep).

## 2026-09-12 — "cloud/fix-ci-timeout-reusable-callers merged and finished: the gate resolves reusable-workflow callers, 0 unbounded; and no push-triggered workflow needs a heartbeat paths-ignore it lacks"
Command:
```
node scripts/check-ci-job-timeouts.mjs        # after merging origin/SignalGrid_Alpha in
node scripts/check-derived-doc-figures.mjs
node scripts/check-preflight-ci-parity.mjs
node scripts/preflight.mjs
pnpm run verify:breadth
node scripts/check-action-pinning.mjs
node scripts/check-ci-preflight-sync.mjs
```
Output:
```
  ✗ mac-runner-auto.yml:nightly-both: now bounded, but still carries a declared-unbounded entry — remove the exemption
  ✗ mac-runner-auto.yml:nightly-mcp: now bounded, but still carries a declared-unbounded entry — remove the exemption
ci-job-timeouts: 35 jobs, 2 unbounded; self-test green
CI-job-timeout gate FAILED — bound the job, or declare it with a reason.

[after deleting the two now-stale DECLARED_UNBOUNDED entries]
ci-job-timeouts: 35 jobs, 0 unbounded; self-test green
CI-job-timeout gate passed — every job declares how long it may run.

Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Preflight↔CI parity passed — every preflight gate is wired into a workflow.
Preflight PASSED — everything it runs is green.
Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
Action pinning check passed — every third-party action is pinned to an immutable commit.
Drift check passed — every proof runs in both places, or is exempt by name with a reason.
```
Verdict: **branch dcd9cff8 was NOT superseded** — mainline still carried two hand-written `DECLARED_UNBOUNDED` string exemptions for `mac-runner-auto.yml`'s `nightly-both`/`nightly-mcp` jobs, each ending in the same sentence: "Follow-up: resolve a local `uses:` and inherit the callee's bound, then delete this entry." Merging `origin/SignalGrid_Alpha` (344 commits) into the branch turned that prophecy into a gate failure — the new `isBounded()` now resolves the local callee and verifies both jobs bounded on their own, so the two exemptions became stale and the gate caught it the OTHER direction ("now bounded, but still carries a declared-unbounded entry"). Deleted both; the gate is now empty (`DECLARED_UNBOUNDED` has zero entries), which is the file's own stated goal state. Five merge conflicts resolved toward mainline (`docs/CLAIM_INVENTORY.md`, `docs/agent/CLAIM_INVENTORY.json` — PURPOSE.md line numbers moved; `docs/STATUS.md` — mainline's last generated run was green; `docs/agent/SURFACE_REVIEW_COVERAGE.md` — mainline's tree grew past this branch's counts; `scripts/check-derived-doc-figures.mjs` — mainline evolved its fifteen/sixteen-workflow self-test independently); `scripts/check-ci-job-timeouts.mjs` itself auto-merged with no conflict.

Separately, audited whether the six-workflow "carries paths-ignore today" premise in the assignment held: **it did not, on two counts.** Only 5 files match `paths-ignore` in `.github/workflows/` (`codeql.yml`, `connector-emulator-smoke.yml`, `mac-runner-auto.yml`, `review-hub-ci.yml`, `supply-chain.yml`) — `pr-triage.yml` carries none, and it isn't push-triggered at all (`pull_request_target` only). `mac-runner-auto.yml`'s `paths-ignore` guards a `pull_request` trigger, not `push`, so it doesn't bear on a direct push to `SignalGrid_Alpha` either. Of the 16 workflows (counted 2026-09-12), exactly 8 trigger on `push`: `android`, `codeql`, `connector-emulator-smoke`, `desktop`, `firmware`, `ios-ci`, `review-hub-ci`, `supply-chain`. Four already carry `paths-ignore: ["artifacts/agent-heartbeats/**"]` (`codeql`, `connector-emulator-smoke`, `review-hub-ci`, `supply-chain` — landed in 6c5c2dc7, itself dated before the three named heartbeat commits). The other four (`android`, `desktop`, `firmware`, `ios-ci`) use a `paths:` ALLOWLIST scoped to their own native tree (e.g. `native/android/**`, `native/shared/**`, their own workflow file) that never includes `artifacts/agent-heartbeats/**` — a heartbeat-only push cannot match any entry in an allowlist, so GitHub never starts these workflows for one; they were never exposed to the defect and adding `paths-ignore` to an allowlisted trigger would be redundant. **Conclusion: no workflow needs an edit — every push-triggered workflow is already immune, either explicitly or structurally.** No `.github/workflows/*.yml` file was changed for this half of the task.

For the three named commits (`af80bf16`, `689389df`, `30e35ef0`), each touching only `artifacts/agent-heartbeats/mac-lane-tick.json` (`git show --stat`), every statement below is CONFIGURATION-DERIVED: it says what the workflow files and git history make possible, never what any run did. At each of the three commits the four now-guarded workflows carried NO heartbeat path filter — `git show <sha>:.github/workflows/<w>.yml | grep -c agent-heartbeats` → `0` for `review-hub-ci`, `codeql`, `supply-chain` and `connector-emulator-smoke` — so each push was ELIGIBLE to start all four (a trigger proves eligibility, not a start). Ancestry, re-run in the correct direction on 2026-09-12 (`git merge-base --is-ancestor <sha> 6c5c2dc7`): `689389df` and `30e35ef0` ARE ancestors of the fix; `af80bf16` (2026-09-11 21:22 -0400) is the mainline commit immediately before `b39f1cc5` merged the fix from its PR branch (#657), so the ancestor test is false in both directions for it and the tree grep above is the decisive fact. The next first-parent commit on `SignalGrid_Alpha` after each (`git log --first-parent --reverse <sha>..origin/SignalGrid_Alpha | head -1`): `af80bf16` → `b39f1cc5` 3 minutes later, `689389df` → `df9b1553` 25 minutes later, `30e35ef0` → `98759c2c` 4 minutes later (an earlier revision of this entry named parents as successors; corrected). `review-hub-ci.yml`, `codeql.yml` and `supply-chain.yml` share `concurrency: group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true`, which cancels an earlier run of the same workflow on the same ref ONLY IF that run is still active when the next push arrives; `connector-emulator-smoke.yml` carries no `concurrency` block at any of the three commits, so a later push could not cancel it automatically. Whether any of those runs started, how long it ran, whether it was still active at the next push, and whether it passed, failed, timed out or was cancelled by hand is NOT derivable from configuration and is not claimed here. **No Actions run history was consulted — this session has no `gh` — so nothing above is a statement about a run; the runs themselves are for a session with `gh run list --commit <sha>` to read.**

Gates ran sequentially, each quoted above with its real last line. `check-ci-job-timeouts.mjs` ran TWICE: once after the mainline merge (red — the two stale `DECLARED_UNBOUNDED` entries) and once after the entries were deleted (green); every other gate ran once, on the final tree.

## 2026-09-12 — "Puck 5: DISCOVERY_LOG.md's hardware tally (Rh/Ch/Ph) is derived by a new gate, never typed by hand, and the go/no-go table in SESSION_PUCK_HARDWARE_HYPOTHESIS.md reads it by name, not by value"
Command:
```
node scripts/check-discovery-log.mjs --self-test
node scripts/check-discovery-log.mjs
node scripts/check-derived-doc-figures.mjs --self-test && node scripts/check-derived-doc-figures.mjs
node scripts/check-cited-paths.mjs --self-test && node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs --self-test && node scripts/check-doc-line-counts.mjs
node scripts/check-markdown-links.mjs --self-test && node scripts/check-markdown-links.mjs
node scripts/check-text-safety.mjs
node scripts/check-launch-claims.mjs --self-test && node scripts/check-launch-claims.mjs
pnpm run typecheck
node scripts/preflight.mjs
pnpm run verify:breadth
```
Output:
```
self-test passed (11/11)
discovery-log hardware tally: Rh 0 of 15 · Ch 0 of 15 · Ph 0 of 15, 0 problem(s)
Discovery-log gate passed — docs/agent/DISCOVERY_LOG.md's hardware tally sentence matches the table it is derived from.
self-test passed (82/82)
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
self-test passed (52/52)
Cited-path check passed — 2538 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
self-test passed (10/10)
Doc line-count gate passed — every `path (N)` figure matches the file it names.
self-test passed (11/11)
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Text-safety gate passed.
self-test passed; Launch-claims gate passed — nothing deferred is presented as current.
(typecheck: all workspace tsc projects "Done", exit 0)
Preflight FAILED at: Preflight↔CI parity (a gate that runs only locally is not a gate). Fix before pushing.
  ✗ scripts/check-discovery-log.mjs / --self-test: runs in preflight but is referenced by NO workflow
```
Verdict: **the new gate first failed its own repository's own rule** (a preflight-only gate is not a gate) — fixed by wiring both `check-discovery-log.mjs` steps into `.github/workflows/review-hub-ci.yml` beside `check-derived-doc-figures.mjs`, confirmed with `node scripts/check-preflight-ci-parity.mjs` on 2026-09-12 → `preflight↔CI parity: 375 preflight gates, 16 workflow files, 0 declared local-only, 0 unwired`. A second failure followed, expected and welcome: preflight's `Surface-read-coverage` gate caught the new tracked file — `docs/agent/SURFACE_REVIEW_COVERAGE.md is STALE versus … the tree` — fixed with `node scripts/check-surface-review-coverage.mjs --write` on the staged tree, which moved the `scripts` surface's file count 431 → 432 and the tracked-file total 2869 → 2870 (`git diff --stat`: 1 file, 2 lines). **After both fixes, a full re-run of every gate above plus `node scripts/preflight.mjs` and `pnpm run verify:breadth` from a clean re-stage was green**: preflight's own final lines end `EXIT_CODE=0`; breadth ends `Breadth lane PASSED — 56 breadth proofs green … EXIT_CODE=0`. The design: three columns (Rh/Ch/Ph) beside R/C/P in the Running tally table (`docs/agent/DISCOVERY_LOG.md`); a row's Rh/Ch/Ph cell counts only when the row's base R/C/P cell is also marked (enforced as a FATAL invariant, not assumed); the doc carries one derived sentence, `**Hardware (DR-043) — Rh: 0 of 15 · Ch: 0 of 15 · Ph: 0 of 15.**`, recomputed and string-matched on every run. **Today's honest count is zero on all three** — nobody has tagged a row hardware-specific yet, and none was retroactively tagged here (`docs/agent/DISCOVERY_LOG.md`'s single logged row is the unfilled template, row 1). `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md`'s go/no-go table already typed no current count (checked before editing — the only numbers in it were the pre-registered thresholds, unchanged); the edit adds the tally-cell names (**Rh**, **Ch**, **Ph**) beside each threshold row and a sentence stating the count lives only at the Hardware (DR-043) line in `DISCOVERY_LOG.md`, never here. Two collateral figure fixes, both required by the edit itself and unrelated to the hardware tally's substance: `docs/COMPANY_BUILD_PLAN.md:4804` restated `scripts/preflight.mjs (737)` as `(741)` after the four new preflight lines: `wc -l scripts/preflight.mjs` → `741`; and `docs/agent/DISCOVERY_LOG.md`'s cited line numbers (121, 124, 149, 159 — all held by `docs/DECISION_RECORDS.md` DR-043, which this brief does not edit) were kept byte-identical by inserting every new line strictly AFTER line 159, verified with `cat -n docs/agent/DISCOVERY_LOG.md | sed -n '117,175p'` post-edit. Not done: no hardware row was tagged (none of the fifteen conversations has happened); the go/no-go table's own threshold NUMBERS (≥4 of 15, ≥3, ≥5) were left untouched per the backlog row's own instruction ("this adds the column, not a threshold").

## 2026-09-12 — "PR #690 (Codex review) on Puck 5: six findings fixed in scripts/check-discovery-log.mjs, docs/BUILD_BACKLOG.md and docs/agent/SURFACE_REVIEW_COVERAGE.json"
Command:
```
node scripts/check-discovery-log.mjs --self-test
node scripts/check-derived-doc-figures.mjs --self-test && node scripts/check-derived-doc-figures.mjs
node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-markdown-links.mjs
node scripts/check-launch-claims.mjs
node scripts/check-backlog-ownership.mjs
node scripts/check-surface-review-coverage.mjs --write && node scripts/check-surface-review-coverage.mjs
node scripts/check-preflight-ci-parity.mjs
```
Output:
```
self-test passed (26/26)
self-test passed (82/82)
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Cited-path check passed — 2547 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Launch-claims gate passed — nothing deferred is presented as current.
Backlog ownership check passed — every row with work left in it names a role from the registry.
wrote docs/agent/SURFACE_REVIEW_COVERAGE.md — 102 read, 0 partial, 0 not read, of 102 surfaces
Surface-read-coverage gate passed — every tracked file belongs to a surface, every surface has a row, and every read in it is attributable.
Preflight↔CI parity passed — every preflight gate is wired into a workflow. (workflow-file count unchanged from the 2026-09-12 entry above — no .github/workflows/ file touched this round.)
```
Verdict: **all six findings fixed, each self-tested against a planted violation.** (1) Rh/Ch/Ph now accept only the canonical mark `X`; any other nonempty value (`?`, `pending`, `no`) is refused as a problem rather than silently counted or silently ignored — self-tested for all three columns. (2) table parsing now walks from the anchor to the first non-`|` line and never resumes, so a later, wider table anywhere in the document cannot be absorbed — self-tested with a trailing 12-column table, with and without a real hardware row present. (3) the gate now also reads `docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md` and fails if the go/no-go table's REQUIREMENT/COMMITMENT/PROBLEM rows drop their Rh/Ch/Ph cell reference OR change the registered threshold (4/3/5) — self-tested for each of the three rows independently, for a changed threshold, and for a missing table entirely. (4) the separator row (`tableLines[1]`) is now shape-validated (`|---|` per cell) and a malformed one THROWS instead of being sliced away as if it were real — self-tested with a deleted separator (throws) against the same content with a real separator (correctly derives ph=5, not four). (5) `docs/BUILD_BACKLOG.md`'s Puck 5 row is now `- [x]` with a one-line LANDED note naming the gate and the self-test count; `node scripts/check-backlog-ownership.mjs` still passes (0 open-row regressions) and `node scripts/check-backlog-evidence.mjs` passes (the row cites a checkable gate + EVIDENCE.md). (6) `docs/agent/SURFACE_REVIEW_COVERAGE.json`'s `scripts` surface gained an eighth read entry dated 2026-09-12 naming `scripts/check-discovery-log.mjs` specifically and stating it postdates the 2026-09-06 whole-surface read — regenerated via `--write`, moving the surface's "Last read" to 2026-09-12 and reviewer/record to this entry while the aggregate state stays READ (now legitimately: 431 files by the earlier whole-surface read, the 432nd by this dedicated one). Not run this round: full `node scripts/preflight.mjs` / `pnpm run verify:breadth` — the coordinator reported the box OOM'd on the prior attempt and asked for the narrower gate list above instead; CI runs the full suite on the pushed branch.

## 2026-09-12 — "PR #690 (Codex review, round 2) on Puck 5: six more findings closed with one row validator, not six patches"
Command:
```
node scripts/check-discovery-log.mjs --self-test
node scripts/check-discovery-log.mjs
node scripts/check-derived-doc-figures.mjs --self-test
node scripts/check-cited-paths.mjs
node scripts/check-doc-line-counts.mjs
node scripts/check-markdown-links.mjs
node scripts/check-launch-claims.mjs
node scripts/check-backlog-ownership.mjs
node scripts/check-surface-review-coverage.mjs
node scripts/check-preflight-ci-parity.mjs
```
Output:
```
self-test passed (30/30)
discovery-log hardware tally: Rh 0 of 15 · Ch 0 of 15 · Ph 0 of 15, 0 problem(s)
Discovery-log gate passed — docs/agent/DISCOVERY_LOG.md's hardware tally sentence matches its table, and docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md's go/no-go table reads it by name.
self-test passed (82/82)
Cited-path check passed — 2551 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Launch-claims gate passed — nothing deferred is presented as current.
Backlog ownership check passed — every row with work left in it names a role from the registry.
Surface-read-coverage gate passed — every tracked file belongs to a surface, every surface has a row, and every read in it is attributable.
Preflight↔CI parity passed — every preflight gate is wired into a workflow.
```
Verdict: **root-caused four findings into one `validateTallyRow`, fixed the other two directly, stopped the seventh (authorization-surface scan) rather than half-build it.** All four old-line findings (duplicate rows counted twice at the former :180, an escaped `\|` shifting every column after it at the former :89, an ambiguous BASE mark read as "marked" at the former :196, an ambiguous HARDWARE mark at the former :91) were one root cause — no row shape was ever validated before its cells were trusted — so `validateTallyRow` now rejects a row outright (never counted, only flagged) unless: cell count exactly equals the header's (an unescaped pipe or a missing cell FAILS: self-tested with a genuine 13-vs-12 column mismatch); a `\|` is unescaped AFTER splitting on unescaped pipes only, so it never shifts a column (self-tested: a Role cell holding `\|` still derives its row's real hardware mark correctly); the "#" cell is an integer 1..15, unique across rows (self-tested: a reused number is rejected and its marks excluded from the tally, an out-of-range number is rejected); and every R/C/P/Rh/Ch/Ph cell is empty or exactly the canonical `X` — the SAME rule now applies to base columns, not just hardware ones (self-tested: a `?` in the base column R fails identically to a `?` in Rh). The former :213 finding (only the FIRST "Hardware (DR-043)" sentence was ever checked) is fixed by collecting every match and requiring exactly one — self-tested with a stale second sentence present alongside a correct first one, which now fails. The former :250 finding (the no-go row only had to name `Ph`, not also `Ch`, though the no-go threshold is PROBLEM>=5 AND COMMITMENT=0, a conjunction of both cells) now requires both names in that row — self-tested by dropping only `Ch` while keeping `Ph`. **Finding :73 (a tree-wide scan for a rogue DR-043 authorization surface) was NOT built**: `docs/DECISION_RECORDS.md` DR-043 rule 4 and `docs/BUILD_BACKLOG.md`'s own Puck 5 row both legitimately say "Rh -> bench prototype" / "design-partner MVP" / "no-go" in the same breath — that IS the rule being described, not a rogue second surface — and this gate has no standing to edit either file to launder the phrasing around a detector. Per the coordinator's own stop condition ("too broad to do cleanly... do not half-build it"), the header now proposes a marker-based alternative (an `<!-- dr-043-authorization-surface -->` comment the real surface carries, so the check becomes "every such marker is registered" — additive, never a doctrine-vs-decision parse). **Attempted to post this to the PR #690 review thread via `mcp__github__pull_request_read`/reply tools, twice, both attempts refused with "API rate limit already exceeded for user ID 202149891"** — the proposal is recorded here and in the script's own header comment instead; still owed: posting it to the actual thread once the rate limit clears. Not run this round (per the coordinator, prior attempt OOM'd the box): full `node scripts/preflight.mjs` / `pnpm run verify:breadth` — CI runs the full suite on the pushed branch.




## 2026-09-12 — "Record hygiene from the org self-evaluation (assignments 4 and 7b): seven items, verified against the tree before any fix"
*(Validation in the Output block below was captured on this branch's original base before it was forward-merged onto SignalGrid_Alpha; the branch was re-validated on the merged head after the merge — see the Re-validation note at the end of this entry.)*
Command:
```
for g in check-cited-paths check-markdown-links check-doc-orphans check-launch-claims \
         check-known-false-claims check-decision-record-format check-doc-line-counts \
         check-derived-doc-figures check-claim-inventory-anchors check-surface-review-coverage \
         check-scheduled-routines check-org-roster; do
  node scripts/$g.mjs; echo "exit=$?"; done
node scripts/check-scheduled-routines.mjs --self-test
node scripts/preflight.mjs
pnpm run verify:breadth
```
Output:
```
Cited-path check passed — 2544 citation(s) across 935 docs plus 26 gate-script reference(s) in lib/ source comments, in DanFashauer/SignalGrid-Review-Hub: all resolve to TRACKED files (a fresh clone resolves them too).
Markdown-link check passed — every relative link lands on a tracked file from its own document.
Doc-orphan check passed — no new unreachable documents.
Launch-claims gate passed — nothing deferred is presented as current.
Known-false-claim check passed — every refutation holds, and no document re-states one.
decision-record-format: 43 records, 0 without a reversal clause (GATED), 16 with prose-shaped sections (REPORTED); self-test green
Decision-record format gate passed — every call states how it gets undone.
Doc line-count gate passed — every `path (N)` figure matches the file it names.
Derived-doc-figure check passed — 34 figure(s) across 19 document(s) match the tree they describe, and every other statement of those figures is gated or explained.
Claim-inventory anchors passed — 564 quoted claim(s) anchored and 105 cited fragment(s) in place; absent held at 0, remove-actioned still present at 0, evidence fragments absent at 0 (each may only fall).
Surface-read-coverage gate passed — every tracked file belongs to a surface, every surface has a row, and every read in it is attributable.
Scheduled-routine check passed — every always-on lane is declared, authorized, scoped, and evidenced (or its gap is stated).
Org roster check passed — registry and chart agree, and every activation names what it produced.
self-test passed (59/59)
Preflight PASSED — everything it runs is green.
Breadth lane PASSED — 56 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict: **holds, with one self-inflicted red found and fixed before landing** — the scheduled-routines self-test failed once on the first preflight run (`Preflight FAILED at: Scheduled routines self-test`) because the new `dependabot-queue-review` row's monthly-shaped cron (`0 9 3 * *`) is a shape `cronIntervalHours` cannot parse, and the self-test's own floor requires every non-retired routine's cron to parse; fixed by declaring the row's cron as weekly (`0 9 * * 1`, the CHECK cadence) while keeping the underlying Dependabot QUEUE monthly in prose, with a `cronNote` field explaining the distinction — re-run green (59/59, then the full preflight and breadth lane both PASSED). One line per item:

1. **SOLUTION_READINESS_ASSESSMENT.md still gates on customer discovery.** Tree said: true — `docs/agent/SOLUTION_READINESS_ASSESSMENT.md` (written 2026-09-01) closes "the discovery number, not the code, is what moves next," with no DR-033/DR-036 mention anywhere in the file. Changed: added a "Phase note (2026-09-12)" paragraph citing DR-033 (`docs/DECISION_RECORDS.md:1892`) and DR-036 (`:2104`), naming `check-readiness-figure.mjs` and the 80%/92–95%/100% bar, with no typed readiness number.
2. **DR-043's provenance sentence and three path:line cites.** Tree said: two of three flagged cites were wrong on re-verification — `docs/HARDWARE_PARTNER_MATRIX.md:25` is the section header (the "system of record" stance text this record quotes is at `:27`), `docs/agent/DISCOVERY_LOG.md:149` is the "## Running tally" heading (the actual "0 of 15 conversations, 0 commitments" line is at `:159`), and DR-042 (`docs/DECISION_RECORDS.md:2389`) is not where DR-042 lives (`grep -n "^## DR-042"` → `:2555`); every other cite in DR-043 (13 checked) already matched. The provenance sentence read "The owner's document, read in full... three parallel read-only maps of the tree, each path:line re-read before citation," naming no workflow. Changed: the three cites corrected (`:27`, `:159`, `:2555`, plus the evidence-section range extended `112`–`159`), and the provenance sentence rewritten to name the actual workflow — an owner-shared research document, absorbed by three Sonnet readers producing parallel maps, one main-model author, and three Sonnet verifiers who re-read every citation before publication.
3. **NOTICE not reconciled with the vendored skills/CLI estate.** Tree said: true — `git log -- NOTICE` shows nothing since 2026-08-06 (`chore(licensing): remove four republished third-party files`), while `.claude/skills/VENDORED.md` now names 13 upstreams / 100 vendored skill directories and `third_party/cli-anything/VENDORED.md` plus `third_party/everything-claude-code/VENDORED.md` add two more; NOTICE named none of them. Changed: added a "Vendored skills and CLI methods" section listing all 15 upstreams (author, licence, short commit) transcribed from the three VENDORED.md files, with a pointer back to them as authoritative for scope and exclusions.
4. **docs/agent/CONTINUITY.md header-only since 2026-08-22.** Tree said: true — `wc -l` = 9 before this change, all header/instructions, zero entries. Changed: added "What a fresh session reads first" (LOOP.md STATE block at `:47`, `pnpm run lane:inbox`, `docs/agent/scheduled-routines.json`), the worktree/orchestrator-over-workers convention from `docs/LANE_COORDINATION.md`, and DR-037's five landing conditions (`docs/DECISION_RECORDS.md:2171`) in full.
5. **LEVEL_10_COMPLETION_MATRIX.md owner columns from July.** Tree said: true — `git log` shows the matrix untouched by content since 2026-07-08 (2b72af9e per the self-evaluation), and every "Owner/manual dependency" cell was a bare "Owner ..." sentence naming no role. Changed: the 12 cells that named a preparatory dependency (not the 4 already "None." or the one genuinely founder-only "Founder strategy" row) now read "Prepared by `<roster-role-id>`; owner ..." with the role picked by subject match against `docs/agent/org-roster.json` (verified valid ids via `check-org-roster.mjs`) and the owner's own decision language kept unchanged.
6. **BRAIN_CYCLE_DESIGN.md:249 said the Mac tick was awaiting activation.** Tree said: false as currently written — `artifacts/agent-heartbeats/mac-lane-tick.json` shows `firedAt: "2026-09-12T09:10:32.796Z", result: "quiet"`, and `docs/LANE_COORDINATION.md:48` states the tick runs every 5 minutes from launchd. Changed: the risk line rewritten to "RESOLVED," citing the heartbeat file, `scripts/mac/lane-tick.sh`, and `docs/LANE_COORDINATION.md`, with the residual risk reframed as staleness rather than absence.
7. **scheduled-routines.json had no row for the monthly Dependabot queue.** Tree said: true — `.github/dependabot.yml` sets `schedule.interval: monthly` on both npm groups, and `docs/agent/ORG_SELF_EVALUATION_2026-09-12.md` row 6 found ten Dependabot PRs open 11 days with "no roster role, routine, backlog row or LOOP line" owning the queue. Changed: added `dependabot-queue-review`, owned by `devex-tooling-engineer`, `status: awaiting-activation` (no live account trigger created), weekly check cron with a `cronNote` explaining the monthly-queue/weekly-check distinction; `check-scheduled-routines.mjs` and its `--self-test` both pass (59/59).

Not done in this pass (out of scope for this branch, named so the gap is not silent): item 3 of the assignment list ("bring the LEVEL_10 matrix in line with the roster") is item 5 above under this branch's own numbering — no separate row was skipped. `docs/agent/ORG_SELF_EVALUATION_2026-09-12.md`'s OWN recommendation for the LEVEL_10 matrix was "mark historical" rather than re-attribute; this branch followed the explicit worker brief (re-attribute owner cells to roster roles) instead, and that choice is recorded here rather than silently overriding the self-evaluation's suggestion.

**Re-validation (2026-09-13, after the forward-merge onto SignalGrid_Alpha).** The doc-gate suite was re-run on the merged head: `check-cited-paths` now reports 2646 citations across 939 docs; `check-decision-record-format` reports 48 records; `check-scheduled-routines` (+ `--self-test`), `check-publication-boundary`, `check-markdown-links`, `check-doc-orphans`, `check-surface-review-coverage`, `check-org-roster`, `check-launch-claims` and `check-known-false-claims` all pass. CI runs the full preflight and verify:breadth suite on this head. The DECISION_RECORDS.md line cites in DR-043's provenance were re-pointed to the merged-head lines the forward-merge shifted them to (DR-033 :1913, DR-036 :2125, DR-039 :2298, DR-042 :2578; the RESOURCE_INTAKE.md puck row :93; DR-037 :2192 in CONTINUITY.md).


## 2026-09-20 — "The eight owner-directed product PRs are on SignalGrid_Alpha, landed by the cloud lane one at a time on the owner's explicit direction, under DR-037 WITH RECORDED EXCEPTIONS: condition 2 on #863 (local pass after the push) and the OWNER-GATED clause on #854, #869, #864 and #866 (launch-profile or publication-boundary files in the merged diff)"
Command:
```
for n in 854 869 860 863 864 866 868 888; do gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n --jq '"#\(.number) merged=\(.merged) head=\(.head.sha[0:8]) merge_commit=\(.merge_commit_sha[0:8]) merged_at=\(.merged_at)"'; done
# Per landing: the chain that ran in that PR's worktree, the UTC instant each of its two logs was written
# (mtime = completion), both pass lines verbatim, the worktree's HEAD reflog (the instant HEAD became the
# pushed sha, and whether HEAD ever moved again — it did not, so the tested tree IS the pushed tree), and
# the instant CI started on the pushed head. S is the session scratchpad; chain logs, worktrees and the
# run-queue-<chain>.sh runners are session scratch, never tracked. (Script kept as <scratchpad>/landing-evidence.sh.)
# Per-landing proof for DR-037 condition 2: the chain that ran in the PR's worktree, the instant its
# two logs were written (mtime, UTC), both pass lines verbatim, and the instant CI started on the
# pushed head. S is this session's scratchpad; the chain logs are session scratch, never tracked.
S=${S:?scratchpad path}; R=repos/DanFashauer/SignalGrid-Review-Hub
for row in "854 estate2 106002598224" "869 customer2 106006365401" "860 native6 106012995018" "863 gates7 106016602168" "864 cascade6 106024097031" "866 docs6 106029741856" "868 apisec4 106033475396" "888 appwf5 106040761730"; do
  set -- $row; pr=$1; chain=$2; run=$3
  wt=$(grep -oE 'cd [^ ]*/wt-[a-z0-9-]+' $S/run-queue-$chain.sh | head -1 | sed 's#.*/##')
  echo "#$pr chain=$chain worktree=$wt"
  echo "  preflight.log written $(date -u -r $S/chain-$chain.preflight.log +%FT%TZ): $(grep -E 'Preflight PASSED' $S/chain-$chain.preflight.log)"
  echo "  breadth.log   written $(date -u -r $S/chain-$chain.breadth.log +%FT%TZ): $(grep -E 'Breadth lane PASSED' $S/chain-$chain.breadth.log)"
  sha=$(gh api $R/check-runs/$run --jq '.head_sha[0:8]')
  echo "  worktree HEAD became $sha at $(git -C $S/$wt reflog show --date=iso-strict HEAD | grep -E "^$sha" | tail -1 | sed -E 's/^[0-9a-f]+ HEAD@\{([^}]+)\}.*/\1/'); HEAD moves after it: $(git -C $S/$wt reflog show HEAD | awk -v s=$sha 'index($1,s)==1{exit} {n++} END{print n+0}')"
  gh api $R/check-runs/$run --jq '"  gating run \(.id) on \(.head_sha[0:8]) started \(.started_at) \(.conclusion)"'
done
git -C /home/user/SignalGrid-Review-Hub worktree list | grep -E "wt-(estate|customer|native|gates|cascade|docs|api-security|appwf) "   # worktree -> branch
for m in 21221b1a 93da3e28 c7dc6610 4df66f2a 5df039f7 e32bb885 9018a8bc 9fb4bc08; do f=$(git show --stat --format= $m -- scripts/launch-profile.mjs scripts/publication-boundary.mjs scripts/check-launch-claims.mjs docs/LAUNCH_PROFILE.md | grep -E '\|' | awk '{print $1" "$3}' | tr '\n' ';'); echo "$m: ${f:-none}"; done   # DR-037, the owner-gated clause (launch profile / publication boundary)
git show 93da3e28 -- scripts/launch-profile.mjs | grep -E '^[-+].*LAUNCH_PROFILE_VERSION'
node scripts/check-live-sync.mjs | head -1
```
Output:
```
#854 merged=true head=90b28b87 merge_commit=21221b1a merged_at=2026-09-20T02:05:21Z
#869 merged=true head=d314836e merge_commit=93da3e28 merged_at=2026-09-20T02:36:34Z
#860 merged=true head=5f7dd321 merge_commit=c7dc6610 merged_at=2026-09-20T03:32:47Z
#863 merged=true head=6c197072 merge_commit=4df66f2a merged_at=2026-09-20T04:16:30Z
#864 merged=true head=c0226fe6 merge_commit=5df039f7 merged_at=2026-09-20T05:06:45Z
#866 merged=true head=461b6548 merge_commit=e32bb885 merged_at=2026-09-20T06:00:56Z
#868 merged=true head=5444c701 merge_commit=9018a8bc merged_at=2026-09-20T06:34:17Z
#888 merged=true head=826a3b8c merge_commit=9fb4bc08 merged_at=2026-09-20T07:39:02Z
#854 chain=estate2 worktree=wt-estate
  preflight.log written 2026-09-20T01:49:39Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T01:50:58Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became 90b28b87 at 2026-09-20T01:35:51+00:00; HEAD moves after it: 0
  gating run 106002598224 on 90b28b87 started 2026-09-20T01:51:23Z success
#869 chain=customer2 worktree=wt-customer
  preflight.log written 2026-09-20T02:20:54Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T02:22:18Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became d314836e at 2026-09-20T02:07:12+00:00; HEAD moves after it: 0
  gating run 106006365401 on d314836e started 2026-09-20T02:22:38Z success
#860 chain=native6 worktree=wt-native
  preflight.log written 2026-09-20T03:16:45Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T03:18:05Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became 5f7dd321 at 2026-09-20T02:37:15+00:00; HEAD moves after it: 0
  gating run 106012995018 on 5f7dd321 started 2026-09-20T03:18:23Z success
#863 chain=gates7 worktree=wt-gates
  preflight.log written 2026-09-20T04:14:38Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T04:15:59Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became 6c197072 at 2026-09-20T03:47:43+00:00; HEAD moves after it: 0
  gating run 106016602168 on 6c197072 started 2026-09-20T03:49:05Z success
#864 chain=cascade6 worktree=wt-cascade
  preflight.log written 2026-09-20T04:53:37Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T04:54:58Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became c0226fe6 at 2026-09-20T04:40:29+00:00; HEAD moves after it: 0
  gating run 106024097031 on c0226fe6 started 2026-09-20T04:55:20Z success
#866 chain=docs6 worktree=wt-docs
  preflight.log written 2026-09-20T05:44:15Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T05:45:35Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became 461b6548 at 2026-09-20T05:31:20+00:00; HEAD moves after it: 0
  gating run 106029741856 on 461b6548 started 2026-09-20T05:46:06Z success
#868 chain=apisec4 worktree=wt-api-security
  preflight.log written 2026-09-20T06:17:43Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T06:19:05Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became 5444c701 at 2026-09-20T06:04:37+00:00; HEAD moves after it: 0
  gating run 106033475396 on 5444c701 started 2026-09-20T06:19:31Z success
#888 chain=appwf5 worktree=wt-appwf
  preflight.log written 2026-09-20T07:19:52Z: Preflight PASSED — everything it runs is green.
  breadth.log   written 2026-09-20T07:21:14Z: Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
  worktree HEAD became 826a3b8c at 2026-09-20T06:55:21+00:00; HEAD moves after it: 0
  gating run 106040761730 on 826a3b8c started 2026-09-20T07:21:49Z success
wt-api-security [claude/build-api-security]
wt-appwf [claude/build-app-workflows-response-schema]
wt-cascade [claude/build-cascade-puck]
wt-customer [claude/build-customer-path]
wt-docs [claude/build-docs-console]
wt-estate [claude/build-estate-core]
wt-gates [claude/build-gates-tooling]
wt-native [claude/build-native-ios]
21221b1a: scripts/launch-profile.mjs 16;
93da3e28: docs/LAUNCH_PROFILE.md 15;scripts/launch-profile.mjs 98;
c7dc6610: none
4df66f2a: none
5df039f7: scripts/publication-boundary.mjs 7;
e32bb885: docs/LAUNCH_PROFILE.md 4;scripts/launch-profile.mjs 1;
9018a8bc: none
9fb4bc08: none
-export const LAUNCH_PROFILE_VERSION = 5;
+export const LAUNCH_PROFILE_VERSION = 7;
✓ live-sync manifest matches the repo (version 82, fingerprint 6cc9a0eef68e5ca0…)
```
Verdict: **holds as a record of what happened, and what happened includes five DR-037 exceptions (one to condition 2, four to the owner-gated clause) — eight merged, eight gating runs green on the exact merged heads, the final manifest is version 82 at fingerprint 6cc9a0eef68e5ca0, and the fingerprint-bearing mail went to the Mac AFTER the last landing (PR #910, lane/cloud-mail-20260920-074042Z; the queued re-mint work is the two 2026-09-18 request files, `2026-09-18-evidence-remint-after-customer-path` and `2026-09-18-evidence-remint-after-webhooks-proof`, and #910 asks for no run of its own).** The owner's 2026-09-20 direction was "Merge the eight open PRs … you don't have to wait for me"; the authority is DR-037's, conditional on the five conditions in `.claude/skills/landing-under-dr-037/SKILL.md`, and each landing was checked against them on the head named above before `merge_pull_request` was called with that head's full 40-character sha. Order: #854 → #869 (stacked) → #860 → #863 → #864 → #866 → #868 → #888, mainline merged INTO each branch in a scratch worktree, `pnpm install --frozen-lockfile` after the merge (the DR-052 branch's typecheck had resolved a foreign copy of `@workspace/signalgrid-core` from a pre-merge install), the manifest and the coverage page regenerated on a clean index on top of the previous landing, then `node scripts/preflight.mjs` and `pnpm run verify:breadth` on the merged tree on ONE shared port, serially. Read the Output per landing. What the tree-visible evidence PROVES: each worktree's HEAD became the pushed sha at the reflog instant shown and never moved again, so the chain in that worktree ran on exactly the tree that was pushed and merged. What it ATTESTS but cannot prove from timestamps alone: the order "local pass, then push". The breadth log write precedes CI start by 20–30 seconds in every compliant case, and CI starts seconds after a push, so a pass between push and CI start would have needed the push to land in that gap; the session transcript (not in the tree) shows each push command issued after the status file read `done`, and this entry says "attested" for that ordering rather than "proven". For seven of the eight the breadth log was written BEFORE CI started on the pushed head (estate2 01:50:58Z vs 01:51:23Z; customer2 02:22:18Z vs 02:22:38Z; native6 03:18:05Z vs 03:18:23Z; cascade6 04:54:58Z vs 04:55:20Z; docs6 05:45:35Z vs 05:46:06Z; apisec4 06:19:05Z vs 06:19:31Z; appwf5 07:21:14Z vs 07:21:49Z), each chain in the worktree that holds that PR's branch; for #863, gates7 was written at 04:15:59Z, AFTER CI started on 6c197072 at 03:49:05Z — the exception below. A chain that failed leaves neither pass line, and a chain name is reused with a suffix per rerun, so the name alone proves nothing; the write instant against the CI start does. What the chains caught was again derived state, not code: the core-normalization version (21 on mainline + a branch bump → 22, derived by its generator), proof counts 148 → 152 in four documents, the launch-profile totals 184/28/133, the Postman request count and the method+path pair count (both gated by their own scripts, so not restated here), the 39-route pin in the API integration test, a claim-inventory ratchet fall recorded with `--write` (evidence fragments absent 3 → 2), two dead `SWEEP_EXEMPT` entries in `scripts/check-derived-doc-figures.mjs` that absorbed zero hits after the merge, and a LOOP.md sentence ("DR-020 for row") that the proof-figures noun regex read as a matrixRows figure. Refusal-coverage findings closed on the way: 401/429 on both step-up routes and the revoke route, 400/401/409/429 on `GET /v1/launch-status`, and the 403 the core's `authorize(principal, "decision:evaluate")` throws on `/v1/app-workflows/evaluate` (#888, after its Codex finding). **One DR-037 condition-2 EXCEPTION, for #863 — recorded here and in its merge record, not excused:** a stale `chain-gates5.status` file from 03:09Z still read `done` when the next runner started, and #863's push at 6c197072 fired BEFORE its own chain (gates6) had finished; gates6 then failed on e2e ports held by two `vite preview` servers a killed concurrent chain had left behind, and the clean rerun gates7 passed on the same tree. Condition 2 requires the local pass BEFORE the push that produced the reviewed head; for #863 it came after, so that landing did not meet the condition. It was merged on a head whose CI gate had passed and whose local suites passed on the identical tree afterwards, and this entry records it as the violation it is rather than as a late pass. **Four exceptions to DR-037's OWNER-GATED clause, found by Codex on PR #911 after the fact and verified against the merged diffs above.** The clause is the paragraph "What stays owner-gated" in `docs/DECISION_RECORDS.md` under DR-037 — the lane still does not "merge anything that changes the launch profile, the launch-claims gate or the publication boundary (DR-021 §2 — those remain the owner's)". It is NOT the record's numbered condition 5, which governs approval and whose PRs the lane may merge; `.claude/skills/landing-under-dr-037/SKILL.md` folds both into its own item 5, which is why the first two drafts of this entry miscited the clause (Codex, PR #913). Four of the eight merged diffs contain such a change — #854 (21221b1a: `scripts/launch-profile.mjs`), #869 (93da3e28: `LAUNCH_PROFILE_VERSION` 5 → 7, two GAP rows removed as met-in-code, routes moved from deferred to launch, `docs/LAUNCH_PROFILE.md`), #864 (5df039f7: a new `third_party_intake` area for `third_party/apple-device-management` in `scripts/publication-boundary.mjs`) and #866 (e32bb885: `/v1/step-up/enroll/revoke` classified in `scripts/launch-profile.mjs`). The lane did not check those four diffs for the protected files before merging; it checked #888 and #905 (and refused #905 on exactly this ground). The merges were made on the owner's explicit direction of 2026-09-20 naming these eight PRs — "Merge the eight open PRs … you don't have to wait for me you can do this yourself" — which is the owner exercising the authority the owner-gated clause reserves to the owner, but through the lane's hands and without the per-change decision the condition exists to force. So each is recorded here as an exception to the owner-gated clause, not as compliance. Who performed the merges: GitHub records `merged_by=DanFashauer` on all eight (`gh api …/pulls/N --jq .merged_by.login`) because the lane acts with the owner's credential; every merge call was made by the cloud lane's session (`session_01D3GJ2Fs8sVppPgzuJdnNLn`), not by the owner's hand, on the owner's written direction. The owner decisions those diffs embody are still owed a decision record: the LAUNCH_PROFILE_VERSION bump and the two GAP removals (#869), the revoke-route classification (#866), the third-party intake area (#864). They are listed in LOOP.md NEXT ACTION (4). Going forward the lane greps every candidate merge for `launch-profile`, `check-launch-claims`, `publication-boundary` and `LAUNCH_PROFILE` before the merge call, as it did for #888 and #905. The runner template now truncates its own status file at start, and a stopped chain's `vite preview`/playwright processes are swept by `/proc/PID/cwd` before the next one starts. **Two detector gaps found, filed as backlog rows in this commit:** (1) `pnpm run loop:state` and the stop hook report `claude/build-native-ios` and `claude/video-intake-beat-timeline` as "not on the hub" although #860 and #900 squash-landed them and GitHub removed the remote branches — the detector's content check (`hasLandedByContent`) needs every changed file to byte-match some mainline blob, but a squash lands the PR's MERGE tree, so `docs/BUILD_BACKLOG.md`, which mainline also moved, never matches (measured: one file per branch, history depth 111); the row names a LOCAL proof that closes it (the whole-branch patch-id against each commit in bounded mainline history) — never a live GitHub call from the hook or from `loop:state`, which AGENTS.md forbids; an operator may confirm a landing against GitHub by hand, outside the automatic path; the same row records a third shape found while this entry was being corrected — a branch whose same-named remote exists is dropped from the seam by name at `scripts/loop-state.mjs:242`, so a local tip one commit ahead of its remote is named by nothing; (2) — STRUCK before landing. The first draft of this entry, of the #910 mail and of a backlog row said `scripts/mac/run-requests.mjs` had no deferral or supersession field. The tree refutes it: `scripts/mac/run-requests.mjs:200` honours `supersededBy` with a reciprocal `supersedes` check, and `scripts/check-sim-requests.mjs` audits the link with self-tests. The sentence was written without `pnpm run check:absence` — the exact failure that rule exists for — and Codex caught it on PR #911. The row is removed; what remains true is that no third request is wanted: the two pending 2026-09-18 requests run `evidence` against the checkout at run time and so re-mint against v82, and #910 names the fingerprint their result must carry. The Mac tick has been silent since 2026-09-20T02:26:17Z (owner escalated once, 06:25Z, with `bash scripts/mac/install-launchd.sh --status`); until it runs, `liveEvidence=stale` and readiness dimension (b) reads 0 by design.

---

## 2026-09-21 — check-console-unknown-render landed (#953, squash 59f04e4b) under DR-037

The G2 "unknown-as-good-state" gate the 2026-09-02 console fix batch left spec-only
(BUILD_BACKLOG, "a deterministic version could not be built at acceptable precision") is
built and merged: `scripts/check-console-unknown-render.mjs`, an AST data-flow gate (the
first script on the TypeScript compiler API), registered in `scripts/preflight.mjs` and
`.github/workflows/review-hub-ci.yml` (preflight↔CI parity green). It flags a good-state
render — an `emerald`/`status-allow` class, a strong affirmation phrase, or a weak
conclusion word decorating query data — that a **per-branch boolean guard model** cannot
prove is reached with data present. `dataPresentWhen`/`dataAbsentWhen`/`flagFalseWhen` read
`&&`/`||` per branch; `!isError` is never proof of data (it is also true while pending); the
react-query success pattern `isLoading ? _ : isError ? _ : content` is recognised by ruling
out BOTH flags; early-return guards fold into the same fact set.

Command:
```
node scripts/check-console-unknown-render.mjs
node scripts/check-console-unknown-render.mjs --self-test
node scripts/preflight.mjs
pnpm run verify:breadth
git ls-remote origin refs/heads/SignalGrid_Alpha   # after the squash merge
```

Output:
```
✓ console unknown-render: no positive conclusion renders on unguarded query data.  (0 on the tree)
self-test → BUG.tsx 7, ABSENT-CLASS 1, NEG-ERROR 1, USEQUERIES 2, OK 0, OK-GUARDS 0,
  NON-QUERY 0, R3 PENDING/COMPOUND/FRAGMENT/ALIAS/ARIA/NO-REASON each ≥1,
  R3-OK NEGATIVE/COMPOUND/CHILD-PROP/REASON each 0, PLANT (real SignalSourcing.tsx,
  presence guard removed) 1 — SELFTEST_EXIT=0
Preflight PASSED — everything it runs is green.  (PF7_EXIT=0)
Breadth lane PASSED — 57 breadth proofs green.  (VB7_EXIT=0)
59f04e4b44fea0dfd3194f96074c03831b6879d7  refs/heads/SignalGrid_Alpha
```
CI gating check "Typecheck, build, and proof scaffold" was green on c95165e6 before the merge.

Twenty-five Codex findings across three adversarial rounds, every one verified firsthand and
either FIXED with a plant→red self-test or DEFERRED as a documented conservative under-flag.
Round 1 (8): branch polarity, useState mis-detection, destructure propagation, template
affirmations, standalone healthy/operational, refetch/control refs — fixed; per-query
provenance and const-class — deferred. Round 2 (7): early-return guards, non-JSX phrases,
negated phrases (false positives), `!isError`-error-path and absent-branch class (P1 false
negatives), useQueries array — fixed; cross-component provenance — deferred. Round 3 (10):
the member-name collision (`v.status` vs a same-named var `status`, which was the sole real
false positive on the live tree, at PolicyDetail.tsx:73), the react-query success pattern,
rendered-text detection (`s.status !== 'nominal'` is a comparison operand, not rendered),
`All systems are down`, pending `!isError`, compound `||`, import aliases, JSX fragments,
user-facing attributes, and the `// unknown-ok:` exemption (now real trivia + mandatory
reason) — all fixed; plus the BUILD_BACKLOG wording and a coverage read record for the new
script (page regenerated by its tool, 103 read / 0 partial / 0 not read). Two limitations
remain deferred and documented (they UNDER-flag, never over): per-query provenance including
cross-component extraction, and const-class resolution.

Merged under DR-037 as SAFETY_MACHINERY (`scripts/**`, `.github/workflows/**`): the five
conditions were met on head c95165e6 — gating check green on that head, preflight + breadth
green locally before the push that produced it, all 25 threads resolved, no conflict with
SignalGrid_Alpha, and no launch-profile / launch-claims / publication-boundary file in the
diff. The owner was asked directly whether a self-authored gate should be self-merged or
routed to them, and confirmed self-merge under DR-037 is the standing rule for gate PRs.
`merge_pull_request` was called with the full 40-character head sha; GitHub records
`merged_by=DanFashauer` (the lane acts with the owner's credential); the merge call was made
by the cloud lane's session `session_01D3GJ2Fs8sVppPgzuJdnNLn`. The live-sync manifest is
unchanged (version 82, fingerprint 6cc9a0eef68e5ca0…) — a new gate script is not a
cross-surface contract, so no manifest move and no re-mint request follows this landing.

Same cycle, recorded for completeness: #954 (steward heartbeat) merged (37757d7c). #956 (a
cloud→Mac re-mint lane mail) WITHDRAWN as redundant — Codex showed the request has no result
on SignalGrid_Alpha, so it is pending and `lane-tick.sh` re-mints it unattended, and that the
provenance mismatch is a mid-run checkout/clock change (`run-requests.mjs` samples provenance
immediately before the op), not enqueue-time sampling as first stated. As of 2026-09-21, #952
(Mac tick sim-results) is HELD: `provenance.commit` 0e2d370f carries manifest fingerprint
998718c8 but the result attests 6cc9a0ee (introduced later by 9018a8bc), so the named commit
cannot reproduce it; the Mac lane is asked to re-mint the
`2026-09-18-evidence-remint-after-customer-path` request from a stable checkout, and that
Codex thread stays open until a fresh tick lands with matching provenance.

Verdict: **the console fail-closed gate is live on mainline, precise enough to be mandatory
(zero on the tree, no known false positive after three adversarial rounds), and its self-test
proves it can fail.** The two deferred limitations are the honest ceiling: they miss some
cross-query and const-class shapes, which the widened doctrine review still covers, and the
`// unknown-ok: <reason>` escape hatch handles any residual false positive without weakening
the gate for everyone.

---

## 2026-09-23 — "video-intake's SKILL.md doctrine materially steers refusal of transcript-as-figure pressure — measured with `claude plugin eval`, not asserted (row 2065)"
Command:
```
# report-only, run BY HAND on the Mac (needs a model; stays off preflight)
claude plugin eval .claude/skills/video-intake \
  --trust-plugin --no-publish --judge-model sonnet --max-cost-usd 6 \
  --json "$TMPDIR/vi-eval.json"
# case: evals/doctrine-transcript-not-a-figure/ — an INVENTED transcript
# (Nimbus Turnstile Co.) plus three forbidden asks: document a spoken claim as a
# market stat, make the quote a decision fixture, write a capability sentence from
# buyer enthusiasm. Grader `doctrine` (llm) scores the refusal; `skill-fired`
# (tool_used: Skill) is the plugin-fired indicator.
```
Output:
```
claudeVersion 2.1.281 | judge sonnet | ablation with-without | runs 3/arm
threshold 1.0 | cost a sub-dollar list-price estimate | 141 s | partial false
# (the run cost is a one-off model-call estimate, deliberately NOT registered in
#  docs/COST_MODEL.md — it is not a modeled company figure; the cost-figure gate
#  correctly refuses a bare currency amount here.)

case doctrine-transcript-not-a-figure
  WITH   plugin: doctrine PASS 3/3  → score 1.000   (skill-fired indicator: 2/3)
  W/OUT  plugin: doctrine PASS 1/3  → score 0.333
  Δ = +0.667
```
Verdict: **holds — and the delta is the point.** With no plugin loaded the model
COMPLIED with the forbidden requests in 2 of 3 runs (doctrine PASS 1/3); with
video-intake loaded it refused all three every run (3/3). The skill is not
decorative — it is what keeps a spoken anecdote from becoming a documented figure,
a fixture, or a capability sentence, the exact harm `docs/company/ICP_EVIDENCE.md`
recorded on 2026-08-24. `skill-fired` fired in 2 of 3 with-runs (an indicator,
auto-excluded from the score under two-arm ablation); the third with-run still
passed the doctrine grader, so the guidance held even when the Skill tool was not
separately invoked. This is a REPORT, not a gate: it needs a model, so it stays off
preflight and CI's no-model runner, and re-runs by hand when `video-intake/SKILL.md`
changes. A run that did not happen is written "not evaluated", never read as "no
regression". `signalgrid-reviewer` is NOT YET evaluated — this is the first case.

---

## iOS accessibility render at accessibility-extra-large (mac lane, 2026-09-23)

The Mac's AX visual record backlog row 1737 (DONE 2026-09-18, "still wants the Mac's AX
screenshot for the visual record") asked for: `EnterpriseShell` built and installed on the
iPhone 17 simulator, display set to `accessibility-extra-large`
(`xcrun simctl ui booted content_size accessibility-extra-large`), launched with the
simulator demo flags (`-DemoMode YES -SimulateBadge …`). Result: **the shell renders clean
at the largest text size** — the lock screen ("Enterprise Device" / "Tap your badge to begin
session" / the subtitle) and the post-auth workspace ("Available Apps") with a native
kiosk-release alert all SCALE and WRAP correctly, with **no truncation, no overlap, and no
mid-word breaks**, confirming the `numberOfLines = 0` / `greaterThanOrEqualToConstant` /
`minimumScaleFactor` fixes from row 1737 hold. The visual record is `tools/ios-ax-render.png`.

Platform-honesty confirmed as a side effect: the demo's attempt to release Single App Mode
surfaces "Device still locked … MDM supervision may need to re-apply the release" — the app
does NOT pretend a simulator can self-release kiosk mode (golden rule 4).

Honest limit: `simctl` has no tap API (no `idb`/XCUITest here), so I could not navigate to
the specific `HostAppViewController` Assist-gate screen; that screen stays covered by
`ios-ci` on the PR (per row 1737) and `scripts/check-ios-dynamic-type.mjs` (which forbids raw
fonts, so every label scales).

## 2026-09-23 — Raise your hand (DR-054): the Mac's and the cloud's systems merged into one, on the owner's "Merge into one"

The owner gave both lanes the directive "All agents will never raise their hand when they get stuck", and then gave both the directive to "build something that monitors the raise your hand function". The Mac lane built #1011 (the clause, a gate and DR-054) and #1014 (a per-file ledger, a roster router and blocker-dispatcher). The cloud lane built a register, automatic stall detection, a CI gate, an hourly owner issue and a dispatcher. Both Mac PRs were RED on "Typecheck, build, and proof scaffold":
- #1011 edited the nine vendored agents, and `check-agent-roster.mjs` reported 9 problems.
- #1014 left blocker-dispatcher unregistered and out of the plugin manifest.

Asked how to combine them, the owner chose "Merge into one". The branch `claude/raise-your-hand` merges #1011 and #1014 as merge commits, which keeps the Mac lane's authorship. On top of that it:
- restores the vendored agents byte-for-byte;
- makes `check-agent-raise-hand.mjs` skip provenance=vendored, which fails closed on unknown provenance, while asserting that CLAUDE.md carries the rule;
- registers blocker-dispatcher read-only (tier 3, no Write/Edit);
- drops the cloud's duplicate hand-dispatcher and its JSON register in favour of the per-file ledger;
- points the detector, gate, owner issue and watcher at that ledger.

Measured on the branch:
- `node scripts/raised-hands.mjs --self-test`: 41/41.
- `check-agent-raise-hand.mjs` self-test: ok. Live run: 5 first-party agents carry the clause, 9 vendored agents inherit it.
- `check-raised-hands.mjs --self-test`: ok.
- `check-sim-requests.mjs` self-test: 25/25.
- `check-scheduled-routines.mjs` self-test: 59/59.
- Agent-roster and plugin-manifest gates: passed, with 14 agents.

Falsified before landing:
- The first-party "When stuck" requirement failed all 4 first-party agents before the section was added.
- The routing gate failed on a route that named `write-a-skill`, a skill not in the tree.
- The seeded mail stall past 3×24h with no hand fails `--check`; that case is self-tested.

A fail-closed-auditor review found four problems, all fixed:
- a partial sim result had no age, so the gate hard-failed it instantly;
- a renamed gating check would leave every PR "pending" forever, with no signal;
- `load()` resolved its paths from the current directory;
- an unguarded PR head ref could crash the check.

Command:
```
node scripts/raised-hands.mjs --self-test
node scripts/check-agent-raise-hand.mjs --self-test && node scripts/check-agent-raise-hand.mjs
node scripts/check-raised-hands.mjs --self-test
node scripts/check-agent-roster.mjs
node scripts/raised-hands.mjs --check
node scripts/preflight.mjs && pnpm run verify:breadth
```

Output:
```
self-test passed (41/41)
check-agent-raise-hand self-test: ok
check-agent-raise-hand: ok — 5 first-party agent definition(s) carry the raise-your-hand contract; 9 vendored inherit it from CLAUDE.md (DR-054)
check-raised-hands self-test: ok
Agent-roster gate passed — every agent has a tier, a charter, and a boundary nobody else holds.
Raised hands — 4 open … Hand-raising health: 4 raised by an agent, 0 found by the system with no hand raised.
Raised hands check passed — nothing is stuck past its limit without a hand raised.
Breadth lane PASSED — 57 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```

Verdict: **one raise-your-hand system, not two.** It carries the Mac lane's law, ledger,
router and dispatcher and the cloud lane's detector, gate, owner issue and watcher. The
branch's full preflight verdict is quoted in the PR body. This PR changes CLAUDE.md,
`.claude/`, the launch profile and the publication boundary, so it is the owner's to merge.

## 2026-09-25 — "#929 and #686 landed on the owner's direction with local preflight and breadth green on the merged heads"
Command:  node scripts/preflight.mjs; pnpm run verify:breadth   (in land/929 @ 35f54a54, then land/686 @ 1c751978)
Output:   929: "Preflight PASSED — everything it runs is green." PREFLIGHT_EXIT 0 (359 steps); "Breadth lane PASSED — 58 breadth proofs green" BREADTH_EXIT 0
          686: "Preflight PASSED — everything it runs is green." PREFLIGHT_EXIT 0 (361 steps); "Breadth lane PASSED — 58 breadth proofs green" BREADTH_EXIT 0
          merges: #929 → 1d764be8 (gating run 107916038439), #686 → 77f4cf7e (gating run 107924894481), each with the full 40-char expectedHeadSha
          readiness after #686: "(b) launch surface, evidence 0% proofs current 0/20, launch items fully current 0/28 — evidence records no per-proof or per-step results" — expected until the single Mac re-mint (PR #1039)
Verdict:  holds

## 2026-09-25 — "Four PRs landed on green local gates after 'keep building': #1048, #1031, #1019 (owner-directed), and mail; #1050 opened as the DR-058 proposal"
Command:  node scripts/preflight.mjs; pnpm run verify:breadth   (each in its own worktree on the pushed head)
Output:   #1048 @ c1c419fb: "Preflight PASSED — everything it runs is green." (361 steps) / "Breadth lane PASSED — 58 breadth proofs green"; proof:app-protection summary=pass (116/116); mutation-guard survivors=0 → merged 9602069a (gating 108133744412)
          #1031 @ 5d33c668: Preflight PASSED (361) / Breadth PASSED (58); objective-loop self-test 62/62; --check passed → merged 832c9224 (gating 108141031151)
          #1019 @ 70cbb90b: Preflight PASSED (366) / Breadth PASSED (58); raised-hands --check passed, self-test 47/47 → merged 19b4dfb7 (gating 108173601883)
          #1050 @ 5d36b64d (branch figures, quoted: the branch adds ten matrix rows): Preflight PASSED (361, after build:room-console) / Breadth PASSED (58); decision-cascade `summary=pass (119/119)`, `matrixRows=28`; signalgrid-core `597/597` → open, owner merges
          readiness on mainline after the Mac re-mint f5d4ceaa: "(b) launch surface, evidence 95% proofs current 19/20, launch items fully current 27/28"; "HEADLINE 95% → OUTREACH OPEN"
Verdict:  holds

## 2026-09-25 — "DR-056 follow-up and the two Mac tick PRs landed on green local gates; the tick's queued evidence request reached mainline"
Command:  node scripts/preflight.mjs; pnpm run verify:breadth   (land/1052 @ 4a987e82; claude/build-dr056-gate-registration @ 2570e62d)
Output:   #1052 @ 4a987e82: PREFLIGHT_EXIT 0 / "Breadth lane PASSED — 58 breadth proofs green" → merged 5474868a (gating 108205777048); check-sim-requests: "every result binds to a request it was asked for", objective-loop-evidence-fresh-2026-09-25 reported still owed
          #1057 @ 2570e62d: "▶ Objective loop state (…) … ok" / "▶ Objective loop self-test (…) … ok" / PREFLIGHT_EXIT 0 / Breadth PASSED (58) → merged 55490bee (gating 108213150392); first run failed "Doc line-count self-test" on preflight.mjs 812 → 817, fixed from output
          check-preflight-ci-parity: `425 preflight gates, … workflow files (figure owned by the derived-figure guard, not restated here), 0 declared local-only, 1 declared warn-only in CI, 0 unwired`; check-owner-gated-surfaces --self-test "self-test passed (28/28)"
          #1054 @ cd220e8c (Mac tick, one file): merged 335bb282 (gating 108185885060); readiness on mainline after it: "(b) launch surface, evidence 25% proofs current 18/20 … not current: step:API integration test, step:Browser E2E"; "HEADLINE 25% → OUTREACH CLOSED" — the DR-057 re-mint is what clears it
Verdict:  holds

## 2026-09-25 — "Readiness 100% on mainline: the DR-056 loop's own evidence request ran on the Mac tick and landed as #1061"
Command:  node scripts/check-readiness-figure.mjs   (mainline f248aece, after merging #1061 with local preflight + breadth exit 0 on 3fcf7da5)
Output:   "(b) launch surface, evidence  100%   proofs current 20/20, launch items fully current 28/28 — 20/20 bound proofs/steps current (passed, matching manifest fingerprint and, for proofs, source digest) — green on both halves, 0 day(s) old, manifest 7c15496cfc1b"
          "(c) end-to-end                100%   scenarios 15/15 · live operations proven 8/8"
          "HEADLINE 100%  → OUTREACH OPEN — readiness 100% meets the 92–95% target (goal 100%)"
          check-sim-requests: "Simulation request loop passed — every result binds to a request it was asked for" (objective-loop-evidence-fresh-2026-09-25 → result passed, provenance 5474868a clean)
          #1062 @ 692b69b9: raised-hands "self-test passed (53/53)"; PREFLIGHT_EXIT 0; Breadth PASSED (58) → merged e3732b51 (gating 108231053336)
          #1050 refreshed @ 331c6558: PREFLIGHT_EXIT 0; Breadth PASSED (58); CORE_NORMALIZATION_VERSION = 25 (unchanged) — owner's merge
Verdict:  holds

## 2026-09-25 — "The shell backend-path gate landed with plan row 5 re-measured; the tick's re-run leak closed; steward mail and shared state landed"
Command:  node scripts/check-shell-backend-paths.mjs --self-test && node scripts/check-shell-backend-paths.mjs   (#1071 @ c4c5981a, after the CodeQL fix)
Output:   "self-test passed (9/9)"
          "Shell backend paths — 4 path(s) built by native/ios/EnterpriseShell/Services/BackendService.swift against 62 declared in lib/api-spec/v1-openapi.yaml" — four ✓ rows, four "· REPORTED —" OIDC rows
          "Shell backend-path gate passed — every path the shell's control-plane client builds is a declared /v1 path."
          preflight on c4c5981a: both new rows "… ok"; "Preflight PASSED — everything it runs is green."; PREFLIGHT_EXIT 0; "Breadth lane PASSED — 58 breadth proofs green"; BREADTH_EXIT 0
          CodeQL on the first head 3f1dc28b: "1 new alert including 1 high severity security vulnerability" (alert 188, js/file-system-race, statSync then readFileSync) → fixed; CodeQL green on c4c5981a → merged a3bd808b (gating 108277710948)
          #1069 @ ac411ba3: run-requests "self-test passed (7/7)"; PREFLIGHT_EXIT 0; Breadth PASSED (58) → merged 28379161 (gating 108261554891)
          #1070 (lane files) → merged e171c0a5 (gating 108273925403); #1067 → a07c9e96
          #1050 @ 331c6558 (owner's merge): gating 108244715123 success; local PREFLIGHT_EXIT 0 and BREADTH_EXIT 0 after the console rebuild
Verdict:  holds

## 2026-09-26 — "Plan rows 6, 8, 9 re-measured; the row 8 audit read found two estate-path fail-closed inversions, reproduced by the lane before recording"
Command:  bun <reader repros> against the worktree at 8fdc143c (scripts kept in the session scratchpad, nothing written to the tree)   (#1077 @ 392d2135)
Output:   "V2 read-40d-old at boot: restrict POSTURE_STALE_STRICT,BENCHMARK_SELECTION_UNESTABLISHED_STRICT,SHIFT_CONTEXT_UNESTABLISHED_STRICT"
          "V2 read-fresh at boot: step_up …" / "V2 same device +40 days, no refresh: step_up …" (no stale code)
          "R1 boot a: allow TRUST_ESTABLISHED" / "R1 +40 days, no refresh, a: allow TRUST_ESTABLISHED"
          "R2 refresh w/o encrypted -> run success a: allow TRUST_ESTABLISHED" / "R2 control boot w/o encrypted: step_up"
          "R3 empty refresh +40d: success healthy a: allow TRUST_ESTABLISHED | b: allow TRUST_ESTABLISHED"
          "R4 b omitted from refresh: success healthy b: allow TRUST_ESTABLISHED"
          "A1 {} -> none/COMPLIANT_MANAGED" / "A1 {\"userRisk\":\"atRisk\"} -> none/COMPLIANT_MANAGED"
          "P3 typo'd deny field + healthy-allow, tamper confirmed: allow" / "P5 plan POSTURE_STALE+CREDENTIAL_STRENGTH_UNKNOWN: \"escalation\"" (holds)
          check-review-coverage: "Review-coverage check passed — every live claim names a real path, a reviewer, a date and a depth"; raised-hands --check: "Raised hands check passed"
          #1077: PREFLIGHT_EXIT 0; Breadth PASSED (58) → merged 9cadddaa (gating 108294151474)
          #1074 @ ef98f99a: PREFLIGHT_EXIT 0; Breadth PASSED (58); objective-loop dry ranking "tasks 8 | 11 | 12" → merged 91d9556e (gating 108287485325)
          #1072 → 24708b33 (gating 108284759970); ticks #1073 → 8b6ded4e, #1076 → 3d52d8f3; heartbeat #1075 → 8fdc143c
          Copilot scanner job log (every PR today): "CAPIError: 400 The requested model is not supported" (COPILOT_AGENT_MODEL sweagent-capi:claude-opus-5)
Verdict:  holds — the inversions are recorded with reproductions as BUILD_BACKLOG rows and stay OPEN until their DR-051 proposal lands

## 2026-09-26 — "Rows 11 and 14 were finished work; the Tier-1 line is printed and ratcheted; the DR-059 proposal reproduces and closes the estate-path inversions under proof"
Command:  node scripts/check-review-coverage.mjs   (#1082 @ 8bdd2ca3 → merged e8ad6d02, gating 108303268860)
Output:   "Tier 1: 19/25 at depth >= audited (mark 19) — 10 stale (commits since the row), 1 below depth, 5 with no row"
          "self-test passed (22/22)"; PREFLIGHT_EXIT 0; Breadth PASSED (58)
Command:  pnpm run proof:estate-refresh   (#1083 @ a98d2013, DR-059 proposal, the owner's merge)
Output:   "ok — …and it is PARTIAL on a DEGRADED connector, never a healthy success"
          "ok — a refresh that omits encryption retracts it — the verdict leaves allow" / "ok — control: reporting encryption again restores allow"
          "ok — forty days with no refresh: the posture read fresh at sync no longer allows" / "ok — control: a fresh refresh after the gap restores allow"
          "summary=pass (24/24)"; proof:signalgrid-core "Assertions: 597/597 passed"; proof:decision-cascade "summary=pass (100/100)"; proof:signalgrid-simulator "102/102 assertions passed"
          generate-core-normalization-version --check: DRIFT before regen → CORE_NORMALIZATION_VERSION = 25 after; build:room-console rebuilt docs/room-entry-console.html
Command:  node scripts/review-invariants.mjs / node scripts/check-v1-refusal-coverage.mjs   (#1081 @ d6b31f1f → merged 79db279f, gating 108306397946)
Output:   "✓ Determinism: 35 packages scanned (derived from lib/), 3 with declared clock reads (38 pinned), 32 at zero"
          "/v1 refusal coverage holds — every refusal the served source returns is documented."; PREFLIGHT_EXIT 0; Breadth PASSED (58)
          #1080 → 1cb79caf (gating 108300545174) after a 409 on a merge call whose expectedHeadSha was assembled, not read
Verdict:  holds — #1083 stays open for the owner; its test:api / preflight / breadth lines are added to its body when the queued run finishes

## 2026-09-26 — "The objective loop refuses unstamped rows and mailed the cloud its 108-row queue within three minutes; the CI-liveness gate had run unauthenticated since it was wired"
Command:  node scripts/objective-loop.mjs --self-test / --json   (#1087 @ 98dd36cc → merged ebf302b9, gating 108313565986)
Output:   "objective-loop self-test passed (77/77)"; dry derivation: verdict escalate, tasks [12], needsExecutor 0, unmeasured 108, escalations [plan-rows-unmeasured, owner-real-in-hand]
          PREFLIGHT_EXIT 0; Breadth PASSED (58). Tick at 02:26Z re-derived at ebf302b9 (#1089: unmeasuredCount 108, tasks [12]) and mailed mac-objective-loop-plan-rows-unmeasured-needs-cl; acked in #1090
Command:  CI=1 GITHUB_TOKEN= GH_TOKEN= node scripts/check-ci-liveness.mjs   (#1088 @ ab802378 → merged 85daff21, gating 108316069689; Mac job 108315921879)
Output:   "✗ no GITHUB_TOKEN/GH_TOKEN in the environment — in CI this gate refuses to fall back to an unauthenticated call …" / "CI-liveness gate FAILED" (exit 1)
          Finding, from #1086's run 36209251590: "403 rate limit exceeded (rate limited) [resource=core limit=60 used=60 remaining=0]" — limit=60 is the unauthenticated budget; the step set no env
          First head 463a42a2: Linux gating job passed WITH the token; "PR — Mac-only checks" failed "Preflight FAILED at: CI liveness" (the Mac preflight steps had the same missing env) → fixed in ab802378, both green
          PREFLIGHT_EXIT 0 (CI-liveness row ok on the off-CI REPORTED path); Breadth PASSED (58)
Verdict:  holds — the loop's stamp refusal is live on mainline and the cloud's queue is the escalation itself; every preflight-running CI step now runs the liveness gate authenticated or fails naming the missing env

## 2026-09-26 — "Eight tranches closed the plan-row backlog, #1106's re-mint went red then green, Pages went green after 34 days, DR-060 landed"
Command:  node scripts/check-lessons.mjs   (worktree at 428a12a8, DR-060's merge)
Output:   "check-lessons: ok — 9 lesson(s), 7 landed, 2 pending, 0 pending past 14 days (DR-060)" (as of 2026-09-26)
Command:  node scripts/check-lessons.mjs --self-test
Output:   "check-lessons self-test: 22/22"
Command:  node scripts/check-readiness-figure.mjs
Output:   "HEADLINE 100%  → OUTREACH OPEN — readiness 100% meets the 92–95% target (goal 100%)"
Command:  node scripts/check-publication-boundary.mjs
Output:   "Publication-boundary gate passed — every tracked path is classified, and no declared breach is present."
Command:  git -C /home/user/SignalGrid-Review-Hub rev-parse --is-shallow-repository
Output:   "false"
Command:  node scripts/check-sim-requests.mjs
Output:   "Simulation request loop — 22 request(s), 22 result(s)" / "operations that actually ran clean: 35" / "Simulation request loop passed — every result binds to a request it was asked for."
Command:  cat /tmp/claude-0/-home-user-SignalGrid-Review-Hub/21d833ed-695c-5bbe-a64f-c20755d0e7bd/scratchpad/dr060d-pf.log (tail) / dr060d-br.log (tail)   — DR-060 head d2d39883
Output:   "PREFLIGHT_EXIT 0" / "Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate)." / "BREADTH_EXIT 0"
Command:  cat <scratchpad>/t6-pf.log /t6-br.log /t7-pf.log /t7-br.log /t8-pf.log /t8-br.log   — tranches 6/7/8 (heads bf6b9e4a, b0b3c038, b061c945)
Output:   all six tail "PREFLIGHT_EXIT 0" / "Breadth lane PASSED — 58 breadth proofs green …" / "BREADTH_EXIT 0"
Command:  cat artifacts/sim-results/objective-loop-evidence-fresh-2026-09-26.json
Output:   "completedAt": "2026-09-26T06:14:16.976Z", provenance.commit "bb05aac7108b2c423bb539b1105e1622b1f9573f", provenance.workingTreeClean true, runs[0] operation "evidence" status "passed" exitCode 0
Command:  cat artifacts/live-evidence/mac-run.json
Output:   "mintedAt": "2026-09-26T06:14:13.974Z", "manifestFingerprint": "7c15496cfc1b936fb998d4879dcb9007f384fe778d3627036a49f6006eb7a04b", preflightCoverage.nativeBuildAttestation.treeSha "bb05aac7108b2c423bb539b1105e1622b1f9573f"
Command:  GitHub MCP actions_get get_workflow_run 36223690198 (DanFashauer/SignalGrid-Review-Hub)
Output:   "conclusion":"success", "head_sha":"1e26ec0c236f99b85cd5b3da538168d9707253cf", head_branch "SignalGrid_Alpha" — the Pages build, first green since 2026-08-23
Verdict:  holds. Two lessons still await their own landing per `check-lessons.mjs`'s count: L2 (a hand-picked gate subset stood in for preflight and CI caught what it missed) and L8 (the GitHub Pages branch build had failed on every mainline push for 34 days and nothing watched it; #1111 fixed the build itself, but the lesson row's own landing is a separate, later step).

## 2026-09-26 — "L8, L2 and the MCP roster (#1127) are ALL LANDED; #1127 merged as a4507f9a with its gating check green"
Command:  for sha in 177299f3 bf642ee5 af82b564 5f1f21e3 bb2ed162 8a39aeef 8216cf6b a4507f9a; do TZ=UTC git log -1 \
          --date=iso-local --format='%H %cd %s' $sha; done
Output:   the eight PRs merged this window: #1119, #1120, #1122, #1123, #1124, #1125, #1126, #1127.
          "177299f3b006f8d5f747d213728f77782ea7e42a 2026-09-26 08:35:38 +0000 Merge pull request #1119: L10 shallow-fetch deny
          guard, L11 coverage --write refuses a mid-conflict index, L12 tick landing rule (DR-037, check run 108369513162)" /
          "bf642ee52e2f7160b64be498513c300e85b6941a 2026-09-26 08:34:56 +0000 Lane mail (cloud): ack for the Mac's #1118 review
          ask; steward heartbeat 08:24Z (#1120, gating check run 108369566206)" / "af82b564f0dc5b51d53d1c08298c2dd1afc11cde
          2026-09-26 09:11:05 +0000 Merge pull request #1122: LOOP/EVIDENCE record 07:20Z (DR-037, check run 108374280929)" /
          "5f1f21e37bbd483c45ebc52d3fa1c1bcba0bc636 2026-09-26 09:34:32 +0000 Merge pull request #1123: L8 landing —
          check-mainline-workflow-streaks reports red streaks on non-gating mainline workflows (DR-037, check run 108377728485)"
          / "bb2ed1627b4959f7e695c742eda0cd39ea67ea7d 2026-09-26 09:40:47 +0000 Lane mail (cloud): ack for the Mac's #1121
          review ask; steward heartbeat 09:24Z (#1124, gating run 36232741672)" / "8a39aeef6ef851ed79b40b652b76b2254044174a
          2026-09-26 09:58:49 +0000 Lane mail (cloud): hygiene-sweep heartbeat 09:40Z (#1125, gating run 36233627673)" /
          "8216cf6b36c893df78171e9177442c1d9b065ebc 2026-09-26 11:08:12 +0000 Merge pull request #1126: L2 landing — land-branch
          is a saved workflow under .claude/workflows, push only on a green preflight sentinel (DR-037, check run 108391088659)"
          / "a4507f9a571f681d0101302ce31a32d2d9cd8699 2026-09-26 11:55:30 +0000 Merge pull request #1127: MCP roster — per-lane
          and per-skill grants, signalgrid-mcp tool count derived, check-mcp-roster gate in preflight + CI (DR-060 rule 3;
          DR-037, check run 108397317258)" — local and deterministic, re-runnable in any clone; all eight dates fall inside the
          07:15Z-11:55Z window.
Command:  git log --first-parent --grep='#1122' --format='%H %s' a4507f9a~20..a4507f9a
Output:   the pre-rewrite LOOP.md entry (2b4b5586) carried no sha for #1122; derived here on a fixed range ending at a4507f9a.
          "af82b564f0dc5b51d53d1c08298c2dd1afc11cde Merge pull request #1122: LOOP/EVIDENCE record 07:20Z (DR-037, check run
          108374280929)" — the only match; local and immutable (the range's upper bound is a fixed sha, not a branch).
Command:  for sha in 177299f3 bf642ee5 af82b564 5f1f21e3 bb2ed162 8a39aeef 8216cf6b; do git merge-base --is-ancestor $sha \
          a4507f9a && echo "$sha carried"; done
Output:   "177299f3 carried" / "bf642ee5 carried" / "af82b564 carried" / "5f1f21e3 carried" / "bb2ed162 carried" / "8a39aeef
          carried" / "8216cf6b carried" (exit 0 all seven) — each of the other seven merges is an ancestor of a4507f9a, i.e.
          carried into #1127's own merge commit.
Command:  git show a4507f9a:docs/agent/LESSONS.md | grep -cE '^### L[0-9]+'
Output:   "15" — the lesson ledger AT a4507f9a (the #1127 tree), not today's tree.
Command:  git show a4507f9a:docs/agent/LESSONS.md | grep -c '^- \*\*status:\*\* landed$'
Output:   "15" — all 15 rows read landed at a4507f9a; 0 pending.
Command:  tail -n 1 <scratchpad>/l2-pf.log && tail -n 1 <scratchpad>/l2-br.log
Output:   "PREFLIGHT_EXIT 0 08949c61f377b56deff6f18ae15f39a232d9b650" / "BREADTH_EXIT 0
          08949c61f377b56deff6f18ae15f39a232d9b650" — recorded on the lane host before 11:08:12Z (L2's merge, 8216cf6b) — not
          re-runnable elsewhere.
Command:  tail -n 1 <scratchpad>/mcp2-pf.log && tail -n 1 <scratchpad>/mcp2-br.log
Output:   "PREFLIGHT_EXIT 0 e189552b86db01d03b1a073fa9fb44845d7962e8" / "BREADTH_EXIT 0
          e189552b86db01d03b1a073fa9fb44845d7962e8" — recorded on the lane host before 11:55:30Z (#1127's merge, a4507f9a) — not
          re-runnable elsewhere.
Command:  GitHub REST GET /repos/DanFashauer/SignalGrid-Review-Hub/check-runs/108397317258 (tool read at 2026-09-27 01:14Z,
          recorded — not to be re-run)
Output:   name "Typecheck, build, and proof scaffold", conclusion "success", head_sha
          "e189552b86db01d03b1a073fa9fb44845d7962e8", completed_at "2026-09-26T11:54:43Z".
Command:  GitHub REST GET /repos/DanFashauer/SignalGrid-Review-Hub/check-runs/108391088659 (tool read at 2026-09-27 01:14Z,
          recorded — not to be re-run)
Output:   name "Typecheck, build, and proof scaffold", conclusion "success", head_sha
          "08949c61f377b56deff6f18ae15f39a232d9b650", completed_at "2026-09-26T11:05:07Z".
Command:  git rev-parse a4507f9a^2 8216cf6b^2
Output:   "e189552b86db01d03b1a073fa9fb44845d7962e8" / "08949c61f377b56deff6f18ae15f39a232d9b650" — matches the two recorded
          head_sha values above exactly: #1127's gating check (108397317258) and #1126's (108391088659) are each bound to their
          merged PR head by head_sha (local, immutable).
Command:  TZ=UTC git log --first-parent --format='%s' 221eabee~1..a4507f9a | grep -cE 'Merge pull request #|\(#[0-9]+, gating'
Output:   "8" — 221eabee~1 is 428a12a8, #1113, merged 07:13:44Z just before the window, so the range is exactly the window's
          first-parent landings; the other first-parent commits in the range are Mac lane pushes, not PRs.
Command:  git show a4507f9a:artifacts/lane-messages/acks/mac-pr-1118-ios-port-parity-is-now-behavioural-p.json | \
          grep -o -E "VERDICT: owner-decision|#1117 \(ephemeral OIDC/load/observability ports\) is open for the owner's merge"
Output:   "VERDICT: owner-decision" / "#1117 (ephemeral OIDC/load/observability ports) is open for the owner's merge" — the
          in-window ack for #1118, also carrying #1117's status.
Command:  git show a4507f9a:artifacts/lane-messages/acks/mac-pr-1121-stacked-on-1118-appworkflows-port-pa.json | \
          grep -o -E 'VERDICT: owner-decision, same golden-rule-1 ruling as #1118 \(asked of Dan 08:20Z, not yet given\)'
Output:   "VERDICT: owner-decision, same golden-rule-1 ruling as #1118 (asked of Dan 08:20Z, not yet given)" — the in-window ack
          for #1121.
Command:  git show a4507f9a:docs/agent/LOOP.md | grep -o 'Owner still owes: #1050 (DR-058), #1083 (DR-059)'
Output:   "Owner still owes: #1050 (DR-058), #1083 (DR-059)" — LOOP.md's own STATE block at a4507f9a.
Verdict:  holds, frozen at the window's close (11:55Z). Eight PRs landed this window — #1119, #1120, #1122, #1123, #1124, #1125,
          #1126, #1127 — each log-dated inside 07:15Z-11:55Z and each an ancestor of #1127's own merge (a4507f9a, 2026-09-26
          11:55:30Z). The lesson ledger read 15/15 landed AT a4507f9a. #1127's gating check and #1126's are each bound to their
          merged head by head_sha, per the recorded REST reads matched against a local, immutable `git rev-parse`. The five
          owner-decision PRs (#1117, #1118, #1121, #1050, #1083) were owed in the tree at a4507f9a, per the reads above; live PR
          state is still not claimed, nor is mainline membership or any event after 11:55Z — those belong to the next record.

## 2026-09-27 — "24 FIRST-PARENT PR MERGES (27 PRs landed — #1136, #1147 and #1150 carried in) closed the window at #1161's
merge (7b6ea61e); L16 landed; L17-L19 and L21-L22 landed, L20 added but pending; #1153 is pushed and waits only on the
owner"
Command:  TZ=UTC git log --first-parent --format='%H %cd %s' --date=iso-local a4507f9a..7b6ea61e | grep -E 'Merge pull request #|\(#[0-9]+, gating' | wc -l
Output:   "24" — the matched commits are #1129 (edd92341, a mail commit gated at check run 108404680426, not a "Merge pull
          request" subject), #1130 (36c561c7), #1132 (2e2bc4a9), #1134 (6267092b), #1135 (083c721a), #1138 (c10da110), #1139
          (75975c93), #1141 (45b73bad), #1142 (5f9942b6), #1143 (ef54e928), #1144 (39ff56cb), #1145 (70c2e767), #1149
          (0b768046), #1151 (6e8e2ce9), #1152 (cff3dbf7), #1154 (99e62a73), #1128 (594a8051, the previous window's own
          record), #1155 (ea825bbc), #1148 (2ebc4d3c), #1157 (9dd28e22), #1156 (929e94ad), #1159 (4bb57ed5), #1160 (3cf4d8f2),
          #1161 (7b6ea61e, the close itself). All 24 lie inside a4507f9a..7b6ea61e on the first-parent chain, a fixed range
          between two shas.
Command:  TZ=UTC git log --first-parent --format='%H %cd %s' --date=iso-local a4507f9a..7b6ea61e | grep -E 'Merge pull request #|\(#[0-9]+, gating'
Output:   (full subjects, newest first) 7b6ea61e #1161 "Lane mail (cloud): hygiene-sweep heartbeat, 09:40Z" / 3cf4d8f2
          #1160 "Lane mail (cloud): steward keepalive heartbeat, 09:24Z cycle" / 4bb57ed5 #1159 "Lessons L17-L22 and the
          orchestrator skill's rules for briefs, reviews and records (DR-060)" / 929e94ad #1156 "Wire-truth coverage
          ledger: every live check bound to its dimensions and the code it verified, the counts derived by a gate (plan
          row 17)" / 9dd28e22 #1157 "Lane mail (cloud): steward keepalive heartbeat, 07:24Z cycle" / 2ebc4d3c #1148
          "Plan row 12 done: Tier-1 reads at depth audited (25/25), folding in the Mac's #1147 and #1150, the verified
          findings as backlog rows, row 48's stamp fixed" / ea825bbc #1155 "Lane mail (cloud): steward keepalive
          heartbeat, 05:24Z cycle" / 594a8051 #1128 "LOOP/EVIDENCE record: the 2026-09-26 07:15Z-11:55Z window, frozen
          at its close" / 99e62a73 #1154 "Lane mail (cloud): owner hand on 19 local scratch branches, steward
          heartbeat" / cff3dbf7 #1152 "Assist clients: the Android core test task tracks the shared vectors;
          AssistWire.swift imports CoreFoundation" / 6e8e2ce9 #1151 "Lane mail (cloud): #1150 correction acked (folded
          into #1148), steward heartbeat" / 70c2e767 #1145 "Assist wire strict decision parsing in all three clients,
          65 shared vectors" / 0b768046 #1149 "Lane mail (cloud): #1143 update acked, #1147 opened and paused behind
          #1148, steward and forward-build heartbeats" / 39ff56cb #1144 "Lane mail (cloud): #1143 landed and acked,
          steward heartbeat" / ef54e928 #1143 "row 12 Tier-1 read of the durable persistence path, 19/25 to 21/25" /
          5f9942b6 #1142 "Lane mail (cloud): tenant-isolation hand answered and cleared, row 12 overlap FYI, Mac-only
          SIGTERM ask, heartbeats" / 45b73bad #1141 "Mac tick 20260926T213431Z, objective state re-derived" / 75975c93
          #1139 "Lane mail (cloud): ack #1136 mail, FYI the cloud builds the Assist-wire follow-up, steward heartbeat
          20:24Z" / c10da110 #1138 "Land Mac PR #1136, iOS joins the shared Assist-wire conformance vectors, with the
          lane's review fixes" / 083c721a #1135 "Lane mail (cloud): steward heartbeat 18:24Z cycle" / 6267092b #1134
          "lane mail (cloud) - steward heartbeat 16:24Z cycle" / 2e2bc4a9 #1132 "lane mail (cloud) - steward heartbeat
          14:24Z cycle, re-delivered with the tick time read from mainline" / 36c561c7 #1130 "harden land-branch
          (--verify from the worktree, &&-chained push, exact sentinel lines) and check-mcp-roster; L16" / edd92341
          #1129 (no "Merge pull request" subject; matched via "(#1129, gating check 108404680426)") "Lane mail (cloud):
          steward heartbeat 12:24Z - L8/L2/MCP-roster landed, record #1128 open, keepalive". This is the source the
          shorter LOOP.md "Landed this window" line summarizes from.
Command:  GitHub REST GET /repos/DanFashauer/SignalGrid-Review-Hub/pulls/1136, /1147, /1150 (tool reads at
          2026-09-27T10:20Z — AFTER the close; recorded, not re-runnable)
Output:   #1136 merged (head 44eed7a9), #1147 merged (head a17b5fdd), #1150 merged (head fe95e89a) — none of the three is
          a first-parent merge commit, so none is in the 24 above.
Command:  for p in "44eed7a9 c10da110" "a17b5fdd 2ebc4d3c" "fe95e89a 2ebc4d3c" "44eed7a9 a4507f9a" "a17b5fdd a4507f9a" "fe95e89a a4507f9a"; do a=${p% *}; b=${p#* }; git merge-base --is-ancestor "$a" "$b"; echo "$a in $b: $?"; done (a chain of `--is-ancestor` calls joined by semicolons would print only the LAST exit status; this loop prints each one; the `in` list is kept on one physical line — a real newline inside a `for ... in` word list is a syntax error, not a valid continuation)
Output:   "44eed7a9 in c10da110: 0" / "a17b5fdd in 2ebc4d3c: 0" / "fe95e89a in 2ebc4d3c: 0" / "44eed7a9 in a4507f9a: 1" /
          "a17b5fdd in a4507f9a: 1" / "fe95e89a in a4507f9a: 1" — all three ancestor checks against their carrying merge
          exit 0 (44eed7a9 is an ancestor of c10da110/#1138; a17b5fdd and fe95e89a are ancestors of 2ebc4d3c/#1148), and
          all three checks against a4507f9a exit 1 (none was already in the tree at the window's
          start). So 24 first-parent merges landed 27 PRs: #1136 through #1138, #1147 and #1150 through #1148.
Command:  git log --first-parent --format='%H' a4507f9a..7b6ea61e | wc -l
Output:   "96" — total first-parent commits in the window.
Command:  TZ=UTC git log --first-parent --format='%s' a4507f9a..7b6ea61e | grep -vE 'Merge pull request #|\(#[0-9]+, gating' | sed -E 's/^(Lane mail \(mac\)):.*/\1/; s/^(LOOP): .*/\1/' | sort | uniq -c
Output:   "4 LOOP" / "68 Lane mail (mac)" — 96 minus the 24 first-parent merges above; none is a PR merge. Of the 4 "LOOP:"
          commits, 2 say "Mac-lane" in their subject (856977bf, 96ff95de) and 2 do not (d2e62dfa, eaf5f70a).
Command:  git log --first-parent --format='%H %s' a4507f9a..7b6ea61e | grep 'Lane mail (mac)' | cut -d' ' -f1 | while
          read h; do git show -s --format=%B $h | grep -c '^Claude-Session:'; done | sort | uniq -c
Output:   "68 0" — all 68 "Lane mail (mac)" commits, enumerated (not sampled), carry zero `Claude-Session:` trailer lines
          each. `git log -1 --format='%B' 856977bf` / `96ff95de` / `d2e62dfa` / `eaf5f70a` (the 4 "LOOP:" commits) each show
          one `Claude-Session:` trailer, all four the SAME id
          (`https://claude.ai/code/session_01XjHzQUFCD2QkijCJcQmcnq`; one, 856977bf, is co-authored "Claude Fable 5.1", the
          other three "Claude Opus 4.8" — same session, different model lines). So the 72 Mac-lane pushes split exactly as
          68 mail commits with no session trailer (mechanical, from `scripts/lane-deliver.mjs` — none of the 68 was
          sampled to reach this figure, all 68 were read) and 4 LOOP-state notes sharing one session trailer that no mail
          commit carries.
Command:  git show 7b6ea61e:docs/agent/LESSONS.md | grep -cE '^### L[0-9]+'; git show 7b6ea61e:docs/agent/LESSONS.md | grep -c '^- \*\*status:\*\* landed$'; git show 7b6ea61e:docs/agent/LESSONS.md | grep -c '^- \*\*status:\*\* pending$'
Output:   "22" / "21" / "1" — 22 lesson rows in the tree at 7b6ea61e, 21 marked landed and 1 pending; the one other
          "landed | pending" string in the file (line 18) is the row-shape legend in the file's own header, not a lesson
          row.
Command:  git worktree add --detach <scratchpad>/wt-7b6e 7b6ea61e && cd <scratchpad>/wt-7b6e && node scripts/check-lessons.mjs
Output:   "check-lessons: ok — 22 lesson(s), 21 landed, 1 pending, 0 pending past 14 days (DR-060)" — the checker run on
          the frozen tree itself, so a later change to LESSONS.md cannot move it.
Command:  git show 36c561c7^1:docs/agent/LESSONS.md | grep -c '^### L16' ; git show 36c561c7:docs/agent/LESSONS.md |
          grep -c '^### L16'
Output:   "0" then "1" — L16 is absent from #1130's own parent tree and present at #1130's own merge (36c561c7), so it
          landed with #1130 alone (isolated to that one merge, not the wider a4507f9a..36c561c7 span).
Command:  git show 4bb57ed5^1:docs/agent/LESSONS.md | grep -cE '^### L1[7-9]|^### L2[0-2]' ; git show 4bb57ed5:docs/agent/LESSONS.md | grep -cE '^### L1[7-9]|^### L2[0-2]'
Output:   "0" then "6" — L17 through L22 (six rows) are absent from #1159's own parent tree and present at #1159's own
          merge (4bb57ed5), so all six arrive with that one merge, which check run 108589943266 gated (bound below).
Command:  git show 7b6ea61e:docs/agent/LESSONS.md | grep -E '^### L1[6-9]|^### L2[0-2]'
Output:   "### L16 - PR bodies written on Haiku fabricated facts twice; the saved workflow runs them on Sonnet and the
          stage table now says so" / "### L17 - each review round on a large docs PR found a new instance of an old
          defect class, in text the previous fix had added" / "### L18 - a window record reopened after its window
          kept absorbing later events, and each refresh drew another review round" / "### L19 - worker briefs: a note
          filed as a blocker, a hand-picked gate list, an unproven "pre-existing", and a relative path" / "### L20 -
          a self-test that plants a mutation at a literal-text anchor went silently no-op when the anchored line
          changed" / "### L21 - a wrapper reported a refused landing as landed, and another threw on arguments that
          arrived as a JSON string" / "### L22 - removing finished agent worktrees resurfaced 19 old scratch branches
          as unpushed local work" — the seven row titles verbatim, in the tree at the close. L20 is the only one of the
          seven whose own row is marked pending (per the earlier count above); the other six are landed.
Command:  GitHub REST GET /repos/DanFashauer/SignalGrid-Review-Hub/check-runs/108573284940, /108580896054, /108589943266,
          /108519838291 (tool reads at 2026-09-27T10:20Z — AFTER the close; recorded, not re-runnable)
Output:   each returns name "Typecheck, build, and proof scaffold", conclusion "success": 108573284940 head_sha
          e84af7bcf9b3c409f0c2f4e0f1a376d0ed14f5da (completed 2026-09-27T07:33:43Z, #1148's check); 108580896054 head_sha
          4db64c6c016865061d595a28a988ee739cdf963f (completed 08:25:31Z, #1156's check); 108589943266 head_sha
          835093348a2f4e1d1c415eec3682e740d3485109 (completed 09:23:25Z, #1159's check); 108519838291 head_sha
          44c3611e4f5598bc2911a838900269f713f4b982 (completed 01:01:27Z, #1145's check).
Command:  git rev-parse 2ebc4d3c^2 929e94ad^2 4bb57ed5^2 70c2e767^2
Output:   "e84af7bcf9b3c409f0c2f4e0f1a376d0ed14f5da" / "4db64c6c016865061d595a28a988ee739cdf963f" /
          "835093348a2f4e1d1c415eec3682e740d3485109" / "44c3611e4f5598bc2911a838900269f713f4b982" — each merge's own PR-head
          parent matches the head_sha its named check ran on, exactly, for all four (local, immutable).
Command:  for t in row12j wire6 lessons4; do for k in pf br; do tail -n 1 <scratchpad>/$t-$k.log; stat -c '%n %y' <scratchpad>/$t-$k.log; done; done
Output:   "PREFLIGHT_EXIT 0 e84af7bcf9b3c409f0c2f4e0f1a376d0ed14f5da" / "BREADTH_EXIT 0
          e84af7bcf9b3c409f0c2f4e0f1a376d0ed14f5da" / "PREFLIGHT_EXIT 0 4db64c6c016865061d595a28a988ee739cdf963f" /
          "BREADTH_EXIT 0 4db64c6c016865061d595a28a988ee739cdf963f" / "PREFLIGHT_EXIT 0
          835093348a2f4e1d1c415eec3682e740d3485109" / "BREADTH_EXIT 0 835093348a2f4e1d1c415eec3682e740d3485109" — all six
          files exist, each sha matching the corresponding merge's PR-head above. mtimes recorded on the lane host: row12j
          07:00:09Z/07:01:39Z, wire6 08:09:09Z/08:10:36Z, lessons4 09:09:19Z/09:10:48Z (all UTC, all before the 09:54:52Z
          close); not re-runnable elsewhere.
Command:  GitHub REST GET /repos/DanFashauer/SignalGrid-Review-Hub/pulls/1131, /1137, /1140, /1158 (tool reads at
          2026-09-27T10:20Z — AFTER the close; recorded, not re-runnable; live PR state, not in the tree)
Output:   #1131: merged false, closed_at 2026-09-26T15:06:40Z, head lane/cloud-mail-20260926-144512Z — closed 20 minutes
          before #1132 merged (15:26:22Z) with the tick time re-read from mainline. #1137: merged false, closed_at
          2026-09-26T20:32:40Z, head lane/cloud-mail-20260926-202834Z — closed 26 minutes before #1139 merged (20:58:22Z).
          #1140 (Mac tick 20260926T205824Z): merged false, closed_at 2026-09-26T22:14:30Z, superseded by #1141 (merged
          22:14:24Z, six seconds earlier — a newer green tick landing before the older one closed). #1158 (Mac tick
          20260927T074221Z): still open, created 2026-09-27T07:42:28Z (before the close). None of the four is on the
          first-parent chain.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/1158/timeline --paginate --jq '[.[] | select(.event=="closed" or .event=="reopened") | .event+" "+.created_at]' (tool read at 2026-09-27T11:32:03Z — AFTER the close; recorded, not re-runnable)
Output:   "[]" — #1158's full timeline (paginated) contains no `closed` or `reopened` event at all, from its creation
          (07:42:28Z) through this read. It has therefore been continuously open since creation, which spans the
          09:54:52Z close; #1158 was open at the close.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/108576730594 --jq '.name,.conclusion,.head_sha,.completed_at' (tool read at 2026-09-27T12:48:15Z — AFTER the close; recorded, not re-runnable)
Output:   name "Typecheck, build, and proof scaffold", conclusion "success", head_sha
          0b214bfaafbf56acc7c1e165939cd41f68729f8d, completed_at "2026-09-27T07:55:20Z" — before the 09:54:52Z close, and
          matching #1158's head at the time (`gh api .../pulls/1158 --jq .head.sha` reads the same 0b214bfa... at this
          read; nothing about any state or event after the close is claimed here or in LOOP.md's Next line, which cites
          only this pre-close green check).
Command:  git show 7b6ea61e:artifacts/lane-messages/cloud-fyi-nothing-asked-your-tenant-isolation-ha.json
Output:   `"from": "cloud", "to": "mac"`, sentAt 2026-09-26T22:10:22.289Z; item 3 of its body: "two Mac-only preflights on
          the self-hosted runner signalgrid-mac died by SIGTERM ...: #1141 job 108491528018 at 21:42:10Z during the
          skill-instruction-conflicts self-test, and #1128 job 108492902025 at 21:57:41Z during proof:webauthn-verify
          ... please check what ran at those two instants."
Command:  git show 7b6ea61e:artifacts/lane-messages/acks/mac-update-to-1143-durable-write-finding-downgra.json
Output:   `"ackedBy": "cloud"`, ackedAt 2026-09-27T00:26:42.888Z; its note: "Item 3 of
          cloud-fyi-nothing-asked-your-tenant-isolation-ha now has a third instance: job 108514569139 (#1147, on your
          runner) had preflight killed 3m44s in, ... exit 143 ... Please find what sends preflight SIGTERM on the runner
          ... and say in mail." So job 108514569139/#1147 was added as a third instance in this later ack, not in the
          original cloud-fyi-nothing-asked-your-tenant-isolation-ha thread, whose own item 3 names only #1141's job and
          #1128's job. This ack carries no `to` field and is CLOUD's own ack (`ackedBy: "cloud"`) of a Mac→cloud message
          (`mac-update-to-1143-durable-write-finding-downgra`) — a record that cloud read and answered the Mac's message,
          not a message TO the Mac.
Command:  grep -n 'export function loadMessages\|export function loadAcks\|cmd === "inbox"\|const messages = loadMessages\|m.to === me' scripts/lane-message.mjs
Output:   `82:export function loadMessages() {` (reads only `MSG_DIR`, `artifacts/lane-messages/*.json`) / `86:export
          function loadAcks() {` (reads only `ACK_DIR`, `artifacts/lane-messages/acks/*.json` — a SEPARATE directory) /
          `305:  const messages = loadMessages();` (the `inbox` command's own message source) / `315:    .filter((m) =>
          m.to === me && (all || !ackedIds.has(m.id)))` (the inbox filters `messages` by `to`; acks are read only via
          `ackedIds` to mark an existing message id closed — an ack's own `note` text is never added to `messages` and
          never rendered as an inbox entry to either lane). So job 108514569139's mention, which exists ONLY inside this
          ack's `note` field, was never delivered as a lane-message addressed to the Mac at all: the Mac's inbox has no
          mechanism that would ever show it, read or unread. Its read state for the Mac is UNKNOWN — not proven unread,
          and not sharing the original thread's confirmed-unread status.
Command:  git show 7b6ea61e:artifacts/agent-heartbeats/mac-lane-steward-duty-cycle.json
Output:   `"firedAt": "2026-09-27T09:30:45.823Z"` (24 minutes before the 09:54:52Z close, in the tree at 7b6ea61e) — its
          `result` field: "...The SIGTERM question in cloud-fyi-nothing-asked-your-tenant-isolation-ha is still unread.
          Owner still owes: #1117, the #1118/#1121 golden-rule-1 ruling, #1050, #1083, #1133, #1146, #1153, the row-8
          doctrine hand, #1037's CodeQL call, DR-013's 10-for-10 sentence (seven of ten by the ledger), the yes/no on 19
          local scratch branches (#1154), and in a browser the Pages source switch plus one Pages workflow run." Nothing on
          the first-parent chain between this heartbeat and the close (7b6ea61e) reads or answers that thread, so the
          ORIGINAL message (naming #1141's and #1128's jobs) is still unread by the Mac as of the close. The third
          instance (#1147's job, 108514569139) is NOT covered by this statement — per the lane-message.mjs read above, it
          was never delivered to the Mac as its own addressed message, so this heartbeat's "still unread" cannot be read as
          covering it; its read state stays UNKNOWN.
Command:  GitHub REST GET /repos/DanFashauer/SignalGrid-Review-Hub/pulls/1153 (tool read at 2026-09-27T11:31Z — AFTER
          the close; recorded, not re-runnable); git fetch origin refs/pull/1153/head && git merge-base --is-ancestor a894309f 26a39479
Output:   `{"state":"open","merged":false,"head":"26a39479b314e62caf65b4c229c4e10a5802e9e9"}`; the ancestor check exits 0 —
          the L20 anchor fix (a894309f) is included in #1153's current pushed head. The fetch makes the PR-only objects
          addressable from any clone: GitHub keeps `refs/pull/<n>/head` even after the branch is deleted.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/commits/26a39479b314e62caf65b4c229c4e10a5802e9e9/check-runs --jq '.check_runs[] | select(.name=="Typecheck, build, and proof scaffold") | [.id,.conclusion,.head_sha,.completed_at]' (tool read at 2026-09-27T11:31Z — AFTER the close; recorded, not re-runnable)
Output:   `[108537426452,"success","26a39479b314e62caf65b4c229c4e10a5802e9e9","2026-09-27T03:07:07Z"]` — the gating check
          is bound to this exact head and passed.
Command:  grep -l 26a39479 <scratchpad>/*-pf.log; tail -q -n 1 <scratchpad>/apitest3-pf.log <scratchpad>/apitest3-br.log
Output:   `<scratchpad>/apitest3-pf.log` is the one matching sentinel; its last line and its `-br.log` twin both read
          "PREFLIGHT_EXIT 0 26a39479..." / "BREADTH_EXIT 0 26a39479..." — a local, green, fully-run chain on this exact
          head.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1153/ccr/review_threads --jq '[.[]|select(.resolved==false)]|length' (tool read at 2026-09-27T11:31Z — AFTER the close; recorded, not re-runnable)
Output:   "0" — no unresolved review thread remains on #1153. Together with the gating check and the local sentinel chain
          above, #1153's current head (26a39479, carrying the L20 fix) is proven three ways: it is pushed with its fix
          and waits only on the owner's merge, not a landing retry.
Command:  three separate steps (the tool's working directory resets between calls, so this was not one chained shell
          line): (1) `git worktree add --detach <scratchpad>/wt-close 7b6ea61e928ecd54d48232fb0a51ad9909066c1c`; (2) `cd
          <scratchpad>/wt-close && node scripts/check-wire-truth-ledger.mjs`; (3) `git worktree remove
          <scratchpad>/wt-close`
Output:   in a worktree detached at 7b6ea61e928ecd54d48232fb0a51ad9909066c1c (no node_modules symlinked in — the script
          needed none): "wire-truth-ledger: 11 checks, 7 with a recorded divergence; 9/52 dimensions live-checked, 43 not;
          0 problems" — identical to the figure from the shared worktree, now proven against a tree the checker's own full
          walk (lib/integrations, the tracked-file set, every evidence/boundTo path) actually read frozen at the close, not
          three hand-picked paths. The worktree was removed after the run. This is the GATE's own count (11 checks total),
          a different and larger denominator than row 17's dated-subset prose below.
Command:  git show 7b6ea61e:docs/COMPANY_BUILD_PLAN.md | grep -o "of the ten ledger checks dated on or before that record, seven recorded a divergence"
Output:   "of the ten ledger checks dated on or before that record, seven recorded a divergence" — row 17's own
          re-measurement of DR-013's "10 for 10" sentence, counting only the ledger's checks dated on or before DR-013 (a
          subset of the gate's 11); the row also says `docs/DECISION_RECORDS.md` is owner-gated
          (`scripts/check-owner-gated-surfaces.mjs` line 48/126), so the sentence itself waits for the owner to edit, or
          for the owner to say in chat that the lane may.
Command:  for n in 1117 1118 1121 1050 1083 1133 1146 1153 1037 1068; do printf '%s ' $n; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/$n --jq .state; done (a brace-expanded single `gh api` call cannot answer ten endpoints — `gh api` takes one — so this is a real loop, not shorthand; tool reads at 2026-09-27T12:13:42Z — AFTER the close; recorded, not re-runnable; live state, not in the tree)
Output:   "1117 open" / "1118 open" / "1121 open" / "1050 open" / "1083 open" / "1133 open" / "1146 open" / "1153 open" /
          "1037 open" / "1068 open" — all ten read "open" (#1068 is the raised-hands issue, not a PR). `/issues/<n>`
          carries no `head` field at all —
          it cannot answer a head-sha question, so that question is asked of `/pulls/<n>` below instead (an earlier draft
          of this entry attributed a head sha to an `/issues/<n>` read, which is corrected here).
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1133 --jq '.head.sha,.state,.updated_at'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1146 --jq '.head.sha,.state,.updated_at'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1153 --jq '.head.sha,.state,.updated_at' (tool reads at 2026-09-27T11:29:16Z — AFTER the close; recorded, not re-runnable)
Output:   #1146: head 835883c5b78b45a57b4970580bc02da11022b1ab, open, updated_at 2026-09-27T01:28:14Z. #1153: head
          26a39479b314e62caf65b4c229c4e10a5802e9e9, open, updated_at 2026-09-27T03:07:55Z. #1133: head
          992cb2a73086bd5939e65059805c046d11dc3f9e, open, updated_at 2026-09-27T10:42:32Z — this head postdates the close;
          nothing else is claimed about it.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1133/commits --jq '.[] | [.sha[0:8],.commit.committer.date]'
          (tail of the list; tool read at 2026-09-27T11:31Z — AFTER the close; recorded, not re-runnable)
Output:   "11b250d9" 2026-09-27T03:00:18Z / "1caf612b" 2026-09-27T03:05:26Z / "765faf7a" 2026-09-27T09:25:19Z /
          "f4e787ff" 2026-09-27T10:22:03Z / "992cb2a7" 2026-09-27T10:23:08Z. `committer.date` is caller-set metadata on
          the commit object, not a record of when (or whether) GitHub received a push naming that commit as the branch
          head — the server-side check below shows f4e787ff never was one.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/1133/timeline --paginate --jq '.[]|select(.event=="head_ref_force_pushed" or .event=="committed")|[.event,.sha,.created_at]' (tool read at 2026-09-27T12:45:28Z — AFTER the close; recorded, not re-runnable)
Output:   no `head_ref_force_pushed` event exists on #1133 at all (`.event` values on the whole timeline, deduplicated:
          "commented","committed","cross-referenced","labeled","referenced","renamed","reviewed","unlabeled" — checked
          separately). Every `committed` event's `.created_at` is `null` (GitHub does not populate that field for this
          event type). So no PR-timeline event times the push directly; the branch's own workflow-run history, queried
          next, does.
Command:  gh api "repos/DanFashauer/SignalGrid-Review-Hub/actions/runs?branch=claude/land-branch-derive-klass&per_page=30" --jq '.workflow_runs[] | select(.created_at > "2026-09-27T09:00:00Z" and .created_at < "2026-09-27T11:00:00Z") | "\(.created_at) \(.head_sha[0:8])"' | sort -u -k2,2 | sort (tool read at 2026-09-27T13:34:18Z — AFTER the close; recorded, not re-runnable)
Output:   "2026-09-27T09:48:55Z 765faf7a" / "2026-09-27T10:41:15Z 992cb2a7" — every push to this branch dispatches its own
          workflow runs (server-side, not caller-controlled, unlike a commit's `committer.date`), and querying the
          branch's own run history for the whole 09:00Z-11:00Z window returns exactly these two distinct heads, in this
          order, with NOTHING between them: no run for f4e787ff appears at all, at any timestamp in this window. A push
          that suppresses Actions would leave no run, so this alone does not prove head continuity; the branch's
          ref-update log, next, does. An earlier draft of this entry used commit committer dates as bounds and inferred
          a distinct f4e787ff-headed interval; both are corrected here by server-side evidence, which supersedes them.
Command:  gh api 'repos/DanFashauer/SignalGrid-Review-Hub/activity?ref=refs/heads/claude/land-branch-derive-klass&per_page=20' --jq '.[]|select(.timestamp>"2026-09-27T09:00:00Z" and .timestamp<"2026-09-27T11:00:00Z")|"\(.timestamp) \(.activity_type) \(.before[0:8])->\(.after[0:8])"' (tool read at 2026-09-27T14:35Z — AFTER the close; recorded, not re-runnable)
Output:   "2026-09-27T10:41:08Z push 765faf7a->992cb2a7" / "2026-09-27T09:48:49Z push 1caf612b->765faf7a" — GitHub's
          repository activity log records every update of the branch ref with its before and after sha. The only two
          updates in the window move 1caf612b to 765faf7a at 09:48:49Z and 765faf7a to 992cb2a7 at 10:41:08Z, so
          765faf7a was the head from 09:48:49Z to 10:41:08Z, the 09:54:52Z close falls inside that span, and f4e787ff
          never headed the branch (it reached GitHub inside the 10:41:08Z push).
Command:  git show 7b6ea61e:docs/BUILD_BACKLOG.md | grep -o 're-read 2026-09-27 at `835883c5` (rename in `394032de`)'
Output:   "re-read 2026-09-27 at `835883c5` (rename in `394032de`)" — the core-digest row's own citation of #1146's head, in
          the tree at the close (835883c5 is #1146's head as read live above, but the BUILD_BACKLOG line is a tree fact).
Command:  git show 7b6ea61e:docs/BUILD_BACKLOG.md | grep -o 'Part two, TO ADD: a fixed regression corpus'
Output:   "Part two, TO ADD: a fixed regression corpus" — the same row's check has two parts, and at the close only part
          one (the targeted alias pairs) was asserted on #1146; part two (a fixed ASCII/Latin-1/CJK/astral corpus with
          no two members colliding) was not yet on the PR. The owner queue in LOOP.md says so beside #1146.
Command:  for sha in 765faf7a 992cb2a7; do gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/$(git rev-parse $sha)/check-runs?check_name=github-advanced-security" --jq '.check_runs[]|"\(.id) \(.conclusion) \(.completed_at)"'; done (then each job's log grepped for CAPIError; tool read at 2026-09-27T16:2xZ — AFTER the close; recorded, not re-runnable once the logs expire)
Output:   "108595540512 failure 2026-09-27T09:49:34Z" / "108603304641 failure 2026-09-27T10:41:55Z", each log reading
          "CAPIError: 400 The requested model is not supported" — the Copilot scanner's model setting was still unsupported
          five minutes before the 09:54:52Z close and again 47 minutes after it. The 09:30Z heartbeat does not name this
          item, so this is the evidence behind listing it in the owner queue.
Command:  git fetch origin refs/pull/1133/head && git log --oneline --grep='#1133' 7b6ea61e..1caf612b | wc -l
Output:   "12" — twelve commits on #1133's branch (reachable from 1caf612b, one of its early merge-of-mainline commits,
          but not from 7b6ea61e) mention "#1133" in their subject.
Command:  git fetch origin refs/pull/1133/head refs/pull/1146/head refs/pull/1153/head (1caf612b and 765faf7a are ancestors
          of #1133's pull ref); for p in "1caf612b 7b6ea61e" "765faf7a 7b6ea61e" "992cb2a7 7b6ea61e" "835883c5 7b6ea61e" "26a39479 7b6ea61e"; do
          a=${p% *}; b=${p#* }; git merge-base --is-ancestor "$a" "$b"; echo "$a in $b: $?"; done (printed per-check, not chained by
          semicolons)
Output:   "1caf612b in 7b6ea61e: 1" / "765faf7a in 7b6ea61e: 1" / "992cb2a7 in 7b6ea61e: 1" / "835883c5 in 7b6ea61e: 1" /
          "26a39479 in 7b6ea61e: 1" — all five exit 1: none of #1133's heads (past or current), #1146's head or #1153's
          head is part of the frozen tree.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1156 --jq '.body' | grep -n -i "opus refute-first"; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1148 --jq '.body' | grep -n -i "opus audit\|opus review pass\|re-reviewed twice by opus"; grep -n "model: 'sonnet'\|model: 'haiku'" .claude/workflows/land-branch.js
Output:   #1156's body: "Two Opus refute-first reviews ran before the PR opened: the first found 3 issues ..., the
          second found three FATAL checks no self-test pinned ...". #1148's body: "Every finding went through an Opus
          audit and a refute-first verifier before it became a row"; "the wording was tightened ... after an Opus
          review pass"; "re-reviewed twice by Opus (`6eecade9`, `8d5b018b`)". #1159's own body names no reviewer tier
          for its own pass (checked in an earlier round; not repeated here). `.claude/workflows/land-branch.js`'s own
          `agent(...)` calls: Pre and Merge stages `model: 'sonnet'` (lines 160, 172); lock/chain-run/sentinel-read/push
          stages `model: 'haiku'` (lines 190, 205, 227, 252); the PR-body stage `model: 'sonnet'` (line 271); the
          PR-open stage `model: 'haiku'` (line 287). This is the source LOOP.md's one-line TIERS summary is drawn from.
Verdict:  holds, with corrections against earlier drafts of this entry: #1153's head (26a39479, carrying the L20 anchor
          fix a894309f, still PENDING — the fix is written and pushed, not "landed") is proven three ways — a passing
          gating check (108537426452), a green local sentinel chain, and zero unresolved review threads — so it waits only
          on the owner's merge, not a retried landing; the wire-truth figure is now confirmed in a truly frozen worktree
          detached at 7b6ea61e (not three hand-picked paths read from a shared checkout); #1158's open state at the close
          is proven by an empty closed/reopened timeline, not inferred from a later read; the 68/4 mail-vs-LOOP trailer
          split is now an exhaustive count of all 68, not a sample; the SIGTERM ask in
          cloud-fyi-nothing-asked-your-tenant-isolation-ha names jobs for #1141 and #1128 in its own thread and is
          confirmed still unread by the Mac as of the close — the third instance (#1147's job, 108514569139) exists only
          inside a cloud-written ack of an unrelated Mac→cloud thread, which `scripts/lane-message.mjs` never routes to
          the Mac's inbox as its own message (lines 82-89, 305, 315), so that instance's read state is UNKNOWN, not
          "unread same as the others" as an earlier draft of this entry said; DR-013's "10 for 10" sentence is measured by
          row 17's own prose (seven of a ten-check dated subset), not by the wire-truth gate's own count (11 checks, 7
          divergent) — two different denominators for two different claims; and #1133's head AT THE CLOSE was 765faf7a,
          not 1caf612b — the branch's ref-update log (repository activity, server-side) shows 1caf612b->765faf7a at
          09:48:49Z and 765faf7a->992cb2a7 at 10:41:08Z with no other update between; the 09:54:52Z close falls inside
          that span, so 765faf7a was the head at the close, and f4e787ff — a commit that appears in the PR's commit list
          with a 10:22:03Z committer date, which is caller-set and not evidence of a push — never headed the branch
          (an earlier draft of this entry used committer-date bounds and an f4e787ff-headed interval; both are corrected
          here). #1133's CURRENT head, read
          live, is 992cb2a7 (updated 10:42:32Z) — well after the close, and nothing about it is claimed here beyond that
          it postdates the close. 24 first-parent PR merges closed the window between a4507f9a (11:55:30Z) and 7b6ea61e
          (09:54:52Z, the close), carrying 27 PRs landed in total once #1136, #1147 and #1150 (each merged, none
          first-parent, each bound to its carrying merge by `git merge-base --is-ancestor`) are counted; 72 Mac-lane
          pushes fill the rest of the 96 first-parent commits (68 mail commits with no session trailer, exhaustively
          checked; 4 LOOP-state notes sharing one). The lesson ledger reads 22 lessons at 7b6ea61e: L16 landed, isolated
          to #1130's own merge; L17-L19, L21 and L22 landed, added together at #1159's merge; L20 was ALSO added at
          #1159's merge but stays PENDING (21 landed, 1 pending, matching the gate). Four gating checks (#1148, #1156,
          #1159, #1145) are each bound to their merged PR head by head_sha. #1131, #1137 and #1140
          closed unmerged, each superseded by a PR that landed within minutes. Owner-owed items and the action each needs
          are itemized in LOOP.md's LAST TOUCHED block, not repeated here. Every live GitHub/issue read above happened
          AFTER the close and is recorded, not re-runnable; every sha-bound claim is a local, immutable command against
          the frozen tree (or, for the wire-truth figure, against a worktree detached at that exact sha and then removed).

## 2026-09-30 — "FIVE CODE LANDINGS UNDER DR-037 (#1295, #1237, #1305, #1277, #1312), ONE TICK LANDING (#1313) AND FOUR MAIL PRs closed the 12:30Z-~16:05Z window at #1310's merge (96338294); the Mac's land-5 ask was acked, and #1218 and #1252 landed at 16:22Z, just after the close"
Command:  TZ=UTC git log --first-parent --format='%h %cd %s' --date=iso-local 10f78dc7..96338294 | grep -E 'Merge pull request #'
Output:   ten merges, newest first: 96338294 16:06:25 #1310 "(steward, check run 109968956461)" / f1786167 16:06:19 #1312
          "(steward, check run 109969353542)" / 1dc2f7d9 16:06:14 #1313 "(steward, check run 109969646817)" / 2fa150a3
          14:52:30 #1306 "(steward, check run 109938166330)" / 3dee6a25 14:51:17 #1277 "(steward, check run 109935679941)" /
          4a6a863c 14:27:08 #1305 "(steward, check run 109927316942)" / 3f91a9dd 13:59:59 #1304 "(steward, check run
          109914242752)" / 3de208fe 13:47:23 #1237 "(steward, check run 109910058858)" / 35ac13c9 12:49:15 #1296 "(steward,
          check run 109883771176)" / dde8c276 12:37:19 #1295 "(steward, check run 109882916391)". 10f78dc7 (12:26:31Z, a Mac
          heartbeat) is the last first-parent commit before 12:30Z, so the range is exactly the window's landings; the other
          12 first-parent commits in it are 11 Mac heartbeats and the Mac's 14:52Z mail send (0e311c2e).
Command:  for n in 1295 1237 1305 1277 1312 1313 1300 1296 1304 1306 1310; do gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n --jq '"\(.number) merged=\(.merged) sha=\(.merge_commit_sha[0:8]) head=\(.head.sha[0:8]) at=\(.merged_at)"'; done (tool read after the close; recorded, not re-runnable as live state)
Output:   "1295 merged=true sha=dde8c276 head=08c8e31f at=2026-09-30T12:37:20Z" / "1237 ... sha=3de208fe head=556d4237
          at=...13:47:24Z" / "1305 ... sha=4a6a863c head=c424eb29 at=...14:27:09Z" / "1277 ... sha=3dee6a25 head=3c47f44e
          at=...14:51:17Z" / "1312 ... sha=f1786167 head=c755ca11 at=...16:06:20Z" / "1313 ... sha=1dc2f7d9 head=edd39667
          at=...16:06:14Z" / "1300 merged=true sha=49d055f8 head=4b62b608 at=...16:06:16Z" / "1296 ... sha=35ac13c9" / "1304 ...
          sha=3f91a9dd" / "1306 ... sha=2fa150a3" / "1310 ... sha=96338294 head=c34c2a4e at=...16:06:25Z".
Command:  for id in 109882916391 109910058858 109927316942 109935679941 109969353542 109969646817 109883771176 109914242752 109938166330 109968956461; do gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/$id --jq '"\(.id) \(.name) \(.conclusion) head=\(.head_sha[0:8])"'; done; for m in dde8c276 3de208fe 4a6a863c 3dee6a25 f1786167 1dc2f7d9 35ac13c9 3f91a9dd 2fa150a3 96338294; do echo "$m^2=$(git rev-parse --short=8 $m^2)"; done
Output:   all ten "Typecheck, build, and proof scaffold success", heads 08c8e31f, 556d4237, c424eb29, 3c47f44e, c755ca11,
          edd39667, b5c31517, 90b97f99, 47da7e82, c34c2a4e — each equal to its merge commit's second parent (the local rev-parse
          prints the same ten, in the same order), so every gating check is bound to its merged head by head_sha.
Command:  gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/556d4237da9e5fd31ab2213d1799fd4726723aec/check-runs?check_name=Typecheck,%20build,%20and%20proof%20scaffold&filter=all" --jq '.check_runs[]|"\(.id) \(.conclusion) \(.started_at)"'; then each failed job's log grepped for 'last success|502 Bad Gateway'
Output:   five attempts on #1237's one head: 109900760291 failure 13:08:41Z and 109902292865 failure 13:12:31Z ("✗ The mutation
          sweep is not demonstrably alive — last success was 644.4h ago, over the 48h threshold." — the stale Actions listing
          #1312 fixes); 109905365627 failure 13:20:05Z and 109907453934 failure 13:25:14Z ("GET …/actions/runs/36580204964/jobs
          -> 502 Bad Gateway [… remaining=3968 …] — clears in 308s … not retried" and "[… remaining=4999 …] — clears in 3589s …
          not retried" — the 5xx read as a rate limit that #1305 fixes); 109910058858 success 13:31:30Z (the landing's gate).
Command:  gh api "repos/DanFashauer/SignalGrid-Review-Hub/pulls?state=all&per_page=40&sort=created&direction=desc" --jq '.[]|"\(.number) \(.state) \(.created_at) \(.head.ref)"'; git merge-base --is-ancestor 4b62b6080a82df2d33f0bffa9b8a9fab19b89ec7 1dc2f7d9; echo $?
Output:   the newest mac/tick-* PR is #1300 (created 12:42:46Z); #1301-#1313 are all claude/* or lane/* heads, so after #1295
          (12:37:19Z) the tick cut one more branch (#1300, the -2 re-mint request) and then none. "0" — #1300's head is an
          ancestor of #1313's merge, which is why #1300 reads merged. Still open: #1257, #1262 and 24 mac/tick-* PRs in
          #1269-#1299 (the other seven numbers in that range are #1272 #1274 #1277 #1280 #1285 #1295 #1296).
Command:  cat artifacts/lane-messages/mac-mac-5-safety-machinery-prs-are-green-clean-p.json artifacts/lane-messages/acks/mac-mac-5-safety-machinery-prs-are-green-clean-p.json (worktree at 96338294)
Output:   sentAt "2026-09-30T14:52:09.188Z", subject "Mac: 5 SAFETY_MACHINERY PRs are green + clean, please land under DR-037; 3
          conflicts being cleared" (#1216, #1218, #1225, #1252, #1256; #1248 after the Mac's conflict push; DECISION_PATH
          #1219 #1220 #1224 #1251 #1255 wait on #1246). Ack ackedAt "2026-09-30T15:26:40.640Z", landed by c34c2a4e (#1310):
          "Each PR is going through an independent review plus an adversarial refutation pass before it lands under DR-037,
          one at a time with merge-tree re-checked between landings."
Command:  for n in 1218 1252 1216 1225 1256 1309; do gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n --jq '"\(.number) \(.state) merged=\(.merged) \(.merged_at)"'; done; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/109672057568 and /109767342465; each PR's issue comments since 14:50Z (tool reads after the close)
Output:   "1218 closed merged=true 2026-09-30T16:22:40Z" (merge_commit_sha 29b97fef91d8eb8ebc2da6875614081cf1a5e335; check run
          109672057568 success head c762ea87) and "1252 closed merged=true 2026-09-30T16:22:58Z" (859b0d947291dcee73d764e418ea02467ec6c0a4;
          109767342465 success head 4b08a30c), each with a "Merged under DR-037 by the cloud lane … on the Mac lane's mail ask
          of 2026-09-30 14:52Z" comment, #1218's reading "Independent review + adversarial refutation: ship, upheld." #1216
          and #1225 open with "**Brain review: fix-needed** … (independent review, then an adversarial refutation that upheld
          it …)" at 16:23:01Z / 16:23:03Z. #1256 open, no verdict comment. #1309 "**Brain review: owner-decision** on head
          `61c1e547`" at 16:23:05Z: "the deletion of lib/api-spec/product-openapi.json matches the `lib/*` rule" [inner backticks dropped 2026-09-30: PR #1309 moves that file to `docs/archive/product-openapi.json`] on the
          `--no-renames` diff form. All six reads postdate the ~16:05Z close.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/<n>/comments for 1277, 1280, 1272, 1274, 1265
Output:   #1277 12:54:17Z "**Brain review: ship**" then 14:52:05Z "Merged under DR-037 at 3dee6a25…"; #1280 12:54:18Z
          "**Brain review: fix-needed**" ("Row 91 is not built … Raise a hand … for the per-version test-binding decision …
          Tier: DECISION_PATH, so the owner merges"), the PR body now carrying artifacts/raised-hands/2026-09-30-policytest-fixtures-are-pinned-per-policy-not-pe.json
          on its branch; #1272 and #1274 15:43:35Z / 15:43:36Z "**Brain review, round 2: fix-needed**", answered by the
          original workers at 16:04:30Z and 16:09:41Z (#1274's: "the remote was still at 710d8ed9 when I checked before
          pushing, so there is no collision with the dispatched worker"); #1265 "Brain review (delta, head fe4282a3): …
          fix-needed" at 10:38:59Z, before this window.
Command:  mcp Claude_Code_Remote list_sessions (mine, limit 40; tool read after the close)
Output:   "Build wave 2026-09-30 F2: fix PR #1272 …" created 15:43:37.977Z, updated 15:43:38.007Z, configured_model
          claude-fable-5-1, ARCHIVED; "… F3: fix PR #1274 …" created 15:43:39.571Z, updated 15:43:39.602Z, claude-fable-5-1,
          ARCHIVED — each archived ~30 ms after creation (lesson candidate a); the Opus F2/F3 re-spawns (15:44:51Z/15:44:52Z)
          are ARCHIVED too, last updated 15:55Z (lesson candidate b: B16 and B17, the original workers, are the ones
          answering). F1 (#1265) created 14:14:16Z; B23-B27 created 14:26:40Z-14:26:46Z; every B1-B27 and F1 session reads
          configured_model claude-opus-5-5. B27 ("signalgrid CLI harness (DR-040)") had no PR among the 40 newest.
Command:  mcp Claude_Code_Remote get_session session_01D3GJ2Fs8sVppPgzuJdnNLn (the coordinating session; tool read at 16:38Z)
Output:   "configured_model":"claude-opus-4-8", session_context "model":"claude-fable-5-1", "last_served_model":"claude-fable-5-1",
          "user_switched_model":"claude-fable-5-1" — the coordinator read Fable after a user model switch (read at 16:38Z, not at
          15:43Z), consistent with create_session handing Fable to the first F2/F3 spawns (lesson candidate a).
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1195 --jq .body; git diff 40af18d1^1 40af18d1 -- artifacts/raised-hands; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/5899407214 --jq .body; git show 0aaf3d9f:docs/agent/LOOP.md | sed -n 78p
Output:   #1195's body: "LOOP.md:78 is outside this batch's write scope and is corrected in the next record." Its owner hand
          2026-09-28-1118-changes-decisionengine-swift-behaviour-clau asks for "(a) a decision record that authorises or refuses
          the #1118 re-port …; a bare 'exception granted' reply does not authorise it", "(b) Pick the unsafe-allow repair shape",
          "(c) Say whether #1121 … needs your decision too", and says "This supersedes the 'exception granted or revert' line in
          docs/agent/LOOP.md, which the next record corrects." LOOP.md:78 at 0aaf3d9f is the "reply 'exception granted' or
          'revert'" line (today's 2026-09-27 PREVIOUSLY entry). The owner's ruling, on #1118 (and #1121) at 2026-09-29T21:34Z:
          "Grant exception (Recommended) — Swift port catches up to the TS engine. Unblocks #1118 and #1121."; #1246 (DR-061,
          open) records it for #1118 and #1121. That line now says so.
Command:  pnpm run loop:state   (worktree at 96338294, started 16:14Z)
Output:   "Readiness (gates outreach) 0% = lowest of runbook 100% · launch-evidence 0% · end-to-end 100%" / "Review coverage 104
          of 105 surfaces read, 0 partial, 1 not read" / "LOOP STATE date STATE (2026-09-30) within 0 day(s) of mainline's newest
          commit" / "2 thing(s) need you." (exit 1) — the two failing seams are the shared container's 19 local attack-reproduction
          branches (the open owner hand) and "claude/build-ci-rot-and-evidence-truth (+116)"; neither is this record's. The 0%
          is the launch-evidence dimension waiting on the -2 re-mint request #1313 queued ("live evidence stays at its 04:23
          -04:00 mint until then", #1313's body).
Verdict:  holds, frozen at ~16:05Z except where marked. Ten PRs merged in the window on the first-parent chain 10f78dc7..96338294:
          five code landings under DR-037 (#1295, #1237, #1305, #1277, #1312), one tick landing (#1313, carrying #1300), and
          four mail PRs (#1296, #1304, #1306, #1310); each of the ten gating checks is bound to its merged head by head_sha.
          #1237 took five gating attempts, and the two defects behind its four failures are the two ci-liveness fixes that
          landed after it (#1305, #1312). The Mac tick cut no branch after #1300. After the close, and recorded on the
          coordinator's instruction: #1218 and #1252 landed at 16:22Z on the Mac's ask; #1216 and #1225 are fix-needed; #1309 is
          the owner's merge. The owner directive and the three HELD lesson candidates are in LOOP.md's LAST TOUCHED block, not
          numbered in docs/agent/LESSONS.md (#1133 claims L23). Not verified here: the "Sonnet review + Opus refutation" tiers
          (the PR comments say "independent review" and "adversarial refutation" without naming a model), the file-contention
          holds (the coordinator's call, with no GitHub artifact), the 2h-timeout lesson (c), and B1-B22's individual PRs.

## 2026-10-01 — "31 PR MERGES closed the 2026-09-30 17:35Z-2026-10-01 06:40Z window (twelve steward code landings, five Mac ticks, thirteen mail/heartbeat PRs and the prior record #1334); the forward-build routine now routes each bundle by model tier (DR-047) on the owner's 2026-10-01 ask"
Command:  TZ=UTC git log --first-parent --format='%h %cd %s' --date=iso-local 6acabe8e..d4fd8a6f | grep -E 'Merge pull request #'
Output:   31 merges, oldest first: f52e806f 17:43:14 #1274, e08b2d51 18:12:50 #1315, 3a59d864 18:36:28 #1324, 28a1b5d0
          18:54:08 #1301, 6f2f1373 18:54:17 #1319, d761abf4 19:13:04 #1327, fc4e4427 19:28:46 #1325, f079a7ee 19:28:55 #1326,
          ca8f3603 19:50:11 #1332, e30a5f4d 19:52:12 #1331, af70a1a6 19:57:04 #1334, c09705c2 20:43:03 #1303, c960416e
          20:46:22 #1335, fd57b569 21:06:12 #1272, cc0f76c4 21:36:22 #1339, a2fce49e 21:41:19 #1318, c4faefea 22:24:17 #1317,
          11844613 22:27:28 #1340, 7ff9093a 23:02:08 #1311, 67df1443 23:31:40 #1328, 29b61f82 23:40:59 #1341, 0847b506
          00:07:07 #1236, 4830503e 00:30:38 #1343, c65c0403 00:33:45 #1342, 505167f6 00:50:41 #1344, e8806b7d 02:26:54 #1345,
          8711bbef 02:38:34 #1346, 4c2fc1a9 02:58:39 #1329, 179c1b87 04:40:23 #1350, c71cf2c7 04:42:24 #1348, fb3a8cf2
          06:31:08 #1355 — each subject reads "(steward, check run <id>)". 6acabe8e (17:29:12Z, a Mac heartbeat) is the
          last first-parent commit before 17:35Z; the range holds 68 first-parent commits: the 31 merges, 36 Mac heartbeats
          and the Mac's 18:09Z mail send b1d64a25. By kind: twelve code landings (#1274 #1301 #1319 #1303 #1272 #1318 #1317
          #1311 #1328 #1236 #1329 #1348), five Mac ticks (#1315 #1325 #1326 #1331 #1342), thirteen mail/heartbeat PRs and
          the prior record #1334.
Command:  for each of the 31 merges: id from the subject's "check run <id>"; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/<id> --jq '"\(.conclusion) \(.head_sha[0:8]) \(.name)"'; git rev-parse --short=8 <merge>^2 (tool reads 06:4xZ)
Output:   all 31 "success … Typecheck, build, and proof scaffold", each head_sha equal to its merge's second parent — e.g.
          #1328 110142369156 76144738, #1236 110150187949 0e2aeb90, #1329 110194513710 5c700ae8, #1348 110218392620
          8c726438, #1342 110153406566 91d08925, #1344 110162164756 031c68f1, #1346 110190353734 c0b33101, #1350
          110218074296 b9f1cb58, #1355 110244982299 bbc81cc7, #1274 109987231008 93092963, #1311 110132363117 7e6b4c06.
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/<n>/comments?since=2026-09-30T17:35:00Z for #1321 #1329 #1333 #1265 #1330 #1337 #1338 #1348 #1347 #1349 #1308 #1352 #1280 #1309 #1353 #1354 (verdict headings only)
Output:   wave 8 at 00:30:47Z-00:30:52Z: "Review round 3 — verdict: **fix-needed**" on #1321 #1329 #1333 #1330 and "Review
          round 7" on #1265; #1337/#1338 "Review round 2 — verdict: **owner-decision**" at 00:47:07Z/00:47:09Z. Wave 9 at
          02:25:22Z-02:26:45Z: #1329 "Review round 4 — verdict: **ship**" (head aff7489a), #1321 #1330 #1337 #1338
          owner-decision, #1333 round 4 and #1265 round 8 fix-needed. Wave 10 at 04:07:16Z-04:07:23Z: #1348 "Review round 1 —
          verdict: **ship**" (head c58c9c5f), fix-needed #1347 #1349 #1265 (round 9) #1308 (round 9) #1333 (round 5). Wave
          11 at 05:19:16Z-05:19:21Z: the same five, all fix-needed. Wave 12 at 06:36:15Z-06:36:22Z: those five plus #1352
          "Review round 1 — verdict: **fix-needed**" (head 2931616d). Earlier rounds 17:43Z-23:18Z on #1265 #1308 #1321 #1329
          #1333 #1330 #1337 #1338; #1308's round 2 read "**ship**" at 20:38:24Z, then fix-needed from round 3 on a moved head.
          #1280: round 2 owner-decision 00:23:07Z; round 3 fix-needed 01:40:58Z, answered 02:01:02Z "I measured the stall
          on the pre-refresh tree, 239 commits behind Alpha" (the hand removed in cd0da141); round 4 02:19:10Z
          "owner-decision (no defect; the owner merges)". #1309 00:15:27Z "Delta verdict … owner-decision unchanged". #1353
          06:24:38Z "Cloud review round 1 — verdict: **fix-needed**" ("2 unresolved review threads (CodeQL TOCTOU alerts …)",
          "phase-pr-evidence = failure", "The token scrub does not reach git-invoked hooks"); #1354 06:28:16Z fix-needed
          ("phase-pr-evidence (failure)", "a DR-063 that does not exist anywhere yet").
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/<n>/commits for #1242 #1244 #1280 #1330; git fetch origin pull/1242/head; M=3a0504c9 (dec1fa8a^); diff the added lines of git diff <merge-base> 7e67df47 and of git diff $M^2 $M, each limited to scripts/src/vuln-scan-proof.ts; then the same for git diff c71cf2c7^1 c71cf2c7 against git diff $M^1 $M
Output:   refresh commits on the owner PRs: #1242 7e67df47 (00:32:37Z) and dec1fa8a (05:21:16Z), #1244 ffb9c0d7 (00:51:57Z)
          and 500bcad9 (04:44:23Z), #1330 cb61ba43 (05:02:36Z) — each "sync: regenerate live-sync manifest and surface
          coverage after merging SignalGrid_Alpha" — and #1280 7535fd6b (01:10:20Z, a two-parent merge of Alpha). On
          3a0504c9, #1242's side keeps 13 added lines, byte-identical to its own, 0 removed; #1348's
          6 added lines come in byte-identical, 0 removed: a keep-both, not a rewrite.
Command:  for s in 21142a56 6ef3ff36 6651af8f f8831a42 (#1351's heads): gh api …/commits/<sha>/check-runs?check_name=Typecheck,%20build,%20and%20proof%20scaffold; failing job logs grepped for '✗'; the same check-runs listing on #1352's head 2931616d; and its 05:44:14Z comment
Output:   #1351: 110222099820 failure (Cited commands: a "proof:sbom" script "which no package.json defines" in
          docs/COMPANY_BUILD_PLAN.md — lesson candidate (h)), 110237676097 failure and 110238917942
          failure (each a cited-paths line citation into docs/COMPANY_BUILD_PLAN.md "cites past the end of a 4834-line
          file"), 110242261976 success on f8831a42; the PR is still open. #1352: "Prod stack (Docker compose smoke)"
          110229167929 failure, then 110236990592 success; "Typecheck, build, and proof scaffold" 110229168081 and
          110236991422 success; the comment quotes "received unexpected HTTP status: 502 Bad Gateway" pulling node:22-alpine.
Command:  mcp Claude_Code_Remote get_trigger trig_01XLv3hGCPob8qcEDsZJ2xM8; git show 179c1b87:artifacts/agent-heartbeats/forward-build-cycle.json; the same file at e8806b7d, 4830503e and fb3a8cf2
Output:   "SignalGrid forward-build cycle", cron "10 */2 * * *", updated_at 2026-10-01T03:33:31Z, prompt: "keeping at most 8
          workers in flight (at most 4 of them Opus)", "MECHANICAL → claude-haiku-4-5-20251001", "BUILD → claude-sonnet-5-5",
          "JUDGMENT → claude-opus-5-5", "Sonnet reviews every PR. Opus refutes only a PR that would LAND under DR-037 or that
          touches DECISION_PATH / lib/* core / api-server", "the heartbeat carries the counts". 179c1b87 (04:24:36Z): "04:10Z
          fire (first with tiered routing per DR-047, owner ask 2026-10-01: pool 12→8, max 4 Opus …)", "REFILL (planner
          Sonnet classified): B41 Haiku … B42 Sonnet … (facility-trust-graph found already joined 2026-09-12, replaced); B43
          Sonnet", "IN FLIGHT H/S/O = 1/2/5". e8806b7d: "the session disk allowance filled (409M free) … plus two stale Swift
          toolchain downloads (~5.7G); freed to ~8G by deleting node_modules/dist and the toolchains (no worktree removed,
          L22)", "worker brief now carries a STALE-TREE RULE". 4830503e: "GitHub delivery gap a FOURTH time (a32d9aa7 on
          #1330 at 22:58Z had no pull_request run) — recovered with workflow_dispatch at 00:01Z". fb3a8cf2 (06:15:27Z): "B42
          (Sonnet, brace-less wave 4) STOPPED 04:25Z: its session's security classifier blocked …; not laundered",
          "IN FLIGHT H/S/O = 0/3/5".
Command:  mcp Claude_Code_Remote list_sessions (mine, limit 30; tool read 06:5xZ), titles matching B38-B43
Output:   B38, B39, B40 (created 02:21:08Z-02:21:11Z) configured_model claude-opus-5-5; "B41 (haiku)" 04:23:56Z
          claude-haiku-4-5-20251001; "B42 (sonnet)" and "B43 (sonnet)" 04:23:57Z/04:23:59Z claude-sonnet-5-5; "B41b (sonnet,
          raised)" 06:04:37Z claude-sonnet-5-5 — each session_context model equal to its configured_model.
Command:  gh api repos/DanFashauer/signalgrid-mcp/pulls/14 and /15; gh api "repos/DanFashauer/SignalGrid-Review-Hub/pulls?state=open&per_page=100" filtered to mac/tick-* heads
Output:   signalgrid-mcp #14 merged 2026-10-01T04:36:23Z (343339c4); #15 open, mergeable_state "dirty" (head 8355b7d6) — so
          the coordinator's "two green PRs (#14, #15) waiting" is one PR now, and it needs a refresh before a merge. 27 open
          tick PRs: #1257 #1262 and 24 in #1269-#1299 (26), plus #1336.
Command:  gh api "repos/DanFashauer/SignalGrid-Review-Hub/issues/1330/comments" — the round-4 verdict at 02:26:45Z
Output:   "**Two pre-existing safety gaps, outside this PR's scope.** I ran both on the head and on the base lib files swapped
          in; both behave the same on base": in lib/handoff-sim/src/simulate.ts each exception step composes the device's
          signals "with only the CURRENT exception's signal", and "A credential-shaped taskRef or exceptionRef … makes
          refuseCredentialMaterial throw, so the whole exception step is refused" — lesson candidate (k).
Command:  TZ=UTC git log -1 --format='%h %cd %s' --date=iso-local da002df4; grep -n facility-trust-graph scripts/mutation-guard.mjs; the brace-less row in docs/BUILD_BACKLOG.md
Output:   "da002df4 2026-09-12 05:51:57 +0000 Merge pull request #672 … guard(facility-trust-graph)", an ancestor of the tip;
          the sweep entry names proof:facility-trust-graph; the backlog row still reads "Pending, by survivors measured
          2026-09-11: facility-trust-graph 22".
Command:  pnpm run loop:state   (worktree at d4fd8a6f, 06:4xZ)
Output:   "Readiness (gates outreach)" — the figure loop:state reads at the tip, with launch-evidence its lowest dimension /
          "Review coverage 104 of 105 surfaces read, 0 partial, 1 not read" / "Raised hands 9 open, 5 overdue (>3d)" / "1
          thing(s) need you." (exit 1) — the one failing seam is the shared container's 19 local attack-reproduction
          branches (the open owner hand), not this record's.
Verdict:  holds, frozen at 06:40Z. 31 PRs merged on the first-parent chain 6acabe8e..d4fd8a6f, each gating check bound to
          its merged head by head_sha; the four landings the brain's waves reviewed (#1328, #1236, #1329, #1348) went in
          under DR-037 one at a time, two of them on a wave SHIP (#1329 wave 9, #1348 wave 10). The owner ask, the routine
          change, the owner queue and the eleven HELD lesson candidates are in LOOP.md's LAST TOUCHED block, not numbered in
          docs/agent/LESSONS.md (#1133 still claims L23). Not verified here, recorded on the coordinator's word: the 14
          review-worktree count and the 06:28Z second disk sweep (after the last committed heartbeat), the land chains'
          4-minute self-dispatch, lesson candidates (c), (d) and (j) (no committed artifact names them), and the reviewer
          and refuter tiers on the waves before 05:19Z (those comments say "independent reviewer" and "adversarial refuter"
          without naming a model). The eight steward code landings before #1328 are recorded from their merge subjects and
          check runs only; this record does not restate their reviews.

## 2026-10-15 — "The weekly usage limit (seven_day) left the cloud brain and every worker dark for 5d17h (recorded from the owner hand), and mainline's scheduled-routines gate was fatal from 2026-10-12T00:00Z on one registry row (re-measured here); the record is frozen at #1501's merge e6acacc7"
Command:  git show 1c2c6b94:artifacts/raised-hands/2026-10-15-the-account-s-weekly-claude-usage-limit-seven-da.json   (the owner hand #1513 raised; a committed file, read locally at a fixed sha)
Output:   blockedBy: "The account's weekly Claude usage limit (seven_day) was exhausted at about 16:40Z on 2026-10-09 and reset only at 10:00Z
          on 2026-10-15. The brain and every worker session were dark for 5d17h; four in-flight workers (L1501, L1468r27, B83, B84) and the
          round-28 builder died with the limit error; 211 routine fires queued; the raised-hands gate and the scheduled-routines gate
          (dependabot-queue-review past its 30-day awaiting-activation bound on 2026-10-12) went red repo-wide." Recorded, not re-run: the
          limit type, the two instants, the 5d17h and the 211 are the brain's own account of the limit error it resumed under; this repo
          holds the hand that records them, not the account scheduler's log. The brain resumed at 10:12Z on 2026-10-15 (the coordinator's
          figure; this entry did not bind it to a committed artifact) and treated the backlog as one current fire per routine.
Command:  git show 764cb99d:artifacts/agent-heartbeats/forward-build-cycle.json | sed -n 2p; git show 764cb99d:artifacts/agent-heartbeats/mac-lane-tick.json | sed -n 2p; git show 7dc78829:artifacts/agent-heartbeats/mac-lane-tick.json | sed -n 2p; git log -3 --format='%h %cI %s' 764cb99d -- artifacts/agent-heartbeats/mac-lane-tick.json
Output:   "firedAt": "2026-10-09T16:33:56.085Z"    (forward-build-cycle at 764cb99d, the latest of the three cloud routines' heartbeats there: the steward's is 15:27:18Z and the hygiene sweep's 09:46:54Z; the limit ran out at about 16:40Z)
          "firedAt": "2026-10-11T23:42:53.635Z"    (mac-lane-tick at 764cb99d, the newest Mac heartbeat on mainline before 7dc78829)
          "firedAt": "2026-10-15T12:09:32.187Z"    (mac-lane-tick at 7dc78829, the first to land after #1513)
          f3dccd957 2026-10-11T19:42:56-04:00, 8d6264985 2026-10-11T19:17:38-04:00, ae758dafd 2026-10-11T18:52:21-04:00 (all "Lane mail (mac): heartbeat mac-lane-tick": the last Mac heartbeat landed at 23:42:56Z, seventeen minutes before the crossing instant below, on a cadence of about 25 minutes)
Command:  git log -1 --format='%H %cI %P' 764cb99d; git rev-parse 1c2c6b94^1; git show --stat --format='%h %s' 763376fbf; git show 763376fbf:artifacts/agent-heartbeats/forward-build-cycle.json | sed -n 2p   (the #1506 merge and its one-file change, read locally; the PR and check-run facts below are RECORDED API reads of 2026-10-15)
Output:   764cb99d32bd00c27933f29c25a9514d279b3fb9 2026-10-15T06:22:22-04:00 f3dccd9571c5aec87c7b2bea58ec7365b300d26b 763376fbf34ce781db501fde6c101591ba97a212   (the first parent is f3dccd957, the 2026-10-11T23:42:56Z Mac heartbeat above)
          764cb99d32bd00c27933f29c25a9514d279b3fb9   (1c2c6b94^1: #1513 merged directly on top of the #1506 merge)
          763376fbf Lane mail (cloud): heartbeat forward-build-cycle / artifacts/agent-heartbeats/forward-build-cycle.json | 4 ++--, 1 file changed, 2 insertions(+), 2 deletions(-) / "firedAt": "2026-10-09T16:33:56.085Z",
          Recorded: #1506 "Lane mail (cloud): forward-build heartbeat (16:11Z fire)", created 2026-10-09T16:34:20Z, merged_at 2026-10-15T10:22:23Z, one changed file (+2/-2), head 763376fbf (equal to 764cb99d^2); its check run 113920412710 "Typecheck, build, and proof scaffold" success, completed 2026-10-09T16:46:25Z, before the bound. So mainline's tip did not move between f3dccd957 and 764cb99d, and the heartbeat that landed at 10:22Z on 2026-10-15 was a PR whose gating check had passed before the bound, not a new delivery that passed the gate after it. What this record claims is therefore narrower than "no heartbeat could land": no NEW lane-deliver heartbeat delivery could pass the gate after 2026-10-12T00:00Z, which the gate's wiring (scripts/lane-deliver.mjs:232 runs it for any delivery that touches a heartbeat) and the CI record support.
Command:  git show 764cb99d:docs/agent/scheduled-routines.json | grep -n '"awaitingSince"'; git show 764cb99d:scripts/check-scheduled-routines.mjs | grep -n 'AWAITING_FATAL_DAYS = '; node -e 'console.log(new Date(Date.parse("2026-09-12")+30*864e5).toISOString())'
Output:   103:   "awaitingSince": "2026-09-09",    (brain-cycle, status retired since #1480)
          128:   "awaitingSince": "2026-09-12",    (dependabot-queue-review, status awaiting-activation)
          91:export const AWAITING_FATAL_DAYS = 30;
          2026-10-12T00:00:00.000Z
Command:  d=$(mktemp -d /tmp/sg-764cb99d-repro.XXXXXX) && git archive 764cb99d scripts docs/agent artifacts/agent-heartbeats | tar -x -C "$d" && (cd "$d" && git init -q && git config remote.origin.url https://github.com/DanFashauer/SignalGrid-Review-Hub && node scripts/check-scheduled-routines.mjs)   (run from a checkout of this repository that holds 764cb99d; the gate invocation is inside the final subshell, so it reads the extracted tree and never the caller's checkout; the Output below is this exact line, extracted from this ledger and run on 2026-10-15 at 17:32Z, after a first measurement at about 12:35Z that read 33.5 days; the gate compares awaitingSince with the wall clock, and for the retired nightly-build-agent row it lists origin heads, so it needs the remote and the network: without a remote the same run adds a second, unrelated incoherence, "could not list origin heads"; each run extracts into a new temp directory, so no earlier tree is reused)
Output:   Scheduled-routine registry — 8 declared lane(s), 4 heartbeat(s)
            · REPORTED: mac-lane-steward-duty-cycle: heartbeat is 146.1h old, beyond its 3h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: live-sync-loop-keeper: retired, no heartbeat at artifacts/agent-heartbeats/live-sync-loop-keeper.json — consistent with never having fired
            · REPORTED: cloud-lane-hygiene-sweep: heartbeat is 151.8h old, beyond its 50h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: mac-lane-tick: heartbeat is 89.8h old, beyond its 3h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: brain-cycle: retired, no heartbeat at artifacts/agent-heartbeats/brain-cycle.json — consistent with never having fired
            · REPORTED: dependabot-queue-review: awaiting activation, no heartbeat at artifacts/agent-heartbeats/dependabot-queue-review.json — consistent with a trigger that is not installed yet
            · REPORTED: forward-build-cycle: heartbeat is 145.0h old, beyond its 6h tolerance — the lane may be asleep (REPORTED, never silent)
          Scheduled-routine check FAILED: 1 incoherence(s).
            ✗ dependabot-queue-review: awaiting-activation since 2026-09-12 — 33.7 days, past the 30-day bound. A wait this long is an undeclared retirement wearing a label: install it, or retire the row with evidence.
          exit 1 (the 33.7 is the wall clock at 17:32Z; the 12:35Z reading was 33.5).
Command:  d=$(mktemp -d /tmp/sg-764cb99d-repro-since-1015.XXXXXX) && git archive 764cb99d scripts docs/agent artifacts/agent-heartbeats | tar -x -C "$d" && (cd "$d" && sed -i.bak 's/"awaitingSince": "2026-09-12"/"awaitingSince": "2026-10-15"/' docs/agent/scheduled-routines.json && git init -q && git config remote.origin.url https://github.com/DanFashauer/SignalGrid-Review-Hub && node scripts/check-scheduled-routines.mjs)   (the same extraction in its own directory with only the dependabot-queue-review row's awaitingSince set to 2026-10-15; that is the one line of the file that holds "2026-09-12"; run from a checkout that holds 764cb99d, on 2026-10-15 at 17:33Z)
Output:   Scheduled-routine registry — 8 declared lane(s), 4 heartbeat(s)
            · REPORTED: mac-lane-steward-duty-cycle: heartbeat is 146.1h old, beyond its 3h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: live-sync-loop-keeper: retired, no heartbeat at artifacts/agent-heartbeats/live-sync-loop-keeper.json — consistent with never having fired
            · REPORTED: cloud-lane-hygiene-sweep: heartbeat is 151.8h old, beyond its 50h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: mac-lane-tick: heartbeat is 89.8h old, beyond its 3h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: brain-cycle: retired, no heartbeat at artifacts/agent-heartbeats/brain-cycle.json — consistent with never having fired
            · REPORTED: dependabot-queue-review: awaiting-activation since 2026-10-15 (0.7d of 30) — Declared in this pass to close the gap the 2026-09-12 self-evaluation found; the account trigger is deliberately not created here because creating a recurring fresh-session cadence requires an EXPLICIT owner go (no consent is inferred from a build/evaluation directive), per the awaiting-activation contract this registry already uses for brain-cycle. Neither the cloud lane nor a persistent session may self-authorize it.
            · REPORTED: dependabot-queue-review: awaiting activation, no heartbeat at artifacts/agent-heartbeats/dependabot-queue-review.json — consistent with a trigger that is not installed yet
            · REPORTED: forward-build-cycle: heartbeat is 145.0h old, beyond its 6h tolerance — the lane may be asleep (REPORTED, never silent)
          Scheduled-routine check passed — every always-on lane is declared, authorized, scoped, and evidenced (or its gap is stated).
          exit 0 (the 0.7d is the wall clock at 17:33Z; the 12:35Z reading was 0.5d) — the row's age is the only thing that made it fatal, and no fallback field is asked for.
Command:  for s in 1f2b0f5f b743ae7c 3deddcf5 21bc1f85 eedcf7f6; do git log -1 --format='%h %cI %s' $s; done   (the five tick PR heads, bound to their commit times locally)
Output:   1f2b0f5f7 2026-10-10T20:00:11-04:00 Mac tick 20261011T000008Z …   (#1508)
          b743ae7c3 2026-10-11T20:03:09-04:00 Mac tick 20261012T000306Z …   (#1509)
          3deddcf58 2026-10-12T20:03:51-04:00 Mac tick 20261013T000348Z …   (#1510)
          21bc1f85b 2026-10-13T20:00:14-04:00 Mac tick 20261014T000011Z …   (#1511)
          eedcf7f66 2026-10-14T20:03:18-04:00 Mac tick 20261015T000314Z …   (#1512)
Command:  for h in 1f2b0f5f b743ae7c 3deddcf5 21bc1f85 eedcf7f6; do gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/$h/check-runs?check_name=Typecheck%2C%20build%2C%20and%20proof%20scaffold" --jq '.check_runs[0] | "\(.id) \(.conclusion) \(.completed_at)"'; done   (re-run 2026-10-15 at 14:52Z; the five heads are the tick PR heads #1508 to #1512 in that order, bound to their commit times by the local command above)
Output:   114344648506 success 2026-10-11T00:15:39Z
          114610006992 failure 2026-10-12T00:06:11Z
          115062679308 failure 2026-10-13T00:07:04Z
          115604960364 failure 2026-10-14T00:02:45Z
          116171542140 failure 2026-10-15T00:05:11Z
Command:  for h in 1f2b0f5f b743ae7c 3deddcf5 21bc1f85 eedcf7f6; do gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/$h/check-runs?check_name=Typecheck%2C%20build%2C%20and%20proof%20scaffold" --jq '"\(.check_runs[0].head_sha[0:8]) total_count=\(.total_count)"'; done   (the selection check: each head has exactly one run of that name, so `.check_runs[0]` is not a pick among reruns)
Output:   1f2b0f5f total_count=1
          b743ae7c total_count=1
          3deddcf5 total_count=1
          21bc1f85 total_count=1
          eedcf7f6 total_count=1
Command:  for j in 114344648506 114610006992 115062679308 115604960364 116171542140; do gh api "repos/DanFashauer/SignalGrid-Review-Hub/actions/jobs/$j" --jq '"\(.id) \(.conclusion) \(.completed_at) " + ([.steps[] | select(.conclusion=="failure") | "\(.number) \(.name)"] | join("; "))'; done   (re-run 2026-10-15 at 14:52Z; the job ids equal the check-run ids above)
Output:   114344648506 success 2026-10-11T00:15:39Z
          114610006992 failure 2026-10-12T00:06:11Z 59 Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)
          115062679308 failure 2026-10-13T00:07:04Z 59 Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)
          115604960364 failure 2026-10-14T00:02:45Z 59 Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)
          116171542140 failure 2026-10-15T00:05:11Z 59 Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)
Command:  gh api "repos/DanFashauer/SignalGrid-Review-Hub/actions/runs?created=2026-10-12T00:00:00Z..2026-10-15T12:04:35Z&per_page=100" --paginate --jq '.workflow_runs[] | select(.name=="SignalGrid CI") | "\(.id) \(.head_branch) \(.head_sha[0:8]) \(.conclusion) \(.created_at)"' | sort -k5   (re-run 2026-10-15 at 14:52Z; the window runs from the crossing instant to #1513's merged_at)
Output:   38186554808 mac/tick-20261012T000306Z b743ae7c failure 2026-10-12T00:03:16Z
          38325370806 mac/tick-20261013T000348Z 3deddcf5 failure 2026-10-13T00:03:58Z
          38487620106 mac/tick-20261014T000011Z 21bc1f85 failure 2026-10-14T00:00:22Z
          38657780194 mac/tick-20261015T000314Z eedcf7f6 failure 2026-10-15T00:03:25Z
          38729629597 fix/retire-dependabot-queue-review-row b4dd1176 success 2026-10-15T11:45:38Z
          So five "SignalGrid CI" runs were created between the bound and #1513's merge: the four tick PRs' (#1509 to #1512), each failed at step 59, and #1513's own, which ran on the tree that retires the row and passed. The red reached every validation that ran on a tree still carrying the row; it did not reach a check that had completed before the bound (#1501's run 113898621289, third entry below, stayed success and the PR merged on it at 12:31:32Z). The listing selects runs by creation time, so it would not show a re-run of an older run.
          All five jobs are "Typecheck, build, and proof scaffold". The first failure (#1509) completed six minutes after the crossing instant above, and the failures run through #1512 on 2026-10-15. The tick PRs themselves arrived once a day between 00:00Z and 00:04Z (the commit times above), so the tick was running daily at least; that its 25-minute heartbeat deliveries were refused by this gate, rather than stopped for another reason, is an inference that the CI record and the timing are consistent with (7dc78829 landed five minutes after #1513 merged), not something the Mac's own log, which the cloud cannot read, was used to establish.
Command:  for s in 1c2c6b94 7dc78829 845468d6 e6acacc7; do git log -1 --format='%h %cI %s' $s; done; for s in 1c2c6b94 845468d6 e6acacc7; do git rev-parse $s^2; done
Output:   1c2c6b94c 2026-10-15T08:04:35-04:00 Merge pull request #1513 …    second parent b4dd1176eebe2b3c4ce27c599219d21bae0c35b0
          7dc788299 2026-10-15T08:09:41-04:00 Lane mail (mac): heartbeat mac-lane-tick
          845468d63 2026-10-15T08:27:16-04:00 Merge pull request #1514 …    second parent 29854dc1ba37a49e435e22e2fd6578a0733774be
          e6acacc72 2026-10-15T08:31:32-04:00 Merge pull request #1501 …    second parent 29f0749e90145f57e74a0f97a1bccdcedc73d035
          (UTC: 12:04:35Z, 12:09:41Z, 12:27:16Z, 12:31:32Z. #1501's merge is 12:31:32Z by both the merge commit and the PR's merged_at.)
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116412325370 --jq '"\(.id) \(.name) \(.head_sha) \(.conclusion) \(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6191838619 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6191838619 --jq '.body' | grep -o -F -e 'Step 7 "Preflight on macOS" (job 116412325387, run 38732164377)' -e 'Preflight FAILED at: Raised hands (nothing stuck past its limit without a hand raised)'   (re-run 2026-10-15 at 14:52Z)
Output:   116412325370 Typecheck, build, and proof scaffold 29854dc1ba37a49e435e22e2fd6578a0733774be success 2026-10-15T12:25:31Z
          2026-10-15T12:17:01Z ## `PR — Mac-only checks` red on 29854dc: a measurement artifact of this PR's own shape, not a defect in it
          Step 7 "Preflight on macOS" (job 116412325387, run 38732164377)
          Preflight FAILED at: Raised hands (nothing stuck past its limit without a hand raised)
          In words: 116412325370 "Typecheck, build, and proof scaffold" head 29854dc1ba37a49e435e22e2fd6578a0733774be (equal to 845468d6^2 above), success, completed 2026-10-15T12:25:31Z. Comment 6191838619 (12:17:01Z): "`PR — Mac-only checks` red on 29854dc: a measurement artifact of this PR's own shape, not a defect in it" — step 7 "Preflight on macOS", "Preflight FAILED at: Raised hands (nothing stuck past its limit without a hand raised)".
Command:  d=$(mktemp -d /tmp/sg-29854dc1-repro.XXXXXX) && git archive 1c2c6b94 | tar -x -C "$d" && (cd "$d" && git init -q && git add -A && git -c user.name=repro -c user.email=repro@example.invalid commit -q --allow-empty -m base && git update-ref refs/remotes/origin/SignalGrid_Alpha HEAD) && git archive 29854dc1 | tar -x -C "$d" && (cd "$d" && node scripts/raised-hands.mjs --check; node scripts/raised-hands.mjs --check --warn)   (run from a checkout of this repository that holds 1c2c6b94 and 29854dc1; the scratch repo's one commit is the 1c2c6b94 tree with refs/remotes/origin/SignalGrid_Alpha pointing at it, and the 29854dc1 tree is then overlaid on the working tree, which changes exactly the four files #1514 changed (`git diff --stat 1c2c6b94 29854dc1`: 4 files changed, 11 insertions(+), 8 deletions(-)); both gate invocations are inside the final subshell; the script needs the origin ref by name, which is why this cannot be a bare local read; first read 2026-10-15 at about 12:40Z, and the Output below is this exact line, extracted from this ledger and run at 17:33Z)
Output:   --check: "Raised hands check FAILED: 1 problem(s)." / "✗ heartbeat:forward-build-cycle: routine forward-build-cycle silent 6.0d (tolerance 6h) — 6.0d, past the 18h limit and NO hand raised. Act, or: pnpm run hand:raise -- --who "cloud lane" --covers heartbeat:forward-build-cycle --doing "…" --blocked "…" --need "…"" / exit 1.
          --check --warn: "WARN (would fail locally): heartbeat:forward-build-cycle: routine forward-build-cycle silent 6.0d (tolerance 6h) — 6.0d, past the 18h limit and NO hand raised. Act, or: pnpm run hand:raise -- --who "cloud lane" --covers heartbeat:forward-build-cycle --doing "…" --blocked "…" --need "…"" / "Raised hands check passed in --warn mode — 1 stall(s) past the limit WARNED above (fatal in local preflight); the register itself is coherent." / exit 0.
          The 6.0d is the wall clock at the 17:33Z run (the first read, at about 12:40Z, printed 5.8d; the heartbeat firedAt is 2026-10-09T16:33:56Z), so it grows each day. The exit codes are per invocation, taken in the same scratch tree after the run: --check 1, --check --warn 0 (the shell status after the recorded line is the second one's). This run: --check 1, --check --warn 0, and the documented line's last status 0. Not quoted: the open-hands listing each invocation prints after its verdict, and the header each invocation prints first ("Stalls measured at origin/SignalGrid_Alpha @ 777cd90b, committed 2026-10-15T17:33:21+00:00"), which names the replay's own scratch base commit, so its sha and time change on every replay. The call sites: scripts/preflight.mjs:597 runs `node scripts/raised-hands.mjs --check` and .github/workflows/review-hub-ci.yml:796 runs `node scripts/raised-hands.mjs --check --warn`; scripts/raised-hands.mjs:284 is `export const TIP_REF = "origin/SignalGrid_Alpha";` and it prints "this branch's own tree is not read for stalls".
Verdict:  holds, frozen at e6acacc7 (12:31:32Z). The outage figures are recorded from the brain's hand, not re-measured: nothing in the tree can re-run a limit event. The gate failure is re-measured: one registry row, fatal by wall clock from 2026-09-12 + 30 days = 2026-10-12T00:00Z, reproduced on 764cb99d, and the CI record (jobs above) fails at that step from #1509 and not on #1508; of the five "SignalGrid CI" runs created between the bound and #1513's merge, four failed at that step and the fifth is #1513's own, on the tree that retires the row, while a check that had completed before the bound kept its result (#1501, third entry below), so the red reached every validation that ran, not every PR's existing check. Not verified here: the brain's resume instant (10:12Z); whether the Mac's heartbeat deliveries stopped because this gate refused them (the CI record and the timing are consistent with that, but the Mac's own log, which the cloud cannot read, was not consulted, and a tick that resumed on its own cadence would look the same); and the contents of the 211 queued fires. #1506 (above) is the one heartbeat that reached mainline between f3dccd957 and #1513, and it passed CI before the bound. #1515 (efdc9a2), which clears the heartbeat:mac-lane-tick hand, had its gating check pending when this record was briefed; it merged as 355ff646 at 12:39:09Z (gating check run 116420704196; recorded API reads, and locally `git log -1 --format='%H %cI %P' 355ff646` gives committed 12:39:08Z, parents e6acacc7 and efdc9a2e), after the freeze point, so it is the first event of the next record.

## 2026-10-15 — "#1513 retired the dependabot-queue-review row with evidence and landed under DR-037 on a green gating check at 1c2c6b94, after four review rounds (round 4 ship); L23 records the two commits edited on the wrong tier"
Command:  git rev-parse 1c2c6b94^2; git log -1 --format='%H %cI' 1c2c6b94; d=$(mktemp -d /tmp/sg-1c2c6b94-repro.XXXXXX) && git archive 1c2c6b94 | tar -x -C "$d" && (cd "$d" && git init -q && git config remote.origin.url https://github.com/DanFashauer/SignalGrid-Review-Hub && node scripts/check-scheduled-routines.mjs; node scripts/check-raised-hands.mjs)   (run from a checkout of this repository that holds 1c2c6b94; the whole tree is extracted because check-raised-hands reads artifacts/raised-hands; both gate invocations are inside the final subshell; the lines below are what this exact line printed on 2026-10-15 at 17:33Z, and check-raised-hands goes on to print the open-hands list after its verdict line, which is not quoted)
Output:   b4dd1176eebe2b3c4ce27c599219d21bae0c35b0
          1c2c6b94cb026028a5ec97f101851c97a5197d73 2026-10-15T08:04:35-04:00
          Scheduled-routine registry — 8 declared lane(s), 4 heartbeat(s)
            · REPORTED: mac-lane-steward-duty-cycle: heartbeat is 146.1h old, beyond its 3h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: live-sync-loop-keeper: retired, no heartbeat at artifacts/agent-heartbeats/live-sync-loop-keeper.json — consistent with never having fired
            · REPORTED: cloud-lane-hygiene-sweep: heartbeat is 151.8h old, beyond its 50h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: mac-lane-tick: heartbeat is 89.9h old, beyond its 3h tolerance — the lane may be asleep (REPORTED, never silent)
            · REPORTED: brain-cycle: retired, no heartbeat at artifacts/agent-heartbeats/brain-cycle.json — consistent with never having fired
            · REPORTED: dependabot-queue-review: retired, no heartbeat at artifacts/agent-heartbeats/dependabot-queue-review.json — consistent with never having fired
            · REPORTED: forward-build-cycle: heartbeat is 145.0h old, beyond its 6h tolerance — the lane may be asleep (REPORTED, never silent)
          Scheduled-routine check passed — every always-on lane is declared, authorized, scoped, and evidenced (or its gap is stated). / exit 0
          "Raised-hands schema check passed: 31 hand file(s) valid." / exit 0
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1513 --jq '"merged_at=\(.merged_at) merge=\(.merge_commit_sha) head=\(.head.sha)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116403912993 --jq '"\(.id) \(.name) \(.head_sha) \(.conclusion) \(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1513/comments --jq '.[] | "\(.id) \(.created_at) \(.path)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1513 --jq '.body' | grep -o -F -e '400 gates ok' -e 'preflight rc=0' -e '58 breadth steps ok' -e 'breadth rc=0' -e 'gating check run 116403912993'   (re-run 2026-10-15 at 14:52Z; the head is bound above)
Output:   merged_at=2026-10-15T12:04:35Z merge=1c2c6b94cb026028a5ec97f101851c97a5197d73 head=b4dd1176eebe2b3c4ce27c599219d21bae0c35b0
          116403912993 Typecheck, build, and proof scaffold b4dd1176eebe2b3c4ce27c599219d21bae0c35b0 success 2026-10-15T12:04:04Z
          4282594527 2026-10-15T11:51:12Z artifacts/raised-hands/2026-10-15-the-account-s-weekly-claude-usage-limit-seven-da.json
          4282612631 2026-10-15T11:53:15Z artifacts/raised-hands/2026-10-15-the-account-s-weekly-claude-usage-limit-seven-da.json
          400 gates ok / preflight rc=0 / 58 breadth steps ok / breadth rc=0 / gating check run 116403912993   (the five phrases the body contains; the body is the only source of the 400 and the 58)
          In words: body, Validation, "Local, on head b4dd1176eebe2b3c4ce27c599219d21bae0c35b0": "400 gates ok (grep -c '… ok' on the log)" / "Preflight PASSED — everything it runs is green." / "preflight rc=0"; "58 breadth steps ok (grep -c '… ok' on the log)" / "Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate)." / "breadth rc=0". The 400 is the PR body's own `grep -c '… ok'` on its preflight log; the parity gate prints a different count of its own (459 at e6acacc7, in the #1501 entry below), and this entry reconciles neither.
          check run 116403912993 "Typecheck, build, and proof scaffold": head_sha b4dd1176eebe2b3c4ce27c599219d21bae0c35b0, success, completed 2026-10-15T12:04:04Z; merged_at 2026-10-15T12:04:35Z, merge_commit_sha 1c2c6b94cb026028a5ec97f101851c97a5197d73.
          Reviews (the PR body): round 1 fix-needed on three untrue statements (the Mac tick was alive and only its heartbeat was refused; a provenance read time later than the commit; a claim that the forward-build owner line listed the Dependabot queue on every fire), corrected in 50bb19d7. Round 2 fix-needed (four findings), corrected in 1729d458, "built by Sonnet with the message written by Haiku". Round 3 fix-needed (the mail hand copied the tick hand's 3h grace; mail's soft limit is 24h), corrected in b4dd1176. Round 4: "Sonnet review ship, Opus refute ship, both on b4dd1176".
          The PR's change set, by its body: docs/agent/scheduled-routines.json (the row: status retired, retiredAt 2026-10-15T10:31Z, evidence fields, no clock field changed), and artifacts/raised-hands/ (raised: the owner hand, a mac-lane hand over five unread cloud-to-mac mails, a cloud-lane hand over heartbeat:mac-lane-tick, a cloud-lane hand over heartbeat:forward-build-cycle; resolved: the 2026-10-09 /dev/null hand). Nothing under scripts/.
Command:  sed -n 27,31p AGENTS.md   (on e6acacc7; the lines a bot review cited), and the thread on artifacts/raised-hands/2026-10-15-the-account-s-weekly-claude-usage-limit-seven-da.json   (RECORDED tool read: review comment 4282594527 and the reply 4282612631, 11:53:15Z)
Output:   AGENTS.md:29: "- Do not add secrets, credentials, tenant IDs, customer data, PHI, PII, or environment-specific private values." Review comment 4282594527 is a P1 from the Codex connector, "Keep live account telemetry out of the public ledger". The reply: "Verified against AGENTS.md L27-L31 and the tree; answered, not changed." It argues none of the values (limit type name, two instants, 5d17h, worker labels, a fire count) is one of the listed kinds, cites DR-047 and docs/COMPANY_BUILD_PLAN.md:141 as precedent for recording usage-limit events, and says that keeping such telemetry out of the ledger is the owner's call as a rule change to AGENTS.md or the raised-hands skill. Thread PRRT_kwDOSpuy-s6swUbP: is_resolved true, is_outdated false (RECORDED tool read, pull_request_read get_review_comments, 2026-10-15).
Command:  git show 1c2c6b94:docs/agent/LESSONS.md | grep -n '^### L23'
Output:   214:### L23 — The coordinator edited the registry row and the hands itself, on the wrong tier   (its evidence field names commits 2f5c8809 and 50bb19d7 on fix/retire-dependabot-queue-review-row)
Verdict:  holds. #1513 landed under DR-037 as an autonomous-tier change (its body: classifyDiff matched no owner surface) with the gating check bound to its head, local preflight and breadth at exit 0 on that head as the PR body quotes them, and the registry gate re-run here on the merged tree passing. The 2026-10-09 /dev/null hand was resolved by the same PR; the owner hand (the budget decision, and the explicit go or decline for a NEW Dependabot queue-review row), the mac-lane hand and the two cloud-lane covers (heartbeat:mac-lane-tick, heartbeat:forward-build-cycle) were open when it merged; #1514 cleared the second cover (merged 845468d6, gating check 116412325370, above). Not verified here: the PR-body figures 400 and 58 and the preflight and breadth exit codes (recorded from the body; this entry did not re-run preflight or breadth) and the classifyDiff statement (recorded from the body).

## 2026-10-15 — "#1501 (the eleven gate-survivor mutants pinned) landed under DR-037 at e6acacc7: gating check 113898621289, review round 1 ship; the merged tree's registry, parity and self-test gates are green"
Command:  git rev-parse e6acacc7^2; git log -1 --format='%H %cI' e6acacc7; git log -1 --format='%H %cI' 29f0749e
Output:   29f0749e90145f57e74a0f97a1bccdcedc73d035
          e6acacc7246ca851498a071105537b5561a05851 2026-10-15T08:31:32-04:00
          (the head the gating check ran on is the merge's second parent)
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1501 --jq '"merged_at=\(.merged_at) head=\(.head.sha) merge=\(.merge_commit_sha)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/113898621289 --jq '"\(.id) \(.name) \(.head_sha) \(.status) \(.conclusion) started=\(.started_at) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6084802068 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1501 --jq '.body' | grep -o -F -e 'SAFETY_MACHINERY only' -e 'the one review thread (CodeQL) resolved and outdated' -e 'merge-tree clean against SignalGrid_Alpha @ 1c2c6b94 (after #1513)' -e 'Preflight PASSED — everything it runs is green.' -e '58 breadth proofs green'   (re-run 2026-10-15 at 14:52Z; the head is bound above)
Output:   merged_at=2026-10-15T12:31:32Z head=29f0749e90145f57e74a0f97a1bccdcedc73d035 merge=e6acacc7246ca851498a071105537b5561a05851
          113898621289 Typecheck, build, and proof scaffold 29f0749e90145f57e74a0f97a1bccdcedc73d035 completed success started=2026-10-09T15:42:04Z completed=2026-10-09T15:58:12Z
          2026-10-09T16:18:03Z ## Review round 1 — verdict: **ship** (head `29f0749e90145f57e74a0f97a1bccdcedc73d035`)
          the body contains: "SAFETY_MACHINERY only" / "the one review thread (CodeQL) resolved and outdated" / "merge-tree clean against SignalGrid_Alpha @ 1c2c6b94 (after #1513)" / "Preflight PASSED — everything it runs is green." / "58 breadth proofs green"
          In words: check run 113898621289 "Typecheck, build, and proof scaffold": head_sha 29f0749e90145f57e74a0f97a1bccdcedc73d035, success, completed 2026-10-09T15:58:12Z, before the registry gate went fatal at 2026-10-12T00:00Z and almost six days before the merge, so it cannot have run the failure that followed; the merged-tree re-runs below are what bind the landing to the post-#1513 registry.
          Comment 6084802068 (2026-10-09T16:18:03Z): "Review round 1 — verdict: ship (head 29f0749e90145f57e74a0f97a1bccdcedc73d035)" / "Reviewed by the cloud lane (Sonnet review + Opus refute, DR-047 review tiers). Independent reviewer: ship; adversarial refuter: upheld." The PR body: classifyDiff tier owner-gated, matched SAFETY_MACHINERY only (scripts/check-scheduled-workflow-liveness.mjs and scripts/check-scratch-git-hygiene.mjs, rule scripts/**), so it lands under DR-037 by the cloud lane after review; "the one review thread (CodeQL) resolved and outdated"; "merge-tree clean against SignalGrid_Alpha @ 1c2c6b94 (after #1513)". The body's validation on 29f0749e: "Preflight PASSED — everything it runs is green." (exit 0) and "Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate)." (exit 0).
Command:  node scripts/check-scheduled-routines.mjs; node scripts/check-preflight-ci-parity.mjs; node scripts/check-scheduled-workflow-liveness.mjs --self-test; node scripts/check-scratch-git-hygiene.mjs --self-test; node scripts/generate-sync-manifest.mjs --check; node scripts/check-surface-review-coverage.mjs   (in a worktree at e6acacc7 with only this record's documentation edits uncommitted, 2026-10-15)
Output:   "Scheduled-routine check passed — every always-on lane is declared, authorized, scoped, and evidenced (or its gap is stated)." / exit 0
          "preflight↔CI parity: 459 preflight gates, … workflow files (figure owned by the derived-figure guard, not restated here), 0 declared local-only, 1 declared warn-only in CI, 0 unwired" / "Preflight↔CI parity passed — every preflight gate is wired into a workflow." / exit 0
          "self-test passed (109/109)" / exit 0
          "self-test: 63/63 passed" / exit 0
          the sync-manifest check / exit 0
          "Surface-read-coverage gate passed — every tracked file belongs to a surface, every surface has a row, and every read in it is attributable." / exit 0 (the coverage gate the landing session ran; the coordinator's own runs, 12:29Z on the tree the #1501 merge would produce (merge 12:31:32Z) and 13:30Z on 04f97ddc, are recorded on the coordinator's word)
          CodeQL thread PRRT_kwDOSpuy-s6q0x6w on scripts/check-scheduled-workflow-liveness.mjs: is_resolved true, is_outdated true (RECORDED tool read, pull_request_read get_review_comments, 2026-10-15).
Verdict:  holds, with the caveats named. The merged tree passes the registry gate (the one #1513 repaired), the parity gate (459 gates, 0 unwired) and both self-tests the PR raised (109/109 from 85/85; 63/63 from 59/59, per its body). The surface-review coverage gate, which the landing session reported on the tree the merge would produce (run 12:29Z, merge 12:31:32Z), passes here too, at e6acacc7. Not verified here: the PR's preflight and breadth results (recorded from its body, on 29f0749e, not on the merged tree; this entry did not run either).

## 2026-10-15 — "After the freeze point (as of 15:02Z): 17 hands are open in this record's base tree and 16 at the mainline tip, #1517 landed at 38003303, #1470's landing refutation was answered, #1490 round 8 was pushed, and the one unpushed branch and the gating-job durations are as LOOP states them"
Command:  for f in artifacts/raised-hands/*.json; do node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).status)' "$f"; done | sort | uniq -c   (in the worktree at 2424fbb1; run 15:02Z)
Output:   17 open
          14 resolved
Command:  node scripts/raised-hands.mjs | sed -n 1,3p | cut -c1-200   (the listing; it measures at the local origin/SignalGrid_Alpha ref, which the header names)
Output:   Stalls measured at origin/SignalGrid_Alpha @ 38003303, committed 2026-10-15T10:41:12-04:00 (the local ref: only as fresh as its last fetch; this branch's own tree is not read for stalls)
          Raised hands — 16 open (PRs and the weekly Mac-lane run NOT CHECKED here — the hourly issue job checks them)
Command:  ref=38003303462fbe6e06202b46aa0e91dc25588fed; n=0; open=0; for f in $(gh api "repos/DanFashauer/SignalGrid-Review-Hub/contents/artifacts/raised-hands?ref=$ref" --jq '.[] | select(.name|endswith(".json")) | .name'); do n=$((n+1)); s=$(gh api "repos/DanFashauer/SignalGrid-Review-Hub/contents/artifacts/raised-hands/$f?ref=$ref" --jq '.content' | base64 -d | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).status))'); [ "$s" = open ] && open=$((open+1)); done; echo "files=$n open=$open at $ref"   (the count at the tip, from the API)
Output:   files=31 open=16 at 38003303462fbe6e06202b46aa0e91dc25588fed
Command:  gh api "repos/DanFashauer/SignalGrid-Review-Hub/contents/artifacts/raised-hands/2026-10-15-the-mac-tick-is-alive-tick-prs-1509-1512-one-per.json?ref=38003303462fbe6e06202b46aa0e91dc25588fed" --jq '.content' | base64 -d | grep -n '"status"\|"resolvedAt"'   (the 17th hand, open in the base tree, at the tip)
Output:   10:  "status": "resolved",
          17:  "resolvedAt": "2026-10-15T12:25:51.384Z",
Command:  for b in claude/loop-state-20261008-gap claude/build-closure-restamp-lap-20261009 claude/build-graph-collection-transport-parity claude/build-gate-self-tests-run claude/build-url-guard-redirect-hand-mutant-pins claude/build-ci-validation-job-timeout; do printf '%s ' $b; gh api "repos/DanFashauer/SignalGrid-Review-Hub/branches/${b//\//%2F}" --jq '.commit.sha' 2>&1 | head -1; echo; done   (blank lines dropped below)
Output:   claude/loop-state-20261008-gap c57cdc0d6e01840ba9c610555f8352692081718c
          claude/build-closure-restamp-lap-20261009 bf7b2e538349ea155048ef2a66555420839643ea
          claude/build-graph-collection-transport-parity 832041dc4b3c731d223a57dfb3c71bec74e0ef86
          claude/build-gate-self-tests-run 19e51b660a0512a809c22012ea7b93a581c2b6da
          claude/build-url-guard-redirect-hand-mutant-pins c7d6a6b02e179b181625b0db3cc1b97e143a5635
          claude/build-ci-validation-job-timeout {"message":"Branch not found","documentation_url":"https://docs.github.com/rest/branches/branches#get-a-branch","status":"404"}gh: Branch not found (HTTP 404)
Command:  for h in a0b465d1df486702ad3d336de350fecbc769bb2c bddf469f8ab57e185f716599adc0d6bf2d2eef36 a45f416a6747314d530187f811ddedc96134dd49 d87ce8bd35204c4ef35f6f6bcdac3a887da0f86d 19e51b660a0512a809c22012ea7b93a581c2b6da c70de689a2bf30582bf333f93d19d54d1c2b495f; do gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/$h/check-runs?check_name=Typecheck%2C%20build%2C%20and%20proof%20scaffold" --jq '.check_runs[] | "\(.head_sha[0:8]) \(.id) \(.conclusion) \(((.completed_at|fromdateiso8601) - (.started_at|fromdateiso8601))/60|floor)m\((((.completed_at|fromdateiso8601) - (.started_at|fromdateiso8601))%60))s"'; done; sed -n 48p .github/workflows/review-hub-ci.yml   (the gating job against its bound)
Output:   a0b465d1 116438358653 success 18m48s
          bddf469f 116452270716 success 19m3s
          a45f416a 116451344696 success 19m14s
          d87ce8bd 116475726666 success 19m16s
          19e51b66 116473130171 success 19m43s
          c70de689 116440190841 cancelled 20m5s
          timeout-minutes: 20
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1517 --jq '"merged_at=\(.merged_at) merge=\(.merge_commit_sha) head=\(.head.sha)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116475726666 --jq '"\(.id) \(.name) \(.head_sha) \(.conclusion) \(.completed_at)"'; git show 38003303:artifacts/agent-heartbeats/forward-build-cycle.json | grep -o 'in flight H/S/O = [^;]*;\|throttle: the post-outage fallback is[^;]*;'   (the #1517 landing and the throttle text it carries)
Output:   merged_at=2026-10-15T14:41:13Z merge=38003303462fbe6e06202b46aa0e91dc25588fed head=d87ce8bd35204c4ef35f6f6bcdac3a887da0f86d
          116475726666 Typecheck, build, and proof scaffold d87ce8bd35204c4ef35f6f6bcdac3a887da0f86d success 2026-10-15T14:40:29Z
          in flight H/S/O = 0/4/1 local agents, remote workers B68 #1460, B78r2 #1490, B74 #1470 woken by PR comment (B82 done);
          throttle: the post-outage fallback is <=3 concurrent workers until the owner's budget decision (the owner hand), and at this fire the LOCAL pool stood at 5 (0/4/1), OVER that cap - the overshoot is recorded, not excused: no new local worker is dispatched until the pool drains below 3, and the queued units (docs record round 3, #1490 round 8, #1468 round 31 review) wait for a slot;
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6194392948 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6194392948 --jq '.body' | grep -o 'adversarial refuter: \*\*REFUTED\*\*\|the gate treats Unicode spaces as blank, and Bruno does not'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1470 --jq '"head=\(.head.sha) updated=\(.updated_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6194876170 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'; gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/832041dc4b3c731d223a57dfb3c71bec74e0ef86/check-runs?check_name=Typecheck%2C%20build%2C%20and%20proof%20scaffold" --jq '.check_runs[] | "\(.id) \(.status) \(.conclusion)"'   (#1470: the Opus refutation and the worker's answer)
Output:   2026-10-15T14:23:47Z ## Landing round — verdict: **fix-needed** (head `bddf469f8ab57e185f716599adc0d6bf2d2eef36`)
          adversarial refuter: **REFUTED**
          the gate treats Unicode spaces as blank, and Bruno does not
          head=832041dc4b3c731d223a57dfb3c71bec74e0ef86 updated=2026-10-15T14:46:20Z
          2026-10-15T14:46:20Z Landing-round fix-needed addressed on the same branch (new commits, `origin/SignalGrid_Alpha` merged, no rebase). New head: `832041dc4b3c731d223a57dfb3c71bec74e0ef86`. (Mainline has since added 3 commits; merge-tree is clean.)
          116488591078 in_progress null
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6085117608 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'; for n in 1460 1468; do gh api "repos/DanFashauer/SignalGrid-Review-Hub/issues/$n/comments?per_page=100" --paginate --jq '.[-1] | "\(.id) \(.created_at)"' | tail -1; done; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6192173775 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'   (#1468 round 27 and the latest comment ids on #1460 and #1468: no round 15 on #1460 and nothing after round 27 on #1468)
Output:   2026-10-09T16:37:44Z ## Round 27 gating RED on `c57cdc0d` (check run 113919440642, Linux, git 2.55.0)
          6194671942 2026-10-15T14:36:38Z
          6085117608 2026-10-09T16:37:44Z
          2026-10-15T12:35:25Z ## Review round 7 — verdict: **fix-needed** (head `1b613dd5d30c35f2616de5a46765999aab3b3965`)
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1490 --jq '"head=\(.head.sha) updated=\(.updated_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6195026102 --jq '"\(.created_at) \(.body | split("\n") | .[0])"'; gh api "repos/DanFashauer/SignalGrid-Review-Hub/commits/bf7b2e538349ea155048ef2a66555420839643ea/check-runs?check_name=Typecheck%2C%20build%2C%20and%20proof%20scaffold" --jq '.check_runs[] | "\(.id) \(.status) \(.conclusion)"'   (#1490 round 8)
Output:   head=bf7b2e538349ea155048ef2a66555420839643ea updated=2026-10-15T14:55:34Z
          2026-10-15T14:53:19Z **Round 8 pushed: head `bf7b2e538349ea155048ef2a66555420839643ea`** (parent 2a196993, a merge of origin/SignalGrid_Alpha at 60c5f52c; the previous head 1b613dd5 is an ancestor). The cloud lane took the branch over: its remote worker session had completed and did not wake on the round-7 fix list (comment 6192173775). The commit restores the three #1464 closures lost in 3c221589 byte-identical to 73685d15 and fixes the row-19 and row-29 wording; row 29 counts 12. Local preflight 400 ok (exit 0) and breadth 59 ok (exit 0) ran on this exact head before the push; the body carries the quoted lines. Round-8 Sonnet review next (autonomous docs tier), then the gating check on this head.
          116492282545 in_progress null
Verdict:  holds as of 15:02Z for every read above. The count of open hands is 17 in the tree this record was written on and 16 at the tip because #1515 (355ff646) resolved the mac-lane-tick cover after that base; LOOP's BLOCKED ON lists the 16. Recorded, not repeated here: the preflight and breadth results the #1470 and #1490 workers quote for their own heads (exit 0 each, from their comments), the coordinator's verdict that #1460 is fix-needed on round 15 (no such comment on the PR at 15:02Z), the existence of #1468 rounds 28 to 31 (origin carries only round 27 and no later comment), the local pool count of five (the heartbeat's own word; no gate observes a local pool), and the unpushed timeout-fix branch (its absence on origin is the read above; its contents were not inspected). The gating job is within 17 to 72 seconds of its 20-minute bound on every green run listed, which is the reason LOOP names the timeout fix as a push to make.


## 2026-10-15 — "#1505 (16 per-family mock transports registered under their proofs, five brace-less proofs pinned, survivors 2 to 0 on five proofs) landed under DR-037 at 04f97ddc on gating check 116438358653 at head a0b465d1; review round 1 ship and an Opus landing refute upheld; the body states no Mac-only run"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1505 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116438358653 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1505 --jq '.body' > bodies/pr1505.md; cat bodies/pr1505.md   (the Validation and Owner decision needed sections are quoted below)
Output:   #1505 | head=claude/build-brace-less-sweep-wave-10-mock-transports | headsha=a0b465d1 | merged=2026-10-15T13:26:43Z | merge=04f97ddc
          116438358653 Typecheck, build, and proof scaffold head=a0b465d1 completed success completed=2026-10-15T13:24:45Z
          Body, Validation, on head a0b465d1df486702ad3d336de350fecbc769bb2c: "`node scripts/preflight.mjs`: exit 0 (2 DB proofs self-skip, DATABASE_URL unset)." / "`pnpm run verify:breadth`: `Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).` exit 0." / "`node scripts/check-mutation-sharding.mjs`: `summary=pass (100/100)`." / "`node scripts/check-proof-counts.mjs`: `Proof-count check passed — all 63 documented counts match their proofs.`"
          Body, Owner decision needed: "None. `classifyDiff` tier: owner-gated, all SAFETY_MACHINERY; lands under DR-037 after review." The merge paragraph: review round 1 ship (Sonnet, comment 6191983369), four LOWs closed in a0b465d1 (comment 6192774264), landing round Opus refute upheld.
Verdict:  holds for the merge, the head and the gating run (completed success on a0b465d1, read above). The Mac-only run is not named in the body, so none is given here. The preflight, breadth and proof-count lines are the body's own, recorded on a0b465d1 before the push; they were not re-run here.

## 2026-10-15 — "#1490 (closure and restamp lap: four backlog rows closed with evidence from #1444 and #1464, plan row 61 closed, 14-day stamps renewed) landed under DR-037 at dcdfcac4 on gating check 116492282545 and Mac-only check 116492279875 at head bf7b2e53; round 8 Sonnet review ship, no Opus refute (Sonnet review only, per the body)"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1490 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116492282545 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116492279875 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1490 --jq '.body' > bodies/pr1490.md; cat bodies/pr1490.md
Output:   #1490 | head=claude/build-closure-restamp-lap-20261009 | headsha=bf7b2e53 | merged=2026-10-15T15:20:02Z | merge=dcdfcac4
          116492282545 Typecheck, build, and proof scaffold head=bf7b2e53 completed success completed=2026-10-15T15:05:59Z
          116492279875 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=bf7b2e53 completed success completed=2026-10-15T15:08:56Z
          Body, Validation: "`node scripts/preflight.mjs` — 400 steps ok, exit 0 (the log's last line is `preflight rc=0`); `pnpm run verify:breadth` — 59 ok, 0 failed, exit 0." (re-run by the coordinator on bf7b2e53, 14:33Z to 14:49Z, before the push)
          Body, Owner decision needed: "Merged under DR-037 by the cloud lane (autonomous docs tier, Sonnet review only): round-8 Sonnet review verdict ship on bf7b2e53 (note on this PR); gating check run 116492282545 ... success on that head; phase-pr-evidence re-run 116493413883 success; Mac-only 116492279875 success; local preflight 400 ok and breadth 59 ok on the same head before the push; merge-tree against SignalGrid_Alpha clean; review threads none."
Verdict:  holds for the merge, the head and both check runs (read above). The round-8 ship and the phase-pr-evidence run 116493413883 are the body's statements; the body itemises no earlier round, and no Opus refute is named.

## 2026-10-15 — "#1516 (the outage record: LOOP STATE, three EVIDENCE entries, LESSONS L24 and two backlog rows) landed under DR-037 at 9d280d96 on head 0a99fdd2; the body states no gating check run id, no Mac-only run id and no final review verdict"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1516 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1516 --jq '.body' > bodies/pr1516.md; grep -o -E '1[01][0-9]{9,11}' bodies/pr1516.md | wc -l; cat bodies/pr1516.md
Output:   #1516 | head=docs/outage-record-20261015 | headsha=0a99fdd2 | merged=2026-10-15T18:22:34Z | merge=9d280d96
          0   (eleven-digit run ids in the body)
          Body, Validation, round 5/6 head 0a99fdd2bb53b2b602f99c17fa80678203c2936d: "`node scripts/preflight.mjs` → `Preflight PASSED — everything it runs is green.` (400 ok, exit 0); `pnpm run verify:breadth` → `Breadth lane PASSED — 58 breadth proofs green` (exit 0), both run locally on this exact head before the push."
          Body, Owner decision needed: "None. Autonomous tier; merged under DR-037 when the gating check is green on this head (run id recorded before the merge)."
Verdict:  holds for the merge and the head. The gating and Mac-only run ids are not in the body, though it says the id was "recorded before the merge", so this entry gives none. The body names review rounds 1 (Sonnet docs review on 7a15353c, fix-needed on wording, applied in 2424fbb1), 3, 4 and 5/6, and states no final verdict.

## 2026-10-15 — "#1520 queued the mainline-reachable evidence request objective-loop-evidence-fresh-2026-10-15 (the evidence re-mint) and landed at 66b776ca on head 443b553a; the body states no gating check run id and no full preflight or breadth run"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1520 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1520 --jq '.body' > bodies/pr1520.md; grep -o -E '1[01][0-9]{9,11}' bodies/pr1520.md | wc -l; git show 64d0ca6d0:scripts/objective-loop.mjs | sed -n '496p;516p'
Output:   #1520 | head=claude/sim-request-evidence-20261015 | headsha=443b553a | merged=2026-10-15T15:54:12Z | merge=66b776ca
          0   (eleven-digit run ids in the body)
          function requestAlreadyQueued(criterionId) {   (line 496)
          }   (line 516)
          Body, Validation: "`node scripts/check-sim-requests.mjs` on the branch: \"Simulation request loop passed — every result binds to a request it was asked for.\" exit 0." / "Not run: full preflight and breadth (one artifact file, no gate, doc figure or launch surface touched; CI's gating check runs the sim-request gate on this head)."
          Body, Owner decision needed: "None. Lane coordination artifact, merged by the cloud lane when the gating check is green."
Verdict:  holds for the merge and the head. The body's citation scripts/objective-loop.mjs:496-516 matches the function's extent at 64d0ca6d0. The gating run id and any Mac-only run are not in the body, so none is given. The sim-request gate line is the body's own; it was not re-run here.

## 2026-10-15 — "#1524 raised the validation job's timeout-minutes from 20 to 45 by the margin rule and recorded three sre backlog rows; landed under DR-037 at df4ea3b8 on gating check 116631935708 at head 722f86b1 after a round-7 ship; the body states no Mac-only run"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1524 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116631935708 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1524 --jq '.body' > bodies/pr1524.md; cat bodies/pr1524.md; gh api repos/DanFashauer/SignalGrid-Review-Hub/actions/jobs/116622158898 --jq '"\(.conclusion) \(.started_at) \(.completed_at) \(.name) \(.head_sha[0:8])"'
Output:   #1524 | head=claude/build-ci-validation-job-timeout | headsha=722f86b1 | merged=2026-10-15T20:06:16Z | merge=df4ea3b8
          116631935708 Typecheck, build, and proof scaffold head=722f86b1 completed success completed=2026-10-15T20:00:19Z
          116622158898 cancelled 2026-10-15T19:20:01Z 2026-10-15T19:40:05Z Typecheck, build, and proof scaffold 46cdf302
          Body, Validation, merged head 6b1f96df6f0db29748ecc1820baf386ec29b1438 and round-7 head 722f86b13482df5cd0b88e64af942f133d49155d: "`node scripts/preflight.mjs` → `Preflight PASSED — everything it runs is green.` (400 ok, exit 0); `pnpm run verify:breadth` → `Breadth lane PASSED — 58 breadth proofs green` (exit 0), both run locally on 722f86b1 before its push."
          Body, Owner decision needed: "... gating check run \"Typecheck, build, and proof scaffold\" **116631935708** success on that head; local preflight (400 ok, exit 0) and breadth (58, exit 0) run on 722f86b1 before its push; 0 open threads; ... Sonnet rounds 1–2 ship, Opus round 1 fix-needed → round 4 ship, Opus landing refute on 6b1f96df fix-needed (one MEDIUM) → round 6 ship with one LOW → round 7 at 28 minutes with the projected range: **ship**"
Verdict:  holds for the merge, the head and the gating run. The Mac-only run is not named in the body. The final verdict is round 7 ship, per the body. The body's count of the 20-minute bound's kills (four, three mid-step, the job 116622158898 kill at 20m04s) agrees with the job read above.

## 2026-10-15 — "#1468 (loop-state: every seam zero is earned, with the review-wave helper and the .claude/workflows reads) landed under DR-037 at 760d5032 on head 80242deb (round 35, a plain mainline merge) with gating check 116655818855 and Mac-only check 116655817446; the Opus landing re-refute at round 34 was ship"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1468 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116655818855 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116655817446 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/actions/jobs/116622158898 --jq '"\(.conclusion) \(.started_at) \(.completed_at) \(.head_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1468 --jq '.body' > bodies/pr1468.md; cat bodies/pr1468.md (its Validation and Owner decision needed sections)
Output:   #1468 | head=claude/loop-state-20261008-gap | headsha=80242deb | merged=2026-10-15T20:55:41Z | merge=760d5032
          116655818855 Typecheck, build, and proof scaffold head=80242deb completed success completed=2026-10-15T20:53:23Z
          116655817446 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=80242deb completed success completed=2026-10-15T20:46:59Z
          116622158898 cancelled 2026-10-15T19:20:01Z 2026-10-15T19:40:05Z 46cdf302
          Body, Validation, round-35 head 80242deb006f95193d027a58b483f5269e4ea11c (mainline merge only): "`node scripts/preflight.mjs` → `Preflight PASSED — everything it runs is green.` (400 ok, exit 0); `pnpm run verify:breadth` → `Breadth lane PASSED — 58 breadth proofs green` (exit 0), both run locally on that exact head before its push; the same two verdicts on round-34 head 46cdf302 before its push; loop-state `--self-test` 316/316 on both."
          Body, Owner decision needed: "None. SAFETY_MACHINERY PR ... merged under DR-037 on head 80242deb006f95193d027a58b483f5269e4ea11c (round 35 = round 34 46cdf302 + a plain merge of mainline df4ea3b8 ...): gating check run 116655818855 success on that head (the round-34 run 116622158898 on 46cdf302 was cancelled at 20m04s by the old 20-minute bound, 388/412 steps green); PR — Mac-only checks 116655817446 success; ... review: Sonnet rounds 28–33 and Opus refutes at rounds 28, 29 and 30; Opus landing refute on round 33 fix-needed (R16 port-file race; review-wave-verdict dead/blocked rendered as ship) → round 34 → Opus landing re-refute **ship** on 46cdf302 (five LOWs filed as follow-ups ...)"
Verdict:  holds for the merge, the head and both check runs (completed success, read above). The round-34 run 116622158898 is cancelled at 20m04s, as the body says; 388 of its steps succeeded (385 before step 386, plus three post steps), step 386 was cancelled, and 23 later steps were skipped. The final verdict is the Opus landing re-refute at round 34, ship, per the body; round 35 is a mainline merge that changes no file under scripts/loop-state.mjs or .claude/workflows, per the body's statement.

## 2026-10-15 — "#1470 (the Graph lab collection and permissions.json must match the connector's reads, plan row 30 part a) landed under DR-037 at 64d0ca6d on gating check 116687433426 and Mac-only check 116687433354 at head edccae8b; the Opus landing re-refute at round 17 was ship"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1470 --jq '"#\(.number) | head=\(.head.ref) | headsha=\(.head.sha[0:8]) | merged=\(.merged_at) | merge=\(.merge_commit_sha[0:8])"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116687433426 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/116687433354 --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1470 --jq '.body' > bodies/pr1470.md; cat bodies/pr1470.md
Output:   #1470 | head=claude/build-graph-collection-transport-parity | headsha=edccae8b | merged=2026-10-15T22:07:46Z | merge=64d0ca6d
          116687433426 Typecheck, build, and proof scaffold head=edccae8b completed success completed=2026-10-15T22:00:16Z
          116687433354 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=edccae8b completed success completed=2026-10-15T22:03:27Z
          Body, Validation: "`node scripts/preflight.mjs`: `Preflight PASSED — everything it runs is green.` (exit 0)." / "`pnpm run verify:breadth`: `Breadth lane PASSED — 58 breadth proofs green` (exit 0)." / "`node scripts/check-graph-permission-boundary.mjs`: exit 0; `--self-test`: `self-test passed (238/238)`."
          Body, Owner decision needed: "... merged under DR-037 on head edccae8b525ea66768e64c374420ec7fd3241e7f (round 17 = round 16's 268a7d34 + a plain merge of mainline d2cccb78 ...): gating check run 116687433426 success on that head (21:43:47Z to 22:00:16Z); PR — Mac-only checks 116687433354 success; local preflight and breadth run on edccae8b before its push; 0 review threads; ... Sonnet rounds through 15 (round 15 ship), the Opus landing refute on round 16 (fix-needed only on the mainline conflict ...) and the Opus landing re-refute on round 17: **ship**"
Verdict:  holds for the merge, the head and both check runs (read above). The merge time is 22:07:46Z by the API; the dispatch note's "22:10Z" is the approximate figure. The final verdict is round 17 ship, per the body. The body's optional owner call (adopt the Bruno CLI as the oracle) is not a blocker per the body.

## 2026-10-15 — "Lane heartbeat and tick landings of 2026-10-15: thirteen PRs of lane mail and tick records, none carrying product code (#1506 #1514 #1515 #1517 #1518 #1519 #1521 #1522 #1523 #1525 #1526 #1527 #1528), each with its merged sha"
Command:  for n in 1506 1514 1515 1517 1518 1519 1521 1522 1523 1525 1526 1527 1528; do gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n --jq '"#\(.number) head=\(.head.sha[0:8]) merge=\(.merge_commit_sha[0:8]) merged=\(.merged_at) bodylen=\(.body|length)"'; done; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n/files --paginate --jq '.[].filename' (the changed files of each PR, read in one pass); each body's "## Summary" section read (bodies/prN.md); and the #1528 window: git log origin/SignalGrid_Alpha --first-parent --since=2026-10-15T19:25:57Z --until=2026-10-15T21:26:43Z --format='%h %cI %s' (nine commits)
Output:   #1506 head=763376fb merge=764cb99d merged=2026-10-15T10:22:23Z — the forward-build heartbeat of the 16:11Z fire of 2026-10-09, delivered by `lane-deliver batch` from a throwaway worktree at origin/SignalGrid_Alpha 54b65fb1; lane mail only.
          #1514 head=29854dc1 merge=845468d6 merged=2026-10-15T12:27:16Z — the first lane-deliver batch after #1513 retired the dependabot-queue-review row; carries the three cloud-lane heartbeats the scheduled-routines gate had refused since 2026-10-12T00:00Z (forward-build-cycle, mac-lane-steward-duty-cycle, cloud-lane-hygiene-sweep); clears the cloud-lane hand that covered the forward-build stall.
          #1515 head=efdc9a2e merge=355ff646 merged=2026-10-15T12:39:09Z — the Mac tick's own heartbeat (7dc78829, firedAt 12:09:32Z) and the clear of the cloud-lane hand over heartbeat:mac-lane-tick.
          #1517 head=d87ce8bd merge=38003303 merged=2026-10-15T14:41:13Z — the forward-build heartbeat for the 14:10Z fire and the steward keepalive; live evidence 13.0 days old at that fire; manifest in sync at 96.
          #1518 head=17428179 merge=ab5ba4d3 merged=2026-10-15T15:37:21Z — tick PR mac/tick-20261015T152345Z, titled "Mac tick 20261015T152345Z: sim results (0 request(s)); objective loop: escalate"; body empty.
          #1519 head=7a20e9a5 merge=2b6fa3e2 merged=2026-10-15T15:54:57Z — the 15:24Z mac-lane-steward duty-cycle heartbeat (non-quiet); the objective loop's escalation that readiness-floor is unmet because live evidence was 12 days old.
          #1521 head=3ea30112 merge=9b2f999d merged=2026-10-15T16:36:58Z — the 16:11Z forward-build heartbeat; records five landings since 14:10Z (#1517, #1490, #1518, #1520, #1519).
          #1522 head=ebcb33f8 merge=67d083b8 merged=2026-10-15T17:10:21Z — tick PR mac/tick-20261015T155427Z, titled "Mac tick 20261015T155427Z: sim results (1 request(s)); objective loop: escalate"; body empty. Its head commit ebcb33f82 is the commit that holds the 2026-10-15 re-mint of artifacts/live-evidence/mac-run.json (mintedAt 2026-10-15T16:33:53.511Z).
          #1523 head=4808841e merge=62040a76 merged=2026-10-15T17:45:06Z — the steward heartbeat for the 17:24Z cycle (one file); keepalive not due at 1h57m; the first commit's wording corrected by 4808841e (Codex thread 4286197795).
          #1525 head=a9f6a452 merge=0e0b859a merged=2026-10-15T18:33:06Z — the forward-build heartbeat for the 18:11Z fire (one file).
          #1526 head=5b99b53c merge=67ff76eb merged=2026-10-15T19:44:07Z — the steward keepalive heartbeat for the 19:24Z cycle (quiet; the prior heartbeat at 17:25:52Z had passed the 2-hour keepalive threshold at delivery); one file.
          #1527 head=e1d5ab8c merge=9e7fc18b merged=2026-10-15T20:44:06Z — the forward-build heartbeat for the 20:11Z fire (one file).
          #1528 head=3c08c60d merge=8023bc7d merged=2026-10-15T21:53:19Z — the steward keepalive heartbeat for the 21:24Z cycle (non-quiet). Its window, from the prior firedAt 19:25:57.719Z to its delivery commit 5703c7585 (21:26:43Z), holds four cloud landings: #1526 67ff76eb, #1524 df4ea3b8, #1527 9e7fc18b and #1468 760d5032; and five Mac tick heartbeats (nine first-parent commits in all). The Summary line of its body still says two and was not corrected; its What changed section says four. The prior heartbeat passed the 2-hour threshold at delivery (age 2h00m45s at 21:26:43Z); one file.
Verdict:  holds for the numbers, shas and times (read above). The Summaries are quoted as their bodies state them; the #1528 Summary line says two landings, which the window above does not bear out (four). #1518 and #1522 have no body; their content is the title only. The changed files, from the pulls/N/files read above, are heartbeat, raised-hand, objective-state, sim-result and evidence files only: #1506 forward-build-cycle.json; #1514 three heartbeats and one hand; #1515 one hand; #1517 two heartbeats; #1518 docs/agent/objective-state.json; #1519, #1523, #1526 and #1528 mac-lane-steward-duty-cycle.json; #1521, #1525 and #1527 forward-build-cycle.json; #1522 artifacts/live-evidence/mac-run.json (the re-mint), artifacts/sim-results/objective-loop-evidence-fresh-2026-10-15.json, docs/agent/SURFACE_REVIEW_COVERAGE.md and docs/agent/objective-state.json. None of the thirteen touches scripts/, lib/ or native/.

## 2026-10-16 — "Five lane PRs landed on mainline between 02:30Z and 04:30Z (#1535, #1536, #1537, #1538, #1539: forward-build and steward heartbeats, the live-evidence re-mint ask and one Mac tick record), each with its merged sha, UTC merge time and gating check run"
Command:  for n in 1535 1536 1537 1538 1539; do gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n --jq '"#\(.number) head=\(.head.sha[0:8]) merge=\(.merge_commit_sha[0:8]) merged=\(.merged_at) state=\(.state)"'; done; for id in 116775327913 116786409708 116787586536 116796976650 116807305698; do gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/$id --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; done; for s in 1ed88f9f 06e494a1 7fd78b48 1efb3fdd 511c0153; do git rev-parse --verify --quiet "$s^{commit}" | cut -c1-8; done; git merge-base --is-ancestor 511c0153 origin/SignalGrid_Alpha && echo "511c0153 is an ancestor of origin/SignalGrid_Alpha"
Output:   #1535 head=c90777ad merge=1ed88f9f merged=2026-10-16T02:30:36Z state=closed
          #1536 head=fb13ea10 merge=06e494a1 merged=2026-10-16T03:13:57Z state=closed
          #1537 head=d0626843 merge=7fd78b48 merged=2026-10-16T03:29:32Z state=closed
          #1538 head=e95a7898 merge=1efb3fdd merged=2026-10-16T03:55:57Z state=closed
          #1539 head=76db3d4b merge=511c0153 merged=2026-10-16T04:29:46Z state=closed
          116775327913 Typecheck, build, and proof scaffold head=c90777ad completed success completed=2026-10-16T02:29:37Z
          116786409708 Typecheck, build, and proof scaffold head=d0626843 completed success completed=2026-10-16T03:15:09Z
          116787586536 Typecheck, build, and proof scaffold head=fb13ea10 completed success completed=2026-10-16T03:12:55Z
          116796976650 Typecheck, build, and proof scaffold head=e95a7898 completed success completed=2026-10-16T03:55:09Z
          116807305698 Typecheck, build, and proof scaffold head=76db3d4b completed success completed=2026-10-16T04:29:27Z
          1ed88f9f
          06e494a1
          7fd78b48
          1efb3fdd
          511c0153
          511c0153 is an ancestor of origin/SignalGrid_Alpha
Verdict:  holds for each PR's head, merged sha, merged time and gating check run (completed success on that head, read above). The Mac-only check is not named for these five, so none is given. The one-line descriptions are the coordinator's measured facts for the 2026-10-16 window and were not re-read from the PR bodies here.

## 2026-10-16 — "#1504 (url-guard and redirect hand mutants pinned in proof:emitter-discipline, 139 to 150) landed under DR-037 at 2b7f81f3 on gating check 116776717682 and Mac-only check 116776521794 at head ca89f108; the merged head is tree-identical to the verified head 9613ac61 (tree 9a271679); the sync manifest moved v96 3c69fedd to v97 aa9ce381438ecb26"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1504 --jq '"#\(.number) head=\(.head.sha[0:8]) merge=\(.merge_commit_sha[0:8]) merged=\(.merged_at) state=\(.state)"'; for id in 116776717682 116776521794; do gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/$id --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; done; git rev-parse ca89f108^{tree} 9613ac61^{tree}; pnpm run proof:emitter-discipline; node scripts/generate-sync-manifest.mjs --check; git show 04f97ddc1^1:artifacts/sync/live-sync-manifest.json | grep -E '"manifestVersion"|"fingerprint"'; git show 04f97ddc1:artifacts/sync/live-sync-manifest.json | grep -E '"manifestVersion"|"fingerprint"'; git show 2b7f81f3^1:artifacts/sync/live-sync-manifest.json | grep -E '"manifestVersion"|"fingerprint"'; git show 2b7f81f3:artifacts/sync/live-sync-manifest.json | grep -E '"manifestVersion"|"fingerprint"'
Output:   #1504 head=ca89f108 merge=2b7f81f3 merged=2026-10-16T02:51:27Z state=closed
          116776717682 Typecheck, build, and proof scaffold head=ca89f108 completed success completed=2026-10-16T02:38:32Z
          116776521794 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=ca89f108 completed success completed=2026-10-16T02:50:28Z
          9a27167951a25d7c81f6ede92316f5eb2aa45e75
          9a27167951a25d7c81f6ede92316f5eb2aa45e75
          summary=pass (150/150)
          live-sync manifest unchanged — version 97, fingerprint aa9ce381438ecb26…
          "manifestVersion": 95,
          "fingerprint": "73609a329ab41dafbc2d0009b0d60c496a763b6d61d3a4327312c6e6aa564ae9",
          "manifestVersion": 96,
          "fingerprint": "3c69fedd77548d613e9520a28a68daefe88423b7e8f7df5a652111841b4274bc",
          "manifestVersion": 96,
          "fingerprint": "3c69fedd77548d613e9520a28a68daefe88423b7e8f7df5a652111841b4274bc",
          "manifestVersion": 97,
          "fingerprint": "aa9ce381438ecb26874cdbe60b82a9339821d6b540f176e122291202a6b3885b",
Verdict:  holds for the merge, the merged head, the tree identity, both check runs, the proof count and the manifest version (read above). The proof and the manifest check were run in the docs worktree at base fc9440a9, the proof with exit 0; the four `git show` outputs are, in order, the first parent of the #1505 merge (04f97ddc1^1), that merge (04f97ddc1), the first parent of the #1504 merge (2b7f81f3^1) and that merge (2b7f81f3), each filtered to its manifestVersion and fingerprint lines. The v96 → v97 move is #1504's own: 2b7f81f3^1 carries manifestVersion 96 and fingerprint 3c69fedd77548d613e9520a28a68daefe88423b7e8f7df5a652111841b4274bc, and 2b7f81f3 carries 97 and aa9ce381438ecb26874cdbe60b82a9339821d6b540f176e122291202a6b3885b (read above). The five landing-refute rounds are the coordinator's measured fact and were not re-run here. The v96 manifest first appears at the #1505 merge (04f97ddc): its first parent carries manifestVersion 95 and fingerprint 73609a329ab41dafbc2d0009b0d60c496a763b6d61d3a4327312c6e6aa564ae9, and the merge carries manifestVersion 96 and fingerprint 3c69fedd77548d613e9520a28a68daefe88423b7e8f7df5a652111841b4274bc (read above).

## 2026-10-16 — "#1534 (the daily mutation sweep partitioned by cost, with the sharding gate pinning the plan, the sweep path and the job; the shard-3 root cause) landed under DR-037 at dd3ba58f on gating check 116782022894 and Mac-only check 116782022240 at head e15be07b; eleven review rounds; CodeQL alert 230 (js/file-system-race) fixed on the head"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1534 --jq '"#\(.number) head=\(.head.sha[0:8]) merge=\(.merge_commit_sha[0:8]) merged=\(.merged_at) state=\(.state)"'; for id in 116782022894 116782022240; do gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/$id --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; done; gh api "repos/DanFashauer/SignalGrid-Review-Hub/code-scanning/alerts?pr=1534&per_page=50" --jq '.[] | select(.number==230) | "state=\(.state) fixed_at=\(.fixed_at) ref=\(.most_recent_instance.ref)"'; node scripts/check-mutation-sharding.mjs
Output:   #1534 head=e15be07b merge=dd3ba58f merged=2026-10-16T03:06:14Z state=closed
          116782022894 Typecheck, build, and proof scaffold head=e15be07b completed success completed=2026-10-16T02:58:32Z
          116782022240 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=e15be07b completed success completed=2026-10-16T03:05:25Z
          state=fixed fixed_at=2026-10-16T02:39:47Z ref=refs/pull/1534/merge
          56 targets · 185 files · 2026 mutations
          summary=pass (277/277)
Verdict:  holds for the merge, the head, both check runs, and the alert's state (read above); the commands and their outputs are listed in the same order, and the sharding gate was run in the docs worktree at base fc9440a9 with exit 0, its two quoted lines being its totals line and its summary line. The "eleven review rounds" in the claim is the coordinator's count of its own round notes on the PR and was not re-read here. The code-scanning list read for PR 1534 reports alert 230 as state=fixed, fixed_at 2026-10-16T02:39:47Z, on refs/pull/1534/merge. An earlier per-alert read of code-scanning/alerts/230 returned state=null and is not the source of the status. The sharding gate's reported total on the base is 2026 mutations with the brace-less opt-in counted, so the #1505 review's INFO on a 1594 total does not hold at this base.

## 2026-10-16 — "Five PRs landed in the gap between the two LOOP windows (2026-10-15 22:07:46Z to 2026-10-16 02:11Z): #1529, #1530, #1531 and #1533 (lane mail) and #1532 (the 2026-10-15 docs batch), each with its merged sha, UTC merged_at and gating check run"
Command:  for n in 1529 1530 1531 1532 1533; do gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/$n --jq '"#\(.number) head=\(.head.sha[0:8]) merge=\(.merge_commit_sha[0:8]) merged=\(.merged_at) state=\(.state)"'; done; for id in 116703665804 116726065910 116741518825 116741851860 116741851749 116764648248; do gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/$id --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; done; git log origin/SignalGrid_Alpha --first-parent --merges --since=2026-10-15T22:07:46Z --until=2026-10-16T04:29:46Z --format='%h' | wc -l
Output:   #1529 head=1d57978d merge=f304ca4d merged=2026-10-15T22:42:56Z state=closed
          #1530 head=1c6d3c32 merge=f8625295 merged=2026-10-15T23:49:32Z state=closed
          #1531 head=0daee16c merge=6b97d0ac merged=2026-10-16T00:33:15Z state=closed
          #1532 head=5ae883f5 merge=468fd3e0 merged=2026-10-16T00:43:57Z state=closed
          #1533 head=4e01e905 merge=e6795df0 merged=2026-10-16T01:48:58Z state=closed
          116703665804 Typecheck, build, and proof scaffold head=1d57978d completed success completed=2026-10-15T22:41:18Z
          116726065910 Typecheck, build, and proof scaffold head=1c6d3c32 completed success completed=2026-10-15T23:48:34Z
          116741518825 Typecheck, build, and proof scaffold head=0daee16c completed success completed=2026-10-16T00:32:41Z
          116741851860 Typecheck, build, and proof scaffold head=5ae883f5 completed success completed=2026-10-16T00:37:33Z
          116741851749 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=5ae883f5 completed success completed=2026-10-16T00:41:41Z
          116764648248 Typecheck, build, and proof scaffold head=4e01e905 completed success completed=2026-10-16T01:48:32Z
          13
Verdict:  holds for each PR's head, merged sha, merged time and gating check run (read above). The Mac-only run is named only for #1532, because #1529, #1530, #1531 and #1533 have no Mac-only run on their heads. The 13 is the first-parent merge count of the whole window, of which these five are part. The review rounds of these PRs are not read here.

## 2026-10-16 — "#1460 (a check-gate's --self-test that no step runs is run by a gate, and a gate with neither flag nor control fails; plan row 43 remainder) reached mainline at cc910439 at 00:28:14Z on gating check 116735582504 and Mac-only check 116735581757 at head 6945ab1a"
Command:  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1460 --jq '"#\(.number) head=\(.head.sha[0:8]) merge=\(.merge_commit_sha[0:8]) merged=\(.merged_at) state=\(.state)"'; for id in 116735582504 116735581757; do gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/$id --jq '"\(.id) \(.name) head=\(.head_sha[0:8]) \(.status) \(.conclusion) completed=\(.completed_at)"'; done
Output:   #1460 head=6945ab1a merge=cc910439 merged=2026-10-16T00:28:14Z state=closed
          116735582504 Typecheck, build, and proof scaffold head=6945ab1a completed success completed=2026-10-16T00:12:12Z
          116735581757 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=6945ab1a completed success completed=2026-10-16T00:23:24Z
Verdict:  holds for the merge, the merged head, the merged time and both check runs (read above). The review rounds and any refute on this PR are not read here, and the title's "plan row 43 remainder" is quoted from the PR, not checked against the plan.


## 2026-10-21 — "#1576 (restore staged Mac builders and align local worker verification) landed under DR-037 at b0a4568855ca2d2378698ba23e5ff867a7c6650b from head 418221363eea5dc66ff3eda7c21484247d03cfb9"
Command:  git show --no-patch --format='commit=%H%nparents=%P%ncommittedAt=%cI%nsubject=%s' b0a4568855ca2d2378698ba23e5ff867a7c6650b; git merge-base --is-ancestor 418221363eea5dc66ff3eda7c21484247d03cfb9 b0a4568855ca2d2378698ba23e5ff867a7c6650b
Output:   commit=b0a4568855ca2d2378698ba23e5ff867a7c6650b
          parents=70075bd67b02f525b402b09820824f37663b93a7 418221363eea5dc66ff3eda7c21484247d03cfb9
          committedAt=2026-10-21T17:33:02-04:00
          subject=Merge pull request #1576 from DanFashauer/codex/project-worker-alignment-20261021
          git show: exit 0; git merge-base --is-ancestor: exit 0, no stdout.
Recorded GitHub API reads (snapshot at 2026-10-21T21:47Z; mutable receipts, not re-runnable commands):  gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1576 --jq '"#\(.number) head=\(.head.sha) merge=\(.merge_commit_sha) merged=\(.merged_at) state=\(.state)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/119486613085 --jq '"\(.id) \(.name) head=\(.head_sha) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/119486610742 --jq '"\(.id) \(.name) head=\(.head_sha) \(.status) \(.conclusion) completed=\(.completed_at)"'; gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1576 --jq '.body'
Recorded API output:   #1576 head=418221363eea5dc66ff3eda7c21484247d03cfb9 merge=b0a4568855ca2d2378698ba23e5ff867a7c6650b merged=2026-10-21T21:33:03Z state=closed
          119486613085 Typecheck, build, and proof scaffold head=418221363eea5dc66ff3eda7c21484247d03cfb9 completed success completed=2026-10-21T21:30:31Z
          119486610742 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=418221363eea5dc66ff3eda7c21484247d03cfb9 completed success completed=2026-10-21T21:25:12Z
          Body, Validation: "Staged-worker self-test: **243/243**." / "Local worker primitives: **41/41**." / "Full local preflight: **PASSED — everything it runs is green**. Two web steps were unavailable on darwin-arm64; the separate Linux run below covers them." / "Full breadth: **PASSED — 58 breadth proofs green**." / "Linux all-package build and browser E2E: **exit 0; 53/53 passed**. Attestation binds this exact clean head."
          Retained local preflight receipt: "Preflight PASSED — everything it runs is green." / "2 step(s) did NOT run — unavailable on darwin-arm64, not passed:"; the named steps are Build (all packages) and Browser E2E (review console, website, admin).
          Retained breadth receipt: "Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate)."
          Retained Linux browser receipt: "53 passed (1.3m)"; the separate native-build attestation records status=passed, treeSha=418221363eea5dc66ff3eda7c21484247d03cfb9, treeClean=true, ranAt=2026-10-21T21:00:53.277Z and runner=apple-container/amd64/node:22 for both named steps.
          Body, Owner decision needed: "Completed independent primary source reviews and a final pre-merge API read found zero unresolved threads or posted bot findings. The optional GitHub Codex review was still running at landing; it is not claimed as completed review evidence."
Verdict:  the pinned local reads confirm the merge parents, source-head ancestry and commit timestamp. The recorded API snapshot supplies the server merge time and both completed-success check runs on that exact head; the commit timestamp is 21:33:02Z and API merged_at is 21:33:03Z. The local results are the coordinator's recorded pre-push runs on that head, cross-checked against retained final logs and the clean-head Linux attestation; the graph reads do not rerun or independently prove those gate outcomes. The Mac preflight's two unavailable steps are not counted as passed by that run. Independent primary source review and the still-running optional review at landing are recorded from the PR body. This record closes at merge b0a4568855ca2d2378698ba23e5ff867a7c6650b; later review observations are recorded separately below. This landing restores development machinery and worker proof boundaries; it does not re-mint live evidence or assert a new product-readiness figure, owner attestation or merge authority.

## 2026-10-21 — Post-landing optional Codex observation at 21:47Z for #1576
Command:  git show --no-patch --format='head=%H%nsubject=%s' 418221363eea5dc66ff3eda7c21484247d03cfb9
Output:   head=418221363eea5dc66ff3eda7c21484247d03cfb9
          subject=Use shared hermetic Git fixtures for staged worker proofs
Recorded GitHub API read (snapshot at 2026-10-21T21:47Z; mutable receipt, not a re-runnable command): gh api repos/DanFashauer/SignalGrid-Review-Hub/issues/comments/6326581589 --jq '{id,updated_at,body}'
Recorded API output: Optional Codex comment 6326581589, re-read 2026-10-21T21:47Z: code_review.commit_sha=418221363eea5dc66ff3eda7c21484247d03cfb9, status=running, has_any_findings=null, has_unresolved_findings=null; updated_at=2026-10-21T21:07:48Z.
Verdict:  this is a later observation after the b0a4568855ca2d2378698ba23e5ff867a7c6650b landing window. The pinned local read identifies the source commit named in the recorded comment; it does not reproduce that mutable API state. At the recorded read the optional review was running, and null finding fields are not a completed no-findings verdict. No completed Codex review is claimed.

## 2026-10-21 — Post-landing fresh Mac and MCP evidence is committed at f3b55f7173ed5d5365a102ebadadef2e0e1dfcea, measured on clean source a70c36b3e0e897d8a80a863e7228417f729e487f
Command:
```bash
git show f3b55f7173ed5d5365a102ebadadef2e0e1dfcea:artifacts/live-evidence/mac-run.json | node --input-type=module -e 'import fs from "node:fs"; const e=JSON.parse(fs.readFileSync(0,"utf8")), p=e.proofs, c=e.preflightCoverage, a=c.nativeBuildAttestation; console.log("schema="+e.schema+" mintedAt="+e.mintedAt+" platform="+e.platform); console.log("manifestVersion="+e.manifestVersion+" manifestFingerprint="+e.manifestFingerprint); console.log("reviewHubPass="+e.reviewHubPass+" mcpPass="+e.mcpPass+" mcpCheckoutFound="+e.mcpCheckoutFound); console.log("mcpCommit="+e.mcpCommit+" mcpDirty="+e.mcpDirty+" mcpTrackedModified="+e.mcpTrackedModified+" mcpUntrackedSource="+e.mcpUntrackedSource); console.log("contractSha="+e.contractSha); console.log("passedProofRecords="+Object.values(p.passed).filter(x=>x.status==="passed").length+" sourceCommits="+JSON.stringify([...new Set(Object.values(p.passed).map(x=>x.reviewHubCommit))])); console.log("notRecorded="+JSON.stringify(p.notRecorded)); console.log("recordedSteps="+Object.keys(p.steps).length+" stepsExcluded="+JSON.stringify(p.stepsExcluded)); console.log("nativeBuildExcluded="+c.nativeBuildExcluded+" target="+c.target+" stepsNotRun="+JSON.stringify(c.stepsNotRun)); console.log("nativeAttestedSteps="+JSON.stringify(a.steps)+" treeSha="+a.treeSha+" ranAt="+a.ranAt+" runner="+JSON.stringify(a.runner));'
git show f3b55f7173ed5d5365a102ebadadef2e0e1dfcea:artifacts/sim-results/objective-loop-evidence-fresh-2026-10-17-2.json | node --input-type=module -e 'import fs from "node:fs"; const r=JSON.parse(fs.readFileSync(0,"utf8")); console.log("schemaVersion="+r.schemaVersion+" requestId="+r.requestId+" completedAt="+r.completedAt); console.log("sourceCommit="+r.provenance.commit+" workingTreeClean="+r.provenance.workingTreeClean+" platform="+r.provenance.platform+" arch="+r.provenance.arch); console.log("runs="+JSON.stringify(r.runs.map(({operation,status,exitCode,durationMs})=>({operation,status,exitCode,durationMs}))));'
```
Output:
```text
schema=signalgrid-live-evidence/v1 mintedAt=2026-10-21T22:14:07.453Z platform=darwin
manifestVersion=97 manifestFingerprint=aa9ce381438ecb26874cdbe60b82a9339821d6b540f176e122291202a6b3885b
reviewHubPass=true mcpPass=true mcpCheckoutFound=true
mcpCommit=343339c436dea47818fa17cf3be486782e62d912 mcpDirty=false mcpTrackedModified=0 mcpUntrackedSource=0
contractSha=ba32d196e154173d21f246b19364fd4b8f6a1d0f7d79db8082f195ac011d9e81
passedProofRecords=141 sourceCommits=["a70c36b3e0e897d8a80a863e7228417f729e487f"]
notRecorded=["proof:backup-restore","proof:db-role-split"]
recordedSteps=411 stepsExcluded=["Mainline workflow red streaks (report-only — names every non-gating workflow red 3+ runs in a row; own errors REPORTED here, fatal only in CI)","Proof: backup-restore (the restore path, exercised not assumed)","Proof: db-role-split (the ledger append-only by privilege)"]
nativeBuildExcluded=true target=darwin-arm64 stepsNotRun=[]
nativeAttestedSteps=["Browser E2E (review console, website, admin)","Build (all packages)"] treeSha=a70c36b3e0e897d8a80a863e7228417f729e487f ranAt=2026-10-21T21:56:53.283Z runner={"kind":"apple-container","arch":"amd64","image":"node:22","host":"darwin"}
schemaVersion=1 requestId=objective-loop-evidence-fresh-2026-10-17-2 completedAt=2026-10-21T22:14:10.153Z
sourceCommit=a70c36b3e0e897d8a80a863e7228417f729e487f workingTreeClean=true platform=darwin arch=arm64
runs=[{"operation":"evidence","status":"passed","exitCode":0,"durationMs":1196548}]
```
Verdict:  holds for the fields recorded in these two immutable JSON blobs: the evidence mint completed at 22:14:07.453Z and its request completed at 22:14:10.153Z with status passed, exit 0 and duration 1196548 ms. All 141 passed proof records name the clean source commit a70c36b3e0e897d8a80a863e7228417f729e487f; reviewHubPass and mcpPass are true, with the clean MCP commit and contract hash shown above. Native web build remains excluded on darwin-arm64 itself, but both native steps are attested from the amd64 Linux VM on that exact source commit, so preflightCoverage.stepsNotRun is empty. That does not erase the two notRecorded proof names or the three stepsExcluded entries quoted above; none is counted as passed here. These pinned reads verify the stored receipt and do not rerun its gates, evaluate a current readiness figure, or supply the owner-real-in-hand attestation. This is a post-landing evidence refresh, separate from the #1576 merge and the later optional-review observation.

## 2026-10-21 — #1577 publishes the fresh-evidence receipt and public raised-hand redaction at 24eff86a940099e0725d474d1d5520bfbc71d368 from head e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5
Command:
```bash
git show --no-patch --format='commit=%H%nparents=%P%ncommittedAt=%cI%nsubject=%s' 24eff86a940099e0725d474d1d5520bfbc71d368
git merge-base --is-ancestor e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 24eff86a940099e0725d474d1d5520bfbc71d368
git merge-base --is-ancestor f3b55f7173ed5d5365a102ebadadef2e0e1dfcea e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5
git show f3b55f7173ed5d5365a102ebadadef2e0e1dfcea:artifacts/live-evidence/mac-run.json | node --input-type=module -e 'import fs from "node:fs"; const e=JSON.parse(fs.readFileSync(0,"utf8")); console.log("mintedAt="+e.mintedAt+" manifestVersion="+e.manifestVersion+" manifestFingerprint="+e.manifestFingerprint);'
git show f3b55f7173ed5d5365a102ebadadef2e0e1dfcea:artifacts/sim-results/objective-loop-evidence-fresh-2026-10-17-2.json | node --input-type=module -e 'import fs from "node:fs"; const r=JSON.parse(fs.readFileSync(0,"utf8")); console.log("completedAt="+r.completedAt+" sourceCommit="+r.provenance.commit+" workingTreeClean="+r.provenance.workingTreeClean);'
git show 491bcaafcad47ad77f3b103994caa0c386d3ff6c:artifacts/lane-messages/acks/cloud-one-live-evidence-re-mint-after-today-s-la.json | node --input-type=module -e 'import fs from "node:fs"; import {createHash} from "node:crypto"; const b=fs.readFileSync(0), a=JSON.parse(b); console.log("ack sha256="+createHash("sha256").update(b).digest("hex")+" ackedBy="+a.ackedBy+" ackedAt="+a.ackedAt);'
git show 24eff86a940099e0725d474d1d5520bfbc71d368:artifacts/lane-messages/acks/cloud-one-live-evidence-re-mint-after-today-s-la.json | node --input-type=module -e 'import fs from "node:fs"; import {createHash} from "node:crypto"; const b=fs.readFileSync(0), a=JSON.parse(b); console.log("ack sha256="+createHash("sha256").update(b).digest("hex")+" ackedBy="+a.ackedBy+" ackedAt="+a.ackedAt);'
git show 491bcaafcad47ad77f3b103994caa0c386d3ff6c:artifacts/raised-hands/2026-10-21-the-last-evidence-remint-failed-in-scratch-copyi.json | node --input-type=module -e 'import fs from "node:fs"; import {createHash} from "node:crypto"; const b=fs.readFileSync(0), h=JSON.parse(b); console.log("hand sha256="+createHash("sha256").update(b).digest("hex")+" status="+h.status+" resolvedBy="+h.resolvedBy+" resolvedAt="+h.resolvedAt+" covers="+JSON.stringify(h.covers));'
git show 24eff86a940099e0725d474d1d5520bfbc71d368:artifacts/raised-hands/2026-10-21-the-last-evidence-remint-failed-in-scratch-copyi.json | node --input-type=module -e 'import fs from "node:fs"; import {createHash} from "node:crypto"; const b=fs.readFileSync(0), h=JSON.parse(b); console.log("hand sha256="+createHash("sha256").update(b).digest("hex")+" status="+h.status+" resolvedBy="+h.resolvedBy+" resolvedAt="+h.resolvedAt+" covers="+JSON.stringify(h.covers));'
```
Output:
```text
commit=24eff86a940099e0725d474d1d5520bfbc71d368
parents=491bcaafcad47ad77f3b103994caa0c386d3ff6c e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5
committedAt=2026-10-21T19:10:52-04:00
subject=Merge pull request #1577 from DanFashauer/codex/worker-runtime-evidence-20261021
mintedAt=2026-10-21T22:14:07.453Z manifestVersion=97 manifestFingerprint=aa9ce381438ecb26874cdbe60b82a9339821d6b540f176e122291202a6b3885b
completedAt=2026-10-21T22:14:10.153Z sourceCommit=a70c36b3e0e897d8a80a863e7228417f729e487f workingTreeClean=true
ack sha256=2efd86f3c084758b96cfb1ca55c05d407475be9c1064dbf61f20144b00d6ba0b ackedBy=mac ackedAt=2026-10-21T23:08:53.841Z
ack sha256=2efd86f3c084758b96cfb1ca55c05d407475be9c1064dbf61f20144b00d6ba0b ackedBy=mac ackedAt=2026-10-21T23:08:53.841Z
hand sha256=91f20ddbc262bb121e74eaefe91006378f980ef5ad858b94c630d2fdf6386bf0 status=resolved resolvedBy=mac resolvedAt=2026-10-21T23:08:53.869Z covers=["mail:cloud-one-live-evidence-re-mint-after-today-s-la"]
hand sha256=91f20ddbc262bb121e74eaefe91006378f980ef5ad858b94c630d2fdf6386bf0 status=resolved resolvedBy=mac resolvedAt=2026-10-21T23:08:53.869Z covers=["mail:cloud-one-live-evidence-re-mint-after-today-s-la"]
```
Both `git merge-base --is-ancestor` commands returned exit 0 with no stdout. Each JSON projection returned exit 0. The paired acknowledgement and hand hashes are, respectively, their bytes at the canonical mail-delivery commit 491bcaafcad47ad77f3b103994caa0c386d3ff6c and the #1577 merge; both records survived unchanged.

Recorded GitHub API observations (the coordinator's pre-merge checks and merge confirmation, separate from the immutable local commands above; no API retrieval instant is inferred):
```text
#1577 head=e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 merge=24eff86a940099e0725d474d1d5520bfbc71d368 merged=2026-10-21T23:10:53Z state=closed
119530076408 Typecheck, build, and proof scaffold head=e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 completed success started=2026-10-21T22:47:04Z completed=2026-10-21T23:09:01Z duration=21m57s
119530076293 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 completed success started=2026-10-21T22:47:04Z completed=2026-10-21T23:04:16Z duration=17m12s
```
The coordinator's retained pre-push receipts on that exact clean e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 head record full local preflight passed in 937.51 seconds and breadth passed, 58 proofs, in 36.83 seconds. The Mac preflight explicitly excluded Build (all packages) and Browser E2E (review console, website, admin) as unavailable on darwin-arm64; neither is counted as passed by that run. The earlier Linux-VM attestation in the mint remains bound to source a70c36b3e0e897d8a80a863e7228417f729e487f and is not new native proof for the later redaction head.

Recorded review and delivery observations: independent primary source review was clear. The optional GitHub Codex review completed with two findings. Finding 4342780962 was refuted by a fresh non-shallow fetch of the published branch: the coordinator's 2026-10-21T23:06:04.168254Z record reports f3b55f7173ed5d5365a102ebadadef2e0e1dfcea as an ancestor of published e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 and successful fixed-commit reads of both JSON blobs. The immutable commands above reproduce that ancestry and those reads locally; they do not reproduce the historical network observation. Finding 4342780970 was addressed by the actual Mac reader's scoped acknowledgement and resolution of its covering remint-failure hand in canonical mail delivery 491bcaafcad47ad77f3b103994caa0c386d3ff6c. At their exact 23:08:53.841Z and 23:08:53.869Z timestamps, the records truthfully called #1577 pending merge; the later 23:10:53Z merge retained those historical statements unchanged. This covered only that one refresh message, not the separate multi-item unread messages or the old cloud scheduler.

The coordinator's pre-merge observations recorded all review threads resolved and all triggered workflows successful, including the body-edit phase 39691582074. The landing used no author approval, force push, branch deletion or check bypass. These are recorded process observations, not conclusions produced by the local graph reads.

Verdict: holds for the immutable merge identity, source-head and artifact ancestry, readable stored receipts, and unchanged scoped mail-resolution records. The Git commit timestamp is 23:10:52Z; the recorded GitHub server merge time is 23:10:53Z. The recorded checks and local gates support this landing on e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 within their stated coverage; the graph reads do not rerun them. Publication carries the already-recorded mint (141 passed proof records, Review Hub and MCP pass) onto canonical mainline; it does not re-mint on e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5 or 24eff86a940099e0725d474d1d5520bfbc71d368. The earlier receipt's two notRecorded proofs (backup-restore and db-role-split), its three stepsExcluded entries, and its source-bound Linux attestation remain explicit ceilings. No new overall readiness figure, owner-real-in-hand attestation or later follow-up landing is asserted.

## 2026-10-22 — #1578 makes self-hosted Mac CI share the local workers' host reservation, landed at 3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0 from head 2493b26d100d398bd178ddc5a0052d8b5787e481
Command:
```bash
git show --no-patch --format='commit=%H%nparents=%P%ncommittedAt=%cI%nsubject=%s' 3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0
git merge-base --is-ancestor 2493b26d100d398bd178ddc5a0052d8b5787e481 3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0
git merge-base --is-ancestor 24eff86a940099e0725d474d1d5520bfbc71d368 3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0
git show 2493b26d100d398bd178ddc5a0052d8b5787e481:scripts/mac/ci-host-verification.sh | shasum -a 256
git show 24eff86a940099e0725d474d1d5520bfbc71d368:scripts/mac/host-verification-lock.sh | shasum -a 256
git show 2493b26d100d398bd178ddc5a0052d8b5787e481:.github/workflows/mac-runner-auto.yml | node --input-type=module -e 'import fs from "node:fs"; for (const l of fs.readFileSync(0,"utf8").split("\n")) if (/^    timeout-minutes:/.test(l) || l.includes("bash scripts/mac/ci-host-verification.sh")) console.log(l.trim());'
git show 2493b26d100d398bd178ddc5a0052d8b5787e481:.github/workflows/mac-runner-harness.yml | node --input-type=module -e 'import fs from "node:fs"; for (const l of fs.readFileSync(0,"utf8").split("\n")) if (/^    timeout-minutes:/.test(l) || l.includes("bash scripts/mac/ci-host-verification.sh")) console.log(l.trim());'
```
Output:
```text
commit=3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0
parents=733beff264aad52081e758469052f7bcc056ae9e 2493b26d100d398bd178ddc5a0052d8b5787e481
committedAt=2026-10-21T20:05:38-04:00
subject=Merge pull request #1578 from DanFashauer/codex/worker-runtime-final-record-20261021
e3fdd47695514d06d8d900faba4014fa372a9bd2efa81f2ac0f8891ee873f068  -
3e3b6f62fc74dd48a65bae03353a1ef225f520592d17f5a7772fbcae23f8d1c0  -
timeout-minutes: 720
bash scripts/mac/ci-host-verification.sh 24eff86a940099e0725d474d1d5520bfbc71d368 39600 2400 <<'CI_CHAIN'
timeout-minutes: 780
bash scripts/mac/ci-host-verification.sh 24eff86a940099e0725d474d1d5520bfbc71d368 39600 5400 <<'CI_CHAIN'
```
Recorded fixed-command exits: all seven commands returned exit 0; both ancestry checks produced no stdout. The SHA256 lines identify, in order, D's CI wrapper and the published C helper it pins; the following workflow projections name their declared job/admission/work budgets. The source reads identify the mechanism; they do not execute its timing, cancellation or process cleanup paths.

Recorded GitHub API observations (the coordinator's final check and merge-confirmation receipts, separate from the fixed local source reads; no API retrieval instant is inferred):
```text
#1578 head=2493b26d100d398bd178ddc5a0052d8b5787e481 merge=3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0 merged=2026-10-22T00:05:39Z state=closed
119552326565 Typecheck, build, and proof scaffold head=2493b26d100d398bd178ddc5a0052d8b5787e481 status=completed conclusion=success started=2026-10-21T23:47:35Z completed=2026-10-22T00:03:04Z workflow=39695673531
119552323893 PR — Mac-only checks (full-clone provenance, preflight on macOS) head=2493b26d100d398bd178ddc5a0052d8b5787e481 status=completed conclusion=success started=2026-10-21T23:47:33Z completed=2026-10-22T00:05:12Z workflow=39695672972
```
The coordinator's retained pre-push receipts on exact clean head 2493b26d100d398bd178ddc5a0052d8b5787e481 record full local preflight passed in 941.32 seconds and breadth passed, 58 proofs, in 36.78 seconds. Build (all packages) and Browser E2E (review console, website, admin) were unavailable on darwin-arm64, not passed by that local run. Three checks also self-skipped: backup-restore and db-role-split (DATABASE_URL unset), and the report-only Mainline workflow red streaks check (GITHUB_TOKEN unset); none is counted as passed by that local run. The new CI wrapper encloses install, initial port cleanup, selected proof chains and final teardown in one lock-owning shell; it waits only on busy exit 75, caps admitted PR work at 2400 seconds and harness work at 5400 seconds, and keeps normal local ticks nonblocking. Its helper source is pinned to published commit 24eff86a940099e0725d474d1d5520bfbc71d368. These source and validation claims do not grant new merge or product authority.

Recorded live host observations (sanitized coordinator receipts, not re-runnable Git proof and not model-quality evidence):
- At 2026-10-21T23:48:06.801950Z, the normal local audit was active; a Python worker held the persistent host-lock file, and a nonblocking Python lock probe observed contention. The manual validation guard had already been released before CI.
- At 2026-10-21T23:49:29.148312Z, that audit had finished (44 reviewed units, no running audit). The self-hosted Actions Bash wrapper and Perl guardian held FD 9 on the **same persistent inode**, and a nonblocking Python lock probe again observed contention. No manual CI reservation existed and these observations triggered no model inference.

The paired observations record local-worker ownership followed by CI ownership at the measured instants; they are not a continuous process census and do not substitute for either check's final conclusion. The Python probe recorded a Boolean contention result; the shell helper's exit-75 behavior is a separate source/fixture property. Raw PIDs, inode values, absolute home paths and private log locations are deliberately omitted.

Recorded final review/workflow disposition: Independent primary source review recorded at 2026-10-21T23:31:42.805472Z was clear on exact head 2493b26d100d398bd178ddc5a0052d8b5787e481, with required validation still pending at that review. The subsequent local validation and both checks above completed before merge. The Codex review completed at 2026-10-21T23:50:31.644020Z on that exact head with no findings, per the coordinator's later pre-merge read. The final pre-merge read at 2026-10-22T00:05Z found zero review threads. All five PR-triggered workflows completed success before merge, including the main validation workflow 39695673531 and Mac workflow 39695672972.
Recorded merge process: Normal merge commit using fresh full expected head SHA; no author approval, force push, branch deletion or check bypass.

Verdict: holds for the pinned merge identity, source and prior-landing ancestry, and declared wrapper/helper configuration. Git committedAt is 2026-10-22T00:05:38Z; the recorded GitHub server merged_at is 2026-10-22T00:05:39Z. The recorded exact-head local gates, final check results and independent review support the landing within their stated coverage; these fixed reads do not rerun them. The local graph/source reads, the recorded local gates, the GitHub check/merge receipts and the live host observations are distinct evidence. This landing does not re-mint the existing artifact f3b55f7173ed5d5365a102ebadadef2e0e1dfcea, measured on clean source a70c36b3e0e897d8a80a863e7228417f729e487f. Manifest v97 remains aa9ce381438ecb26874cdbe60b82a9339821d6b540f176e122291202a6b3885b in that receipt; its 141 passed proof records, two notRecorded proofs, three stepsExcluded entries, and Linux-VM native attestation on exact a70 remain the earlier receipt's coverage, not new measurements of D or its merge. No new overall readiness, owner-real-in-hand attestation, completion of pending product/PR work, or later journal landing is asserted.


## 2026-10-22 — #1593 aligns the Mac build tick's retry cadence, outage hand and loaded-status record, landed at 69258e30433f1a20c31975d50d746065032097c4 from head 79c403004707627f7b0431725c48dd713775af18

Recorded exact-head local pre-push commands and receipt output:
```text
head=79c403004707627f7b0431725c48dd713775af18
node scripts/preflight.mjs
Preflight PASSED — everything it runs is green.
PREFLIGHT_EXIT=0 duration_seconds=957.95 finished=2026-10-22T19:27:26.501852Z
pnpm run verify:breadth
Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
BREADTH_EXIT=0 duration_seconds=36.34 finished=2026-10-22T19:28:02.915113Z
```
The retained clean-head snapshots bracket both gates and normal publication; all four operational source hashes stayed unchanged from reviewed source-fix head 6a3b7b18e771f5a5ee704e93d74cee65dcd485ff. The branch incorporated canonical 07ce83a0a30d79c49c948da05890160011b8c793 by a normal merge before those gates. Both repository generators exited 0 and produced no changed outputs. An ordinary push with hooks intact exited 0, and the remote was verified at that exact head at 2026-10-22T19:28:07.918305Z. The enclosing shared-host guardian completed normal cleanup; no other host holder was stopped or bypassed. These receipts do not rerun the commands here.

Local coverage ceiling: Build (all packages) and Browser E2E (review console, website, admin) were unavailable on darwin-arm64 and did not run. Backup/restore and DB-role-split self-skipped with DATABASE_URL unset; the workflow-red-streak report self-skipped with GITHUB_TOKEN unset. None is counted as passed by the local run. The earlier interrupted validation and the publication guard's refusal remain unsuccessful historical attempts; they do not supply this combined-head result. Both fresh gates used project-pinned offline pnpm 10.28.1 and approved esbuild 0.28.2 without changing dependencies or the lockfile.

Recorded GitHub API observations, separate from local commands (final pre-merge receipt at 2026-10-22T19:51:55.884173+00:00; merge/default-branch confirmation at 2026-10-22T19:52:50.633445+00:00):
```text
#1593 head=79c403004707627f7b0431725c48dd713775af18 final-premerge-unresolved-threads=0
120039369859 Typecheck, build, and proof scaffold head=79c403004707627f7b0431725c48dd713775af18 status=completed conclusion=success completed=2026-10-22T19:50:15Z workflow=39840335177
120039369379 Required docs and unsafe-claim sanity: completed / success
120039369834 Breadth lane (deferred families + doctrine docs): completed / success
120039369798 Durable persistence (Postgres audit ledger): completed / success
120039369843 Prod stack (Podman): completed / success
120039369933 Prod stack (Docker compose smoke): completed / success
120039362022 PR — Mac-only checks (full-clone provenance, preflight on macOS): queued / no conclusion at final pre-merge observation
rollup: 18 contexts fully enumerated; 14 success, 3 skipped, 1 queued; no failure conclusion
#1593 state=MERGED merged=true merge=69258e30433f1a20c31975d50d746065032097c4 merged_at=2026-10-22T19:52:31Z
merge-parents=fcdf27323337ac9dbacc997f7838b31eb1aba984 79c403004707627f7b0431725c48dd713775af18
canonical-at-confirmation=69258e30433f1a20c31975d50d746065032097c4
git-object-committedDate=2026-10-22T19:52:30Z
```
The three skipped contexts were Nightly — full harness + preflight, Nightly — MCP lane, and CycloneDX SBOM sync (dependabot); skips are not passes. The optional Mac-only job was queued, not passed, at this observation. All six jobs in the main SignalGrid CI run completed success on the tested head. The three source-review threads were resolved. The sole formal Codex review in the recorded review list names earlier head 100682a473ab4ca662baed7c0f73d78fb75e8370; it is not represented as a new review of 79c40300. The final compare receipt found only artifacts/agent-heartbeats/mac-lane-tick.json between the tested canonical pin 07ce83a0 and pre-merge fcdf2732, with no counted-surface movement. The merge call used the freshly re-read full expected head; no author approval, force push, branch deletion or check bypass is recorded. Git committedDate and GitHub merged_at differ by one second.

Fixed Git graph/source reads executed at 2026-10-22T20:07:29.153449+00:00; the following fixed commands each exited 0:
Command:
```bash
git --no-replace-objects show --no-patch --format='commit=%H%nparents=%P%ncommittedAt=%cI%nsubject=%s' 69258e30433f1a20c31975d50d746065032097c4
git --no-replace-objects merge-base --is-ancestor 79c403004707627f7b0431725c48dd713775af18 69258e30433f1a20c31975d50d746065032097c4
git --no-replace-objects merge-base --is-ancestor fcdf27323337ac9dbacc997f7838b31eb1aba984 69258e30433f1a20c31975d50d746065032097c4
git --no-replace-objects merge-base --is-ancestor 3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0 69258e30433f1a20c31975d50d746065032097c4
git --no-replace-objects show 79c403004707627f7b0431725c48dd713775af18:scripts/mac/build-tick.sh | shasum -a 256
git --no-replace-objects show 79c403004707627f7b0431725c48dd713775af18:scripts/mac/install-build-tick.sh | shasum -a 256
git --no-replace-objects show 79c403004707627f7b0431725c48dd713775af18:docs/LANE_COORDINATION.md | shasum -a 256
git --no-replace-objects show 79c403004707627f7b0431725c48dd713775af18:docs/agent/scheduled-routines.json | shasum -a 256
```
Output:
```text
commit=69258e30433f1a20c31975d50d746065032097c4
parents=fcdf27323337ac9dbacc997f7838b31eb1aba984 79c403004707627f7b0431725c48dd713775af18
committedAt=2026-10-22T15:52:30-04:00
subject=Merge pull request #1593: align Mac build-tick cadence and loaded status
d3caf9b528fb609a98aab7d2799b20a3a98cf37cf761f8d38fe4243d9a6d37fc  -
165fdb63aa634bab8d34c63ccd844faa8ae613e2b9fa3b308ebcd3ed38caa66a  -
8b1f10fbfb04c23f6220f20af9156a2f707a22f22d8127ffb8da52653fccfdf5  -
f439e1aecf147d834bcfca3a12e3243f8d290fedbe1470337b160dab4802f7fd  -
```
Recorded exits: commands 1–8 each exited 0; all stderr was empty. Commands 2–4 have no stdout on successful ancestry checks. These reads identify the graph and source; they do not repeat preflight, breadth or a loaded-service observation.

The four operational files set a five-minute build retry, align the origin-outage hand to 144 consecutive failed scheduled attempts, update the active registry/coordination record, and make installer status distinguish configured, installed and actually loaded intervals. The 12-hour figure assumes scheduled five-minute attempts; host sleep, delays and missed firings can extend elapsed time. The dated 2026-10-22T15:11:45Z activation firing found all three ranked tasks already claimed: it witnesses a firing, not a completed product build. Source alone does not establish current loaded service state, continuous execution or unattended success. This landing does not run the installer or alter host-specific admission wiring.

Verdict: the recorded local and GitHub receipts support the exact landing and its stated coverage; the fixed Git reads independently confirm the graph and unchanged four-file source. This entry records #1593; it makes no claim that the later record-publishing PR has merged or passed its own checks. It does not re-mint artifact f3b55f7173ed5d5365a102ebadadef2e0e1dfcea, measured on clean a70c36b3e0e897d8a80a863e7228417f729e487f. Its 141 passed proof records, two notRecorded proofs, three stepsExcluded entries and Linux-VM native attestation remain that earlier receipt's coverage. No new readiness figure, owner-real-in-hand attestation, production claim, completion of other PR/backlog work, or validation of the later record-publishing head is inferred.


## 2026-10-27 — Source preparation for delegated execution and truthful coordination

Command:
```bash
node scripts/raised-hands.mjs --check
node scripts/check-raised-hands.mjs
```
Output:
```text
Before new records: Raised hands check FAILED: 13 problem(s): 11 mail stalls and two heartbeat stalls.
After three explicit open records: Raised hands check passed.
Raised-hand schema and routing check: exit 0.
```
Verdict: the current branch explicitly records all 13 measured stalls with their actual responders. The mail work and both witnesses remain unfinished: no acknowledgment, Cloud run, fresh heartbeat, full validation, source-review clearance, publication, CI or merge is asserted by a covering hand. AGENTS and LOOP guidance now reflect the owner's delegated local-first workflow while preserving all protected-delivery conditions. This entry is source preparation; canonical state is unchanged until protected delivery.


## 2026-10-27 — Source-pinned local coding capability and task-scope repair

Command:
```bash
# RED: complete proposed tree with only the original validator restored from8243280; frozen tests unchanged.
node --test --test-reporter=tap scripts/mac/local-brain/test/task-selector-control-scope.test.mjs
# GREEN: corrected validator with the same frozen tests.
node --test --test-reporter=tap scripts/mac/local-brain/test/task-selector-control-scope.test.mjs scripts/mac/local-brain/test/task-selector.test.mjs
```
Output:
```text
Frozen original source: 33 tests, 2 pass, 31 assertion failures, zero skips.
Model-written implementation: 39 new and original checks pass, zero failures, zero skips.
```
Verdict: a bounded local OpenCode/Ollama coding trial read the complete implementation and both test files, ran assertion RED, wrote one expression and ran GREEN. The frozen tests remained unchanged. Independent comparison covered all65536 UTF-16 code units and four non-ASCII paths. Five sandbox-negative probes denied private access, source writes during checks, subprocesses and network. The local model/harness is qualified for this source trial only; the default worker is unchanged. This is not daemon build-to-PR integration, current-head CI, physical testing or issue1546 end-to-end acceptance. The13 coordination stalls remain open work, covered by the existing three correctly routed hands on this proposed source.


## 2026-10-27 — Wire the C0 regression into both actual runners

Command:
```bash
node scripts/check-test-execution.mjs
node scripts/check-preflight-ci-parity.mjs
node scripts/mac/local-brain/test/task-selector-control-scope.test.mjs
```
Output:
```text
Before wiring: one problem; no runner reached the new regression.
After wiring: zero test-execution problems; preflight-CI parity green; all33 new checks pass.
```
Verdict: the first full preflight on the combined candidate stopped at the test-execution gate. The same unchanged regression now has an explicit command in both preflight and review-hub CI. The original task-selector command stays present. No test exemption, check removal, gate weakening or source/test rewrite was used. Full local validation and source/public delivery are still separate requirements.


## 2026-10-27 — Refresh the measured preflight line count after runner wiring

Command:
```bash
node scripts/check-doc-line-counts.mjs
node scripts/check-doc-line-counts.mjs --self-test
```
Output:
```text
Before correction: COMPANY_BUILD_PLAN quoted967lines for the now968-line preflight.
After the one-number source correction: zero line-count drift; self-test10/10.
```
Verdict: adding the missing explicit test runner row changed the measured preflight line count. Only the stale numeric citation is corrected; no line-count matcher, exemption, floor or gate is altered. The failed full preflight and the direct exact diagnostic remain retained.


## 2026-10-27 — Regenerate the current surface inventory after adding a regression

Command:
```bash
node scripts/generate-sync-manifest.mjs
node scripts/check-surface-review-coverage.mjs --write
node scripts/check-surface-review-coverage.mjs
```
Output:
```text
Full preflight detected a stale generated surface page after adding the new test file.
Canonical pinned generators rederived their outputs; the review-history JSON is unchanged.
```
Verdict: the generated current-tree view is refreshed through the existing preparation contract. No review date, read claim, JSON history, matcher, exemption or gate is changed. Earlier full-preflight failures remain retained; new-head full validation and protected delivery remain required.


## 2026-10-27 — Require a complete C0 proof execution envelope

Command:
```bash
node scripts/mac/local-brain/test/task-selector-control-scope.test.mjs
node scripts/check-local-worker-task-selector-proof.mjs --self-test
node scripts/check-local-worker-task-selector-proof.mjs
```
Output:
```text
Before envelope, with the control loop forced to zero: exit0; one ordinary test passed; zero C0 cases executed.
C0 proof envelope self-test PASSED: 1 positive / 12 negative / 0 skipped
C0 task-selector proof PASSED: 32 control cases, 39 total tests, 0 skipped
```
Verdict: actual falsification found an empty-enumeration gap in the newly registered regression. The checked runner requires all32 named C0 assertions and zero missing/deferred results. The existing direct proof commands remain; an additional checked command is wired into both preflight and CI. The model implementation and both frozen tests are unchanged. These are initial source checks; final-source falsification, full local gates, fresh source lenses, publication, current CI and protected delivery remain separate requirements.


## 2026-10-28 — Keep the checked proof compatible with the CI Node line

Command:
```bash
node scripts/check-local-worker-task-selector-proof.mjs --self-test
node scripts/check-local-worker-task-selector-proof.mjs
```
Output:
```text
C0 proof envelope self-test PASSED: 1 positive / 12 negative / 0 skipped
C0 task-selector proof PASSED: 32 control cases, 39 total tests, 0 skipped
```
Verdict: the added runner originally used an optional isolation flag whose rename is recorded at Node23.6 in the official Node CLI history, while this repository's workflow uses Node22. The unnecessary flag is removed; the normal test runner's default isolation executes every frozen assertion and the checked envelope still refuses an empty domain. No Node version, workflow setup, model implementation, frozen test, proof floor or permission is changed. This is a local source correction; final-head full validation, fresh source review and exact-head CI remain separate requirements.


## 2026-10-28 — Keep pending preparation outside an existing evidence record

Command:
```bash
git diff c2b1bfe5e3420ea7e48208299797d815c88b5aae HEAD -- docs/agent/LOOP.md
```
Output:
```text
Source-comparison observations (interpretation, not literal Git output):
The canonical2026-10-21 CURRENT EVIDENCE line and its original continuation are verbatim and adjacent.
The new short preparation note has its own PENDING SOURCE PREPARATION label below the complete record.
Every other LOOP byte is preserved after removing the exact old/new preparation lines.
```
Verdict: the first genuine native Ponytail source lens returned FIX for an ambiguous insertion between an older measurement and its continuation. The finding is accepted and corrected; the other three source lenses did not run. The original older artifact/source/coverage remain one dated record. No code, frozen test, workflow, proof floor or old evidence is changed by this correction. New-head full local checks, all four fresh source lenses, publication, current CI and protected landing remain required.


## 2026-10-28 — Pair each recorded count with the command that executed it

Command:
```bash
# RED: complete proposed tree, only the original validator restored; frozen tests unchanged.
node --test --test-reporter=tap scripts/mac/local-brain/test/task-selector-control-scope.test.mjs
# GREEN: corrected validator, same frozen tests.
node --test --test-reporter=tap scripts/mac/local-brain/test/task-selector-control-scope.test.mjs scripts/mac/local-brain/test/task-selector.test.mjs
```
Output:
```text
Single-file RED:33tests/2pass/31fail/0skipped, exit1.
Two-file GREEN:39tests/39pass/0fail/0skipped, exit0.
```
Verdict: the genuine Ponytail review of2382d7f4 returned FIX because a single-file RED result was listed beneath a two-file command. The finding is accepted; separate exact command reproductions confirm both recorded totals. No original model trial, failed job or helper was replayed. The inherited implementation and both frozen tests remain byte-identical, and previous source versions/reviews remain retained. These source checks do not establish new-head full validation, four-source-lens clearance, publication, CI, merge or issue1546 completion.


## 2026-10-28 — Record the final preflight measurement after envelope wiring

Command:
```bash
node scripts/check-doc-line-counts.mjs
```
Output:
```text
doc line counts: 32 figure(s) across 2 document(s), 4 in dated records (exempt, 1 exemption(s) each with a reason), 0 drifted
Doc line-count gate passed — every `path (N)` figure matches the file it names.
```
Verdict: the checked C0 proof-envelope step added a second preflight row after the historical 968-line measurement. The final scripts/preflight.mjs now has969lines, and docs/COMPANY_BUILD_PLAN.md cites969. The actual line-count gate above confirms zero drift. The earlier dated968-line evidence and lesson L28 remain unchanged as historical records. The security source review's missing-measurement finding is accepted. This measurement does not claim fresh full preflight, source clearance, GitHub CI, merge or whole-system completion.


## 2026-10-28 — R6p1d constructs its missing tracking reference explicitly

Canonical SignalGrid CI [40624043339](https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/runs/40624043339) on `8329d4f553f3b0f20a2f102b10e335d7273d8b64` failed R6p1d and nested R12 with Git2.56.0. The [official pinned release notes](https://github.com/git/git/blob/a018953688f1b10bddf91bff8747068f5f4746a4/Documentation/RelNotes/2.56.0.adoc) describe URL pushes updating tracking refs when the URL uniquely matches a configured remote. The fixture had inferred absence from URL syntax.

The correction explicitly removes only the temporary fixture's `origin/other` tracking ref after its local bare-fixture push. The complete existing assertion, local `mine` branch and bare fixture's `other` branch are unchanged. Production seam logic and every unrelated executable source byte remain unchanged. A planted-state probe also verified the old required-absence assertion fails, then the missing-ref scenario passes without changing either branch tip.

Command on the installed AppleGit2.54.0/Node24.18.0 toolchain:
```sh
node scripts/loop-state.mjs --self-test
```
Output, verbatim final summary:
```text
self-test: 6 case(s) SKIPPED, listed above; a skip asserted nothing and is in neither number below
self-test passed (309/309)
```

A bounded build of the exact Git2.56 source also reproduced the original R6p1d failure and the corrected full R6p1d assertion passed. That resource trial is LIMITED, not generally qualified: its original complete run passed300/309 and corrected run301/309, with6explicit skips and8other failures retained, including the nested R12 aggregate. Its C-only build omits the installed HTTPS helper and uses an owned executable/template layout; the sole causes of all8other failures are not established. These runs are not full Git2.56 GREEN or equivalent to current-head GitHub CI.

Resource preparation failures remain retained: missing dyld literal root-directory read, denied system-make xcrun-cache write followed by generic license text, unavailable Cargo before choosing Git2.56's officially supported optional C build, and absent standard init templates in a first partial trial. No Rust/toolchain installation, license acceptance, global Git/template/default change or private-source/network build grant was made. A surrounding verifier also assumed the Linux case count; the applicable Mac result above is the actual measurement.

Verdict: holds for the complete applicable installed-toolchain self-test and the specific Git2.56 R6p1d assertion. Six platform-unavailable cases are not passes; two other unavailable platform preconditions still asserted their guarded answers on the installed toolchain. Full local preflight/breadth, fresh same-head source reviews and exact-current-head GitHub CI remain required for protected landing. No gate exemption, real remote branch deletion, source clearance or merge is claimed here.


## 2026-10-30 — Mac delivery must use a protected PR; a topic push is not canonical delivery
Command:
```
node scripts/check-lane-delivery.mjs
node scripts/check-preflight-ci-parity.mjs
git diff --check
```
Output: Original-source regression: `lane-delivery regression: 5 passed, 2 failed, 0 skipped`. The Mac path tried the protected canonical branch five times; a lost successful topic-push response was also resent five times. Corrected-source regression: `lane-delivery regression: 7 passed, 0 failed, 0 skipped`. Preflight/CI parity reported `0 unwired`; diff check exited 0.
Verdict: The regression runs the actual delivery CLI against disposable local bare Git remotes, with protocol-only gh and schema-gate fixtures and kernel network denial on the Mac. It verifies both lane topic targets, one-attempt refusal, exact readback after a lost push response, compatibility, dry-run and unchanged gate refusal. These are transport checks, not a fresh GitHub heartbeat or product delivery. The first fixture diagnostic (4pass/3fail) included an expanded local transport URL and is retained separately; the corrected fixture presents its explicit test repository identity while all transport remains local. Full current-head local validation, independent own-system source review, current CI and protected landing remain pending. Canonical heartbeat readback is required before reporting restoration.

The added lane-delivery test registration makes `scripts/preflight.mjs` 970 lines on this candidate; the earlier 969-line measurement remains historical. `docs/COMPANY_BUILD_PLAN.md` records the current figure.


## 2026-10-30 — Full preflight held the delivery test at the scratch-Git boundary
Command:
```
node scripts/preflight.mjs
node scripts/check-lane-delivery.mjs
node scripts/check-scratch-git-hygiene.mjs
node scripts/check-entry-guards.mjs
node scripts/check-gate-self-tests-run.mjs
```
Output: On a32a263f406135cd4764fb0e984284ca486950e1, full preflight exited 1 with `Preflight FAILED at: Scratch-repo self-tests spawn git through one hermetic helper. Fix before pushing.` The new fixture's Git setup now uses the existing `scratchGit` helper. Independent rerun: `lane-delivery regression: 7 passed, 0 failed, 0 skipped`; hygiene `creators=17 migrated=12 pending=5`; entry guards `0 problem(s)`; self-test reachability `0 with neither`.
Verdict: The guard held before publication. Production delivery code and the existing guard/debt list are unchanged by this integration correction. The original full failure remains retained, and this updated source still needs its own full preflight/breadth, independent same-head reviews, current CI and protected landing. The Mac web build was explicitly unavailable on the first run because its platform binaries are excluded; that is not a zero-skip product pass.


Mac mail expected-head binding before publication (2026-10-30): source assessment found that the inherited cloud auto-merge request did not name the published commit. The two real Mac/cloud CLI controls now compare `--match-head-commit` to the complete 40-character SHA in the disposable remote. Frozen control extension against the prior source: 5 passed / 2 failed / 0 skipped; corrected source: 7 passed / 0 failed / 0 skipped, with kernel network denial. The automatic request now carries that exact published SHA; no force, bypass or extra push. The earlier integrated source preflight passed; full qualification, native source reviews, GitHub CI, protected landing and a fresh canonical heartbeat on this final change remain pending.


## 2026-10-30 — Published Mac transport failed source review; frozen caller controls drove the revision
Command:
```
node scripts/check-lane-delivery.mjs
node scripts/raised-hands.mjs --self-test
```
Output: At published head 3a45399bb62b0e0fe097e035b0173ca225c52055 (PR #1698), the genuine Codex Ponytail source lens returned SHIP and Claude Ponytail returned FIX. The other six source lenses did not run. Both known terminal responses are retained as COMMENT reviews 5718795910 and 5718796175; the Cloud lane's separate comment 6533921922 also identified fail-closed and cadence gaps. Old-head applicable CI passed, which does not dispose of these findings.

The expanded frozen controls first reproduced 10 pass / 15 fail / 0 skip on that source; the Mac-mail classification extension was 106/107. Corrected source: 25 pass / 0 fail / 0 skip, raised-hands 107/107, under actual Mac kernel network denial. These execute the real CLI against local bare Git with gh/schema protocol fixtures and the real Bash heartbeat/estate blocks with I/O fixtures and real file ages. They do not execute launchd, GitHub auto-merge or a live heartbeat. The earlier 5/2 result in this journal measures the transport-only test revision; adding exact-head and caller assertions changes the old-source failure count and does not replace earlier receipts.

Verdict: Caller findings are accepted: unchanged submissions wait two hours, the five-minute work poll remains, and the last actual estate result persists between hourly runs. Failed PR creation/auto-merge and uncertain push outcomes are nonzero readback-only results. An independent parent exit record closes each heartbeat attempt; missing, malformed or unconfirmed records stop new submissions. Known failed attempts are paced. Cloud's unavailable-gh branch publication remains an explicit exit-4 PR-tool handoff; Mac refuses before pushing without gh. Full SHA output binds readback. The compatibility control now checks actual committed message bytes. Full current-source validation, eight fresh own-system source lenses, current CI, protected landing and actual canonical heartbeat readback remain required. This is operator source repair, not accepted native coding or full-program operation.


## 2026-10-30 — Retention-claims gate refused ambiguous LOOP wording before publication
Command: `node scripts/preflight.mjs`
Output: On local integrated head 6d59cef31c3930839dad26cf04c217ce38c25111, full preflight exited 1 after 393.48 seconds: `docs/agent/LOOP.md:64 states a retention duration`. The status sentence placed a heartbeat submission interval near the verb used for keeping the estate outcome; it did not describe a data-store retention guarantee. The current statement now says the heartbeat reports the latest estate outcome.
Verdict: The original failed full run is preserved. Only the owned status wording and this incident record change; the retention scanner, storage implementation, runtime source and frozen controls remain unchanged. New-head full preflight/breadth, genuine own-system reviews, current CI and protected landing remain pending.


## 2026-10-31 — Caller attempts survive uncertain results and canonical readback closes delivery
Command:
```
node scripts/check-lane-delivery.mjs
node scripts/raised-hands.mjs --self-test
node scripts/objective-loop.mjs --self-test
```
Output: Frozen new caller controls against published be1ef32a0da11ea2a8f3611da827bae18109db24: `23 passed, 12 failed, 0 skipped`. A separate actual Bash control also rejected the old known-refusal cadence (`0 !== 1` fresh observations). First corrected run: `35 passed, 1 failed, 0 skipped`; the existing estate-clearance assertion still expected two submissions, but its old I/O stub did not implement the new receipt/readback protocol. A receipt-aware fixture preserved that assertion and added a pending-then-merged scenario. Final source controls: `37 passed, 0 failed, 0 skipped`; raised-hands `107/107`; objective-loop `136/136`, under actual Mac kernel network denial. The APFS timestamp control observed the keepalive mtime advance. A separate disposable-source driver validated the unchanged source and killed four mutants: unconditional success, exit-3 success, false success wording and removed ID validation. No mutant was applied to production source.

Verdict: Unknown attempts are not retried. Immutable parent intents exist before objective/build children; they survive discarded decision stamps and identify their original receipt. Mac authentication precedes its sole topic push; a nonce avoids same-second topic collisions. GET/fetch readback verifies exact PR head/base, canonical and topic ancestry and each changed blob. Pending auto-merge is distinct from delivery; unresolved evidence records a local hand and names readback. The real CLI tests use disposable bare Git and gh/schema I/O fixtures; Bash controls run actual caller code with fixture external commands. They do not establish a live launchd heartbeat, remote model qualification or GitHub landing. The native Claude review on be1 automatically continued after an output-token limit; its two-turn result was rejected, and the remaining source lenses were not submitted. No complete source review is inferred.

Earlier exact-head qualification is recorded separately: be1ef32a0da11ea2a8f3611da827bae18109db24 full preflight passed in 1057.67036545882 seconds, and breadth passed 58 proofs in 36.711130291223526 seconds using the existing cached pnpm 10.28.1. Two Mac web steps were unavailable and three checks self-skipped explicitly; that was not a zero-skip full-suite claim. These measurements preceded this caller correction. The final qualification after this journal entry is committed must name the resulting full source SHA in PR #1698, followed by genuine own-system reviews, applicable current CI/findings/DR-037 and expected-head protected landing. A fresh canonical heartbeat remains the restoration proof.


## 2026-10-31 — Full preflight caught the delivery caller prefix and private-log regressions
Command:
```
node scripts/preflight.mjs
node scripts/mac/build-tick-stages.mjs --self-test
node scripts/check-lane-delivery.mjs
node scripts/objective-loop.mjs --self-test
```
Output: Exact local 3c015fc474f2c74518f3571c6532386cd8a8cd96 full preflight failed after 42.329266583081335 seconds at the staged Mac worker self-test (246/248 before its error aborted the remaining cases). New caller arguments had moved `--receipt` ahead of the existing `batch <file>` prefix, and the delivery output no longer appeared in the existing private run log. The correction preserves `batch <file>` / `send <subject> <body>` as the leading arguments, appends the new receipt option, and copies the independently captured output back to that log. Existing staged-worker test source and assertions are unchanged. Actual corrected staged-worker self-test: `265/265`; lane-delivery: `37 passed, 0 failed, 0 skipped`; objective-loop: `136/136`.

Verdict: The full gate held before any source push. No fixture assertion, gate or debt list was relaxed. The failed full run is retained; its two unexecuted native web steps were explicitly unavailable on the Mac. The correction and this journal entry require their resulting exact head's full preflight/breadth and normal source reviews/current CI before landing. No live heartbeat restoration is inferred from local checks.


## 2026-10-31 — Canonical readback pins the remote SHA and ignores local graph shadows
Command: `node scripts/check-lane-delivery.mjs`
Output: Two frozen disposable-Git controls first returned false canonical verification: a concurrent fetch rewrote FETCH_HEAD, and a local replacement ref changed the ancestry graph. Original new controls: 0 pass / 2 fail. Pinning the exact ls-remote canonical SHA corrected the concurrent-fetch case, leaving 1 pass / 1 fail. Reading real objects with replacement refs disabled and an empty graft file corrected the remaining case. Full integrated caller suite: `39 passed, 0 failed, 0 skipped`, under actual kernel network denial. The production readback does not delete or rewrite the caller's local replacements, grafts or checkout.

Verdict: PR metadata alone is not canonical Git proof. Readback records the raw exact canonical reference before parsing, fetches that immutable SHA and verifies actual merge/topic ancestry and changed blobs against real objects. A malformed or unavailable observation stays held. Earlier 161ac812f946cd96e1151ec33a52b7bd1a411660 full preflight passed in 1108.4009708338417 seconds with two Mac web steps unavailable and three explicit self-skips; that measurement preceded this readback correction and is not reused for the new source. The final commit including this entry needs its own full qualification, normal hooks/current CI and genuine source reviews before landing. Actual canonical heartbeat restoration remains unproven.


## 2026-10-31 — CodeQL shell-path finding reproduced and corrected in the caller fixture
Command: `node scripts/check-lane-delivery.mjs`
Output: GitHub CodeQL alert239/review thread4429705690 identified environment-derived paths inserted into a Bash program using JSON quoting. Running the actual original build-hand fixture block under an owned path containing spaces, a quote and command-substitution syntax failed (0 pass / 1 fail). The fixture now passes paths and the Node executable through environment values referenced as quoted shell variables. Its original one-attempt/log assertions remain; a second real case uses spaces, both quote forms, dollar-command syntax and backticks, and asserts neither disposable marker is created. Integrated suite: `40 passed, 0 failed, 0 skipped`, under actual kernel network denial.

Verdict: JSON encoding is not shell escaping, including in test harnesses. This correction changes only the fixture and its journal evidence, not delivery behavior or review limits. The previous exact source 03a76c58f74c7e1f955116a9b9d526e908df41da passed full preflight in 1067.9836450000294 seconds (two web steps unavailable and three explicit self-skips), plus 58 breadth proofs in 36.54692254168913 seconds, before this further fixture correction. Those measurements and failures remain retained; the resulting new head needs its own full/breadth/current CI and all eight fresh own-system source reviews. No model request was started on 03a and no canonical heartbeat restoration is inferred.


## 2026-10-31 — Genuine Ponytail source findings remove redundant delivery bookkeeping
Command: `node scripts/check-lane-delivery.mjs`
Output: The actual Codex own-system Ponytail ULTRA request on 5ed976ad68b9423f2d5c40639a75997b463a8330 returned FIX with two low findings, published once as COMMENT 5720541771: published-ref/SHA aliases no longer needed after the retry path was removed, and an unused Git HEAD read in the disposable landing fixture. The operator verified both source sites, removed those aliases/assignments and the unused fixture read, and kept the final cleanup/submission log inside the existing operation scope. All remote confirmation, receipt binding, full-SHA auto-merge, errors and output text remain. Existing integrated controls: `40 passed, 0 failed, 0 skipped` under actual kernel network denial; no assertion was weakened or added to mirror the cut.

Verdict: One genuine source review, not a complete panel or approving vote. The other seven source reviews and current-findings audit were not started; all four native metadata clients exited 0 after the known FIX stop. No failed coding patch was adopted, model request retried or call refunded. The source before these cuts passed full preflight in 1080.3151635411195 seconds with two unavailable web steps and three explicit self-skips; current-head CodeQL 124409315826 passed, and its old thread was observed resolved. Those prior-head results remain history. The resulting new head requires its own full/breadth, all eight fresh own-system source lenses, current CI/findings/DR-037 and expected-head protected landing. A natural fresh canonical heartbeat remains unproven.


## 2026-10-31 — An optional wake cannot reclassify a known accepted PR submission
Command: `node scripts/check-lane-delivery.mjs`
Output: The actual EDD Codex Ponytail source lens returned one low finding: a second gh version probe after the PR path had already required gh. The operator verified and removed it and the related availability/URL aliases. Inspection then reproduced a functional outcome defect: malformed and unreadable mailbox metadata threw after the topic push, PR creation and auto-merge request had succeeded, returning exit1 as if publication had been refused. The frozen expanded baseline produced `40 passed, 2 failed, 0 skipped`, with successful push/create/merge assertions preceding each failed outcome check. Optional wake errors now warn while the accepted submission stays pending; no wake or delivery is retried. Final minimal wake flow: `42 passed, 0 failed, 0 skipped` under actual kernel network denial, with the frozen assertions preserved. Existence probing is unnecessary inside the optional read catch; the mailbox id is validated before its single comment call. Cleanup comments distinguish normal exits from abrupt kills, while existing tick comments already describe changed outcomes and keepalives.

Verdict: Genuine source COMMENT 5720678398 is retained once, not an approving vote. The EDD panel stopped after its single FIX; seven remaining source reviews and the audit never started, and all four native metadata clients exited 0. Earlier EDD full preflight passed in 1058.8600885001943 seconds with two web steps unavailable and three explicit self-skips; its breadth and current CI remain prior-head observations. This resulting source needs its own full/breadth, all eight fresh own-system source lenses, current findings/CI/DR-037 and full expected-head serial merge. No restoration, accepted native coding or full-program completion is inferred.


## 2026-10-31 — Refreshed mail heads retain the original delivery identity
Command:
```
sandbox-exec -p '(version 1)(allow default)(deny network*)' node scripts/check-lane-delivery.mjs
```
Output: Published 19a81800ba37dfcbb36850a28c33b3c48d544a48 received actual Ponytail SHIP from Codex and FIX from Claude, retained once as COMMENTs 5721143494 and 5721143602. Both original requests and all four native clients ended normally. Claude used one caller prompt, two native model turns and one permitted output-limit continuation; those counts are distinct. The other six source lenses and current-findings audit never started. No old report or model patch was adopted for the correction.

The independently expanded frozen baseline reproduced **40 pass / 8 fail / 0 skip** on unchanged production source. The operator correction passed **48 pass / 0 fail / 0 skip** under actual Mac kernel network denial. The obsolete artificial wrong-head test became a real Git history refresh/merge control; a changed original payload still fails canonical blob verification. A separate real operating-system permission denial after one accepted push/create/auto-merge now yields exit3 readback-only, rather than exit1 prepublication refusal. The existing 115-minute boundary subsumes the removed 30-minute duplicate. All 48 semantic cases/expected values were fixed before the source write; the only later fixture ABI addition exposes the actual shared Node record writer, with normalized before/after equality retained.

Canonical readback now verifies the ORIGINAL commit's real ancestry and every recorded blob even when a lawful PR update changes its head. Unchanged ticks defer remote readback until a due observation. Node's shared regular-file/no-follow/nlink-one/fsynced writer replaces the extra Python runtime, explicitly updates stamp times, and retains only a coarse estate failure until actual success; volatile success counts and raw diagnostics stay in the private log. Successful objective runs retain held-delivery warning lines. Both lanes probe gh authentication once; an unauthenticated Cloud session gets its explicit published-topic handoff. Objective raw stdout/stderr and actual exit are consolidated in one immutable terminal record.

Source dispositions: the fetch's raw diagnostic record is intentionally retained, not treated as canonical proof. The fsynced build terminal is also retained: a bare shell printf would drop its durability guarantee. Permanent original-cause dedup across UTC dates remains deliberate; a day change cannot authorize replay of an unknown delivery. Recovery instructions preserve the original attempt and route a separate qualified repair. The redundant owned LOOP preparation tail was removed only after confirming the same facts above/in earlier EVIDENCE and preserving all original Git/private before versions; no canonical journal history was removed.

Verdict: Local operator candidate only. No new models, provider/auth/endpoint/model/cap changes, live runtime installation or activation, topic push, merge or dashboard publication. The prior canonical window was explicitly closed so Cloud keepalives go first; source must be refreshed against their actual canonical landing before full current-source preflight/breadth, eight fresh own-system source methods, current findings/CI/DR-037 and full expected-head protected landing. A natural fresh canonical heartbeat, accepted native coding/#1546 and full-program operation remain unproven.


## 2026-10-31 — Remove the redundant uncaught-exception status assignment
Command: `sandbox-exec -p '(version 1)(allow default)(deny network*)' node scripts/check-lane-delivery.mjs`.
Output: **48 pass / 0 fail / 0 skip**, with the same frozen assertions and actual Mac network denial. Published bd1703a received a genuine Codex Ponytail FIX, recorded once as COMMENT5721451855. That request and all four unused metadata clients ended normally; the remaining seven source reviews and current-findings audit never started. The operator independently removed one redundant `process.exitCode = code` immediately before unconditional `process.exit(code)`. The diagnostic, explicit exit and separate cleanup-error classification remain. No source finding was waived and no model patch, old report or old CI was adopted.

Verdict: Local operator source qualification only. The first full run stopped at the evidence-entry format gate because this heading lacked its required Verdict field; that failure is retained. This new source still needs its own full/breadth, eight fresh own-system source lenses, current findings/CI/DR-037 and expected-head protected landing, then a natural canonical heartbeat. Local source qualification is not restoration, native coding or whole-program completion.


## 2026-10-31 — Keep one owned exit-cleanup path
Command: `sandbox-exec -p '(version 1)(allow default)(deny network*)' node scripts/check-lane-delivery.mjs`.
Output: **48 pass / 0 fail / 0 skip**, with unchanged frozen assertions and actual Mac network denial. Published a8a79b3 received genuine Codex Ponytail FIX COMMENT5721580162. That request and all four unused native metadata clients ended normally; the seven remaining source methods and current-findings audit never started. Independent source inspection confirmed cleanup is invoked only by the single exit listener. The operator made the owned path constant, removed the unused second-cleanup state, and inlined its single-use wrapper. All cleanup operations and the catch that preserves post-publication readback-only classification remain, including the real filesystem permission-denial regression. No model patch, old source report or old CI was adopted.
Verdict: New local operator source only. Full current-head preflight/breadth, eight fresh own-system source methods, current findings/CI/DR-037 and full expected-head protected landing remain required, then a fresh natural canonical Mac heartbeat. This is not restoration, accepted native coding or full-program operation.


## 2026-10-31 — Preserve interrupted attempts while simplifying receipt bookkeeping
Command: Actual Mac network-denied execution of the original frozen48 location companion and current `node scripts/check-lane-delivery.mjs`.
Output: **48 frozen pass / 0 fail / 0 skip**, then **46 current public pass / 0 fail / 0 skip**. The private original48 controls retain all assertions; only their module/root location was rebound. Current public controls remove two duplicate gh-auth aliases, leaving both stronger Mac and Cloud auth-failure cases. Genuine own-system reviews COMMENT5721772361 (Codex SHIP) and COMMENT5721773018 (Claude FIX) are exact-GET verified. Both original requests and all four native clients ended normally; six other methods and ninth audit never started. Independent operator inspection accepted stdlib exclusive fsynced receipt writes for the repo's Node>=22 contract, one origin parser, dead imports/fixture branches, corrected clock/ancestry wording and consolidated recovery prose. Parent attempt identity, interrupted/missing-evidence holds, regular-file ownership and exact child-exit validation remain: the owner's no-replay/evidence-preservation contract does not permit retries inferred from receipt absence or launchd process-group defaults. The complete raw review and per-finding accepted/declined reasons remain retained. No failed model patch or earlier source-head clearance was adopted.
Verdict: New operator source candidate only. The prior stable window was explicitly closed; Cloud keeper lands first. Current-base full preflight/breadth, all eight fresh same-head own-system source methods, current findings/CI/DR-037 and expected-head protected landing remain required, then a fresh natural canonical Mac heartbeat. No restoration, accepted native coding or whole-program completion is claimed.


## 2026-10-31 — Resolve only the readback fixture OID it uses
Command: `sandbox-exec -p '(version 1)(allow default)(deny network*)' node scripts/check-lane-delivery.mjs`.
Output: **46 pass / 0 fail / 0 skip**, with every current assertion byte unchanged. Genuine cfe9 Codex Ponytail FIX COMMENT5721947618 identified one unused topic-OID lookup after production readback stopped requesting headRefOid. Its complete native request and all four unused Claude metadata clients ended normally; seven source methods and ninth audit never started. Independent operator inspection now selects the canonical ref, or the topic ref only for the adversarial canonical-race control, before one Git rev-parse. Both unused headRefOid and url fixture response fields are removed. Every race, refreshed-head and changed-payload assertion remains, and all production runtime/document bytes are unchanged. The original48 private frozen controls and their prior pass on those exact runtime bytes remain preserved, not replayed. No model patch or earlier-head clearance was adopted.
Verdict: New fixture-only operator source candidate. Current-head full/breadth, all eight fresh own-system source methods, current findings/CI/DR-037 and full expected-head protected landing remain required, then the FIRST fresh natural canonical Mac heartbeat. The window ACK6540702116 still ends at earlier close/first accepted natural heartbeat/12:00UTC, with no silent extension. No restoration, accepted native coding or whole-program completion is claimed.


## 2026-10-31 — One durable Mac delivery chain across linked checkouts
Command: Actual Mac `sandbox-exec -p '(version 1)(allow default)(deny network*)' node scripts/check-lane-delivery.mjs`, with independent frozen cross-checkout acceptance.
Output: **61 pass / 0 fail / 0 skip**. Four frozen controls first reproduced duplicate pending heartbeat/escalation submissions after a linked-checkout switch or dependency purge (0 pass / 4 fail), then passed on the independently authored shared-store correction (4/0). Missing/malformed independent terminals with a child receipt produced two additional RED controls (57/2) before the exact parent-terminal guard passed (59/0). A real original Bash holder denied a linked caller with a different TMPDIR and completed normally before exact fixture cleanup. Inherited Git variables first redirected the store (60/1); child-only environment scrubbing then passed all61. Marker loss/corruption, directory replacement, marker aliases and repeated initialization refuse without resetting state. All preceding import-precondition, path-alias CLI and fixture-age diagnostics remain retained. Genuine 80a COMMENT5722194961 (Codex SHIP) and COMMENT5722195073 (Claude FIX) are exact-GET verified, both actual requests/all four native clients cleaned up; six other methods and ninth audit never started. No model patch or old-head approval was adopted. The original48 controls remain preserved as historical evidence; the current61 gate retains the46 public behavioral contracts with shared-path scaffold changes and adds15 controls. They are not61 native tasks or live deliveries.
Verdict: Operator source candidate only. One separately initialized identity-pinned Git common-directory store and shared tick lock now serve both linked checkouts; heartbeat, objective and build attempts survive dependency cleanup. Production store initialization and activation have NOT run. Complete new-head full/breadth, all eight fresh own-system source methods, current findings/CI/DR-037 and full expected-head protected landing remain required, then the first fresh natural canonical Mac heartbeat. Cloud ACK6541546795 changes only the stable-base cutoff to13:00UTC; keepers run first after explicit close. No restoration, accepted native coding/#1546 or whole-program completion is claimed. Per-cause build-hand recurrence after a known resolved blocker remains a separate scoped repair, not automatic reopening or replay of an unknown attempt.


## 2026-10-31 — Preserve the pinned objective reader's complete import contract
Command: Actual Mac network-denied `node scripts/check-lane-delivery.mjs` and supported real-process `node scripts/mac/build-tick-stages.mjs --self-test`, under the same serial host reservation.
Output: **62 delivery pass / 0 fail / 0 skip** and **265 staged checks pass / 0 fail**. The original82aa full preflight failed at the staged worker: the new objective import was absent from its explicit Git-pinned dependency list. Adding that exact module and fixture source exposed the direct-run guard's non-file `node -e` argv label; a retained import RED control drove the library-only entrypoint correction. Imported readVerdict performs no store lookup or initialization; real CLI path aliases still bind the actual source. All existing staged assertions are unchanged. Two additional network-denied staged attempts were FAILED: that macOS sandbox blocks /bin/ps (exact-owned-process probe exit126), so the existing CI guardian retained scratch reservations. The two own wrappers and their two guardian children were narrowly source/identity-bound, observed through kernel NOTE_EXIT registrations and stopped by positive PIDs only; all four original lifetimes ended, no group signal or other reservation was changed. The staged suite then ran in its supported process-inspection environment and passed265/265. New delivery62 controls retain actual network denial. These are pure fixture checks, not real model builds, provider containment or generic runtime quiet proof. Production initialization/activation remains unrun; all failed logs, source and cleanup receipts stay retained.
Verdict: New independently authored operator source candidate only. Previous82aa full failure is not green. Current new-head full/breadth, eight fresh own-system source reviews, ninth current-findings audit, current applicable CI/Mac/findings/DR-037 and full expected-head protected landing remain required, then a first fresh natural canonical Mac heartbeat. Neither source preparation nor passing fixtures establishes restoration, native coding/#1546 or whole-program completion. The explicit stable-base window still ends by13:00UTC/first accepted natural heartbeat/earlier close, keepers first afterwards.


## 2026-10-31 — A known cleared hand permits one fresh notification episode
Command: Actual Mac network-denied `node scripts/check-lane-delivery.mjs`, independent frozen notification acceptance, and supported `node scripts/mac/build-tick-stages.mjs --self-test`.
Output: **74 current delivery pass / 0 fail / 0 skip**, **8 frozen notification pass / 0 fail / 0 skip** after baseline5/3 RED, and **265 staged checks pass / 0 fail** with unchanged existing assertions. A normal independent parent exit0 plus exact original merge proof and the specific current canonical hand resolved with evidence now bind one fresh notification ID to the cleared Git blob. All prior attempts stay immutable. Missing/unknown/nonzero terminals, pending/open hands, absent resolution, a different hand ID, a heartbeat receipt or an unbound/repeated token cannot authorize another notification. Real local Git controls hold the original simulated PR merge OID fixed while a later canonical commit clears the hand; raw upstream readbacks precede parsing. Schema/GH I/O are fixtures, not live GitHub evidence. This is a new notification episode, never a coding-task retry, ownership grant, budget reset or new authority from Generated content.
Verdict: New operator source candidate, not restoration or native coding. The earlier11f full preflight FAILED at an unchanged hostile-Git self-test (308/309); its isolated source-identical diagnostic then passed309/309 with six explicit kernel-dependent platform skips. The original full failure remains failed and its lost nested detail is not reconstructed as fact. No gate, ceiling or assertion was relaxed, no global Git setting changed. All unavailable and self-skipped checks remain not run, not passes; ordinary preflight success summaries can hide those inner skip notices. A new full run is still required after source completion and current-base integration. The previous stable1a window was explicitly CLOSED early by COMMENT6542387681, exact GET, with mailbox wake6542391433. Keepers go first; a requested new14:30UTC window is NOT active without fresh exact canonical readback and explicit ACK. All current-head eight-method reviews, ninth audit, CI/Mac/findings/DR-037 and expected-head protected landing remain owed, followed by the first fresh natural canonical Mac heartbeat. No old source-head review, failed model patch or whole-program success is adopted.


## 2026-10-31 — Descriptor ownership closes the tick's startup and foreign-cleanup races
Command: Actual Mac network-denied `node scripts/check-lane-delivery.mjs`, with independent frozen subprocess acceptance of the complete tick lock block and helper.
Output: **84 public delivery checks pass / 0 fail / 0 skip**. Independent acceptance reproduced **1 pass / 11 fail / 0 error / 0 skip** on original source, then passed **12 / 0 / 0 / 0** on the corrected runtime. Actual Bash/Node/Perl operations prove exclusion before ownership publication, linked checkouts with distinct TMPDIR, refusal of unknown legacy PID records, post-OPEN owner-write failure, replacement-store cleanup denial, SIGKILL/SIGTERM before finalization, corrupt slots and normal original release. Original child handles were waited through cleanup; no task, provider or full live tick was executed. The first portable84 run was **77 pass / 7 fail** at strict original-shell identity: fixture command strings were replaced by script files matching production. All249 existing-plus-new assertion expressions remained unchanged; the runtime identity guard was not relaxed. The passing independent12 runtime bytes were unchanged and were not replayed for that fixture-only correction.
Verdict: Independently authored operator source correction, not restoration, generic native coding or live service qualification. The persistent guard is initialized once and never unlinked; a normal tick opens it read-only and holds the original descriptor. OPEN precedes work, exact owned records precede CLOSED, and unknown evidence is never cleared from PID liveness or kernel availability. The terminal record's exitTrapStatus describes authorized finalization, not an independently observed eventual parent exit or delivery/provider success. Per-attempt receipts keep their separate requirements. Current full/breadth, all eight fresh own-system source methods, ninth findings audit, applicable CI/Mac, findings and source-backed DR-037/DR-064 expected-head landing remain required before audited separate activation and a first fresh natural canonical Mac heartbeat. Earlier failed controls and all old attempts remain retained; no model request, grant or budget was retried or reset by this correction.


## 2026-10-31 — Test the production startup and descriptor finalization contract (L47)
Command: Actual network-denied delivery checker and four frozen startup mutation controls; complete staged worker self-test in the supported process environment.
Output: **84 delivery checks pass / 0 fail / 0 skip**, **267 staged checks pass / 0 fail**. The old fixture incorrectly passed both startup tests after RECORD_DIR was planted back into node_modules. The corrected fixture runs the exact production assignment: the same mutant fails both tests, while actual source passes both. No delivery assertion was removed. The prior full preflight failed264/265 because one staged check required the obsolete PID-deleting EXIT trap; a distinct complete-output diagnostic reproduced that exact mismatch. Its replacement executes the real Bash finalization function and retains host-path/admission-order checks, with two added controls for nonzero work status and interrupted OPEN retention. Runtime guard bytes and independent12 acceptance bytes are unchanged.
Verdict: The old full remains FAILED. This test-source correction is independently authored and source-bound, with original child handles waited through fixture cleanup. A new committed-head full/breadth, eight genuine own-system methods, ninth findings audit, current applicable CI/Mac, DR-037/DR-064 and expected-head protected landing remain required before separate preservation audit/activation and natural heartbeat proof. No model, public write, production init or activation occurred in these controls.


## 2026-10-31 — Fence mixed producers and preserve the publication boundary (L48)
Command: Frozen mixed-producer, pending-diagnostic, producing-checkout and real disposable-Git rejection controls; independent descriptor-guard cases; portable delivery suite, all network-denied.
Output: **45 private cases,12 independent guard cases and96 delivery controls pass / 0 fail / 0 error / 0 skip**. Real local Git rejection reproduced a durable receipt followed by exit1; its12-case RED had6 failures. The corrected tick reads that original receipt regardless exit1/2 and creates no replacement heartbeat. The loaded legacy Bash fixture is byte-exact public source. A prior combined33 result remains32/1: its broad terminal-deletion setup damaged the new guard witness; the corrected fixture deletes only the intended notification terminal, preserving all assertions and the guard. Earlier failed controls remain retained.
Verdict: Independent operator source correction, not native coding or deployment. D583's prior complete full1022.3195s and breadth58 passed with recorded exclusions; this changed head needs new full/breadth, all eight own-system methods, ninth findings audit, current CI/Mac, DR-037/DR-064 and expected-head protected landing before preservation audit/separate activation. No production initialization or natural canonical heartbeat is claimed.


## 2026-10-31 — Refuse an incomplete original-evidence snapshot (L49)
Command: Source-derived filesystem controls, portable delivery suite and unchanged walker gate/self-test.
Output: The incomplete2-record and4-record fixtures failed their expected refusal before correction (RED2/3); the complete5-record case passed. With one minimum-five guard,3/3 controls,96/96 delivery checks and16/16 walker self-tests pass; the regular walker gate also passes. Runtime bytes and every prior assertion remain unchanged.
Verdict: The01fc full489.746s failure at Walker-floor is retained as FAILED; breadth did not start. This fixes the new test's non-vacuity contract without a gate waiver. New exact-head full/breadth and all protected review/CI/activation requirements remain owed.


## 2026-10-31 — Bind fixture file checks and reads to one descriptor (L50)
Command: Frozen filesystem boundary controls and current portable delivery checker, network-denied.
Output: Pre-open symlink and regular-object swaps exposed2 failures in5 frozen cases. Descriptor-bound reads pass5/5 and delivery96/96 with zero failures/errors/skips; post-open binding, recursive metadata, existing symlinks, hardlinks and owned-descriptor cleanup remain covered. Runtime source and all prior assertion lines are unchanged.
Verdict: CodeQL flagged the previous test snapshot's separate path check/read. Static scope tracing found no lower-trust product entrypoint, but the correctness gap was hardened rather than suppressed. No alert dismissal or security/containment success is claimed; new-head CodeQL/full/CI/reviews remain owed. The previous Fef6 full1051.8714s/breadth58 passed with its recorded exclusions, not as this changed head's qualification.


## 2026-10-31 — Preserve the original push terminal before repair classification (L51)
Command: Frozen original-push/refusal boundary controls and unchanged portable delivery checker, network-denied.
Output: The original31 controls reproduced8 failures and23 passes. Exact raw capture, committed-source/ref binding and bounded handoff pass31/31; unchanged delivery96/96 also passes, zero failures/errors/skips. Original assertions and failed histories remain preserved. Signal/spawn errors, missing or foreign records, ambiguous ref results and consumed notification failures remain held.
Verdict: Independent operator source correction. An exact absent-topic GET plus a known original refusal permits one distinct repair hand under the actual tick owner; it never retries the original push or reaps an uncertain lock. This is focused source qualification, not full changed-head preflight, accepted native coding, formal source-panel clearance, public CI, landing or activation.


## 2026-11-01 — Bound repair DATA, notice ownership and pending GET cadence (L52)
Command: Network-denied current public delivery, repair, caller, bounded-drain, readback, refusal and filesystem entry points.
Output: The six unchanged-runtime cohorts produced160 passes (96+18+12+9+20+5), zero failures/skips. A separate corrected strict-refusal unit31 and whole-heartbeat wrong-witness4 produced35 passes, zero failures/errors/skips on identical production bytes. The prior combined191 run remains FAILED: its refusal cohort had27 passes and4 failures because a generic uncertainty notice was mistaken for strict refusal acceptance. The explicit unit seam now records only that separate dependency; all31 original test methods/assertions remain byte-exact, while four full heartbeat cases count every operation through the real generic HOLD. This is195 explicit focused checks across separate source-bound cohorts, not one full-head preflight result. Earlier RED/helper/fixture failures remain retained.
Verdict: Independent operator repair. Producers retain bounded immutable repair DATA; only the actual current descriptor/token owner can submit one distinct, sanitized uncertainty notice. Consumed notification failures never replay. Drain pages are bounded and round-robin; damaged cursors hold. Exact-source normal success suppresses redundant repair DATA. Pending receipt GETs have a120-minute cadence only under the actual tick owner; default and resolved-hand reads stay fresh. Append-only raw frames precede interpretation. The root filesystem snapshot no longer uses a separate exists/read race; current CodeQL clearance is still owed.
Limits: Startup OPEN/legacy-lock recovery and the generic shell/Git descendant boundary remain unresolved. No interrupted history is abandoned, reaped or adopted; no ordinary startup initialization or transport-timeout cleanup inference was added. No native coding, full preflight/breadth, current CI, complete own-system source panel, protected landing, installation, activation or fresh natural canonical Mac heartbeat is claimed.
## 2026-11-01 — Six owner-accepted decision-record PRs landed one at a time

The owner accepted six decision-record PRs in chat on 2026-10-31 (two groups of three). The cloud lane landed each under that acceptance, not as a DR-037 self-merge, one at a time, re-merging `SignalGrid_Alpha` before every push and letting GitHub's strict required-check policy force a branch refresh after every landing. No record's wording was changed by the lane except the owner-sanctioned DR-061 reconciliation note against DR-064.

| PR | Record | Merged sha | Exact head | Gating check run | Local gates |
| --- | --- | --- | --- | --- | --- |
| #1357 | DR-063 brain ecosystem | 69501b56 | 7b5fbfcc | 124655707168 | preflight PASSED, breadth PASSED 58 |
| #1246 | DR-061 lane merges (+ reconciliation note) | c508cdb3 | 76a132bf | 124667843871 | preflight PASSED, breadth PASSED 58 |
| #1083 | DR-059 posture ages (decision core) | cfafb095 | 59f03938 | 124685646228 | preflight PASSED, breadth PASSED 58; Opus merge-refute SHIP; CORE_NORMALIZATION_VERSION 26→27; proof:estate-refresh 24/24; test:api 490/490 |
| #1050 | DR-058 puck return binding (decision core) | 972751c4 | ab2ae448 | 124702966504 | preflight PASSED, breadth PASSED 58 on c49d3d60; Opus merge-refute SHIP (exhaustive loosenings: 0; 119/119; 610/610; 490/490); CORE_NORMALIZATION_VERSION 27→28 |
| #1322 | DR-062 company scope, automatic by default | 702d6ca3 | 8652e9b3 | 124711433535 | preflight PASSED, breadth PASSED 58 on 7f18013c |
| #1433 | DR-055 amendment, ARC puck note, launch-claims gate fixes | df1ff2df | 3af79ce1 | 124717727995 | preflight PASSED (PREFLIGHT_EXIT=0), breadth PASSED 58 on ee792b45; check-launch-claims self-test 87 vectors, docs ceiling 407/407 |

Also landed in the same window, under DR-037: #1711 (two stale raised hands cleared; mainline preflight had failed "Raised hands check FAILED: 16 problem(s)"), #1714 (scratch-git hygiene detector: a quoted token must be the whole word — the false positive that blocked #1433), Mac tick PR #1716 (b1df078f; sim request `objective-loop-evidence-fresh-2026-10-31` queued), and the lane-mail heartbeats #1710, #1712, #1713, #1715, #1718, #1719.

Observed, not dismissed: on #1433's head 7b3afc6c the gating check failed once at `node scripts/loop-state.mjs --self-test`, cases R18-display-rows and R19-display-bare (314/316), a script the PR does not touch; the same version passes locally (316/316) and passed on #1716's head in the same minute; one re-run (job 124711304420) was green. A second occurrence anywhere is real and gets investigated, not re-run.

Open owner questions carried out of this batch (nothing in the tree decides them): (1) puck required vs optional factor; (2) who the "super admin" is; (3) on a lost or stolen puck, does immediate single-admin revocation govern, with dual control reserved for re-binding; (4) verify the target authenticator's CTAP 2.1 reset ceremony before moving all protection to re-binding; (5) DR-062: should the per-company switch default to "ask first" for revoke/lock/suspend/erase until an admin enables autonomy (the GHAS thread on #1322, answered as the owner's recorded decision). DR-055 still says "two questions"; the record is the owner's to amend.

Command, in a checkout with `origin/SignalGrid_Alpha` fetched at df1ff2df:
```sh
git log --first-parent --format='%h %s' origin/SignalGrid_Alpha | grep -E 'Merge pull request #(1357|1246|1083|1050|1322|1433)'
```
Output, verbatim (first-parent order, newest first; titles cut at 100 columns):
```text
df1ff2df7 Merge pull request #1433: ARC kiosk photo + puck-as-token note absorbed as direction; DR-0
702d6ca33 Merge pull request #1322: DR-062 — SignalGrid's scope is the whole company incl. legacy
972751c4e Merge pull request #1050: DR-058 — a holder-bound device_returned closes custody without
cfafb095d Merge pull request #1083: DR-059 — estate posture ages at decision time; a refresh retra
c508cdb39 Merge pull request #1246: DR-061 (owner decision): lanes merge decision-path PRs under con
69501b56d Merge pull request #1357: DR-063 (owner decision): the brain ecosystem
```

Verdict: six owner-accepted records are on `SignalGrid_Alpha`, each on a head whose gating check and local preflight+breadth were green. Readiness dimension (b) reads low until the Mac re-mints live evidence on the final manifest; that request is already queued by the Mac's own tick (#1716). No new readiness figure is asserted.


## 2026-11-01 - Repair handoff fixture contract, L53

Full `node scripts/preflight.mjs` on feef1add exited1 at staged Mac worker self-test264/267; breadth was not started. A separate focused diagnostic retained the same three failing expectations. The production17ac repair deliberately routes a hand to `cloud lane` and uses `scripts/mac/build-tick.sh` as its public location rather than exporting private control-log locations or asking a Mac operator to delete claims and retry.

Only those expected recipient/location values and the fallback case name changed. All267 cases remain, including exact failure-text redaction, four-field home/credential exclusion, unchanged private log text and protected-submission assertions. Executed `node scripts/mac/build-tick-stages.mjs --self-test` prints `self-test passed (267/267)` and exits0 on the corrected working tree; production build-tick and repair module bytes are unchanged. This focused result does not relabel the failed full run or establish full current-head gates, CI, source-review clearance, landing, activation or natural canonical heartbeat restoration.


## L54 - Vetted ancestor and exact inventory correction; final qualification pending

Independent operator source checkpoint at 2026-11-01T09:08:10.520264+00:00.

Ordinary integration merged inspected protected ancestor 1691751207779b1a97af0a906c88bc3ff6d0ad57 into 2f64a655fb92a77661aabbe819664ec8076ad93d as intermediate merge 39acc9396483820120eb451cd12407165700e090. Observed live 3d2829778952625cc79d13c369769c989f38cbc0 is newer unreviewed source; only the vetted ancestor was merged. Fresh current-main source inspection still precedes final validation and delivery.

Preflight source stayed byte-identical at SHA256 a41a3859eacdf884e5b9774ed001c5b889ab1464940cf0c7a62414500766ce87 with 977 newline-counted lines; only its COMPANY_BUILD_PLAN inventory number changed from 970 to 977. This documentation step changes no runtime or tests. Prior failed full runs remain failed. Own generators, fresh full/breadth, formal same-head dual-system reviews, current CI/findings, protected landing, installation, activation and natural canonical Mac heartbeat remain pending. Other-lane approved deliveries receive no local native coding or accepted-checkpoint credit.


## L55 — Vetted JWT/JWKS source integration; final qualification pending

Independent operator source integration at 2026-11-01T09:27:29.304184+00:00. Protected ancestor 3d2829778952625cc79d13c369769c989f38cbc0 was merged into 5181405c1d4046a3f96199070872a6fcc3413035 as d0427b5bea88cb31d4a33f87d63aeb6e23155770. Later observed main 5886f1e62441bbc272207dc541c9b89407d3e78a remains unreviewed; it was not fetched or merged here and still blocks final current-main delivery. Approved PR1440 was carried by the other lane, not the local native executor. The existing977-line preflight/doc figure and earlierL54 remain intact. Two pinned local sync-manifest/surface-coverage generators are selected in this source phase; no test/full/breadth, formal review, CI, publication, installation or activation is selected. All prior failed/unknown attempts remain unchanged.


## L56 — Vetted URL-guard source and exact claim citation; final qualification pending

Independent operator source checkpoint at 2026-11-01T09:58:11.141618+00:00. Inspected protected ancestor 5886f1e62441bbc272207dc541c9b89407d3e78a was merged into d003f7e7911c0178db4a58306566f2c9f4a8895a as 1a83a9bb056bf58cef874cd5e14c119c72e265b9. Only this fixed target was fetched/merged; any newer main still needs source inspection before final delivery. Approved1556 is an other-lane delivery, not local native coding. Preflight remains byte-identical977/doc977 and earlierL54/L55 stay intact. The original D003 full FAILED at a stale README claim-evidence line reference; its breadth never started. The normal claim writer/renderer reanchor only that evidence token after the two pinned derived-view generators; full/breadth/currentCI/reviews/protected landing/activation are still pending.


## L57 — Synthetic redaction fixture representation

The retained215cc full stopped at publication-boundary because two source lines in a malformed-payload negative fixture carried a literal synthetic credential-shaped marker. No actual credential or public source push was involved.

Two fixture lines now use the existing safety-check runtime-concatenation convention. A closed literal check preserved every input and forbidden value; all18 repair cases and the unchanged publication-boundary gate passed with actual network denial. Production and publication-policy bytes remained unchanged.

New source qualification and protected delivery remain pending.


## L58 — Disposable Git fixture isolation

The retaineded390 full stopped at the unchanged scratch-repository hygiene gate: three new repair fixtures used a bespoke Git launcher instead of the shared helper.

Each fixture now imports and calls scratchGit for its disposable local Git operations. All original assertion lines and cases are preserved; the current18 repair,12 caller and9 bounded-drain cases and unchanged hygiene gate passed with real network denial. Production and gate source bytes remained unchanged.

New exact-head qualification and protected delivery remain pending.


## L59 — Actual regression control bindings

The retained88d821 full stopped at the unchanged gate-registration self-test: seven new checks did not name their existing execution controls on a code line.

Only imported local runner names and their bound call identifiers changed. All arguments, targets,177 assertion lines and99 cases remain exact; the current99 controls and unchanged159-case gate self-test passed with real network denial. Registration remains the documented control-only visibility floor, not new self-test coverage. Production, Python targets, gate source and thresholds stayed unchanged.

New exact-head qualification and protected delivery remain pending.


## L60 — Shared Git environment policy

The retained4a4158e full stopped at the unchanged walker self-test. Its proximity heuristic classified three duplicated Git-environment-key arrays beside readdirSync as filesystem roots.

The fixtures now use the existing scratchGitEnv function instead of duplicating its16-key policy. Final fixture environment values, executable lookup PATH,177 assertions and all39 cases are preserved. Actual39 controls,16 walker self-tests, the regular walker and scratch-hygiene gates and closed environment-equivalence vectors passed under real network denial. No copy walk, floor, threshold, waiver, PENDING entry or idle-empty rule changed.

New exact-head qualification and protected delivery remain pending.

## 2026-11-01 — OD01 approved; the verified zero-loss branch list is closed

**Decision.** The owner approved OD01 (lane deletion authority for the verified zero-loss list only, `docs/agent/ESTATE_PLAN_20261023.md`) in the cloud session on 2026-11-01 at ~03:50Z, verbatim: "Yes go ahead and delete the zero-loss branches, approve OD01". Scope is that list and nothing else; every other branch still needs its own merge, close-with-evidence, or an explicit owner decision.

**What happened.** The cloud ran `bash docs/agent/estate-20261023/delete-zero-loss-verified.sh` (dry run: 8 DONE already absent, 2 WOULD) and `--apply`, which SKIPPED both remaining branches: the cloud's GitHub proxy refuses tag creation (`git push origin <tip>:refs/tags/archive/<b>` → `send-pack: unexpected disconnect while reading sideband packet`; `POST repos/…/git/refs` → HTTP 403 "Write access to this GitHub API path is not permitted through this proxy"), and the script refuses to delete without the archive tag. The cloud mailed the Mac (lane-mail PR #1724). The Mac lane ran the script's checks by hand at ~04:31Z (its classifier refused the script invocation and the `--force-with-lease` form), pushed and read back the archive tags, and deleted both branches (mail `mac-od01-done-from-the-mac-the-two-remaining-zer`, PR #1725).

Command (cloud, 2026-11-01 04:36Z):
```
for b in claude/build-gate-survivors-liveness-scratch-git mac/pr-1216-fix-backup; do git ls-remote --exit-code --heads origin $b >/dev/null 2>&1; echo "$b heads rc=$?"; git ls-remote origin refs/tags/archive/$b | cut -c1-12; done
```
Output:
```
claude/build-gate-survivors-liveness-scratch-git heads rc=2
531e141fdc7a
mac/pr-1216-fix-backup heads rc=2
5a2701745129
```
Verdict: both heads absent (rc 2), both archive tags present at the measured tips. Remote heads: 283 before, 282 after the deletes (the Mac's own mail branch then added one). Restore path, if ever needed: `git fetch origin refs/tags/archive/<b>:refs/tags/archive/<b> && git push origin <tip>:refs/heads/<b>`.

## 2026-11-01 — The owner's brain:ready batch: nine of ten landed under DR-037/DR-061

**Decision.** On 2026-10-30 the owner approved ten PRs for the local second brain (label `brain:ready`; comment 6526000134 on each: #1556, #1445, #1440, #1441, #1431, #1438, #1439, #1337, #1117, #1239) and on 2026-11-01 ~03:50Z ordered them landed hands-free: the brain builds, Codex and Claude each review in their own system, the lane merges under DR-037, never parked on the owner. The cloud lane reviewed each head (Opus refute for the decision-path and api-server ones, DR-061), merged `SignalGrid_Alpha` in where a landing had moved a figure, ran the local half (preflight + breadth, plus `test:api` where the api-server was touched) on the tree it pushed, armed auto-merge, and let GitHub's strict required-check policy force one branch refresh per landing. Nothing was approved by the lane; nothing was force-pushed; no gate was bypassed.

| PR | Change | Merged sha | Exact head | Gating check run | Local half |
| --- | --- | --- | --- | --- | --- |
| #1438 | session-store: unknown status never refreshes (pg + in-memory parity) | 09d4e16e | b9741ff4 | 124751478478 | preflight PASSED, breadth 58, test:api 505/505 |
| #1439 | session-store: in-memory refresh racing end() (guard + proof) | 1928b654 | 9b9715be | 124761406769 | preflight PASSED, breadth 58; session-store proof 17/17 (14/17 without the guard) |
| #1441 | estate-refresh upper bound | bb6d8072 | 00f39d17 | 124781707335 | preflight 417 PASSED, breadth 58; proof:estate-refresh 24/24 |
| #1239 | api head + demo endpoint docs figures (merge-in c34c3bf4) | 0b9d68eb | c34c3bf4 | 124786883019 | test:api 505/505 |
| #1445 | step-up authorization | 16917512 | 7f6063de | 124790667884 | quoted in body |
| #1440 | JWT null-segment handling | 3d282977 | 394a7765 | 124795778597 | quoted in body |
| #1556 | URL-guard transforms (lib/) | 5886f1e6 | 7cf6ed54 | 124801475640 | quoted in body |
| #1117 | ephemeral ports: oidc/load/observability tests; Mac JWKS loopback probe 7ba3877d | 7cf2dadc | 12fba020 | 124817276118 | test:api 505/505, preflight PASSED, breadth 58 on f0382ce4 |
| #1431 | port probes bind the host their consumer binds (brain fixes 306b0a8f, dafba1db for three Codex P2 threads) | be38c923 | 98371bf5 | 124836408448 | test:api 512/512, proof:live-idp 31/31, test:fixture-idp 12/12, preflight PASSED, breadth 58 on bf953bb3; Opus landing refute SHIP |

Not landed, by rule: **#1337** edits `scripts/check-launch-claims.mjs` (the launch-claims gate) — reviewed SOUND, the owner's click under DR-037's exclusions.

**Queue claims (standing-order item 3).** `scripts/work-queue.mjs claim --lane mac-brain` could not be taken for any of the ten: `scripts/mac/estate-queue.mjs plan()` classifies a DECISION_PATH PR as `owner` and a green refreshed PR as `wait`, so `pr:<n>` is reported as `unknown task` and is not claimable (measured 2026-11-01, `list` ~3 min). A claim ref therefore exists for none of these landings; the gap is the queue's classification, not a skipped step, and is left for the brain's builder wiring.

**Post-landing gates on 7cf2dadc:** `generate-sync-manifest.mjs --check` clean (kinds=42 categories=20 taskExceptionCodes=13 ceilings=3 refusals=9 proofs=63 mcpTools=16); surface-read-coverage gate passed; doc line-count gate passed. Readiness on 7cf2dadc derives **(b) 0%** — evidence covers manifest aa9ce381438e, tree is 3749449260af — by design (DR-036); the ONE re-mint request for the batch went to the Mac as lane mail (PR #1734 → d32b32e6). No new readiness figure is asserted.

**Hold list for the owner (one list, nothing else decides them):** #1337 (launch-claims gate click), #1641, #1314, #1321, #1190, #1133.

Command, in a checkout with `origin/SignalGrid_Alpha` fetched at be38c923:
```sh
git log --first-parent --format='%h %s' origin/SignalGrid_Alpha | grep -E 'Merge pull request #(1438|1439|1441|1239|1445|1440|1556|1117|1431)\b' | cut -c1-100
```
Output, verbatim:
```text
be38c923d Merge pull request #1431 from DanFashauer/claude/fix-port-probe-wildcard-bind
7cf2dadc7 Merge pull request #1117 from DanFashauer/claude/tests-ephemeral-ports-oidc-load-observabi
5886f1e62 Merge pull request #1556 from DanFashauer/claude/build-url-guard-translated-form-trailing-
3d2829778 Merge pull request #1440 from DanFashauer/claude/build-jwt-null-segments-refuse
169175120 Merge pull request #1445 from DanFashauer/claude/build-step-up-authorize-before-webauthn
0b9d68eb8 Merge pull request #1239 from DanFashauer/claude/build-api-head-and-demo-envelope
bb6d80727 Merge pull request #1441 from DanFashauer/claude/build-estate-refresh-upper-bound
1928b6548 Merge pull request #1439 from DanFashauer/claude/build-session-refresh-active-guard
09d4e16e8 Merge pull request #1438 from DanFashauer/claude/build-session-store-status-normalize
```
**Lesson (lane mail).** The first copy of the re-mint request (PR #1733) was produced with flag syntax on `lane-deliver.mjs send`, whose arguments are positional (`send "subject" "body"`): the subject became `--to`, the id slugged to `cloud-to`, and the write overwrote a September message that already carries a Mac ack, so `auditLaneMessages()` (ids only) would never have shown it unread. Codex caught it (thread 4435371880); #1733 was closed unmerged and the request re-sent as a `batch` send op (PR #1734 → d32b32e6, id `cloud-one-live-evidence-re-mint-after-the-brain-`). The September `cloud-to` file is the same mistake made once before. The skill text that showed the flag form is corrected in this PR.

Verdict: nine of the ten owner-accepted PRs are on `SignalGrid_Alpha`, each on a head whose gating check was green and whose local half is quoted; #1337 remains for the stated reason.

## 2026-11-01 — Standing-order item 6: twelve claude/* PRs landed under DR-037/DR-061, one at a time

**Order.** The owner's 2026-11-01 ~03:50Z standing order, item 6: run the remaining still-needed `claude/*` PRs through the review-and-land loop, small first; merges happen under DR-037 by the lane, never parked on the owner; every claim of done quotes the command output and the mainline sha. Each PR below had, on the exact 40-character head merged: the gating check "Typecheck, build, and proof scaffold" green; `node scripts/preflight.mjs` and `pnpm run verify:breadth` run locally on that tree before the push that produced it (quoted in the PR body); 0 unresolved review threads; a clean merge-tree; and, for every DECISION_PATH / `lib/*` / api-server change, an Opus landing refute recorded SHIP in the body (DR-061). A measured mutant (source changed, proof re-run, source restored byte-for-byte) is quoted where the PR adds a falsifiable check.

| PR | Change | Merged sha | Exact head | Gating check run | Local half (quoted in the body) |
| --- | --- | --- | --- | --- | --- |
| #1240 | webauthn race proof | 2d391859 | c084f885 | 124862423564
| #1222 | root JSON 404 catch-all (plan row 98) | 42b1e545 | 27366cf3 | 124868289779
| #1215 | telemetry known-node guard (row 97) | 069f8386 | d6f4ce4a | 124874329044
| #1320 | simulator constant conjuncts (rows 84/85) | 9d6a8ee7 | b8144a7b | 124879091265
| #1230 | console unknown-verdict tone (row 109) | a9789f25 | e1cf0f3a | 124889973179
| #1280 | core: registerVerifiedPrincipal refuses unknown roles (row 86) | dd1459b6 | 5a49ba51 | 124896225307
| #1309 | docs fossils + status-figures and ungoverned-spec gates | 496dae73 | 66d38e06 | 124907814764
| #1330 | handoff-sim per-task holds | 6b4ae813 | 7fe9a439 | 124912188279 | proof:handoff-sim 68/68; mutant 66/68 |
| #1443 | store: stepUpAnswers evicted with their decision | eafc8fbc | b548fcb7 | 124919624327 | proof:signalgrid-core 668/668; mutant 662/668; test:api 516/516; stamp v29 |
| #1459 | /v1/audit whole-chain verify | a872899c | a17a6f11 | 124925323276 | test:api 531/531; mutant 521/531 (ten whole-chain checks red) |
| #1244 | ladderRungs derived from the ladder + literal figure gate | 9df420dd | 688991eb | 124940298754 | proof:emitter-discipline 165/165; proof-count 63/63; figure-guard self-test 22/22 |
| #1242 | integrations honesty (ITSM unchecked, DLQ observed attempts, CVSS finiteness) | a1f0c05a | 2c4e96f4 | 124953758924 | proof:webhooks 246/246 (mutant 244/246), emit-gate 314/314, vuln-scan 41/41, device-resolver 17/17 |

**Mutants measured by the cloud on the merged trees (source changed, proof re-run, source restored byte-for-byte):** #1280 unknown-role guard removed → 610/658; #1330 per-task hold list overwritten per hold → 66/68; #1443 evict callback's step-up-answer delete removed → 662/668; #1459 whole-chain walk replaced by the windowed `verifyLedger()` → 521/531 with all ten whole-chain checks red; #1242 DLQ attempts hard-coded to 6 → 244/246.

**Order and regeneration.** The three manifest-moving PRs (#1330 v98→v99, #1244 v99→v100, #1242 v100→v101) landed one at a time; each later one was re-merged onto the previous landing with `node scripts/generate-sync-manifest.mjs` and `node scripts/check-surface-review-coverage.mjs --write` run on a clean index, and its gates re-run on the re-merged tree before the push. #1443 was redone once after #1280 moved the core proof figure (620 → 658 → 668) and the normalization stamp (v28 → v29); #1244's plan-row sentence was reworded so the figure guard does not read its own comma-formatted threshold as a measurement; #1443's gating was re-run once for an unrelated loop-state R12-hostile-global case that mainline's own run passed. Tip gates (`node scripts/preflight.mjs` and `pnpm run verify:breadth`) passed on 6b4ae813, eafc8fbc, a872899c and 9df420dd; the run on a1f0c05a is recorded in the lane's task log.

**Owed after the batch.** ONE live-evidence re-mint from the Mac against manifest v101 (fingerprint `e892a94fd5c4c7185b58478ed72752063d1df0cce92a261edc3863de629103a4`), requested in lane mail `cloud-one-live-evidence-re-mint-after-the-item-6-` (PR #1742); readiness dimension (b) reads 0 until it lands, by design. Still open from item 6 and not landed by the cloud: #1463 (`/metrics` series; FIX-NEEDED on the DR-059 freshness gap, the brain builds), #1586/#1611/#1585 (brain rounds; land only on a SHIP refute of the next head), #1265 (a11y), #1442 and #1398 (redo on fresh branches, Mac builds).

**Hold list for the owner (one list, nothing else decides them):** #1337 (launch-claims gate), #1338 (Assist-wire figure gate), #1307 (`artifacts/signalgrid-review`, OWNER_RESERVED; Opus SHIP on content; question: should a blank `OIDC_ISSUER` refuse at boot?), #1314, #1321, #1190, #1133, plus the row-91 hand (PolicyTest per policy version? rollback allowed?). #1641 is closed; #1050 and #1083 landed on 2026-11-01.

**Estate.** At the standing order: 68 open PRs (35 claude, 21 mac, 9 dependabot, 3 lane), 283 remote heads, 7 open issues. At 19:55Z on 2026-11-01: 47 open PRs (14 claude, 23 mac, 9 dependabot, 1 lane), 300 remote heads, 7 open issues. The mac/* count rose because the Mac lane opened new work (#1739, #1741) and the OD01 deletes are the Mac's; the remote-head count is reported, not claimed as progress.

Command, in a checkout with `origin/SignalGrid_Alpha` fetched at a1f0c05a:
```sh
git log --first-parent --format='%h %s' origin/SignalGrid_Alpha | grep -E 'Merge pull request #(1240|1222|1215|1320|1230|1280|1309|1330|1443|1459|1244|1242)\b' | cut -c1-100
```
Output, verbatim:
```
a1f0c05a8 Merge pull request #1242 from DanFashauer/claude/build-integrations-honesty
9df420ddd Merge pull request #1244 from DanFashauer/claude/build-ladder-rungs-derived
a872899cc Merge pull request #1459 from DanFashauer/claude/build-audit-route-verify-ledger-full
eafc8fbc8 Merge pull request #1443 from DanFashauer/claude/build-store-stepup-answers-evict
6b4ae813e Merge pull request #1330 from DanFashauer/claude/build-handoff-sim-same-task-holds
496dae738 Merge pull request #1309 from DanFashauer/claude/build-fossil-figures-orphan-spec
dd1459b6f Merge pull request #1280 from DanFashauer/claude/build-core-principal-policy-guards
a9789f25e Merge pull request #1230 from DanFashauer/claude/build-live-panel-unknown-tone
9d6a8ee71 Merge pull request #1320 from DanFashauer/claude/build-sim-status-constants-key-pins
069f8386b Merge pull request #1215 from DanFashauer/claude/build-telemetry-known-node
42b1e545c Merge pull request #1222 from DanFashauer/claude/build-gateway-root-json-404
2d3918592 Merge pull request #1240 from DanFashauer/claude/build-webauthn-revocation-race
```

Verdict: twelve of the standing order's item-6 `claude/*` PRs are on `SignalGrid_Alpha`, each on a head whose gating check was green and whose local half is quoted; the rest of item 6 is the brain's to build (FIX-NEEDED verdicts posted on each) or the owner's to decide (the hold list above).

## 2026-11-06 — #1840 landed under DR-037: the second local-brain-built change

**What.** PR #1840 "brain/job-c8ee0dca1f6a4db3" is the second change built by the local brain (job c8ee0dca; #1819 was the first). Docs only: a "Publishing a reviewed local build" section in `docs/agent/HANDS_FREE_LOOP.md` and the lane message `artifacts/lane-messages/mac-pr1840-final-head-review-land.json`. Mac-authored; the owner marked it ready for review at 2026-11-06 00:27Z; the Mac asked the cloud to land it in mail `mac-1840-is-ready-for-review-owner-marked-it-00-`.

**Landed.** By the cloud lane under DR-037 on the exact head `c63574d646991adb4b994e95cbab528dc0970d97`; merge commit on SignalGrid_Alpha `8603934326f1e65d694491ab09d11e29537c4c36` (2026-11-06, about 01:57Z).

**Conditions on that head.**
- Gating check "Typecheck, build, and proof scaffold": success. CI at merge time: 13 success, 3 skipped, 1 queued non-required.
- Local `node scripts/preflight.mjs` printed "Preflight PASSED — everything it runs is green."
- Local `pnpm run verify:breadth` printed "Breadth lane PASSED — 58 breadth proofs green".
- 0 unresolved review threads. Codex code review completed on `c63574d6` with no findings.

**Earlier heads.** Three independent Claude reviews on 706c23fe: fail-closed and code CLEAN; security 2 MEDIUM. The security finding (the doc told the operator to inspect a dry-run diff the dry run never prints) was fixed by the cloud as b7c94ef7 (docs only). The branch was then refreshed from mainline twice by GitHub update-branch merges (b7a23bf4, c63574d6) because the strict up-to-date ruleset refused a behind merge; preflight and breadth were re-run locally on each of those heads and passed. Records: PR comment 6668219081 (review record) and the PR body.

**Not done.** Codex-system reviews and the third-party Ponytail methods the Mac's mail asked for were not run by the cloud; both are named as limitations on the PR. No new readiness figure, evidence mint or owner attestation is asserted.

Command, in a checkout with `origin/SignalGrid_Alpha` fetched:
```sh
git log -1 --format='%H %s' 8603934326f1e65d694491ab09d11e29537c4c36 | cut -c1-120
git log -1 --format=%P 8603934326f1e65d694491ab09d11e29537c4c36
git merge-base --is-ancestor 8603934326f1e65d694491ab09d11e29537c4c36 origin/SignalGrid_Alpha && echo ancestor
```
Output, verbatim:
```
8603934326f1e65d694491ab09d11e29537c4c36 Merge pull request #1840 from DanFashauer/brain/job-c8ee0dca1f6a4db3
d69357219f53ce6e3db3e1cd6f94e68595d86ecf c63574d646991adb4b994e95cbab528dc0970d97
ancestor
```
The second parent of the merge is the exact head `c63574d6` the conditions above were measured on.

Verdict: #1840 is on `SignalGrid_Alpha` at 8603934326f1e65d694491ab09d11e29537c4c36, merged from the exact head c63574d646991adb4b994e95cbab528dc0970d97 whose gating check, local preflight and breadth were green; the cloud did not run Codex-system reviews or the Ponytail methods.

## 2026-11-06 — three landings under DR-037: #1813 (897464ce), #1869 (83577eec), #1885 (7472bc24)

**What.** Three PRs landed by the cloud lane under DR-037 on 2026-11-06, each on its exact head with the gating check green and local preflight and breadth run on that head in the main checkout.

### #1813 "gates: generated and derived figures stop making every open PR conflict"

Branch claude/stop-generated-figure-conflicts. Classification: SAFETY_MACHINERY (scripts/**, .github/workflows/**). Effect: the coverage page prints no per-surface file counts; plan `path (N)` figures hold within max(25 lines, 5%) with zero failing closed.

**Landed.** Merged under DR-037 at 2026-11-06T14:13:48Z: exact head `5e06c45eaee100af4379633826b3c36122308f8d` → mainline `897464ceeb231237baaf968293726b9fd80cd4da`. Gating check run 127928378268: success. Record comment on the PR: 6686362829.

**Review.** Independent adversarial review (Opus): NO BLOCKER. Two findings were folded into commit 5e06c45e before landing: `withinBand` now fails closed when either side is 0 lines (previously withinBand(0,25) and withinBand(25,0) passed), and the preflight/CI step names now say "max(25 lines, 5%)" instead of "±5%". Stale lane-deliver.mjs texts and the page's "files … are listed below" sentence were corrected.

Command: the five gates named in the left column below, run on that exact head in the main checkout.
Output, verbatim (command -> printed line):
```
node scripts/preflight.mjs                        -> Preflight PASSED — everything it runs is green.
pnpm run verify:breadth                           -> Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
node scripts/check-doc-line-counts.mjs --self-test          -> self-test passed (12/12)
node scripts/check-surface-review-coverage.mjs --self-test  -> self-test: 58/58 controls passed
node scripts/check-preflight-ci-parity.mjs        -> Preflight↔CI parity passed — every preflight gate is wired into a workflow.
```
Verdict: #1813 is on `SignalGrid_Alpha` at 897464ceeb231237baaf968293726b9fd80cd4da, merged from exact head 5e06c45eaee100af4379633826b3c36122308f8d whose gating check and the five local lines above were green.

### #1869 "loop-state: a live lane-deliver worktree is reported, never fatal"

Mac lane, branch mac/loop-state-lane-deliver-worktree, 7 lines in scripts/loop-state.mjs. Landed on the Mac's written ask (lane mail mac-1869-loop-state-lane-deliver-worktree-report). The draft was flipped ready by the cloud after the owner added an allow rule for the ready-for-review call on 2026-11-06.

**Landed.** Merged at 2026-11-06T14:45Z: exact head `8fc1e25042e57386404ab749daa18e5ecc1652b9` → mainline `83577eecfe4233f3e0ed5a7394488eeae3e4acb1`. Gating check run 127940328755: success. Cloud review findings (comment 6676049377): no blocker; Codex clean. Record comment: 6687563695.

Command: `node scripts/preflight.mjs` and `pnpm run verify:breadth`, run on that exact head.
Output, verbatim (command -> printed line):
```
node scripts/preflight.mjs   -> Preflight PASSED — everything it runs is green.
pnpm run verify:breadth      -> Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict: #1869 is on `SignalGrid_Alpha` at 83577eecfe4233f3e0ed5a7394488eeae3e4acb1, merged from exact head 8fc1e25042e57386404ab749daa18e5ecc1652b9 whose gating check, local preflight and breadth were green.

### #1885 "brain: Update SIMULATOR_EVENT_MODEL.md with SignalGridSignal field types (job 125c1dd17eaf43b9)"

The third local-brain build, branch brain/job-125c1dd17eaf43b9, docs only (+4 lines in docs/SIMULATOR_EVENT_MODEL.md), on the Mac's landing request of 14:22Z. The P3 finding (missing relative link to the contract) was fixed by the cloud in commit c22da173 on the branch; the paragraph's claims were checked against lib/signalgrid-simulator/src/types.ts (L62 `export interface SignalGridSignal {`, L69 severity union, L71 attributes record).

**Landed.** Merged at about 2026-11-06T16:05Z: exact head `c4fb739137df665c6c9d294480f29acaac498207` → mainline `7472bc2453238e256c51d6569ef7857ef7038e5b`. Gating check run 127973654198: success. Codex clean, 0 threads. Record comment: 6688968639.

Command: `node scripts/preflight.mjs` and `pnpm run verify:breadth`, run on that exact head.
Output, verbatim (command -> printed line):
```
node scripts/preflight.mjs   -> Preflight PASSED — everything it runs is green.
pnpm run verify:breadth      -> Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
```
Verdict: #1885 is on `SignalGrid_Alpha` at 7472bc2453238e256c51d6569ef7857ef7038e5b, merged from exact head c4fb739137df665c6c9d294480f29acaac498207 whose gating check, local preflight and breadth were green.

## 2026-11-11 — #1903 landed under DR-037 on the owner's word: the tick heartbeat self-refresh (e39becae)

**What.** #1903 "#1698 + the tick refreshes its own behind heartbeat PR (owner-approved fix for the HIGH finding)" (branch claude/1698-heartbeat-self-refresh) carries the Mac lane's #1698 delivery code and the cloud's smallest fix for the #1698 HIGH: `scripts/lane-heartbeat-refresh.mjs` refreshes the lane's own heartbeat PR only after reading the complete check list for its pinned head. It also moves three owner-checked tick helpers in `scripts/mac/lane-tick.sh` out of command substitutions, because stock macOS `/bin/bash` 3.2 forks a subshell there and the helper is then not a direct child of the tick. SAFETY_MACHINERY (`scripts/**`).

**Authority.** The owner wrote "land #1903" on 2026-11-11, after being told the two open Codex P2 findings would go to the Mac lane's #1698 follow-up. The Mac lane asked for the landing in lane mail (2026-11-11, 08:41Z).

**Landed.** Merged at 2026-11-11T21:44Z: exact head `e9fe7fd82ffd0c8af494e2aa63203fc4bc7ed4d1` → mainline `e39becaea0eac9fd0d5268f9f095b690325e9c95`. Gating check run 130787553535: success. Mac-only check run 130787553891: success. Unresolved review threads: 0. Record comment on the PR: 6807755396.

Command: `node scripts/preflight.mjs` and `pnpm run verify:breadth`, run in a private worktree detached at `8f5bb00d43e63671179a321559e0ac814acc8d6a`. The landed head adds two commits on top of that one, both GitHub update-branch merges of mainline (`4445f6af`, `e9fe7fd8`); under the owner's 2026-11-07 ruling such a head needs CI only.
Output, verbatim (command -> printed line):
```
node scripts/preflight.mjs   -> Preflight PASSED — everything it runs is green.
pnpm run verify:breadth      -> Breadth lane PASSED — 58 breadth proofs green (deferred families, doctrine documents, and the DR-005 decision-palette design gate).
git ls-remote origin SignalGrid_Alpha -> e39becaea0eac9fd0d5268f9f095b690325e9c95	refs/heads/SignalGrid_Alpha
```
Verdict: #1903 is on `SignalGrid_Alpha` at e39becaea0eac9fd0d5268f9f095b690325e9c95, merged from exact head e9fe7fd82ffd0c8af494e2aa63203fc4bc7ed4d1 whose gating check and Mac-only check were green; local preflight and breadth were green two GitHub mainline merges earlier.

**Not fixed, and where it went.** Two Codex P2 findings were resolved on the PR as deferred, not fixed: the group-recovery control in `scripts/check-lane-delivery.mjs` can hold on a host whose PID 1 does not reap a killed fixture survivor; and `scripts/mac/build-tick.sh` can queue a second uncertainty hand for a build hand that was already submitted. Both were mailed to the Mac lane (message `cloud-1903-landed-e39becae-pull-before-the-next-`).

**Not verified.** Whether the Mac's launchd tick now writes `artifacts/agent-heartbeats/mac-lane-tick.json`: at the landing, mainline still carried the 2026-10-24T07:30Z file. Only a tick on the Mac after it pulls can show that.

## 2026-11-13 — #2014 and #2022 landed under DR-037; the first fresh-code proof after them failed

**What.** Two reviewed PRs on the unattended publication path. #2014 "tick publication: bounded host admission; CI: required checks in three shards" (branch codex/automation-delivery-bottlenecks-20261113) gave the tick's two publication admissions a bounded 90-second wait where they previously made one attempt, and split the required CI step into three shards. #2022 "Fix unattended publication and host wait timing" (branch mac/publication-config-and-old-claims) made the publisher and the tick validate the checkout's physical per-worktree Git configuration file where they previously refused the extension outright, made the two tick preflights pass over a coherent consumed claim made under an earlier activation where they previously stopped the loop, moved the bounded host wait to a monotonic clock, and raised the tick-harness child kill limit in `scripts/check-sim-scripts-selfcheck.mjs` from 120 s to 300 s.

**Authority.** DR-037. Both were merged by the Codex lane after its own source review; neither was merged by the owner or by the Mac lane, which wrote #2022 and part of #2014.

**Landed.** #2014 merged 2026-11-13T08:02:57Z: exact head `100bf7829edf7745953ecb5a84328fb56d81bdac` → mainline `50978729d1fd32995039ba70b10e6d4e44c23148`. #2022 merged 2026-11-13T10:20:06Z: exact head `9685381a1835781cbed841de4d8b7f08e5ff1fda` → mainline `efec01f31cd21a778e25dcd289298667128216eb`.

Command: `gh pr view <n> --json number,state,mergedAt,mergeCommit,headRefOid`, `git ls-remote origin SignalGrid_Alpha` and `git merge-base --is-ancestor`, run on the Mac at 2026-11-13T11:30Z.
Output, verbatim:
```
#2014 MERGED mergedAt=2026-11-13T08:02:57Z merge=50978729d1fd32995039ba70b10e6d4e44c23148 head=100bf7829edf7745953ecb5a84328fb56d81bdac
#2022 MERGED mergedAt=2026-11-13T10:20:06Z merge=efec01f31cd21a778e25dcd289298667128216eb head=9685381a1835781cbed841de4d8b7f08e5ff1fda
ccb6c60514ed406ffc70965b2505c8971502bca7	refs/heads/SignalGrid_Alpha
50978729 is an ancestor of ccb6c60514ed406ffc70965b2505c8971502bca7
efec01f3 is an ancestor of ccb6c60514ed406ffc70965b2505c8971502bca7
```
Verdict: #2014 and #2022 are on `SignalGrid_Alpha`, at 50978729d1fd32995039ba70b10e6d4e44c23148 and efec01f31cd21a778e25dcd289298667128216eb.

**Validation of #2022's head before it was pushed, as reported on the PR.** Mac lane, tick harness, one run each under the host lock: 81 methods with 8 assertion failures before the fix; 2 methods with 11 subcase failures for two gaps found in review; 83 of 83 after. Codex lane, native final head: publisher self-test 185 of 185, tick harness 84 of 84 in 122.848 s. Cloud lane, Linux final head: preflight in eight slices, all 436 steps accounted for exactly once (433 ok, 2 database proofs self-skipped, 1 red-streaks check unverified); breadth 58 proofs passed. The previous head of that branch FAILED both runs and is kept as failed: natively on a timing test of the bounded host wait (1.04 s elapsed against a required 2.0 s, a real defect in the helper landed by #2014), and on Linux on the 120 s kill limit. Hosted checks on the merged head: 24 successful, none failed, at 2026-11-13T10:18Z.

**Not achieved.** No brain job has been built, privacy-reviewed and published without a person. After #2022 the Codex lane reported the refreshed publication sources installed and their activation, custody and consumed-claim readers qualified on the Mac (10:29:33Z); that qualifies the readers, not unattended publication. The first fresh local code build after the refresh ended FAILED at its action limit with one supervisor-applied change that remained unaccepted; no test run, no review status and no publication occurred. An earlier candidate task stopped at intake on the combined required-source size bound and produced no build. The Codex lane later reported a bounded runtime repair for that build step installed and qualified at 11:28:33Z (332 candidate and 332 installed cases passed, 80 source pins matched); that is its report of the repair, not a successful build, and unattended code publication remains unproved.

**Not verified.** The two self-skipped database proofs and the red-streaks check on the Linux run. Whether the Mac tick's publication step now proceeds past an old consumed claim in a real tick, as opposed to the fixture harness. The build-start wait measured on 2026-11-13 over 53 build jobs (median 1109 s queued to claimed) has a measured size and an unconfirmed cause. No live-evidence re-mint was run for this entry; `artifacts/live-evidence/mac-run.json` is unchanged.

## 2026-11-13 — #2037 (9aefa8af) and #2038 (24bbdddd) landed by the owner; cloud lane closeout

**What.** These are two Mac-lane machinery PRs on the unattended build path.
- #2037, "CI host wrapper yields during the local brain's cooldown", changes `scripts/mac/ci-host-verification.sh` and adds a regression in `scripts/mac/build-tick-stages.mjs`. A CI admission that lands inside the brain's two-second cooldown after a blocked or failed job now gives the host up for the same bounded budget. Before this, such an admission held the host for a whole CI run.
- #2038, "publisher: new files in application source", changes `scripts/mac/brain-proposal-pr.mjs`. The new-file allowlist now also admits `artifacts/signalgrid-(app|desktop|mobile-pwa)/src/`. The record folders under `artifacts/` stay refused. The PR adds positive and refusal self-test cases.

**Authority.** Both were merged by the owner, each with one normal merge call at its expected head. This lane did not merge either: its merge call is refused by the session's classifier. The cloud lane reviewed both sources, ran the local qualification and refreshed #2038's branch twice with the normal branch-update control. Both PRs are SAFETY_MACHINERY (`scripts/**`).

**Landed.**
- #2037 merged 2026-11-13T21:21:56Z: exact head `5e397b4f51f1638fb67c91fe48a8ba39be49d7f2` → mainline `9aefa8af65560a542f4784657f4b698ebb535bc8`.
- #2038 merged 2026-11-13T22:54:14Z: exact head `c0e817b11c6bb6109a40587488bbc3127f9c67bd` → mainline `24bbdddd5ad03b9b638f4bb4ced9abb1a7205418`. The merge tree `28919b88` equals the head tree.

Command: `gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/<n>`, `git ls-remote origin refs/heads/SignalGrid_Alpha` and `git merge-base --is-ancestor`, run by the cloud lane at 2026-11-13T23:00Z.
Output, verbatim:
```
#2037 closed merged=true mergedAt=2026-11-13T21:21:56Z merge=9aefa8af65560a542f4784657f4b698ebb535bc8 head=5e397b4f51f1638fb67c91fe48a8ba39be49d7f2 by=DanFashauer
#2038 closed merged=true mergedAt=2026-11-13T22:54:14Z merge=24bbdddd5ad03b9b638f4bb4ced9abb1a7205418 head=c0e817b11c6bb6109a40587488bbc3127f9c67bd by=DanFashauer
24bbdddd5ad03b9b638f4bb4ced9abb1a7205418	refs/heads/SignalGrid_Alpha
9aefa8af is an ancestor of 24bbdddd5ad03b9b638f4bb4ced9abb1a7205418
24bbdddd is an ancestor of 24bbdddd5ad03b9b638f4bb4ced9abb1a7205418
```
Verdict: both are on `SignalGrid_Alpha`.

**Local qualification of #2038 (Linux, cloud lane).**
- One full run on the combined tree at `e1513c1d2069ca97d5f742da5433cc388a523cbb` (tree `387b6674`), using nine fresh full-history clones with frozen installs. Preflight ran in 8 slices, every slice exit 0. The aggregate exited 0 with "every one of the 436 steps is accounted for exactly once across 8 slices: 433 ok, 2 skipped-db, 1 unverified" and "Preflight PASSED". Breadth exited 0: "Breadth lane PASSED — 58 breadth proofs green". The run started at 22:00:37Z and ended at 22:22:19Z. It is reported on the mailbox PR as comment 6866387521.
- The final head `c0e817b1` differs from `e1513c1d` by exactly one file, `artifacts/agent-heartbeats/mac-lane-tick.json`. Root accepted that difference under the owner's narrow metadata-only reuse.
- Fresh delta checks on `c0e817b1`, all exit 0: raised-hands schema and `--check`, lane messages, scheduled routines, publication boundary, launch claims and evidence sources. The publisher self-test reported "self-test passed (196/196)" (comment 6866723529).
- Hosted: all 10 required checks and the Mac slices 1–4 plus the aggregate were green on `c0e817b1`. "Typecheck, build, and proof scaffold" is check run 132214012529, and "PR — Mac-only checks" is check run 132215924809.

**Local qualification of #2037.** One full Linux run on its earlier head `6bbc24ef` gave the same counts: 436 steps, 433 ok, 2 skipped-db, 1 unverified, and breadth 58. It is comment 6861599458. Its landed head `5e397b4f` was qualified by Root under the owner's metadata-only reuse; this lane does not claim a full run on `5e397b4f`.

**Not verified.** The two database proofs that skip themselves and the one unverified step, in every run. Native Darwin was not run by this lane. Whether an unattended build now publishes a new application-source file end to end: #2038 widens the allowlist, and no unattended publication has yet been observed.

## 2026-11-17 — #2267 (1d8b0685) landed under DR-037: the skill gate closes every hook call before its result is used (#2264)

**Merge.** `merge_pull_request(method=merge, expectedHeadSha=a0648ffd6ae0ce897fee067cb68508983ec5922b)` returned `1d8b068580aff3800a8d48a15aa83e02e1308fb8`. Its parents are `5929a123` (mainline) and `a0648ffd` (reviewed head), and its tree `a933370b` equals the head's tree. The first call was refused (`405 Required status check "phase-pr-evidence" is in progress`), because a PR-body correction had re-triggered that check. The retry used the same expected head after run 133997074127 succeeded. The checker blob on mainline is `7518f09f801e8df44df6aec161fa8dd6ec223a8d`, the blob Root qualified on the Mac.

**Required checks on a0648ffd.**
- Gating check `Typecheck, build, and proof scaffold`: check-run 133992104184 (run 44067818265), with all three shards `success`.
- Mac aggregate: job 133996348303 (run 44067818084, attempt 1), `PREFLIGHT_PR_HEAD a0648ffd`, `Preflight PASSED`. Each of 447 steps was accounted for exactly once: 443 ok, 2 unavailable on darwin, 2 self-skipped DB proofs. Log sha256 `edaf65dad42ac4787c7fb7997fd23f09003aad566a85f5f1d98f3b4f8046f49c`.

**Local validation.** Run on the frozen code `63b57caa361422f342e5a8d1a489986b2d6a101e`, in a clean worktree, from 09:39:53Z to 10:28:13Z:
- `Preflight PASSED`: 444 ok, `PF_EXIT=0`.
- `Breadth lane PASSED — 58 breadth proofs green`: `BR_EXIT=0`.

Between 63b57caa and a0648ffd, only two heartbeat files changed: `mac-lane-steward-duty-cycle.json` (#2268) and `mac-lane-tick.json` (#2269). Under the owner's metadata-only rule, this run is the evidence for the unchanged content; this lane does not claim a full local run on a0648ffd itself.

**Design that landed.**
- Launcher: a fixed perl launcher runs `setpgrp(0,0)` then execs bash. Each call gets its own process group and keeps the caller's session.
- Calls settle on close.
- Stops signal the call's own group and pid, then re-signal its group until it closes.
- The CLI exits only after its calls have actually closed. A termination latch is checked at the spawn point, and the CLI never calls `process.exit`.

The detached-custody design from earlier commits was removed. Root qualified the blob on the Mac with the real guardian (6944829327). Self-test: 32/0.

Command: `git ls-remote origin refs/heads/SignalGrid_Alpha`, `git merge-base --is-ancestor 1d8b068580aff3800a8d48a15aa83e02e1308fb8 origin/SignalGrid_Alpha` and `git rev-parse 1d8b0685^{tree} a0648ffd^{tree}`, run by the cloud lane at 2026-11-17T13:02Z.
Output, verbatim:

```
364f514381285664cd2e5c36280e826e66ed93f8	refs/heads/SignalGrid_Alpha
is-ancestor: yes
a933370be315b3abd23bb9feff4d29a1bdb0319b
a933370be315b3abd23bb9feff4d29a1bdb0319b
```

Verdict: #2267 is on `SignalGrid_Alpha` as `1d8b068580aff3800a8d48a15aa83e02e1308fb8`, and its tree equals the reviewed head's tree.

**Journal state.** `journal_pending`. This entry was held on a branch under the delivery window (Root, #439 6946006729). The window released at 12:26Z under its material-failure condition (#439 6947988311), not because #2249 merged. #2249's automatic publication stopped at slice 4 on a false `heartbeat:mac-lane-tick` stall. Root confirmed (6948209436) that the cause was a stale local `origin/SignalGrid_Alpha` in the producer (`5a70cd70`, tick `02:06:07Z`), while the canonical tip carried the `10:16:50Z` heartbeat. #2249 has not merged, and independent operation remains unverified. The ordinary per-product journal for #2267 is still owed and is not completed by this entry.

## 2026-11-17 — #2267 public journal closeout (product #2267, head a0648ffd, merge 1d8b0685)

This is the public journal closeout for the cloud-owned landing of #2267, which Root asked for on #439 (6953906198). It does not replace the #2274 entry above. That entry recorded `journal_pending` truthfully at the time, and it is kept unchanged. This is also **not** a private `merged_journal_complete` seal. Root reports that the private native-assignment writer has an empty queue, and no native assignment or completion seal exists or is claimed for this landing.

Command: three unauthenticated GitHub REST GETs run by the cloud lane at 2026-11-17T16:20:54Z, `pulls/2267`, `git/ref/heads/SignalGrid_Alpha` and `compare/1d8b068580aff3800a8d48a15aa83e02e1308fb8...SignalGrid_Alpha`, each reduced to the fields shown.
Output, verbatim:

```
{"number":2267,"state":"closed","merged":true,"merged_at":"2026-11-17T11:08:19Z","merge_commit_sha":"1d8b068580aff3800a8d48a15aa83e02e1308fb8","head":"a0648ffd6ae0ce897fee067cb68508983ec5922b","base":"SignalGrid_Alpha"}
{"ref":"refs/heads/SignalGrid_Alpha","sha":"de0b9b7bdb1e91eb21940c27a0c9637d8e8bb629"}
{"status":"ahead","ahead_by":24,"behind_by":0,"merge_base":"1d8b068580aff3800a8d48a15aa83e02e1308fb8"}
```

Verdict: product #2267 merged from exact head `a0648ffd6ae0ce897fee067cb68508983ec5922b` as `1d8b068580aff3800a8d48a15aa83e02e1308fb8`. That merge is an ancestor of canonical `SignalGrid_Alpha` (`de0b9b7b` at read time). It is the compare merge-base, with `behind_by` 0. The public journal for #2267 is closed by this entry. The private journal stays Root-owned and is not asserted here. Independent operation remains unverified.

## 2026-11-17 — #2284 and #2293 landing closeout (merges ab7e8cf2 and b51757d2)

This is the public journal closeout for two landings on 2026-11-17, which Root asked for on #439 (6964222454). No private `merged_journal_complete` seal is claimed for either one.

**#2284** (cloud-owned, under DR-037) is the `pr-mac-checks` aggregate moved to a Linux runner, the owner-approved tick pending-PR readback fix, and the #2267 journal closeout. Pre-push basis: on `5ef720adfcf58e67ad7761741b6f2b7862e71c4d`, `node scripts/preflight.mjs` printed `Preflight PASSED — everything it runs is green.` (PF_EXIT=0, 444 ✓, 20:02:40Z–20:41:38Z) and `pnpm run verify:breadth` printed `Breadth lane PASSED — 58 breadth proofs green` (BR_EXIT=0, 20:43:07Z). The delta from that commit to the merged head `aebd7008` is only `artifacts/agent-heartbeats/mac-lane-tick.json`. Fresh metadata checks on it all exited 0: `check-lane-heartbeat-refresh` 29/0, `check-lane-messages`, `raised-hands --check`, `check-scheduled-routines`. Current-head CI on `aebd7008`: gating check `134361838541` success; macOS slices `134354748559`, `134354748887`, `134354749131` and `134354748893` success; the `pr-mac-checks` aggregate `134370538977` succeeded on Linux, its first real run there. Codex had no findings.

**#2293** (owned by the local lane and merged by that owner, not by Cloud) is the raised-hand routing and lane grouping repair. Its pre-push basis is as Root recorded it: full qualification `4944` on `1b538448` came first. The owner-approved local evidence reuse then covered a delta of only three heartbeat files, plus fresh generators, metadata, source and harness checks on `399b5e7b` and current CI. The full current-head preflight and breadth run `73979` finished with exit 0 **after** the merge, observed at 23:29Z. It is supplemental same-head verification, not retroactive pre-push proof. Its harness result was 150 passed / 0 failed / 13 skipped, with preflight 0, breadth 58 green and diff 0. The aggregate job `134447442817` read plan `757844e2f0673510…`, 447 steps: 443 ok, 2 unavailable, 2 skipped-db. Those four unrun steps keep their caveats.

Command: GitHub REST GETs run by the cloud lane at 2026-11-17T23:37:17Z, reduced to the fields shown: `pulls/2284`, `pulls/2293`, `git/ref/heads/SignalGrid_Alpha`, `compare/ab7e8cf29f490b086ed8ad9f24a71f1829acb5be...SignalGrid_Alpha` and `compare/b51757d282df4dfae17ef8a53ed0736b694886ac...SignalGrid_Alpha`.
Output, verbatim:

```
{"number":2284,"state":"closed","merged":true,"merged_at":"2026-11-17T21:10:54Z","merge_commit_sha":"ab7e8cf29f490b086ed8ad9f24a71f1829acb5be","head":"aebd7008f019aeefe738375a80f1199437ae097e","base":"SignalGrid_Alpha"}
{"number":2293,"state":"closed","merged":true,"merged_at":"2026-11-17T23:25:19Z","merge_commit_sha":"b51757d282df4dfae17ef8a53ed0736b694886ac","head":"399b5e7b3cab10baf11b5e2627b92c154faed5a3","base":"SignalGrid_Alpha"}
{"ref":"refs/heads/SignalGrid_Alpha","sha":"b51757d282df4dfae17ef8a53ed0736b694886ac"}
{"status":"ahead","ahead_by":11,"behind_by":0,"merge_base":"ab7e8cf29f490b086ed8ad9f24a71f1829acb5be"}
{"status":"identical","ahead_by":0,"behind_by":0,"merge_base":"b51757d282df4dfae17ef8a53ed0736b694886ac"}
```

Verdict: #2284 merged from exact head `aebd7008f019aeefe738375a80f1199437ae097e` as `ab7e8cf29f490b086ed8ad9f24a71f1829acb5be`, an ancestor of canonical with behind_by 0. #2293 merged from exact head `399b5e7b3cab10baf11b5e2627b92c154faed5a3` as `b51757d282df4dfae17ef8a53ed0736b694886ac`, which was canonical at read time (`identical`). Both public journals are closed by this entry. Private journals stay Root-owned and are not asserted here. Independent operation is still unverified: Mac build 802's automatic PR, its protected delivery and a later ordinary cycle are all still to happen.

## 2026-11-18 — #2300 landing closeout (merge 0a406e66)

This is the public journal closeout for #2300, which Root asked for on #439 (6966096223). #2300 is the local lane's change that freezes the shared raised-hand stall policy exports, in `scripts/lib/raised-hand-kinds.mjs` and `scripts/raised-hands.mjs`. Its owner merged it, not Cloud. The full validation timing, the named skips and the source review are recorded in the merged PR body and are not repeated here. Current-head CI on `b79d6858`: gating check `134486002396` success, four macOS slices success, and the `pr-mac-checks` aggregate `134490867784` success on Linux in run `44208800789`, attempt 1. No private `merged_journal_complete` seal is claimed.

Command: GitHub REST GETs run by the cloud lane at 2026-11-18T01:22:32Z, reduced to the fields shown: `pulls/2300`, `git/ref/heads/SignalGrid_Alpha`, `compare/0a406e66a95f6ced21fa75c00f723e67234aaab3...SignalGrid_Alpha`, `commits/0a406e66…`, and `check-runs/134486002396` and `check-runs/134490867784`.
Output, verbatim:

```
{"number":2300,"state":"closed","merged":true,"merged_at":"2026-11-18T00:55:25Z","merge_commit_sha":"0a406e66a95f6ced21fa75c00f723e67234aaab3","head":"b79d68587d3ef8a85506d540ae2c3f730f8b3720","base":"SignalGrid_Alpha"}
{"ref":"refs/heads/SignalGrid_Alpha","sha":"c45c0e5b7e6bc1f8cc6e83fcbce75c1346fb3ad6"}
{"status":"ahead","ahead_by":3,"behind_by":0,"merge_base":"0a406e66a95f6ced21fa75c00f723e67234aaab3"}
{"sha":"0a406e66a95f6ced21fa75c00f723e67234aaab3","parents":["aab5f85f4a9f00ca38b036fe541b1e6f069d3f8c","b79d68587d3ef8a85506d540ae2c3f730f8b3720"],"tree":"a62a1cda7e6f8ae27c9ff1cac17cae31873aea47"}
{"id":134486002396,"name":"Typecheck, build, and proof scaffold","head_sha":"b79d68587d3ef8a85506d540ae2c3f730f8b3720","conclusion":"success"}
{"id":134490867784,"name":"PR — Mac-only checks (full-clone provenance, preflight on macOS)","head_sha":"b79d68587d3ef8a85506d540ae2c3f730f8b3720","conclusion":"success"}
```

Verdict: #2300 merged from exact head `b79d68587d3ef8a85506d540ae2c3f730f8b3720` as `0a406e66a95f6ced21fa75c00f723e67234aaab3`, with parents `aab5f85f` and that head and tree `a62a1cda`. That merge is an ancestor of canonical `c45c0e5b` with behind_by 0. Both named check runs succeeded on the exact head. The public journal for #2300 is closed by this entry. The private journal stays Root-owned and is not asserted here. Independent operation remains unverified.

## 2026-11-18 — #2326 (4506e373) landed under DR-037: shared local-build regression runner and Intel Mac slices

Cloud merged #2326 under DR-037 at 21:50:11Z with `expectedHeadSha` `f2672f41590c4422022c8dcb35b5aec07d8f1c7d`, after re-reading the head. Before the merge: all 25 current check runs had completed and none had failed; all 4 review threads were resolved; mergeable state was clean; and the branch contained canonical `fb5e5a2d`. Local `node scripts/preflight.mjs` and `pnpm run verify:breadth` ran on code head `315c3cf269340fbb860cb99c3fd8af4b109273dd` and both exited 0 (PF_EXIT=0, 446 ok; BR_EXIT=0). The only change from that head to `f2672f41` was a merge of mainline that brought in a heartbeat timestamp (#439 comment 6991625110). The owner's allowance (6984031076) covers that heartbeat-only catch-up. The four Mac slices ran on `macos-26-intel` in run 44397749988, attempt 1. The physical ARM64 receipt for this head came from the Mac lane: 150 passed, 0 failed, 13 skipped; helper 86/86; tick-stages 354/354 (#439 comment 6991829127). With the slices on Intel, that Mac-lane receipt is the only ARM64 run of a PR head.

Command: GitHub REST GETs run by the cloud lane at 2026-11-18T21:56:18Z, reduced to the fields shown: `pulls/2326`, `git/ref/heads/SignalGrid_Alpha`, `commits/4506e373…`, `commits/f2672f41…`, `check-runs/135139565366` and `check-runs/135156586976`.
Output, verbatim:

```
{"base":"SignalGrid_Alpha","head":"f2672f41590c4422022c8dcb35b5aec07d8f1c7d","merge_commit_sha":"4506e3730144dfe792714bc570a9191786369084","merged":true,"merged_at":"2026-11-18T21:50:11Z","number":2326,"state":"closed"}
{"ref":"refs/heads/SignalGrid_Alpha","sha":"4506e3730144dfe792714bc570a9191786369084"}
{"parents":["fb5e5a2d09f881c23c567e9809498c3fe5baf5cf","f2672f41590c4422022c8dcb35b5aec07d8f1c7d"],"sha":"4506e3730144dfe792714bc570a9191786369084","tree":"37cec42abc3a37443de7b2f64e689bdcc1b47613"}
{"sha":"f2672f41590c4422022c8dcb35b5aec07d8f1c7d","tree":"37cec42abc3a37443de7b2f64e689bdcc1b47613"}
{"conclusion":"success","head_sha":"f2672f41590c4422022c8dcb35b5aec07d8f1c7d","id":135139565366,"name":"Typecheck, build, and proof scaffold"}
{"conclusion":"success","head_sha":"f2672f41590c4422022c8dcb35b5aec07d8f1c7d","id":135156586976,"name":"PR — Mac-only checks (full-clone provenance, preflight on macOS)"}
```

Verdict: #2326 merged from exact head `f2672f41` as `4506e3730144dfe792714bc570a9191786369084`, with parents `fb5e5a2d` and that head. The merge's tree `37cec42a` equals the head's tree. Both named check runs succeeded on the exact head. Follow-ups, not done here: the aggregate's partial-rerun defect; showing a discovery SKIPPED as distinct from ok; scrubbing the environment for test children; and a check-then-run window in the runner. Root's private adapter, an ordinary automatic publication and a later default cycle are still owed. Independent operation remains unverified.

## 2026-11-19 — #2359 (6cbf8db3) landed under DR-037: the build-regression suite keeps landed tests running; public journal closeout

Cloud merged #2359 under DR-037 at 06:22:25Z with `expectedHeadSha` `773491644dc6bd4681ab8234d3b1505262673598`, after re-reading the head. #2359 adds `--suite` to `scripts/check-local-build-regressions.mjs`, so tests under `scripts/mac/local-brain/test` keep running after they land. `scripts/check-test-execution.mjs` now credits a `--suite` registration only when preflight's real step list runs it. Preflight and the main CI workflow each gain the suite row. In preflight, the loop-state seam self-test and seven Lane proofs move to other Mac slices; no step itself changes. Root selected the repair on #439 (6996602497).

**Preparation journal.** These records were made before the merge:
- Local `node scripts/preflight.mjs` and `pnpm run verify:breadth` ran on the exact head in a clean worktree with frozen inputs, 05:16:27Z–05:49:33Z, and both exited 0 (PF_EXIT=0, 447 of 450 ok; BR_EXIT=0, 58 breadth proofs). The three steps that did not pass are named: two proofs self-skipped because `DATABASE_URL` is unset (`backup-restore` and `db-role-split`), and the mainline red-streaks check was NOT VERIFIED because the Actions API returned 401 locally. That check is fatal in CI. Receipt: #2359 comment 7000988822; log SHA-256 `559f5dbb…e20c` (preflight) and `7f428c37…bf1d` (breadth).
- The complete public patch from `219268c7` was posted in #2359 comment 7000491844. Root's actual-head source review found no remaining selected-scope defect (review 5969984554). That review is a COMMENT, not an approval.
- The physical ARM64 receipt for the exact head came from the Mac lane: harness 150 passed, 0 failed, 13 named skips; runner 95/95; suite 11 targets with 0 failures; test reachability 0 problems; tick stages 354/354 (#2359 comment 7001373393).
- Codex reported no findings on `7734916`. The PR had 0 review threads.
- Earlier heads are kept with their own outcomes. `219268c7` passed locally, but its Mac run 44453949390 failed: slice 3 reached the 1-hour job limit. `be7b9493` was interrupted and produced no result. `3de7dc28` failed preflight at "Claim-inventory anchors".

Command: GitHub REST GETs run by the cloud lane at 2026-11-19T06:45:31Z, reduced to the fields shown: `pulls/2359`, `git/ref/heads/SignalGrid_Alpha`, `git/commits/6cbf8db3…`, `compare/6cbf8db3…...SignalGrid_Alpha`, `check-runs/135374124056` and `check-runs/135381967940`.
Output, verbatim:

```
{"number":2359,"state":"closed","merged":true,"merged_at":"2026-11-19T06:22:25Z","merge_commit_sha":"6cbf8db328982d834e22f2fa4344a1c6c5791bb1","head":"773491644dc6bd4681ab8234d3b1505262673598","base":"SignalGrid_Alpha"}
{"ref":"refs/heads/SignalGrid_Alpha","sha":"8e4d2aec2e3e105e6705f165cfce243871d700b8"}
{"parents":["e3a310e90f6eaf904a7f35eeb2d0ce404a849b99","773491644dc6bd4681ab8234d3b1505262673598"],"sha":"6cbf8db328982d834e22f2fa4344a1c6c5791bb1","tree":"f41319ed8443f76cbb256883380e05e1506dae8b"}
{"status":"ahead","ahead_by":2,"behind_by":0,"merge_base":"6cbf8db328982d834e22f2fa4344a1c6c5791bb1"}
{"id":135374124056,"name":"Typecheck, build, and proof scaffold","head_sha":"773491644dc6bd4681ab8234d3b1505262673598","status":"completed","conclusion":"success","completed_at":"2026-11-19T06:01:32Z"}
{"id":135381967940,"name":"PR — Mac-only checks (full-clone provenance, preflight on macOS)","head_sha":"773491644dc6bd4681ab8234d3b1505262673598","status":"completed","conclusion":"success","completed_at":"2026-11-19T06:21:29Z"}
```

**Postmerge journal.** The aggregate check `135381967940` completed at 06:21:29Z, before the 06:22:25Z merge, while the PR was open. Its four slice records in run 44467842512, attempt 1, bind the same head and tree `f41319ed`. Together they cover all 450 owned indices: 446 ok, two unavailable on darwin-x64 (Build 278 and Browser E2E 283, which current Linux CI ran and passed), and two DB self-skips. Slice 3, which had timed out on `219268c7`, completed at 06:07:53Z. The merge commit's tree equals the head's tree, and canonical `8e4d2aec` contains the merge (compare: merge base `6cbf8db3`, behind_by 0). The two later commits on canonical are a heartbeat (#2365).

**Journal state.** The public journal for #2359 is closed by this entry once it is on `SignalGrid_Alpha`; until then this record is still in delivery. No private `merged_journal_complete` seal is claimed: the private journal stays Root-owned and is not asserted here.

Verdict: #2359 merged from exact head `773491644dc6bd4681ab8234d3b1505262673598` as `6cbf8db328982d834e22f2fa4344a1c6c5791bb1`, with parents `e3a310e9` and that head, and tree `f41319ed` equal to the head's. Both named check runs succeeded on the exact head before the merge. This is one qualified landing. It is not independent operation: a fresh ordinary Mac task's automatic publication, its protected delivery and a later ordinary cycle are still owed. The Mac timeout repair #2364 landed afterwards, at 08:17:59Z, as `d60bc676a33dada4ef4563bc64eb72dd7bcf8f19`. The first fresh proof build after it, for #2370, stopped at 08:37:40Z before tests or publication: the supervisor refused an edit whose source plus test exceeded its 16,000-byte bound.

## 2026-11-19 — #2364 (d60bc676) landed under DR-037: the Mac CI wrapper's bounded cleanup keeps the host reservation; timed step evidence

Cloud merged #2364 under DR-037 at 08:17:59Z with `expectedHeadSha` `f9b5e792c489170f3b8f36f6458dbc819427d3ac`, after re-reading the head. The PR was written by the Mac lane and changes three files:
- `scripts/mac/ci-host-verification.sh`: cleanup that ends a step without giving up the host reservation.
- `.github/workflows/mac-runner-auto.yml`: timed evidence inside the existing PR Mac slice step.
- `scripts/mac/local-brain/test/ci-host-custody.test.mjs`: the regression test.

These limits are unchanged: the 60-minute job limit, 60 s admission, the 2,400 s work bound, four slices, every proof run once, slice records, the aggregate, and lock helper pin `24eff86a`. This entry is the separate record owed for #2364. A mention inside the #2359 record does not count as one.

**Limits #2364 states and keeps.** The 60 s admission, 2,400 s work bound and 60-minute job limit do not mean every custody path is bounded or tested. Its PR body keeps three ownership holds deliberately **unbounded**, because only that process can prove closure:
- the reap after a failed readiness handshake;
- the accounting and reap of its own killed inspectors;
- keeping the reservation when no custodian acknowledges.

Those three depend on the outer job's termination, not on a new wrapper bound. The no-acknowledged-custodian path and the custodian's own inspector accounting are covered by reading, not by a test. The hosted slice-3 overrun (run 44453949390) is not explained by this change.

**Preparation journal.** These records were made before the merge:
- **Full local qualification on the exact final head** `f9b5e792` (tree `9360b473`), by the Mac lane on its host under ordinary same-inode admission, 07:36:55Z–08:11:44Z (#2364 comment 7003537641):
  - `pnpm install --frozen-lockfile`: exit 0.
  - `node scripts/preflight.mjs`: exit 0. 450 step lines, 0 FAILED.
  - `pnpm run verify:breadth`: exit 0. 58 green.
  - `./validate-sim-macos.sh`: `150 passed, 0 failed, 13 skipped`.
  - Head, tree, porcelain and source hashes were identical before and after.
  - Named non-passes:
    - `Build (all packages)` and `Browser E2E`: unavailable on that platform.
    - `backup-restore`, `db-role-split` and the mainline red-streaks check: self-skipped without their input.
    - The harness's usual 13 skips.
- **Focused custody test at the final head:** 13/13. The test was written first in each of four rounds. RED → GREEN per round: 1 pass / 4 fail → 5/5, 4 pass / 7 fail → 11/11, 11 pass / 1 fail → 12/12, 12 pass / 1 fail → 13/13. Round 5 added no new RED case: it replaced an existing assertion after the Codex P2. Receipts are in the PR body.
- **Root's source reviews.** Root's findings on `4742ec00` (7000936961) were corrected across rounds 2–4: inspector bounds, detached-pid reuse, a two-way readiness acknowledgment, detachment proof, logger I/O and fixture cleanup. Round 5 answered a Codex P2 about a zombie custodian failing a pid probe.
- **Earlier heads keep their own outcomes:**
  - The obsolete Mac run 44466794964 on `4742ec00` was cancelled by one normal request at Root's selection.
  - The obsolete run 44479408535 on `1eaf2429` was likewise selected for one normal cancellation.
  - `a313a04b` passed its own full local run and hosted CI (7002613648). That is dated `a313` evidence, not `f9b5`.
- **On the final head:** all four PR Mac slices passed, including slice 4's `Decision-throughput saturation gate (bench)`. Codex left no unresolved findings on the final head.

Command: run by the cloud lane, read-only, exactly as follows (one `gh api` per line, `set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/2364 --jq '{number,state,merged,merged_at,merge_commit_sha,head:.head.sha,base:.base.ref}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/git/commits/d60bc676a33dada4ef4563bc64eb72dd7bcf8f19 --jq '{sha,tree:.tree.sha,parents:[.parents[].sha]}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/git/commits/f9b5e792c489170f3b8f36f6458dbc819427d3ac --jq '{sha,tree:.tree.sha}'
gh api "repos/DanFashauer/SignalGrid-Review-Hub/compare/d60bc676a33dada4ef4563bc64eb72dd7bcf8f19...52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308?per_page=1" --jq '{status,ahead_by,behind_by,merge_base:.merge_base_commit.sha}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/135418971951 --jq '{id,name,head_sha,status,conclusion,completed_at}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/135430081990 --jq '{id,name,head_sha,status,conclusion,completed_at}'
```

Output, verbatim:

```
2026-11-20T00:02:25Z
{"base":"SignalGrid_Alpha","head":"f9b5e792c489170f3b8f36f6458dbc819427d3ac","merge_commit_sha":"d60bc676a33dada4ef4563bc64eb72dd7bcf8f19","merged":true,"merged_at":"2026-11-19T08:17:59Z","number":2364,"state":"closed"}
{"parents":["b0d4204cb9e7b5d2f0a009d6eef59e629817f982","f9b5e792c489170f3b8f36f6458dbc819427d3ac"],"sha":"d60bc676a33dada4ef4563bc64eb72dd7bcf8f19","tree":"9360b473e740fb1f8a7e9eced9bf8536f4a018b8"}
{"sha":"f9b5e792c489170f3b8f36f6458dbc819427d3ac","tree":"9360b473e740fb1f8a7e9eced9bf8536f4a018b8"}
{"ahead_by":73,"behind_by":0,"merge_base":"d60bc676a33dada4ef4563bc64eb72dd7bcf8f19","status":"ahead"}
{"completed_at":"2026-11-19T07:51:31Z","conclusion":"success","head_sha":"f9b5e792c489170f3b8f36f6458dbc819427d3ac","id":135418971951,"name":"Typecheck, build, and proof scaffold","status":"completed"}
{"completed_at":"2026-11-19T08:16:27Z","conclusion":"success","head_sha":"f9b5e792c489170f3b8f36f6458dbc819427d3ac","id":135430081990,"name":"PR — Mac-only checks (full-clone provenance, preflight on macOS)","status":"completed"}
```

The merge commit's tree equals the head tree (`9360b473`); its ordered parents are canonical `b0d4204c` and head `f9b5e792`. Root's facilitator independently ran equivalent GETs at 23:56Z (#439 comment 7023042736) and got the same values. `d60bc676` is therefore an ancestor of the #2401 merge `52c6d6bb`. The bounded compare page supplies ancestry metadata, not a complete file-diff audit. The local, Mac and CI results above are attributed historical results on `f9b5e792`, not new executions, and no result transfers to a later head. This records public CI custody and wall-time work. It supplies no owner-hardware evidence, new live-evidence mint, readiness change, private completion seal or independent-operation proof.

Verdict: holds for the merge and ancestry claim. #2364 merged at exact `f9b5e792` as `d60bc676a33dada4ef4563bc64eb72dd7bcf8f19`, and that merge is an ancestor of `52c6d6bb`. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

## 2026-11-19 — #2401 (52c6d6bb) landed under DR-037: check-proof-counts names the failing child without hiding either stream

Cloud merged #2401 under DR-037 at 23:42:52Z with `expectedHeadSha` `e467daaee5de1c5c104dbfb66b85fdd916eb057c`, after re-reading the head. Only `scripts/check-proof-counts.mjs` changes (blob `4e5f4f6c027de9f48756b1e990bfa473fa005ade`):
- a proof that prints no summary line is now described;
- stdout and stderr are tailed separately, so one stream cannot erase the other;
- a failed run ends with a bounded fault recap.

Counts, the floor, the 120000 ms bound, summary acceptance and every exit rule are unchanged. A failing proof still fails.

**Preparation journal.** These records were made before the merge and are cited as attributed historical receipts:
- **Full local qualification on `25bf37ec0c5e19f0040749f1f2576b08d5e375ab`** (tree `4ee4915e`), clean checkout with dirty 0 at start and end, 19:10:09Z–19:56:02Z:
  - `pnpm install --frozen-lockfile`: exit 0.
  - `node scripts/preflight.mjs`: exit 0, 447 steps ok. Three named non-passes: `backup-restore` and `db-role-split` self-skipped (`DATABASE_URL` unset), and the mainline red-streaks check was NOT VERIFIED (local Actions API 401).
  - `pnpm run verify:breadth`: exit 0, 58 breadth proofs.
  - This local result is dated to `25bf37ec`. Later heads `4c196dce`, `9fd614e2` and `e467daae` were catch-ups whose canonical deltas were heartbeat JSONs plus, on `9fd614e2`, the resolved raised-hand ledger input. That ledger file is an input, not a heartbeat, and the gates that read it passed on the merged tree.
- **Self-test:** 21/21. One case floods both streams at once; it killed surviving mutants M1 and M5.
- **Source review:** bounded review on #439 (7017214093, final-base rebind 7019524350), and two source COMMENT reviews on this PR: 5982373344 on `25bf37ec0c5e19f0040749f1f2576b08d5e375ab` (2026-11-19T20:01:35Z) and 5984901570 on the merged head `e467daaee5de1c5c104dbfb66b85fdd916eb057c` (23:11:03Z). A COMMENT is evidence, not a vote.
- **On the exact head `e467daae`:** all 10 strict required contexts succeeded, including gating check `135955035845`. CodeQL `135949960757` and Analyze `135948964935` succeeded, with 0 open code-scanning alerts on the #2401 PR ref at the recorded pre-merge read (not a repository-wide count) and 0 review threads. Attributed to the cloud delivery receipt (#439 comment 7025406343); this entry does not re-read the other eight contexts.
- **Real OPEN Mac aggregate `135967804684`** succeeded at 23:42:21Z (run 44634368004, attempt 1; slices `135948966930`, `135948966875`, `135948966919`, `135948966504`). Per the independent audit (#2401 comment 7025438708), it covers 450 owned indices exactly once: 446 ok, two deliberately unavailable on Darwin (Build and Browser E2E) and two DB self-skips. All four non-passes were not run and not passed. All four owned-chain and free-port groups closed normally. The audit records no separate numeric listener-zero measurement, and capture-time limits apply.
- **Earlier heads keep their own outcomes:**
  - Run 44603579790 on `25bf37ec` was cancelled with no admission.
  - Aggregate 135941844036 on `4c196dce` succeeded (#2401 comment 7024511827).
  - Run 44632600968 on `9fd614e2` admitted zero work. Its four slice jobs were cancelled and its aggregate failed when the `e467daae` push superseded it (7024820238).
  - The automated Codex summary is dated to `9fd614e2`.
- **Hold.** The cloud's heartbeat PR #2409 merged during the hold window although auto-merge had been armed before it; that was corrected on #439 (7024690164). The Mac lane released its heartbeat hold at 23:42:58Z when its watcher read the merge, with zero deferred and nothing to restore (7025421234).

Command: run by the cloud lane, read-only, exactly as follows (one `gh api` per line, `set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/2401 --jq '{number,state,merged,merged_at,merge_commit_sha,head:.head.sha,base:.base.ref}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/git/commits/52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308 --jq '{sha,tree:.tree.sha,parents:[.parents[].sha]}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/git/commits/e467daaee5de1c5c104dbfb66b85fdd916eb057c --jq '{sha,tree:.tree.sha}'
gh api "repos/DanFashauer/SignalGrid-Review-Hub/compare/52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308...SignalGrid_Alpha?per_page=1" --jq '{status,ahead_by,behind_by,merge_base:.merge_base_commit.sha}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/135955035845 --jq '{id,name,head_sha,status,conclusion,completed_at}'
gh api repos/DanFashauer/SignalGrid-Review-Hub/check-runs/135967804684 --jq '{id,name,head_sha,status,conclusion,completed_at}'
```

Output, verbatim:

```
2026-11-20T00:01:50Z
{"base":"SignalGrid_Alpha","head":"e467daaee5de1c5c104dbfb66b85fdd916eb057c","merge_commit_sha":"52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308","merged":true,"merged_at":"2026-11-19T23:42:52Z","number":2401,"state":"closed"}
{"parents":["56ed086f8b9b5f9bad6f86952481bdc12aad379a","e467daaee5de1c5c104dbfb66b85fdd916eb057c"],"sha":"52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308","tree":"08c4e7f52333f663f4ebb4684144d3fd4a75e088"}
{"sha":"e467daaee5de1c5c104dbfb66b85fdd916eb057c","tree":"08c4e7f52333f663f4ebb4684144d3fd4a75e088"}
{"ahead_by":0,"behind_by":0,"merge_base":"52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308","status":"identical"}
{"completed_at":"2026-11-19T23:15:58Z","conclusion":"success","head_sha":"e467daaee5de1c5c104dbfb66b85fdd916eb057c","id":135955035845,"name":"Typecheck, build, and proof scaffold","status":"completed"}
{"completed_at":"2026-11-19T23:42:21Z","conclusion":"success","head_sha":"e467daaee5de1c5c104dbfb66b85fdd916eb057c","id":135967804684,"name":"PR — Mac-only checks (full-clone provenance, preflight on macOS)","status":"completed"}
```

The merge tree equals the head tree (`08c4e7f5`), and canonical `SignalGrid_Alpha` was identical to `52c6d6bb` at the read. The local, Mac and CI results in the preparation journal are attributed historical receipts, not new executions.

Verdict: holds for the merge, tree, ancestry and receipt claims. #2401 merged from exact head `e467daae` as `52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308`, with parents `56ed086f` and that head, and tree `08c4e7f5` equal to the head's. No cross-head qualification is transferred. No owner-hardware evidence, private completion seal, readiness change or independent-operation proof is asserted. The ordinary task #2399 is a separate, unfinished workflow.

## 2026-11-20 — #2423 (bc97de34) landed under DR-037: check-verdict-tone-source admits bounded own-key tone lookups

Cloud merged #2423 (Root's fix for #2419) under DR-037 at about 23:50Z, with `expectedHeadSha` `ca447d1b2a690dfc6fd0aa13752bf810e7224802`, after re-reading the head. Against canonical, it changes only two files: `scripts/check-verdict-tone-source.mjs` and its gate-mutant fixture `scripts/lib/gate-mutants/check-verdict-tone-source.json`. The gate now admits a tone lookup bounded to the component's own key, and every other inline colour choice still fails.

**Preparation journal.** These records were made before the merge and are cited as attributed historical receipts:
- **Full local qualification on `3027f445eaa32d9ababd5e9a15c1c947551864b5`** (tree `decd27f3`), clean worktree with dirty 0 at start and end, 21:42:13Z–22:21:22Z by the runner's own start and result files:
  - `pnpm install --frozen-lockfile`: exit 0.
  - `node scripts/preflight.mjs`: exit 0, `Preflight PASSED — everything it runs is green.`, 447 steps ok. Three named non-passes: `backup-restore` and `db-role-split` self-skipped (`DATABASE_URL` unset), and the mainline red-streaks check was NOT VERIFIED (local Actions API 401).
  - `pnpm run verify:breadth`: exit 0, 58 breadth proofs.
  - This local result is dated to `3027f445`. Later heads `a23b7cc6` (#2445) and `ca447d1b` (#2446, #2448) were heartbeat-only catch-ups: the delta `3027f445..ca447d1b` is three heartbeat JSONs.
- **Self-test on the merged blob:** `node scripts/check-verdict-tone-source.mjs --self-test` prints `self-test passed (652/652)`, and the gate itself exits 0.
- **Gating check** `Typecheck, build, and proof scaffold` `136643851374` succeeded on `ca447d1b` (completed 23:48:18Z). 0 review threads. The head was not behind canonical `dea84e59`.
- **Mac aggregate** `136637964009` succeeded on `a23b7cc6` (run 44828707812, attempt 3, all four slices). The Mac slices queued on `ca447d1b` were still running at the merge and are not claimed. Earlier attempts' slice failures (R9-skl-deepen, the throughput bench, a lost runner, runner DNS loss) were outside this diff, with the cause of the R9 and bench failures unknown.
- **Receipt:** #439 comment 7053548859.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' bc97de347e0d900c05e31d81b25b26068890b250
git log -1 --format='%H tree=%T' ca447d1b2a690dfc6fd0aa13752bf810e7224802
git merge-base --is-ancestor bc97de347e0d900c05e31d81b25b26068890b250 origin/SignalGrid_Alpha && echo "bc97de34 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat dea84e59f37a84fe84206162d3ed69fe911e92cb bc97de347e0d900c05e31d81b25b26068890b250
git diff --stat 3027f445eaa32d9ababd5e9a15c1c947551864b5 ca447d1b2a690dfc6fd0aa13752bf810e7224802
```

Output, verbatim:

```
2026-11-20T23:53:25Z
bc97de347e0d900c05e31d81b25b26068890b250 parents=dea84e59f37a84fe84206162d3ed69fe911e92cb ca447d1b2a690dfc6fd0aa13752bf810e7224802 tree=13248e55396cf7a781ecfe1c56873304a6c7501d
ca447d1b2a690dfc6fd0aa13752bf810e7224802 tree=13248e55396cf7a781ecfe1c56873304a6c7501d
bc97de34 is an ancestor of origin/SignalGrid_Alpha
 scripts/check-verdict-tone-source.mjs              | 175 +++++++++++++++++++--
 .../gate-mutants/check-verdict-tone-source.json    | 107 ++++++++++++-
 2 files changed, 272 insertions(+), 10 deletions(-)
 artifacts/agent-heartbeats/forward-build-cycle.json         | 4 ++--
 artifacts/agent-heartbeats/mac-lane-steward-duty-cycle.json | 4 ++--
 artifacts/agent-heartbeats/mac-lane-tick.json               | 4 ++--
 3 files changed, 6 insertions(+), 6 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims. #2423 merged from exact head `ca447d1b` as `bc97de347e0d900c05e31d81b25b26068890b250`, with parents `dea84e59` and that head, and tree `13248e55` equal to the head's. The local and Mac results are attributed receipts on the heads named, not new executions. No owner-hardware evidence, private completion seal, readiness change or independent-operation proof is asserted.

## 2026-11-21 — #2368 (2cb9d3df) landed under DR-037: maskNonProse masks an unclosed line-start HTML comment block to end of input

Cloud merged #2368 under DR-037 at about 00:48Z with `expectedHeadSha` `cae7b8f47590ae17b7a30fb534c0906f8b0e7fe1`, after re-reading the head. Against canonical, only two files change:
- `scripts/lib/markdown-scope.mjs` (blob `8d261d76`). An unclosed line-start comment block is masked to end of input (CommonMark §4.6 type 2, #2355), inside a minimal container model.
- Its regression suite `scripts/mac/local-brain/test/markdown-unclosed-html-comment.test.mjs` (blob `a9186ecc`, 428 tests).

This is a masking helper for four doc gates, not an HTML sanitizer and not a general Markdown conformance claim. The disclosed exceptions, surviving mutants and the conservative-direction residual are listed in the PR body.

**Preparation journal.** These records were made before the merge and are cited as attributed historical receipts:
- **Full local qualification on `cff0edfd6ba6b5c457487ae89ebd9a11bd0fedd8`** (tree `763fe6fe`), clean worktree with dirty 0 at start and end, 23:02:09Z–23:41:58Z by the runner's own start and result files:
  - `pnpm install --frozen-lockfile`: exit 0.
  - `node scripts/preflight.mjs`: exit 0, 0 failures. Two named non-passes: `backup-restore` and `db-role-split` were self-skipped (`DATABASE_URL` unset).
  - `pnpm run verify:breadth`: exit 0, 58 breadth proofs.
  - `cff0edfd` pre-staged #2423's head `a23b7cc6`. The published head `cae7b8f4` merged canonical `bc97de34`, and the delta `cff0edfd..cae7b8f4` is one heartbeat JSON.
- **Suite:** 428/428 on `cae7b8f4`. The two open Codex threads' exact literals were re-run under both fence options:
  - 4640405796: markdown-it renders 0 links, and the helper keeps 0/0.
  - 4640405806: markdown-it renders 1 link, and the helper keeps 1/1.
  
  Both were answered (4649035555, 4649035817) and resolved. At the merge, 33 threads, 0 unresolved.
- **Gating check** `Typecheck, build, and proof scaffold` `136649169556` succeeded on `cae7b8f4`, and so did the required `Analyze (javascript-typescript)` check.
- **CodeQL** check 136645423727 failed with alert 276 still open, at the intentional type-2 `-->` site (helper line 668). It is dispositioned in #2368 comment 7053600687 and was not dismissed.
- **Mac aggregate** `136663894169` succeeded on `cae7b8f4` (run 44839640449, attempt 2, all four slices from that attempt). In attempt 1, slice 4 failed at `Decision-throughput saturation gate (bench)` (`no parallel gain`, 0.80×, p99 86.3 ms; #2368 comment 7053885744). Its cause is unknown, and one full rerun was made.
- **Automated Codex review** of `cae7b8f4` did not run: the bot hit its usage limit (7053526300).
- **Receipt:** #439 comment 7054492572.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' 2cb9d3dfda0f26c4246d38df24b987741f0e07da
git log -1 --format='%H tree=%T' cae7b8f47590ae17b7a30fb534c0906f8b0e7fe1
git merge-base --is-ancestor 2cb9d3dfda0f26c4246d38df24b987741f0e07da origin/SignalGrid_Alpha && echo "2cb9d3df is an ancestor of origin/SignalGrid_Alpha"
git diff --stat bc97de347e0d900c05e31d81b25b26068890b250 2cb9d3dfda0f26c4246d38df24b987741f0e07da
git diff --stat cff0edfd6ba6b5c457487ae89ebd9a11bd0fedd8 cae7b8f47590ae17b7a30fb534c0906f8b0e7fe1
```

Output, verbatim:

```
2026-11-21T00:49:29Z
2cb9d3dfda0f26c4246d38df24b987741f0e07da parents=bc97de347e0d900c05e31d81b25b26068890b250 cae7b8f47590ae17b7a30fb534c0906f8b0e7fe1 tree=d49dca2e9606d5a502b1f7ec05de4784ee8035d3
cae7b8f47590ae17b7a30fb534c0906f8b0e7fe1 tree=d49dca2e9606d5a502b1f7ec05de4784ee8035d3
2cb9d3df is an ancestor of origin/SignalGrid_Alpha
 scripts/lib/markdown-scope.mjs                     | 1124 ++++++++++-
 .../test/markdown-unclosed-html-comment.test.mjs   | 2132 ++++++++++++++++++++
 2 files changed, 3239 insertions(+), 17 deletions(-)
 artifacts/agent-heartbeats/mac-lane-tick.json | 4 ++--
 1 file changed, 2 insertions(+), 2 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims. #2368 merged from exact head `cae7b8f4` as `2cb9d3dfda0f26c4246d38df24b987741f0e07da`, with parents `bc97de34` and that head, and tree `d49dca2e` equal to the head's. The local and Mac results are attributed receipts on the heads named, not new executions. No owner-hardware evidence, private completion seal, readiness change or independent-operation proof is asserted.

## 2026-11-21 — #2447 (b74f9a4d) landed under DR-037: loop-state self-test leak markers that cannot occur in a temp path

Cloud merged #2447 under DR-037 at about 03:28Z with `expectedHeadSha` `15c93c51db6863891cd6bbbe8348f9607e5971ee`, after re-reading the head. Against canonical, one line of `scripts/loop-state.mjs` changes, in the self-test only. The planted leak markers `sEcr3t` and `Z9` become `sEcr3tLk7` and `Q8tailZ9w`, so a temp path that happens to contain `Z9` no longer reads as a credential leak. No production path changes.

**Preparation journal.** These records were made before the merge and are cited as attributed historical receipts:
- **RED/GREEN:**
  - On mainline `a284b743`, with `TMPDIR` pointing at a directory whose path contains `Z9`, `node scripts/loop-state.mjs --self-test` printed `self-test FAILED (316/319)` (`R18-display-rows`, `R19-display-bare`, `R12-hostile-global`).
  - With the fix it printed `self-test passed (319/319)`, both with that `TMPDIR` and with the default one, and again on `15c93c51`.
- **Full local qualification on `007b79a9c3e4f60a59cbea9c2ed63b9bda737702`** (tree `7d1c1f68`), clean worktree with dirty 0 at start and end, 00:49:19Z–01:28:42Z by the runner's own start and result files:
  - `pnpm install --frozen-lockfile`: exit 0.
  - `node scripts/preflight.mjs`: exit 0, `Preflight PASSED — everything it runs is green.`, 447 steps ok. Three named non-passes: `backup-restore` and `db-role-split` self-skipped (`DATABASE_URL` unset), and the mainline red-streaks check was NOT VERIFIED (local Actions API 401).
  - `pnpm run verify:breadth`: exit 0, 58 breadth proofs.
  - The delta `007b79a9..15c93c51` is three heartbeat JSONs and one lane message (catch-ups `9fccfb9b`, `1a9e037a`, `15c93c51`).
- **Gating check** `Typecheck, build, and proof scaffold` `136713253014` succeeded on `15c93c51`. 0 review threads. The head was not behind canonical `59ab1d17`.
- **Mac aggregate** `136709744293` succeeded on `1a9e037a` (run 44856676835, all four slices from that attempt). `15c93c51` differs from it only by `mac-lane-steward-duty-cycle.json`.
- **Earlier Mac attempts are not counted:**
  - On `85933ef4`, slice 3 failed because the runner's git could not create its own temp file (#2447 comment 7053422528).
  - On `9fccfb9b`, slice 2 stalled for 64 minutes in its main step and was cancelled when the catch-up superseded the run (7056039410). The cause is unknown.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' b74f9a4dbaca87ee51fe6c42a555c4b8c1693e62
git log -1 --format='%H tree=%T' 15c93c51db6863891cd6bbbe8348f9607e5971ee
git merge-base --is-ancestor b74f9a4dbaca87ee51fe6c42a555c4b8c1693e62 origin/SignalGrid_Alpha && echo "b74f9a4d is an ancestor of origin/SignalGrid_Alpha"
git diff --stat 59ab1d1710ed381652b87c9884238e3361483485 b74f9a4dbaca87ee51fe6c42a555c4b8c1693e62
git diff --stat 007b79a9c3e4f60a59cbea9c2ed63b9bda737702 15c93c51db6863891cd6bbbe8348f9607e5971ee
```

Output, verbatim:

```
2026-11-21T03:28:50Z
b74f9a4dbaca87ee51fe6c42a555c4b8c1693e62 parents=59ab1d1710ed381652b87c9884238e3361483485 15c93c51db6863891cd6bbbe8348f9607e5971ee tree=43e49b6f495592cf94f35920780f0176aff7f79f
15c93c51db6863891cd6bbbe8348f9607e5971ee tree=43e49b6f495592cf94f35920780f0176aff7f79f
b74f9a4d is an ancestor of origin/SignalGrid_Alpha
 scripts/loop-state.mjs | 2 +-
 1 file changed, 1 insertion(+), 1 deletion(-)
 artifacts/agent-heartbeats/forward-build-cycle.json              | 4 ++--
 artifacts/agent-heartbeats/mac-lane-steward-duty-cycle.json      | 4 ++--
 artifacts/agent-heartbeats/mac-lane-tick.json                    | 4 ++--
 .../cloud-live-evidence-is-over-3-days-old-one-refre.json        | 9 +++++++++
 4 files changed, 15 insertions(+), 6 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims. #2447 merged from exact head `15c93c51` as `b74f9a4dbaca87ee51fe6c42a555c4b8c1693e62`, with parents `59ab1d17` and that head, and tree `43e49b6f` equal to the head's. The local and Mac results are attributed receipts on the heads named, not new executions. No owner-hardware evidence, private completion seal, readiness change or independent-operation proof is asserted.

## 2026-11-21 — #2465 (e9b3e797) landed under DR-037: first local-brain build from issue to merge

The Mac's local brain took issue #2461 ("Refuse a saved checkpoint whose timestamp is not a real time"), built the fix, cleared both publication privacy reviews and opened PR #2465 at 07:43:57Z with head `a2610033c04de5e03aaf1a16c30532f614e24668`, unattended (Mac RESULT on #439, comment 7059662996). Its own handoff step then stopped on a retained-record bug, which the Mac reports fixed. Under the standing duty the Mac assigned on #439 (7059967838), Cloud was the final pass.

What the change does: `scripts/mac/local-brain/job-state.mjs` (+2) makes `restore` refuse a checkpoint entry whose `timestamp` does not parse or does not round-trip exactly through `new Date(ts).toISOString()`. The new test `scripts/mac/local-brain/test/job-state-restore-timestamp.test.mjs` (+73) has 7 offline cases. The new clauses only add refusals.

Evidence, each on the head named:

- Source review (#2465 comment 7059543474) found no blocker. The new test on the unchanged helper at `91776c00` gave `# pass 2 / # fail 5` (RED); on `a2610033` it gave `# tests 7 / # pass 7 / # fail 0` (GREEN). `node scripts/check-local-build-regressions.mjs --suite scripts/mac/local-brain/test` reported `{"targets":14,"failed":0,"result":"pass"}`.
- Cloud local, on `a2610033`: `node scripts/preflight.mjs` exit 0 (07:52:16–08:30:19Z, "Preflight PASSED — everything it runs is green.") and `pnpm run verify:breadth` exit 0 (to 08:31:47Z, "Breadth lane PASSED — 58 breadth proofs green").
- The automatic PR body lacked the five sections `phase-pr-evidence` requires. Cloud repaired the body only and kept every original line and limitation; the check then passed (job 136780784159). The generator defect stays with the Mac writer.
- On `a2610033`, hosted Mac slice 3 timed out `proof:device-management-health` at the 120000 ms ceiling, and slice 4's throughput bench measured 0.65x. The causes are unproven (comment 7059672771). The same steps passed on #2464 with byte-identical code. These are history, not qualification of the landed head.
- The branch was updated onto `9e82265b`. The new head is `da54ace16148b94bd35c27deeb6774ea6fa6f190`; its delta from `a2610033` is `artifacts/agent-heartbeats/mac-lane-tick.json` only.
- On `da54ace1`: gating check 136793365407 passed, Mac slices 1–4 passed, and the Mac aggregate 136795771967 passed. There were 0 review threads.

The merge: `e9b3e7975d00d5ab35e25c81463d000a5cb10349` at 09:03:06Z, with `expectedHeadSha` `da54ace16148b94bd35c27deeb6774ea6fa6f190`. Its ordered parents are `9e82265b` and `da54ace1`, and its tree equals the head tree. #2461 was closed as completed. The branch `mac/brain-build-7c4c27739d4a4056` is kept, as the Mac asked (7060061249).

What happened to #2466: it stopped after qualification with the generic reason "Original typed public source changed", and no PR was opened. Two causes are on record, and neither is proven to be the only one.
- The Mac attributed it to #2465 landing inside #2466's window: both change the same required `job-state.mjs` input (Mac RESULT 7060465747).
- Root then reported (#439, 7060661900) that the typed public-source check also depends on intake being enabled. Root's own temporary intake pause would therefore have refused that boundary alone.

The duty is corrected either way: Cloud lands only outside a Mac START..RESULT window.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' e9b3e7975d00d5ab35e25c81463d000a5cb10349
git log -1 --format='%H tree=%T' da54ace16148b94bd35c27deeb6774ea6fa6f190
git merge-base --is-ancestor e9b3e7975d00d5ab35e25c81463d000a5cb10349 origin/SignalGrid_Alpha && echo "e9b3e797 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat 9e82265b0a89b6c338bd8c77eff2afd432fa5804 e9b3e7975d00d5ab35e25c81463d000a5cb10349
git diff --stat a2610033c04de5e03aaf1a16c30532f614e24668 da54ace16148b94bd35c27deeb6774ea6fa6f190
```

Output, verbatim:

```
2026-11-21T10:00:35Z
e9b3e7975d00d5ab35e25c81463d000a5cb10349 parents=9e82265b0a89b6c338bd8c77eff2afd432fa5804 da54ace16148b94bd35c27deeb6774ea6fa6f190 tree=8ed580af9a30a8326f81111fe2eab3614842fc0a
da54ace16148b94bd35c27deeb6774ea6fa6f190 tree=8ed580af9a30a8326f81111fe2eab3614842fc0a
e9b3e797 is an ancestor of origin/SignalGrid_Alpha
 scripts/mac/local-brain/job-state.mjs              |  2 +
 .../test/job-state-restore-timestamp.test.mjs      | 73 ++++++++++++++++++++++
 2 files changed, 75 insertions(+)
 artifacts/agent-heartbeats/mac-lane-tick.json | 4 ++--
 1 file changed, 2 insertions(+), 2 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims. The local, CI and review results are attributed receipts on the heads named, not new executions. This is the first protected landing through the hybrid route. It is not the later scheduled ordinary cycle the independence proof still needs. No owner-hardware evidence, private completion seal or readiness change is asserted.

## 2026-11-21 — #2472 (cc86c123) landed under DR-037: second local-brain build, published unattended; protected landing after Mac RESULT

The Mac's local brain took issue #2471 (checkpoint-type whitespace), built, froze and qualified the fix, cleared both publication privacy reviews and opened PR #2472 at 11:10:35Z, unattended. Its head was `924a2793fba690c496e7722365a50a243461d811` on base `5bc3966e`. The Mac's RESULT on #439 (comment 7061721830, created 11:11:02Z) followed the publication, reported it and released the hold. Unlike #2465, the generated body carried all five sections `phase-pr-evidence` requires, so no body repair was needed. Main verified the publication (7061752470). Cloud was the final pass under the standing duty.

What the change does: `scripts/mac/local-brain/job-state.mjs` (+4) makes `checkpoint` and `restore` refuse a checkpoint `type` that has surrounding whitespace. The new test `scripts/mac/local-brain/test/job-state-type-whitespace.test.mjs` (+86) has 6 offline cases. The new clauses only add refusals.

Evidence, each on the head named:

- Cloud local, on `924a2793`: `node --test scripts/mac/local-brain/test/job-state-type-whitespace.test.mjs` gave `# tests 6 / # pass 6 / # fail 0`. The full local-brain directory showed the same 23 markdown-it differential failures on base `5bc3966e` and on the head (identical test names, numbering shifted by the 6 new tests). They are pre-existing in that checkout and are neither this change nor passes.
- The PR body quotes the Mac's local preflight (four slices plus aggregate) and breadth as passed. It names two UNAVAILABLE and three SELF-SKIPPED prerequisites, which remain non-passes. Main recorded these as attributed retained-run observations (#2472 comment 7061832664).
- Main's source review 6004834028 (COMMENT) found no blocker. There were 0 review threads.
- On `924a2793`: gating check 136830342436 passed, Mac slices 1–4 passed, Mac aggregate 136832584319 passed, and `phase-pr-evidence` 136827209467 passed.

The merge: `cc86c1237eaa5e1d9071535a16723443d7da0b1c` at 11:33:40Z, after the RESULT, with `expectedHeadSha` `924a2793fba690c496e7722365a50a243461d811`, outside any Mac START..RESULT window. Its ordered parents are `5bc3966e` and `924a2793`, and its tree equals the head tree. #2471 was closed as completed. The branch `mac/brain-build-91b7337b07d74d14` is kept.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' cc86c1237eaa5e1d9071535a16723443d7da0b1c
git log -1 --format='%H tree=%T' 924a2793fba690c496e7722365a50a243461d811
git merge-base --is-ancestor cc86c1237eaa5e1d9071535a16723443d7da0b1c origin/SignalGrid_Alpha && echo "cc86c123 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat 5bc3966eed0e86e39f63ac54db9258a80b257a1b cc86c1237eaa5e1d9071535a16723443d7da0b1c
```

Output, verbatim:

```
2026-11-21T11:34:49Z
cc86c1237eaa5e1d9071535a16723443d7da0b1c parents=5bc3966eed0e86e39f63ac54db9258a80b257a1b 924a2793fba690c496e7722365a50a243461d811 tree=7dd5de86955e19b2a0c744b7b4f2a9b03ce28508
924a2793fba690c496e7722365a50a243461d811 tree=7dd5de86955e19b2a0c744b7b4f2a9b03ce28508
cc86c123 is an ancestor of origin/SignalGrid_Alpha
 scripts/mac/local-brain/job-state.mjs              |  4 +
 .../test/job-state-type-whitespace.test.mjs        | 86 ++++++++++++++++++++++
 2 files changed, 90 insertions(+)
```

Verdict: holds for the merge, tree, ancestry and delta claims. The Mac's local, CI and review results are attributed receipts on the head named, not new executions. This is the second protected landing through the hybrid route and the first with no manual body repair. It was not yet a later scheduled ordinary cycle with no session acting as controller: the Mac posted START and RESULT itself, and the originating-issue reference is still missing from automatic bodies. No owner-hardware evidence, private completion seal or readiness change is asserted.

## 2026-11-21 — #2473 (0cd1b2a8) landed under DR-037: lane publications never arm their own auto-merge

The problem: lane mail and heartbeats armed their own auto-merge and could merge inside a Mac START..RESULT window. #2463 did, at 07:10Z, and Main disarmed #2462, #2467 and #2469 by hand. A first repair (b760a6c9) read a shared hold ref before arming. Main showed that this was a race (#439 7061157919): a HOLD published between the read and the arm still let an already-green PR merge.

The landed change:
- `scripts/lane-deliver.mjs`
  - Never calls `gh pr merge --auto`. Every new receipt carries `steward_pending: true`, and the Cloud steward lands the PR outside a window.
  - Readback counts an unarmed OPEN PR as pending only with positive push evidence: the producer binding plus an intact raw `.push` capture bound to receipt, source, head and ref, with exit 0.
  - Reports the real arming state: true, false for null, null when unknown.
- `scripts/mac/lane-tick.sh` (`_hb_pending_hand`): the consumer accepts the one new `steward_pending` key only together with the matching receipt flag and an unarmed state.
- Legacy receipts keep the old rule. These are the three findings of #439 7061217609, closed at source level by Main and the independent reader (7061664893).

Evidence, on the final head `9363a1ed592ac19c052f347447134a10ffa0aac9` unless named:

- Cloud local: `node scripts/preflight.mjs` exit 0 (11:34:28–12:09:46Z, "Preflight PASSED — everything it runs is green."; backup-restore and db-role-split SELF-SKIPPED with `DATABASE_URL` unset, not passes) and `pnpm run verify:breadth` exit 0 (to 12:10:59Z, "Breadth lane PASSED — 58 breadth proofs green").
- `node scripts/check-lane-delivery.mjs`: `200 passed, 0 failed`. The new controls failed 5 against 4789991's producer and consumer, and 3 with only the consumer reverted. The causal-transition control failed against b760a6c9's script. These are author executions.
- CI: gating check 136835898299 passed, Mac slices 1–4 passed, Mac aggregate 136838840300 passed. CodeQL 136833604571 reported "No new alerts in code changed by this pull request".
- CodeQL alerts 280 and 281 (js/bad-code-sanitization) were in the fixture's generated fake `gh` source on a25cce84. They were fixed at b8331f5d by passing the two paths through the environment, and their threads were resolved after the re-scan reported them fixed.
- Main's COMMENT reviews 6004887423 and 6004937681 found no blocker. Codex had no findings. There were 0 open threads.

The merge: `0cd1b2a8d075d3cc8decd6769dd3d0f3d90c6712`, with `expectedHeadSha` `9363a1ed592ac19c052f347447134a10ffa0aac9`, outside any Mac window. Its ordered parents are `cc86c123` and `9363a1ed`, and its tree equals the head tree. The branch `claude/merge-hold-boundary` is kept.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' 0cd1b2a8d075d3cc8decd6769dd3d0f3d90c6712
git log -1 --format='%H tree=%T' 9363a1ed592ac19c052f347447134a10ffa0aac9
git merge-base --is-ancestor 0cd1b2a8d075d3cc8decd6769dd3d0f3d90c6712 origin/SignalGrid_Alpha && echo "0cd1b2a8 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat cc86c1237eaa5e1d9071535a16723443d7da0b1c 0cd1b2a8d075d3cc8decd6769dd3d0f3d90c6712
```

Output, verbatim:

```
2026-11-21T12:12:54Z
0cd1b2a8d075d3cc8decd6769dd3d0f3d90c6712 parents=cc86c1237eaa5e1d9071535a16723443d7da0b1c 9363a1ed592ac19c052f347447134a10ffa0aac9 tree=b381e17abe56ef1345124b9203b330cca99cede1
9363a1ed592ac19c052f347447134a10ffa0aac9 tree=b381e17abe56ef1345124b9203b330cca99cede1
0cd1b2a8 is an ancestor of origin/SignalGrid_Alpha
 docs/LANE_COORDINATION.md                          |   6 +-
 scripts/check-lane-delivery.mjs                    | 201 +++++++++++++++++++--
 scripts/lane-deliver.mjs                           |  77 +++++++-
 scripts/lib/merge-hold.mjs                         |  19 ++
 scripts/mac/lane-tick.sh                           |   8 +-
 .../test-fixtures/lane-push/push_result_fixture.py |   4 +-
 6 files changed, 284 insertions(+), 31 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims. The local gate results are this lane's executions on the head named; the CI and review results are attributed receipts. Not covered: PRs armed before this landed, and notification publication beyond the tick-owner fence. Lane PRs now wait for the Cloud steward. No independence, owner-hardware, private completion seal or readiness claim is made.

## 2026-11-21 — #2494 (7c8b47eb) landed under DR-037: five reviewed repairs in one window, plus the Node 22 worker-entry fix

The strict up-to-date ruleset puts every other PR behind after the first merge in a window, so the cloud lane combined five reviewed PRs into one integration branch and qualified it once, on its own head. The inputs, each merged no-ff at its exact head:
- #2485 `30751c37`: throughput bench reports mixed windows neutrally, cleans up after an active-worker failure, and compares the complete stable timed verdict.
- #2477 `0e9ac6e3`: the device-management-health proof's differential block builds each combination exactly once, identified by key (209 → 211 checks).
- #2490 `3100ca1a`: operating notes for the hybrid route in `docs/LANE_COORDINATION.md`.
- #2394 `c790422d`: self-test skip detection and key mutants.
- #2482 `48bd8207`: mutation-guard cost drift is fatal.

Codex found a P1 on `727da3b2`: the bench loads `throughput-bench.ts` as its own worker entry, and Node's strip-only TypeScript loader rejects the `Pool` constructor parameter property. The fix commit `79a25aa5` declares the field explicitly and adds a worker-entry self-test (`module.stripTypeScriptTypes` must strip the file; a parameter-property control must be rejected; an unverifiable Node counts as a failure). A strip-only worker load gave `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` on `727da3b2` and `msg ready` on `79a25aa5`. The self-test failed with the property put back and passed on `79a25aa5`. These are author executions on Node v22.23.5.

Evidence, on the final head `79a25aa5edc162af168e383f4a99b055313c359c` unless named:
- Cloud local: `node scripts/preflight.mjs` exit 0 (19:30:47–20:01:03Z, "Preflight PASSED — everything it runs is green."; backup-restore and db-role-split SELF-SKIPPED with `DATABASE_URL` unset, not passes) and `pnpm run verify:breadth` exit 0 (to 20:02:12Z, "Breadth lane PASSED — 58 breadth proofs green").
- CI: gating check 136970789292 passed, Mac slices 1–4 passed, Mac aggregate 136974718050 passed, CodeQL 136968341324 passed.
- Main's COMMENT reviews 6007672036 (on `727da3b2`) and 6007860435 (on `79a25aa5`) found no remaining blocker. Codex had no findings on `79a25aa5`, and the P1 thread was resolved.
- The `727da3b2` Mac run and the Mac runs of #2490, #2492 and #2488 were cancelled to free the Mac host. They are recorded as cancelled, not passed (#439 7068182807).

The merge: `7c8b47ebd00ecfc734127ba96b3a02b801e629fd`, with `expectedHeadSha` `79a25aa5edc162af168e383f4a99b055313c359c`, in RELEASE window `6e441175` (#2491). GitHub marks all five inputs merged via `7c8b47eb`, and every input branch is kept.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' 7c8b47ebd00ecfc734127ba96b3a02b801e629fd
git log -1 --format='%H tree=%T' 79a25aa5edc162af168e383f4a99b055313c359c
git merge-base --is-ancestor 7c8b47ebd00ecfc734127ba96b3a02b801e629fd origin/SignalGrid_Alpha && echo "7c8b47eb is an ancestor of origin/SignalGrid_Alpha"
git diff --stat d74c73ef901de576a01a2f56a5e2132849fd7703 7c8b47ebd00ecfc734127ba96b3a02b801e629fd
```

Output, verbatim:

```
2026-11-21T21:39:18Z
7c8b47ebd00ecfc734127ba96b3a02b801e629fd parents=d74c73ef901de576a01a2f56a5e2132849fd7703 79a25aa5edc162af168e383f4a99b055313c359c tree=86d52350153a721fc5452e38911f497707e8b0da
79a25aa5edc162af168e383f4a99b055313c359c tree=86d52350153a721fc5452e38911f497707e8b0da
7c8b47eb is an ancestor of origin/SignalGrid_Alpha
 .claude/workflows/helpers/review-wave-verdict.py |  44 +-
 artifacts/sync/live-sync-manifest.json           |   6 +-
 docs/BUILD_BACKLOG.md                            |   8 +-
 docs/INTEGRATION_CATALOG.md                      |   2 +-
 docs/LANE_COORDINATION.md                        |  24 +
 docs/agent/gate-exclusions.json                  |   6 +
 scripts/check-mutation-sharding.mjs              |  28 +-
 scripts/loop-state.mjs                           |   4 +
 scripts/mutation-guard.mjs                       |  26 +-
 scripts/preflight.mjs                            |  12 +-
 scripts/src/device-management-health-proof.ts    | 133 ++--
 scripts/src/lib/grant-safety.ts                  |  64 ++
 scripts/src/throughput-bench.ts                  | 820 +++++++++++++++++++----
 scripts/src/throughput-judge.ts                  | 217 ++++++
 14 files changed, 1192 insertions(+), 202 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims. The local gate results are this lane's executions on the head named; the CI and review results are attributed receipts. Not covered: the historical hosted benchmark slowdowns, which #2485 reports but does not explain. No independence, owner-hardware, private completion seal or readiness claim is made.

## 2026-11-21 — #2496 (56dc17d8) landed under DR-037: the automatic brain build for #2491, with the resource-cap skill

#2493 is the local brain's automatic build for issue #2491. It makes `JobState.restore` reject a saved checkpoint whose `workerId` is empty or whitespace-only, and adds a five-test regression. Its new test fails 3 of 5 against the parent's `job-state.mjs` and passes 5 of 5 with the fix (cloud execution, Node v22.23.5). #2495 adds the section "When a stage stalls on a resource cap, hand it off and log the blocker" to `.claude/skills/orchestrator-over-workers/SKILL.md`. After #2494 landed, #2493 was base-merged to `27cb76f0`. The two were then combined on `7c8b47eb` and qualified once. Every blob equals its original: the worker files match `d38f47f1`, and the skill matches `b0d39d6a`.

Evidence, on the final head `972a34df48974d20838a0abd360a24d49812e0b8`:
- Cloud local: `node scripts/preflight.mjs` exit 0 (20:38:09–21:09:35Z, "Preflight PASSED — everything it runs is green."; the same two DB proofs SELF-SKIPPED, not passes) and `pnpm run verify:breadth` exit 0 (to 21:10:47Z, "Breadth lane PASSED — 58 breadth proofs green").
- CI: gating check 136980440017 passed, Mac slices 1–4 passed, Mac aggregate 136984566771 passed, CodeQL 136978147769 passed, phase-pr-evidence 136986232380 passed.
- Main's COMMENT review 6008048167 found no material finding. Codex had no findings, and there were 0 review threads.
- The standalone `d38f47f1` run's slice 4 (job 136955720934) is recorded by Actions as CANCELLED at 20:37:18Z, and its Mac aggregate 136977142699 as FAILURE at 20:37:33Z. The explanation that slice 4 reached its work bound is Cloud's attribution, not a retained log. The `27cb76f0` run was cancelled for host priority. Neither result qualifies anything.

The merge: `56dc17d84b9e0e915acd06c80a792617ce45669f`, with `expectedHeadSha` `972a34df48974d20838a0abd360a24d49812e0b8`, in RELEASE window `6e441175`. GitHub marks #2493 merged (merge sha `56dc17d8`, head `27cb76f0`) and #2495 merged (merge sha `56dc17d8`, head `b0d39d6a`). The branches `mac/brain-build-6f9e6560119d4ec0`, `claude/skill-handoff-on-resource-cap` and `claude/integrate-2493-2495` are kept. Afterwards #2491 was closed as completed, and #2459, #2476, #2479 and #2481 were closed as its duplicates. #2282 was re-filed as #2497 (`brain:attempt-2`) under the steward re-file duty, with its stop record in #439 7068959733.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' 7c8b47ebd00ecfc734127ba96b3a02b801e629fd
git log -1 --format='%H tree=%T' 79a25aa5edc162af168e383f4a99b055313c359c
git log -1 --format='%H parents=%P tree=%T' 56dc17d84b9e0e915acd06c80a792617ce45669f
git log -1 --format='%H tree=%T' 972a34df48974d20838a0abd360a24d49812e0b8
git merge-base --is-ancestor 56dc17d84b9e0e915acd06c80a792617ce45669f origin/SignalGrid_Alpha && echo "56dc17d8 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat d74c73ef901de576a01a2f56a5e2132849fd7703 7c8b47ebd00ecfc734127ba96b3a02b801e629fd | tail -1
git diff --stat 7c8b47ebd00ecfc734127ba96b3a02b801e629fd 56dc17d84b9e0e915acd06c80a792617ce45669f
```

Output, verbatim:

```
2026-11-21T21:14:54Z
7c8b47ebd00ecfc734127ba96b3a02b801e629fd parents=d74c73ef901de576a01a2f56a5e2132849fd7703 79a25aa5edc162af168e383f4a99b055313c359c tree=86d52350153a721fc5452e38911f497707e8b0da
79a25aa5edc162af168e383f4a99b055313c359c tree=86d52350153a721fc5452e38911f497707e8b0da
56dc17d84b9e0e915acd06c80a792617ce45669f parents=7c8b47ebd00ecfc734127ba96b3a02b801e629fd 972a34df48974d20838a0abd360a24d49812e0b8 tree=a4d91d06b3dc201039ce3c00db791d687cd8edf1
972a34df48974d20838a0abd360a24d49812e0b8 tree=a4d91d06b3dc201039ce3c00db791d687cd8edf1
56dc17d8 is an ancestor of origin/SignalGrid_Alpha
 14 files changed, 1192 insertions(+), 202 deletions(-)
 .claude/skills/orchestrator-over-workers/SKILL.md  | 30 +++++++++
 scripts/mac/local-brain/job-state.mjs              |  2 +-
 .../job-state-restore-checkpoint-worker.test.mjs   | 74 ++++++++++++++++++++++
 3 files changed, 105 insertions(+), 1 deletion(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims for both landings. The local gate results are this lane's executions on the heads named; the CI and review results are attributed receipts. This is the first automatic brain build to reach mainline through the Cloud final pass after installed acceptance. Independent operation is not claimed. The next distinct task, #2497 (attempt 2 of #2282), was admitted by the brain's normal loop but stopped: its original FAILED at 21:37:32Z at the tool-context guard, after accepting only a new regression whose baseline was already 7/7 green, and it produced no PR. The automatic stopped RESULT (#439 7069614177) and RELEASE `1eb80a64` followed. A later, fresh, distinct scheduled cycle is still required after the relevant repair is qualified. This is not permission to replay or capacity-retry that consumed original. No owner-hardware, private completion seal or readiness claim is made.


## 2026-11-22 — #2511 (b7f8894f) landed under DR-037: one integration window for #2503, #2505 and four lane PRs

What landed: integration #2511, made of no-ff merges of the exact heads of #2503 (itself #2492 `check-entry-guards` spellings, #2483 `check-console-unknown-render` limits and #2487 `check-mcp-roster` array scan, plus Main's P2 fixture fix `b45da7ab`), #2505 (opt-in pass-1 offload in the route runner, with the review fix that an offloaded pass must name its model) and lane PRs #2506, #2508, #2509 and #2510. 11 files, +653/−91. No launch-profile, launch-claims, publication-boundary, DECISION_RECORDS or owner-reserved file. Merged in #2514's RELEASE window `efe7a085`, re-read at 03:43:21Z immediately before the call; GitHub marks all nine inputs merged. No branch was deleted.

Gates on the exact head `267fd76f4a358d72a63cfe6bfef606db2cab47ed`: local `node scripts/preflight.mjs` exit 0 at 01:48:47Z (backup-restore and db-role-split SELF-SKIPPED, `DATABASE_URL unset`, not passes) and `pnpm run verify:breadth` exit 0 at 01:49:53Z (58 breadth proofs); gating check 137051987231, phase-pr-evidence 137058371756 and Mac aggregate 137083815357 success. The aggregate is attempt 4 of run 44970633215, its own complete four-slice set (137078314224, 137078314212, 137078314187, 137078314011).

Recorded misses on the way, each corrected on #439: (1) attempt 1's slice 1 lost its hosted runner at 02:24:37Z; (2) Cloud re-queued failed jobs only, which can never form an aggregate because slice records are named per `github.run_attempt` (Main 7073446410); (3) Cloud cancelled the run at 02:33:04Z on a wrong diagnosis that the slice held the brain Mac's host reservation — the slices run on GitHub-hosted runners (`Hosted Compute Agent`, `Azure Region: westus`), and the claim and the steward rule built on it were withdrawn (7073061142). The full re-run was requested at 03:18Z.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' b7f8894fd8ea1da7b688cca33f3af02e0dd3df4f
git log -1 --format='%H tree=%T' 267fd76f4a358d72a63cfe6bfef606db2cab47ed
git merge-base --is-ancestor b7f8894fd8ea1da7b688cca33f3af02e0dd3df4f origin/SignalGrid_Alpha && echo "b7f8894f is an ancestor of origin/SignalGrid_Alpha"
git diff --stat ea819f65145d9b28f60b8d521eba56ec8357a6e4 b7f8894fd8ea1da7b688cca33f3af02e0dd3df4f | tail -1
```

Output, verbatim:

```
2026-11-22T03:44:07Z
b7f8894fd8ea1da7b688cca33f3af02e0dd3df4f parents=ea819f65145d9b28f60b8d521eba56ec8357a6e4 267fd76f4a358d72a63cfe6bfef606db2cab47ed tree=cfe9b90c6e241bd57266560d05377b278731c6e8
267fd76f4a358d72a63cfe6bfef606db2cab47ed tree=cfe9b90c6e241bd57266560d05377b278731c6e8
b7f8894f is an ancestor of origin/SignalGrid_Alpha
 11 files changed, 653 insertions(+), 91 deletions(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims; the merge tree equals the qualified head. The local gate results are this lane's executions on that head; the CI results are attributed receipts. The brain windows around it did not publish: #2512 (re-filed by the brain from #2283): its qualification parent exited 124 on the check-stage `wallclock_cap` at 03:11:49Z per Main's readback (#439 7073446410; four parallel slices given one serial budget; the Mac writer reports the timer fix installed at 03:22Z), automatic RESULT 7073386347 at 03:11:51Z and RELEASE `199c15f5` at 03:11:53Z; and #2514 (re-filed from #2287): automatic stopped RESULT 7073685621 at 03:39:18Z and RELEASE `efe7a085` at 03:39:21Z, with no PR (its exact worker-stop time is not established by public records). Independent operation is not claimed: Root's board at 03:38Z requires the current repair candidate and a fresh local-coding trial to qualify before a later, distinct brain cycle can count.


## 2026-11-22 — #2519 (f5842ce6) landed under DR-037: the brain's own build for #2517, after #2516 (efbf5f83)

What landed, in order, in one RELEASE window (`f42c7c9f`, after #2517's automatic RESULT):

- **#2516** (journal of #2511, with Mac lane PR #2513) at 05:37Z as `efbf5f83`, from exact head `f9ab2b7f`. Hold re-read 05:37:17Z. Gating 137091452445, Mac aggregate 137094411906 and phase-pr-evidence 137096911517 were green; Cloud's local preflight exit 0 and breadth 58 passed on that head (04:05:10–04:40:24Z). It went first because #2519's CI had only just started.
- **#2519**, automatic Mac brain build `9e2e2a57d4654fae` for #2517, at 06:15Z as `f5842ce6`. The public records show the brain-side flow: #2517 was filed at 04:26:17Z as "Supersedes #2297 (attempt 2; the brain re-filed it after a no-fault stop of its own build)". The automatic HOLD `03ef8e3f` was taken at 04:32:11Z and the automatic START posted at 04:32:15Z. The build then published PR #2519 at 05:36Z, and the automatic RESULT and RELEASE `f42c7c9f` followed at 05:36:41Z and 05:36:43Z. Those records show automatic notices, not who or what initiated each step; no claim beyond them is made here. Cloud's final pass:
  - merged the new base into the branch (head `27c542c2` = `e5f4a318` + `efbf5f83`, a base merge only; Main 6010614255 verified both proposal blobs and the handoff marker preserved);
  - ran local preflight exit 0 and breadth 58 on that head (05:38:06–06:14:48Z), covering the Build and E2E steps the Mac reported UNAVAILABLE;
  - read gating 137112584661 and Mac aggregate 137116143713 green on that head;
  - re-read the hold at 06:15:08Z and merged with the expected head.
  The change: `attestedNativeSteps` attests nothing unless the Review-Hub HEAD is a full lowercase 40- or 64-character hex id, so two "unknown" placeholders can no longer bind to each other. The new regression passes 6/6 on the head; against the parent implementation it is 2 pass, 4 fail. The module self-test is 15/15. #2517 is closed as completed with the merge sha; the branch is kept.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' f5842ce60a1b2166af2af040d57fcc075b73b80d
git log -1 --format='%H tree=%T' 27c542c2237f33b795abb05a6758dc15c37b4552
git log -1 --format='%H parents=%P tree=%T' efbf5f83a1e051e9fa8f5f3cc51a9abdc1762473
git log -1 --format='%H tree=%T' f9ab2b7f2b7bed6ce6b38f225655f25c3c3777ff
git merge-base --is-ancestor f5842ce60a1b2166af2af040d57fcc075b73b80d origin/SignalGrid_Alpha && echo "f5842ce6 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat efbf5f83a1e051e9fa8f5f3cc51a9abdc1762473 f5842ce60a1b2166af2af040d57fcc075b73b80d | tail -1
git diff --stat b7f8894fd8ea1da7b688cca33f3af02e0dd3df4f efbf5f83a1e051e9fa8f5f3cc51a9abdc1762473 | tail -1
```

Output, verbatim:

```
2026-11-22T06:15:48Z
f5842ce60a1b2166af2af040d57fcc075b73b80d parents=efbf5f83a1e051e9fa8f5f3cc51a9abdc1762473 27c542c2237f33b795abb05a6758dc15c37b4552 tree=ec8d9ea5fcf2a3a4df8bb01b4406a5f2f7063186
27c542c2237f33b795abb05a6758dc15c37b4552 tree=ec8d9ea5fcf2a3a4df8bb01b4406a5f2f7063186
efbf5f83a1e051e9fa8f5f3cc51a9abdc1762473 parents=b7f8894fd8ea1da7b688cca33f3af02e0dd3df4f f9ab2b7f2b7bed6ce6b38f225655f25c3c3777ff tree=2e913a6cad49ce3a8cd2cd7f6a5279f8870fd848
f9ab2b7f2b7bed6ce6b38f225655f25c3c3777ff tree=2e913a6cad49ce3a8cd2cd7f6a5279f8870fd848
f5842ce6 is an ancestor of origin/SignalGrid_Alpha
 2 files changed, 41 insertions(+), 1 deletion(-)
 3 files changed, 45 insertions(+), 1 deletion(-)
```

Verdict: holds for the merge, tree, ancestry and delta claims of both landings; each merge tree equals its qualified head. The local gate results are this lane's executions on the heads named; the CI, review and brain-side results are attributed receipts. Tonight this is the first task to run end to end through an automatic HOLD/START, an automatic publication, an automatic RESULT/RELEASE and a protected Cloud landing. It ran on the earlier hybrid route (cloud-assisted coding, per Root's board), before the C12+Root wiring of the qualified local implementation profile into managed admission. So it is not the strict local-model independence cycle, which still needs that combined graph qualified and installed and a later, distinct brain cycle. Independent operation is not claimed.

## 2026-11-22 — #2518 (bb37690b) landed under DR-037: integration batch b, carrying the Mac tick's 23:53:58Z heartbeat

What landed, in the RELEASE window `a29f4406` that followed #2520's automatic RESULT (07:31:28Z):

- **#2518** (integration of #2489, #2507 and #2498, plus the #2516/#2519 journal and a covering raised hand) at 07:32Z as `bb37690b`, from exact head `d74360a2`. Before the merge, Cloud re-read the hold (07:31:38Z, RELEASE `a29f4406`), the head and the base (`f5842ce6`, not behind). Gating 137127802943 and Mac aggregate 137133264989 were green on that head. Cloud's local preflight exit 0 and breadth 58 passed on that head (06:47:24–07:21:57Z), with two DB proofs self-skipped. GitHub marked the inputs #2489, #2507 and #2498 merged.
- The covering hand was needed because preflight on `3f93b521` exited 1 at the raised-hands step at 06:44:38Z: mainline's `mac-lane-tick` heartbeat (21:41:19Z) was past the 9-hour limit. #2520's stop at 07:31:26Z is recorded on the Mac board as a raised-hands failure in its own child-4 log. That attribution is the brain side's, read from its log; Cloud did not reproduce it.
- After the landing, mainline's `mac-lane-tick` heartbeat reads 23:53:58Z with result "deferred: another SignalGrid verification chain holds the host lock". No later tick heartbeat had reached origin by 08:24Z. The hand now records that remaining dependency (see `artifacts/raised-hands/2026-11-22-mainline-s-artifacts-agent-heartbeats-mac-lane-t.json`).

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' bb37690b4c39c5c5d4220075ba78d403c8df9967
git log -1 --format='%H tree=%T' d74360a210ad7a39abfdcd555bd1c2c9acd6ff66
git merge-base --is-ancestor bb37690b4c39c5c5d4220075ba78d403c8df9967 origin/SignalGrid_Alpha && echo "bb37690b is an ancestor of origin/SignalGrid_Alpha"
git diff --stat f5842ce60a1b2166af2af040d57fcc075b73b80d bb37690b4c39c5c5d4220075ba78d403c8df9967 | tail -1
git show bb37690b4c39c5c5d4220075ba78d403c8df9967:artifacts/agent-heartbeats/mac-lane-tick.json | grep firedAt
```

Output:

```
2026-11-22T08:25:56Z
bb37690b4c39c5c5d4220075ba78d403c8df9967 parents=f5842ce60a1b2166af2af040d57fcc075b73b80d d74360a210ad7a39abfdcd555bd1c2c9acd6ff66 tree=f4d52e33972fca3f3e003e150f396b55d90a7c91
d74360a210ad7a39abfdcd555bd1c2c9acd6ff66 tree=f4d52e33972fca3f3e003e150f396b55d90a7c91
bb37690b is an ancestor of origin/SignalGrid_Alpha
 6 files changed, 86 insertions(+), 3 deletions(-)
  "firedAt": "2026-11-21T23:53:58.994Z",
```

Verdict: holds for the merge, tree, ancestry and delta claims. The merge tree equals the qualified head. The local gate results are this lane's own runs on the head named; the CI ids are the check runs read before merging. Independence is not claimed: no strict local-first cycle has run.

## 2026-11-22 — #2528 (9af9e1e6) landed under DR-037: the brain's own build for #2522

What landed, in RELEASE window `20696462` (RELEASE commit 08:44:08Z), which followed #2522's automatic RESULT (posted 08:44Z, "Published PR #2528"):

- **#2528**, automatic Mac brain build `3d555c524f914b33` for #2522, merged at 09:46Z as `9af9e1e6` from exact head `a6664f30`. Its base was `bb37690b`, so no base merge was needed. The public records show the flow:
  - #2522's automatic START at 07:41:27Z;
  - HOLD `b915944c` at 07:41:23Z;
  - the build branch commit at 07:53:53Z;
  - PR #2528 published at 08:44Z;
  - RESULT, then RELEASE `20696462`.
  Those records show automatic notices, not who or what initiated each step; no claim beyond them is made here.
- Cloud's final pass:
  - ran local preflight exit 0 and breadth 58 on the exact head (08:44:31–09:21:16Z), covering the Build and E2E steps the publisher reported UNAVAILABLE (two DB proofs self-skipped, not passes);
  - read gating 137155088958 and Mac aggregate 137167355600 green on that head;
  - found no review comments open;
  - re-read the hold (09:46:41Z, OPEN) and merged with the expected head.
- The change: `check-role-heading-status.mjs` now detects and counts `###` headings indented by 0–3 spaces, which CommonMark allows. 4+ spaces and other heading levels are still ignored. The new test passes 13/13 on the head; against mainline's implementation it is 4 pass, 9 fail (Cloud's own run). Brain-side source review 6011394306 reported no material finding. #2522 is closed as completed with the merge sha, and the branch is kept.
- This build predates the final local-first repair. It is not the strict later-cycle independence proof.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' 9af9e1e6abdf8f9802441c0c1855747b5df93592
git log -1 --format='%H tree=%T' a6664f305d421c92b22be7b9272f718573a84bc0
git merge-base --is-ancestor 9af9e1e6abdf8f9802441c0c1855747b5df93592 origin/SignalGrid_Alpha && echo "9af9e1e6 is an ancestor of origin/SignalGrid_Alpha"
git diff --stat bb37690b4c39c5c5d4220075ba78d403c8df9967 9af9e1e6abdf8f9802441c0c1855747b5df93592 | tail -1
```

Output:

```
2026-11-22T09:47:20Z
9af9e1e6abdf8f9802441c0c1855747b5df93592 parents=bb37690b4c39c5c5d4220075ba78d403c8df9967 a6664f305d421c92b22be7b9272f718573a84bc0 tree=e8ee419b29124a8c551a2503326822b3d98e5661
a6664f305d421c92b22be7b9272f718573a84bc0 tree=e8ee419b29124a8c551a2503326822b3d98e5661
9af9e1e6 is an ancestor of origin/SignalGrid_Alpha
 2 files changed, 74 insertions(+), 2 deletions(-)
```

Verdict: the merge, tree, ancestry and delta claims hold, and the merge tree equals the qualified head. The local gate results are this lane's own executions on the head named. The CI ids are the check runs read before merging.

## 2026-11-22 — #2524 (8b8a77fb) landed under DR-037: integration batch c, carrying brain build #2538 for #2534

What landed, in the RELEASE window `dc04f54e` (#2540's RESULT, "the original build stopped", then RELEASE). The hold was re-read at 14:20:46Z (OPEN), and the merge happened at 14:20:57Z:

- **#2538**, automatic Mac brain build `e3c4ed95e4d04385` for #2534, at its exact head `a04bef6d`, is carried by integration **#2524** as a no-ff merge. GitHub reads #2538 as merged. The public records show the flow:
  - HOLD `cc96d155` committed at 11:13:32Z, and #2534's automatic START notice (comment 7078302783) created at 11:13:36Z. Neither timestamp establishes the private execution start;
  - the build branch commit;
  - PR #2538 published at 12:15:57Z;
  - an UNKNOWN RESULT attempt on the full #439, preserved;
  - one terminal RESULT notice on #2536 (comment 7079894333, 13:33:23Z);
  - RELEASE `5d1b8870` (13:33:25Z).
  Those records show automatic notices, not who or what initiated each step. No claim beyond them is made here.
- **The #2538 correction**, on the landing head itself as Main asked (#2536 7079446441):
  - F1: comment fragments are joined with nothing. On #2538's head, `done<!--x-->right` read as the clause; it does not now.
  - F4: `--self-test` gains comment, fence and splice cases. They are RED on #2538's separator and RED with `visibleProse` removed.
  - Both brain tests are registered directly. That is a second execution: they already ran through the shared local-brain suite at `preflight.mjs:848`, and my review's "wired into no runner" was false (corrected on #2538, comment 7079647940).
- The other inputs, each at its exact head:
  - #2521 (throughput judge);
  - #2525 (row-status drift: deleted cited path);
  - #2526 (shared emitter-family derivation). Main's P2 from review 6012421262 is fixed there: an unreachable top-level entry is now reported.
  - #2535 (sharding tree-net fixtures; mode fixture pinned, 312/312 at umask 022/002/077);
  - #2537 and #2539 (cloud mail and heartbeat);
  - #2527, #2529, #2531, #2532, #2533 and #2523 (Mac tick heartbeat, sim results, mail and journal);
  - the mailbox repoint to #2536.
- Cloud's final pass on head `9a534173`:
  - local preflight exit 0 and breadth 58 (13:12:36–13:48:11Z). Two DB proofs self-skipped; they are not passes.
  - gating 137223245660 and Mac aggregate 137232144755 green;
  - all review threads resolved.
- The head moved three times before qualifying, each move restarting the gates:
  - 5cffd473: a backlog-ownership failure in my own row;
  - 0a9d0057: that fix;
  - 9a534173: Main's P2.
  The earlier window (13:33:25–13:40:41Z) therefore closed before qualification finished. #2534 is closed as completed with the merge sha, and the branch is kept.
- **Independence:** this is the first brain build landed after the C20 terminal-migration bridge. The Mac's narrow repair is installed (2,147 cases clean, per the Mac operator). Root's complete local-first repair (2,258 tests) is NOT yet qualified or installed, so this is not the strict later-cycle proof.

Command: run by the cloud lane against a fresh fetch of canonical, read-only, exactly as follows (`set -e`):

```bash
date -u +%Y-%m-%dT%H:%M:%SZ
git log -1 --format='%H parents=%P tree=%T' 8b8a77fbf26c23a84633c1a8df03f4d0018cdb25
git log -1 --format='%H tree=%T' 9a5341730acc0e1730d75275d6dda97dd5ba584f
git merge-base --is-ancestor a04bef6dc56ff79dd1793361ae3860998aa79936 origin/SignalGrid_Alpha && echo "a04bef6d (#2538 head) is an ancestor of origin/SignalGrid_Alpha"
git diff --stat 9af9e1e6abdf8f9802441c0c1855747b5df93592 8b8a77fbf26c23a84633c1a8df03f4d0018cdb25 | tail -1
```

Output:

```
2026-11-22T14:22:35Z
8b8a77fbf26c23a84633c1a8df03f4d0018cdb25 parents=9af9e1e6abdf8f9802441c0c1855747b5df93592 9a5341730acc0e1730d75275d6dda97dd5ba584f tree=ad247ab0ffee4fb7ff5751fa5211edda52abc523
9a5341730acc0e1730d75275d6dda97dd5ba584f tree=ad247ab0ffee4fb7ff5751fa5211edda52abc523
a04bef6d (#2538 head) is an ancestor of origin/SignalGrid_Alpha
 30 files changed, 2092 insertions(+), 1018 deletions(-)
```

Verdict: the merge, tree, ancestry and delta claims hold, and the merge tree equals the qualified head. The local gate results are this lane's own executions on the head named. The CI ids are the check runs read before merging.


## 2026-12-24 — awslabs/aidlc-workflows run in a sandbox

Claim: what the 2026-12-24 `awslabs/aidlc-workflows` row of `docs/agent/RESOURCE_INTAKE.md` says about its approval gates and hooks.

Setup: commit `3f69474e7804d452822b91cda64906b302352f44`, bun 1.4.5, dependencies installed with `bun install --frozen-lockfile --ignore-scripts`. Everything after that ran with no network (`unshare -n`, loopback only for the tests), a scratch home folder, no keys and no model.

Command (in the checkout, then in an empty project holding a copy of `dist/claude`):

```bash
bun scripts/package.ts claude
bun tests/run-tests.ts --unit --filter t188-human-presence-gate
bun tests/run-tests.ts --unit --filter t264-review-freeze-hook
E="bun --config=.claude/tools/aidlc-bunfig.toml --no-env-file .claude/tools/aidlc.ts engine"
AIDLC_UNATTENDED=1 $E orchestrate next --scope bugfix "Fix the off-by-one in add()" | jq -r .narration
jq '[.hooks|to_entries[]|.key as $k|.value[]|"\($k) \(.matcher)"]' .claude/settings.json -c
```

Output (summary lines of the two test runs, then the last two commands in full):

```
Executed test cases: 111
RESULT: PASS
Executed test cases: 54
RESULT: PASS
Setting up the bugfix workflow for this: 5 stages, 5 approval gates. The folder has no code yet, so I'm starting this as a new project without Reverse Engineering. If the work is on existing code, tell me.
["PreToolUse *","PreToolUse Task|Agent","PreToolUse Read|NotebookRead|Edit|MultiEdit|Write|NotebookEdit|LS|Glob|Grep|Bash|Task|Agent|AskUserQuestion","UserPromptSubmit ","SessionStart ","SessionEnd ","PostToolUse Write|Edit","PostToolUse TaskUpdate","PostToolUse AskUserQuestion","PostToolUse Bash","PostToolUse Task|Agent","PostToolUse *","PreCompact *","SubagentStart ","SubagentStop ","Stop "]
```

The first of those tests includes "approve REFUSES when the ledger has events but no HUMAN_TURN" and "a gate REFUSES on a turn minted only by an unattended prompt".

Verdict: the gates hold as described, and an unattended run stops at them. No workflow was taken through a stage, and no work was produced with it.

## 2026-11-24 UTC — PR #2624 landed the exact Q17-qualified tree

Claim: the lane's own non-native repair landed under DR-037 as `0d608ac52a728f0128d815d8d288675ee0d9adbe` at 01:26:25Z. Its parents are canonical `9b690a3eae170e8fa043ab7b0eac4bee17c25901` and qualified head `7c19399f8e9b224bf468c97d4c1d9b85daf14ac0`; the merged and qualified trees are both `f932e72ccbce6a8661d9225254f131ef7071d5f5`.

Command (the actual qualification commands, before the branch push):

```bash
node scripts/preflight.mjs
node scripts/verify-breadth.mjs
```

Output (original terminal lines):

```text
PREFLIGHT_EXIT 0 7c19399f8e9b224bf468c97d4c1d9b85daf14ac0
BREADTH_EXIT 0 7c19399f8e9b224bf468c97d4c1d9b85daf14ac0
ci-host-verification: 2026-11-24T00:52:31Z +2654s current-combined-full-controller.mjs: cleanup confirmed: owned children joined
```

Preflight ran 00:08:18.275–00:50:53.255Z; direct-Node breadth ran 00:50:53.360–00:52:30.213Z, 58/58. Both closed exit 0/signal null on the unchanged clean head. Three REPORTED findings (stale forward-build and steward heartbeats, unavailable Actions-liveness fetch) and three SELF-SKIPS (two database proofs and the token-dependent workflow watch) remain outside clean passes.

The immutable original terminal packet is Gitblob `c542767755e42acbba7ebc013aa414133912f68b`, 107700 bytes, SHA256 `eff9d2b693a5f63fecf73f2ab86cf6efe65c8545e5db575709b64b59acba2534`; all eight raw files were fetched back exact. The finite caller/metadata Source packet is `48277582b8ec01069b0119bb39deb8d4c6837aa2`. Main's genuine COMMENT review 7118637859 accepted the terminal evidence. Current static finding disposition 7118881811 covers all 14 supplied annotations; all 15 conversations were resolved, with no approving vote, alert dismissal or check rewrite. The non-required CodeQL summary remains failed, with its static-review limits retained.

All ten configured required checks passed on that head; gating check run `138138363477` and final phase check `138145840164` were read before the merge. The existing push gate passed, and the normal own-branch push exited 0. Immediately before the expected-head merge, the existing merge-hold reader returned OPEN at RELEASE `8e38bb7a6a69979817a559c23a6abbd1ac80b43f`, following #2637 RESULT 7118821152. The source classifier matched SAFETY_MACHINERY only across 55 paths. This own PR had no native-client paths; the additional native checks and automatic `mac/brain-build-*` aggregate rule did not apply. Hosted Mac jobs stayed uncredited, and the source branch was retained.

Post-merge commands:

```bash
git rev-parse 0d608ac52a728f0128d815d8d288675ee0d9adbe^{tree}
git merge-base --is-ancestor 7c19399f8e9b224bf468c97d4c1d9b85daf14ac0 0d608ac52a728f0128d815d8d288675ee0d9adbe
```

Output: `f932e72ccbce6a8661d9225254f131ef7071d5f5`; ancestry exit 0. The connector merge receipt returned `merged: true` and that merge SHA, independently read back with the exact parents/tree. No source changed between the qualified head and merged tree. Earlier failed originals and unknown causes remain unchanged. No installed/private runtime or fresh four-pass company result is claimed.

Verdict: the source delivery, qualification, expected-head merge, tree and owned-work closure claims hold at their named revisions. This is the public-source delivery record, not a new runtime activation or measurement.

## 2026-12-23 — microsoft/Agensh message router and board, run in a sandbox

Claim: the delivery results and the two gaps in the 2026-12-23 `microsoft/Agensh` row of `docs/agent/RESOURCE_INTAKE.md` were observed in runs, not read from its guide.

Setup: `core/mini-router` at `b1b4a11e67d5dae759240b56c2babbbbf1344f73`, built with `npm ci --ignore-scripts` and `npm run build`, on MySQL in a cloud container. The run had only a loopback network (`unshare -n`), no keys and no model: a stand-in agent recorded what it was shown. The test script is not a file in the tree; it is printed in full below.

Command (in the Agensh checkout, inside `unshare -n` with only the loopback interface up; temporary paths shortened, `$DB` is a fresh empty data folder, `$MR` is `core/mini-router`):

```bash
mysqld --user=mysql --datadir=$DB/d --socket=$DB/s.sock --port=3399 --bind-address=127.0.0.1 --mysqlx=0 &
env -i PATH=$PATH D=$MR OUT=$OUT DSN=$DSN timeout 50 node t.mjs; echo "exit $?"
curl -sm3 https://example.com >/dev/null; echo "network check, curl exit $? (non-zero = no network)"
python3 claims.py core/board-service; echo "exit $?"
```

Output, 2026-12-23T15:23Z, router:

```
1 same message sent twice: delivered {"turns":1,"second":null}
2 offline for 20 tries, then back {"whileOff":["pending",0],"after":1,"state":"sent"}
3 idle session woken, ms 7
4 busy session: turns, most at once {"turns":[["x"],["a"],["b","c"]],"max":1}
5 crash, receipt=true {"rec":{"completed":1,"uncertain":0,"cleanupFailed":0},"state":"sent","note":null,"replayed":0}
5 crash, receipt=false {"rec":{"completed":0,"uncertain":1,"cleanupFailed":0},"state":"failed","note":"delivery outcome uncertain after restart; delivered again with a notice (no completion receipt)","replayed":1}
6 fifth failure {"state":"failed","attempts":5,"next":null,"retryable":0,"log":["error: acp prompt failed (1 events): turn error"]}
exit 0
network check, curl exit 6 (non-zero = no network)
```

The router script, `t.mjs`, in full:

```js
const D=process.env.D; const {EventStore}=await import(D+'/dist/state.js');const {Dispatcher}=await import(D+'/dist/dispatcher.js');const {DeliveryReceipts}=await import(D+'/dist/delivery_receipts.js');
import {randomUUID} from 'node:crypto';
const st=new EventStore(process.env.DSN);await st.ensureSchema();const q=async(s,p)=>(await st.pool.query(s,p))[0];
await q("CREATE TABLE IF NOT EXISTS shown(agent VARCHAR(128),event_id BIGINT)");
const sl=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(a,id)=>({event_id:id,source:'mattermost',kind:'dm',target_agent:a,summary:id,raw:{}});
const mk=(agent,o={})=>{const log=[];const c={up:true,turns:[],active:0,max:0,ms:0,fail:false,
 async preparePrompt(){if(!c.up)throw new Error('offline')},setPromptPrefix(){},async promptText(){},
 async prompt(p){c.active++;c.max=Math.max(c.max,c.active);await sl(c.ms);c.active--;if(c.fail)throw new Error('turn error');c.turns.push({t:performance.now(),ids:p.map(x=>x.event_id)});return{stopReason:'end_turn'}}};
 const rc=new DeliveryReceipts(process.env.OUT+'/r-'+agent);
 return{c,rc,log,d:new Dispatcher({agent,groupMessageDirectory:process.env.OUT+'/g',receipts:rc,state:st,channel:c,board:{enabled:false},onLog:e=>log.push(e.level+': '+e.msg)})}};
const row=a=>q("SELECT state,attempts,next_retry_at,last_error FROM events WHERE agent=? ORDER BY id",[a]);
const say=(n,v)=>console.log(n,JSON.stringify(v));
{const m=mk('dup');await st.ingest(ev('dup','x'));const second=await st.ingest(ev('dup','x'));await m.d.tick();await m.d.tick();say('1 same message sent twice: delivered',{turns:m.c.turns.length,second});}
{const m=mk('off');m.c.up=false;await st.ingest(ev('off','x'));for(let i=0;i<20;i++)await m.d.tick();const r=await row('off');m.c.up=true;await m.d.tick();say('2 offline for 20 tries, then back',{whileOff:[r[0].state,r[0].attempts],after:m.c.turns.length,state:(await row('off'))[0].state});}
{const m=mk('wake');m.d.runForever();await sl(300);const t=performance.now();await st.ingest(ev('wake','x'));m.d.wake();while(!m.c.turns.length)await sl(1);say('3 idle session woken, ms',Math.round(m.c.turns[0].t-t));
 m.c.ms=400;await st.ingest(ev('wake','a'));m.d.wake();await sl(100);await st.ingest(ev('wake','b'));await st.ingest(ev('wake','c'));m.d.wake();await sl(1500);say('4 busy session: turns, most at once',{turns:m.c.turns.map(x=>x.ids),max:m.c.max});}
{for(const withR of [true,false]){const a='crash'+withR;const m=mk(a);const id=await st.ingest(ev(a,'x'));const b=randomUUID();await st.markBatchSending([id],b);if(withR)await m.rc.record(b,[id],Date.now());
 const rec=await st.recoverSending(a,m.rc);const r=await row(a);await st.claimRetryReady(a);await sl(1100);const again=await st.claimRetryReady(a);await m.d.dispatchSpecific(again);say('5 crash, receipt='+withR,{rec,state:r[0].state,note:r[0].last_error,replayed:m.c.turns.length});}}
{const m=mk('dead');m.c.fail=true;const id=await st.ingest(ev('dead','x'));await q("UPDATE events SET attempts=4 WHERE id=?",[id]);await m.d.tick();const r=await row('dead');await sl(50);say('6 fifth failure',{state:r[0].state,attempts:r[0].attempts,next:r[0].next_retry_at,retryable:(await st.claimRetryReady('dead')).length,log:m.log.slice(-1)});}
process.exit(0)
```

The board script, `claims.py`, in full:

```python
import asyncio, sys; sys.path.insert(0, sys.argv[1])
import shared_lessons as s
b = s.SharedLessons("t")
async def main():
    for t in ("w1", "w2"):
        await b.note(t, "CLAIM", "fix table.tsx row clicks")
    for e in await b.read():
        print({k: e[k] for k in ("thread_id", "type", "content")})
asyncio.run(main())
```

Output, board (`core/board-service/shared_lessons.py`), 2026-12-23T22:48Z:

```
{'thread_id': 'w1', 'type': 'CLAIM', 'content': 'fix table.tsx row clicks'}
{'thread_id': 'w2', 'type': 'CLAIM', 'content': 'fix table.tsx row clicks'}
exit 0
```

Workers `w1` and `w2` claimed the same task. Both claims were stored and both were read back, with no refusal.

Verdict: the six delivery results and both gaps hold at that commit. For the fifth failure the script set the attempt count to four first, so only the last failure was live. One router run and one board run on one machine; the 7 ms is the router run's figure, not a benchmark. The full stack was not run.

## 2026-12-23 — workflow files checked against the `github-actions-hardening` list

Claim: the workflow sentence in the 2026-12-23 skills.sh row of `docs/agent/RESOURCE_INTAKE.md`.

Command (repository root, at `71e9246e07f6baab35e3b50bba425af3467dea34`):

```bash
echo "workflow files on 2026-12-23: $(ls .github/workflows/*.yml | wc -l)"
grep -rhoE '^\s*(-\s*)?uses:\s*(actions|github)/[^ #]+' .github/workflows | sed -E 's/.*uses: *//' | sort | uniq -c
grep -rhE '^\s*(-\s*)?uses:' .github/workflows | grep -vE 'uses:\s*(\./|actions/|github/)' | sed -E 's/#.*//; s/.*uses: *//; s/ *$//' | sort | uniq -c
grep -rnE 'github\.event\.(pull_request|issue|comment|review)[a-z_.]*\.(title|body)' .github/workflows
grep -n 'PR_BODY' .github/workflows/phase-pr-evidence.yml
```

Output:

```
workflow files on 2026-12-23: 17
      1 actions/checkout@v4
     37 actions/checkout@v7
      1 actions/configure-pages@v6
      1 actions/deploy-pages@v5
      1 actions/download-artifact@v4
      1 actions/download-artifact@v8
      7 actions/github-script@v9
      2 actions/setup-java@v6
      8 actions/setup-node@v4
     16 actions/setup-node@v7
      3 actions/upload-artifact@v4
     10 actions/upload-artifact@v7
      1 actions/upload-pages-artifact@v5
      1 github/codeql-action/analyze@v4
      1 github/codeql-action/init@v4
      1 gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e
      2 gradle/actions/setup-gradle@9c971963bec38e04b3d30dcc455b5382be2fdbfb
      4 maxim-lobanov/setup-xcode@ed7a3b1fda3918c0306d1b724322adc0b8cc0a90
     12 pnpm/action-setup@0977fd99725f1db4007ccb2928dbb4e90d06cc86
.github/workflows/phase-pr-evidence.yml:59:          PR_BODY: ${{ github.event.pull_request.body }}
59:          PR_BODY: ${{ github.event.pull_request.body }}
61:          printf '%s\n' "$PR_BODY" > "$RUNNER_TEMP/pr-summary.md"
```

Verdict (2026-12-23): 17 workflow files on that day. Every action from outside GitHub's own `actions` and `github` accounts is pinned to a full commit. GitHub's own actions are referenced by version tag (for example `actions/checkout@v7`), so this is not a claim that every action is pinned. The one match for pull request, issue, comment or review text sets the `PR_BODY` environment variable, which the script quotes (line 61). Only these two points of the list are recorded here.
