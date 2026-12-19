# LOOP - where SignalGrid actually is

**Read this first, in any tool. Update it last, before you close anything.**

One page. If it grows past one page, it has stopped working.

---

## The loop

```
START  ->  read this file (2 min)
          run `pnpm run loop:state`      <- catches what fell between tools
          v
WORK   ->  one task, in one tool
          v
END    ->  update the four lines below (3 min)
          push, and confirm it landed
```

START also reads the [lessons ledger](LESSONS.md); END adds a row there for every
incident the session hit: a failed gate, a stuck waiter, a lost chain, a wrong
figure (DR-060).

Ten minutes a week keeps this alive. Skipping the END step is how a week
disappears - that is exactly how Phase 0 sat unpushed while every tool
individually reported success.

---

## Which role and harness for what

Routine bounded selection and execution are delegated to the local second brain
and its repository steward. Bonsai is the only permitted local LLM and performs
intake, planning and routing decisions; it does not author implementation edits.
Implementation uses the configured Cloud coding executor within the existing
public-source, privacy and sharing grants. A public label is not a new data grant.
Missing authorization or Cloud capacity stops coding; it never falls back to local
model implementation. Existing source review, validation, ownership and saved
limits still apply. This placement does not claim current model availability,
resource fit or an unattended delivery cycle.

Tool brands do not create permissions or require the owner to route every task.
Current owner directions, source scope, independent source review, full applicable
local checks, current-head CI, findings disposition and DR-037 control delivery.
Owner-reserved decisions and the publication boundary remain in force. Source
review is evidence, never an invented approving vote.

Verify the actual checkout path, origin, canonical branch and full head before
acting. A session without repository access needs an attached source or checkout;
conversation context alone is not a repository or execution proof.

---

## STATE - update the lines above the first landing entry every session

```
PHASE:        Build / execution (past Customer Discovery, DR-033 2026-09-10).
              Engineering UNFROZEN (DR-021); absorption mode - owner feeds
              resources, the repo absorbs them. Discovery is an input, not the
              gate. Claim discipline unchanged. Near-term: a working core product
              that does what it claims, real in hand for partners before GTM.
              The project moved to GitLab; the independence plan is #167.
LAST TOUCHED: 2026-12-07 (cloud lane) - the agent docs now describe the GitLab flow (#167 G3). Only this STATE header changed; every entry below it is unedited history.
GITLAB FLOW:  MRs are opened with git push options (see AGENTS.md "Merge request guidance"). The Mac merge queue lands one MR at a time. Second's review names the head sha. lane/merge-hold holds mainline in HOLD windows and opens it in RELEASE windows: read its tip subject before you push, and add -o ci.skip to a push made during HOLD. Issue labels: brain:ready, brain:next, [session work]. Review board #116, coordination #70, Mac state report #130. Protocol: docs/LANE_COORDINATION.md.
CI:           .gitlab-ci.yml is the CI (docs/CI_AND_VALIDATION.md). The .github/workflows files do not run; porting is #167 G4.
GITHUB-ERA LOG: the LANDING UPDATE, LANDING, TOUCHED and PREVIOUSLY entries below were written under GitHub. Their PR numbers, run ids and GitHub checks are history, not current state. Read current landings from #130 and the git log of origin/SignalGrid_Alpha.
CURRENT EVIDENCE: 2026-10-21 — immutable artifact f3b55f7173ed5d5365a102ebadadef2e0e1dfcea records mint 22:14:07.453Z and request completion 22:14:10.153Z, passed/exit 0 in 1196548 ms, on clean source a70c36b3e0e897d8a80a863e7228417f729e487f.
              reviewHubPass=true; mcpPass=true; MCP commit 343339c436dea47818fa17cf3be486782e62d912 is clean; manifest v97 aa9ce381438ecb26874cdbe60b82a9339821d6b540f176e122291202a6b3885b; 141 passed proof records. The two native web steps are Linux-VM attested on that exact source, so stepsNotRun=[]; two proof names remain notRecorded and three steps remain stepsExcluded. The separate fresh-evidence EVIDENCE entry names those ceilings and the contract hash. No new readiness figure or owner-real-in-hand attestation is asserted.
EVIDENCE PUBLICATION: #1577 carried artifact f3b55f7173ed5d5365a102ebadadef2e0e1dfcea onto canonical mainline at 24eff86a940099e0725d474d1d5520bfbc71d368; the mint and its Linux attestation remain measurements of clean a70c36b3e0e897d8a80a863e7228417f729e487f, not new measurements of the later redaction head or merge.
PENDING SOURCE PREPARATION: 2026-10-28 — see the 2026-10-27/28 EVIDENCE source-preparation entries for delegated policy, the C0 proof and open coordination covers; no new mint, completed witness or public qualification is claimed.
PENDING CI FIX: 2026-10-28 — R6p1d explicitly constructs its missing tracking ref; EVIDENCE records applicable local checks, targeted Git2.56 evidence and limited-resource failures. Full current-head source/CI/preflight qualification remains pending.
LATEST LANDING UPDATE: 2026-11-24 UTC — OWN PR #2624 → 0d608ac52a728f0128d815d8d288675ee0d9adbe at 01:26:25Z, exact Q17 head 7c19399f8e9b224bf468c97d4c1d9b85daf14ac0/tree f932e72ccbce6a8661d9225254f131ef7071d5f5. Full preflight 0, breadth 58/58/0, normal owned-child join 00:52:31Z; 3 REPORTED and 3 SELF-SKIPS retained. All ten required checks passed (gating 138138363477); all 15 discussions resolved against current Source disposition. Immediate hold read OPEN at RELEASE 8e38bb7a after the #2637 stopped RESULT. The extra native/automatic-Mac landing checks did not apply to this own non-native branch; hosted Mac jobs remain uncredited. Prior journal entries and source branch retained. Runtime promotion, private fit and a fresh four-pass company job remain separate; see the 2026-11-24 EVIDENCE entry.
CLOUD STEWARD SESSION 2026-11-23/24 (DR-037): #2620 → 2af0966c (2026-11-23 17:44Z), #2621 → b79a375d (19:26Z), #2616 → 0befbdc1 (21:23Z), #2628 → cfbd3fdc (22:13Z), #2630 → 9b690a3e (23:26Z, run-requests host deferral + Mac tick results); then #2624 (Main's combined qualification target, head 7c19399f) → 0d608ac52a728f0128d815d8d288675ee0d9adbe. Held for the next window: combined branch claude/integrate-batch-20261124 (verify-all VM-after-preflight root fix + host-starved cooldown, stale-hand records, regression-helper and Bruno bounds under Main review 7119198617); its two preflight runs were ABORTED (7119217084), none counted. Brain: 11 consecutive automatic windows #2552–#2637 stopped with no publication; cause private, with its owner. NEXT ACTION: after Main's review and full-run selection, gate and land the combined branch, then #2606/#2603/#2598 one per window.

PREVIOUS LANDING UPDATE: 2026-11-22 — #2524 (integration batch c: automatic brain build e3c4ed95 #2538 for #2534 at exact head a04bef6d plus its F1/F4 correction, #2521, #2525, #2526, #2535, cloud and Mac mail, tick heartbeat and sim results, mailbox repoint to #2536; cloud final pass, DR-037) → 8b8a77fbf26c23a84633c1a8df03f4d0018cdb25 at 14:20:57Z from exact head 9a5341730acc0e1730d75275d6dda97dd5ba584f in RELEASE window dc04f54e. Gating 137223245660 and Mac aggregate 137232144755 green on that head; Cloud local preflight and breadth exit 0 on that head (two DB proofs self-skipped). The first brain build after the C20 terminal-migration bridge. Root's complete local-first repair is not yet installed, so this is not the strict independence cycle. Mainline tick heartbeat is now 08:37:24Z, with no later one delivered by 14:22Z. See the 2026-11-22 EVIDENCE entries.

PREVIOUS LANDING UPDATE: 2026-11-22 — #2528 (automatic brain build 3d555c524f914b33 for #2522, automatic START 07:41:27Z; role-heading check accepts 0-3 space indent; cloud final pass, DR-037) → 9af9e1e6abdf8f9802441c0c1855747b5df93592 from exact head a6664f305d421c92b22be7b9272f718573a84bc0 in RELEASE window 20696462. Gating 137155088958 and Mac aggregate 137167355600 green on that head; Cloud local preflight + breadth exit 0 on that head (two DB proofs self-skipped). Predates the final local-first repair, so not the strict independence cycle; earlier the same day #2518 → bb37690b. See the 2026-11-22 EVIDENCE entries.

PREVIOUS LANDING UPDATE: 2026-11-22 — #2518 (integration batch b: #2489, #2507, #2498, the #2516/#2519 journal and a covering raised hand for the stale mac-lane-tick heartbeat) → bb37690b4c39c5c5d4220075ba78d403c8df9967 from exact head d74360a210ad7a39abfdcd555bd1c2c9acd6ff66 in RELEASE window a29f4406 (after #2520 stopped). Gating 137127802943 and Mac aggregate 137133264989 green on that head; Cloud local preflight + breadth exit 0 on that head (two DB proofs self-skipped). Mainline tick heartbeat now 23:53:58Z; no later one delivered by 08:24Z. Independence not claimed; see the 2026-11-22 EVIDENCE entries.

PREVIOUS LANDING UPDATE: 2026-11-21 — #2465 (local-brain build 7c4c27739d4a4056 for #2461: JobState.restore refuses a checkpoint timestamp that is not a real canonical time; Mac automatic publication, Cloud final pass, DR-037) → e9b3e7975d00d5ab35e25c81463d000a5cb10349 at 09:03:06Z from exact head da54ace16148b94bd35c27deeb6774ea6fa6f190; ordered parents 9e82265b + da54ace1, tree equal to the head. Gating 136793365407, all four Mac slices and Mac aggregate 136795771967 green on that head; local preflight + breadth exit 0 on a2610033 (delta to the head: one heartbeat JSON). #2461 closed completed; the mac/brain-build branch is kept. First local-brain issue-to-merge through the hybrid route; #2466 then stopped at its typed public-source check. The causes on record are #2465's same-file landing and Root's concurrent intake pause, and neither is proven to be the only one. Later landings happen only outside a Mac START..RESULT window. Record: the 2026-11-21 "#2465 (e9b3e797)" EVIDENCE entry. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-21 — #2447 (loop-state self-test leak markers that cannot occur in a temp path; cloud, DR-037) → b74f9a4dbaca87ee51fe6c42a555c4b8c1693e62 at about 03:28Z from exact head 15c93c51db6863891cd6bbbe8348f9607e5971ee; ordered parents 59ab1d17 + 15c93c51, tree 43e49b6f equal to the head. Gating 136713253014 green on that head; Mac aggregate 136709744293 green on heartbeat-only predecessor 1a9e037a; local preflight + breadth exit 0 on 007b79a9 (delta to the head: heartbeat JSONs and one lane message). Record: the 2026-11-21 "#2447 (b74f9a4d)" EVIDENCE entry. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-21 — #2368 (maskNonProse masks an unclosed line-start HTML comment block to end of input, #2355; cloud, DR-037) → 2cb9d3dfda0f26c4246d38df24b987741f0e07da at about 00:48Z from exact head cae7b8f47590ae17b7a30fb534c0906f8b0e7fe1; ordered parents bc97de34 + cae7b8f4, tree d49dca2e equal to the head. Gating 136649169556 and Mac aggregate 136663894169 (run 44839640449 attempt 2; attempt 1 slice 4 failed the throughput bench, cause unknown) green on that head; local preflight + breadth exit 0 on cff0edfd (delta to the head: one heartbeat JSON). CodeQL alert 276 open and dispositioned, not dismissed. Record: the 2026-11-21 "#2368 (2cb9d3df)" EVIDENCE entry. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-20 — #2423 (check-verdict-tone-source admits bounded own-key tone lookups; Root's #2419 fix, cloud DR-037 landing) → bc97de347e0d900c05e31d81b25b26068890b250 at about 23:50Z from exact head ca447d1b2a690dfc6fd0aa13752bf810e7224802; ordered parents dea84e59 + ca447d1b, tree 13248e55 equal to the head. Gating 136643851374 green on that head; Mac aggregate 136637964009 green on heartbeat-only predecessor a23b7cc6; local preflight + breadth exit 0 on 3027f445 (delta to the head: three heartbeat JSONs). Record: the 2026-11-20 "#2423 (bc97de34)" EVIDENCE entry. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-19 — #2401 (scripts/check-proof-counts.mjs names the failing proof child without hiding either stream; cloud, DR-037) → 52c6d6bb9e65ceb9dfc24b4dc575d275e7a81308 at 23:42:52Z from exact head e467daaee5de1c5c104dbfb66b85fdd916eb057c; ordered parents 56ed086f + e467daae, tree 08c4e7f5 equal to the qualified head. Gating 135955035845 and the real OPEN pr-mac-checks aggregate 135967804684 green before the merge (run 44634368004: 450 owned, 446 ok, two deliberately unavailable on Darwin and two DB self-skips; all four non-passes not run, not passed). Earlier: #2364 (Mac CI host custody and timed step evidence; Mac author, cloud landing) → d60bc676a33dada4ef4563bc64eb72dd7bcf8f19 at 08:17:59Z from exact head f9b5e792c489170f3b8f36f6458dbc819427d3ac; ordered parents b0d4204c + f9b5e792, tree 9360b473; compare confirms d60bc676 is an ancestor of 52c6d6bb. Records: the 2026-11-19 "#2364 (d60bc676)" and "#2401 (52c6d6bb)" EVIDENCE entries. The #2401 heartbeat hold released at 23:42:58Z with zero deferred. Parser successor #2368 qualification is pending. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-19 — #2359 (build-regression --suite keeps landed tests running; test-execution gate credits only executed registrations; loop-state self-test and seven Lane proofs moved between Mac slices; cloud, DR-037) → 6cbf8db328982d834e22f2fa4344a1c6c5791bb1 at 06:22:25Z from exact head 773491644dc6bd4681ab8234d3b1505262673598, tree equal; gating 135374124056 and pr-mac-checks aggregate 135381967940 green before the merge (all 4 slices, run 44467842512). Record: the 2026-11-19 "#2359 (6cbf8db3) landed under DR-037" EVIDENCE entry. Previous: #2326 → 4506e3730144dfe792714bc570a9191786369084 (2026-11-18). No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-18 — #2300 (freeze shared raised-hand stall policy exports, local lane owner; merged by its owner) → 0a406e66a95f6ced21fa75c00f723e67234aaab3 at 00:55:25Z from exact head b79d68587d3ef8a85506d540ae2c3f730f8b3720; gating 134486002396 and Linux pr-mac-checks aggregate 134490867784 green. Record: the 2026-11-18 "#2300 landing closeout" EVIDENCE entry. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-17 — #2293 (raised-hand routing and lane grouping repair, local lane owner; merged by its owner) → b51757d282df4dfae17ef8a53ed0736b694886ac at 23:25:19Z from exact head 399b5e7b3cab10baf11b5e2627b92c154faed5a3, after #2284 (cloud, DR-037: pr-mac-checks aggregate on Linux, owner-approved tick pending-PR readback fix, #2267 closeout) → ab7e8cf29f490b086ed8ad9f24a71f1829acb5be at 21:10:54Z from exact head aebd7008f019aeefe738375a80f1199437ae097e. Pre-push bases, CI ids and the post-merge supplemental #2293 run are in the 2026-11-17 "#2284 and #2293 landing closeout" EVIDENCE entry. No private merged_journal_complete seal is claimed. Independent operation remains unverified.

PREVIOUS LANDING UPDATE: 2026-11-17 — #2267 (scripts/check-skill-instruction-conflicts.mjs: the skill gate closes every hook call before its result is used, #2264) landed under DR-037 by the cloud lane: exact head a0648ffd6ae0ce897fee067cb68508983ec5922b → mainline 1d8b068580aff3800a8d48a15aa83e02e1308fb8 (merged_at 11:08:19Z), gating check 133992104184 and Mac aggregate job 133996348303 green. Landing record #2274 (1b089d8a, journal_pending as written then); public journal closeout: the 2026-11-17 "#2267 public journal closeout" EVIDENCE entry (PR, canonical-ref and compare GETs; behind_by 0). No private merged_journal_complete seal is claimed. Independent operation remains unverified.
              Superseded for "latest landing": the 2026-11-11 #1903 update is retained verbatim as history:
PREVIOUS LANDING UPDATE: 2026-11-11 (21:44Z) — #1903 (claude/1698-heartbeat-self-refresh: the Mac lane's #1698 delivery code plus the heartbeat self-refresh and the bash 3.2 tick fix; scripts/** only) landed under DR-037 by the cloud lane on the owner's word "land #1903" and the Mac's mail ask: exact head e9fe7fd82ffd0c8af494e2aa63203fc4bc7ed4d1 → mainline e39becaea0eac9fd0d5268f9f095b690325e9c95, gating run 130787553535 and Mac-only run 130787553891 green, 0 unresolved threads; local preflight and breadth passed on 8f5bb00d, two GitHub mainline merges earlier. Two Codex P2 findings deferred to the Mac's #1698 follow-up and mailed. Whether the Mac tick heartbeat now writes is not yet verified. Record: the 2026-11-11 EVIDENCE entry.
              Superseded for "latest landing": the 2026-11-06 three-landing update is retained verbatim as history:
PREVIOUS LANDING UPDATE: 2026-11-06 (newest first) — three landings under DR-037 by the cloud lane, each on its exact head with the gating check green and local preflight and breadth passed: #1885 (brain/job-125c1dd17eaf43b9, the third local-brain build; docs only, +4 lines in docs/SIMULATOR_EVENT_MODEL.md; about 16:05Z) head c4fb739137df665c6c9d294480f29acaac498207 → mainline 7472bc2453238e256c51d6569ef7857ef7038e5b, gating run 127973654198, Codex clean, 0 threads; #1869 (mac/loop-state-lane-deliver-worktree, 7 lines in scripts/loop-state.mjs; 14:45Z) head 8fc1e25042e57386404ab749daa18e5ecc1652b9 → 83577eecfe4233f3e0ed5a7394488eeae3e4acb1, gating run 127940328755, cloud review no blocker, Codex clean; #1813 (claude/stop-generated-figure-conflicts, SAFETY_MACHINERY; 14:13:48Z) head 5e06c45eaee100af4379633826b3c36122308f8d → 897464ceeb231237baaf968293726b9fd80cd4da, gating run 127928378268, Opus review NO BLOCKER with two findings folded into 5e06c45e. Record: the 2026-11-06 three-landings EVIDENCE entry.
              Superseded for "latest landing": the 2026-11-06 01:57Z #1840 update is retained verbatim as history:
PREVIOUS LANDING UPDATE: 2026-11-06 (about 01:57Z) — #1840 (brain/job-c8ee0dca1f6a4db3, the second local-brain-built change after #1819; docs only: the "Publishing a reviewed local build" section in docs/agent/HANDS_FREE_LOOP.md plus the lane message mac-pr1840-final-head-review-land.json) landed under DR-037 by the cloud lane on exact head c63574d646991adb4b994e95cbab528dc0970d97; merge 8603934326f1e65d694491ab09d11e29537c4c36 on SignalGrid_Alpha. Gating check green, local preflight and breadth passed, 0 unresolved threads, Codex review of c63574d6 with no findings. Codex-system reviews and the third-party Ponytail methods the Mac's mail asked for were not run by the cloud. Record: the 2026-11-06 EVIDENCE entry.
              Superseded for "latest landing": the 2026-11-01 20:00Z item-6 update is retained verbatim as history:
PREVIOUS LANDING UPDATE: 2026-11-01 (20:00Z) — twelve item-6 claude/* PRs landed under DR-037/DR-061, one at a time under the strict required-check rule: #1240 2d391859, #1222 42b1e545, #1215 069f8386, #1320 9d6a8ee7, #1230 a9789f25, #1280 dd1459b6, #1309 496dae73, #1330 6b4ae813, #1443 eafc8fbc, #1459 a872899c, #1244 9df420dd, #1242 a1f0c05a8341af0d0a3ff9940ff2c3ac8f3e9031 (last head 2c4e96f4, gating 124953758924). Each head had the gating check green and local preflight+breadth quoted; every lib/*, api-server and DECISION_PATH PR had an Opus landing refute SHIP and a measured mutant. The manifest moved three times (v99, v100, v101); ONE re-mint request mailed (#1742); readiness (b) reads 0% until it lands, by design. Record: the 2026-11-01 item-6 EVIDENCE entry.
              Superseded for "latest landing": the 12:00Z brain:ready update is retained verbatim as history:
PREVIOUS LANDING UPDATE: 2026-11-01 (12:00Z) — nine of the ten owner-accepted brain:ready PRs landed under DR-037/DR-061, one at a time under the strict required-check rule: #1438 09d4e16e, #1439 1928b654, #1441 bb6d8072, #1239 0b9d68eb, #1445 16917512, #1440 3d282977, #1556 5886f1e6, #1117 7cf2dadc, #1431 be38c923d8cfc33a5d94894a9964265c16acb112 (last head 98371bf5, gating 124836408448). Each head had the gating check green and local preflight+breadth quoted; api-server PRs had an Opus refute. #1337 (launch-claims gate) stays the owner's click. OD01 closed (two zero-loss branches deleted by the Mac, archive-tagged). ONE re-mint request mailed (#1734 → d32b32e6); readiness (b) reads 0% until it lands, by design. Record: the two 2026-11-01 EVIDENCE entries below the six-DR entry.
              Superseded for "latest landing": the 02:00Z six-DR update is retained verbatim as history:
PREVIOUS LANDING UPDATE: 2026-11-01 — six owner-accepted decision-record PRs landed one at a time under the owner's 2026-10-31 acceptance: #1357 69501b56, #1246 c508cdb3, #1083 cfafb095, #1050 972751c4, #1322 702d6ca3, #1433 df1ff2df7c4a23226832d9f36feeaec6cce63aac (last head 3af79ce1, gating 124717727995). Each head had the gating check green and local preflight+breadth green; two decision-core PRs (#1083, #1050) had an Opus merge-refute SHIP. Record: the 2026-11-01 EVIDENCE entry. Readiness dimension (b) waits on the Mac's live-evidence re-mint (request queued by the Mac's tick in #1716); no new readiness figure is asserted.
              Superseded for "latest landing": the 2026-10-22 #1593 update below is retained verbatim as history.
PREVIOUS LANDING UPDATE: 2026-10-22 — #1593 69258e30433f1a20c31975d50d746065032097c4 (GitHub merged_at 2026-10-22T19:52:31Z; Git committedDate 19:52:30Z), from exact tested head 79c403004707627f7b0431725c48dd713775af18; five-minute build retry, 144-failure scheduled outage threshold, active registry/coordination record, and configured/installed/loaded cadence reporting.
              Required check 120039369859 completed success at 19:50:15Z; all six main SignalGrid CI jobs succeeded. The 18-context final rollup had 14 success, 3 skipped and optional Mac check 120039362022 queued, not passed. Exact clean-head local preflight passed in 957.95s with two web build/browser steps unavailable and three checks self-skipped; breadth passed 58 proofs in 36.34s. All three recorded review threads resolved; the formal Codex review was on earlier 100682a4, not a new 79c review. The final canonical delta was one uncounted heartbeat file.
              See the separate #1593 EVIDENCE record; the later record-publishing head requires its own ordinary checks and landing, neither claimed here. CURRENT EVIDENCE/EVIDENCE PUBLICATION above remain historical f3/a70 measurements. No new mint, readiness, owner attestation, other landing or private-runtime claim is asserted.
HISTORICAL LANDING STATE: the following #1578/#1577/#1576 labels and receipts are retained verbatim as the earlier recorded landing state; the #1593 update above supersedes only which recorded landing is latest.
LATEST LANDING: 2026-10-22 — #1578 3c892ad96dded5d8e4630d4dc63c12e3fcf02bb0 (2026-10-22T00:05:39Z), from exact head 2493b26d100d398bd178ddc5a0052d8b5787e481; self-hosted Mac CI now uses the same persistent host reservation as local workers through install, checks and teardown.
              Required check 119552326565: completed / success at 2026-10-22T00:03:04Z; Mac check 119552323893: completed / success at 2026-10-22T00:05:12Z. Exact clean-head local preflight passed in 941.32s with two native web steps unavailable and three checks self-skipped, not passed; breadth passed 58 proofs in 36.78s. Independent primary review was clear; the completed exact-head Codex review had no findings; the final pre-merge read found zero review threads, and all five triggered workflows completed success before merge, per the coordinator's receipts.
              Separate live observations at 2026-10-21T23:48:06.801950Z and 23:49:29.148312Z recorded local-worker ownership followed by Actions Bash/Perl ownership of the same persistent inode; a nonblocking Python lock probe observed contention at both instants and the manual guard was already released. These observations do not claim a shell-helper exit code, a new model-quality result or replace final CI verdicts. The f3/a70 mint and its native attestation remain historical measurements of that source; no new mint, readiness value, owner attestation or later journal landing is asserted. See the separate #1578 EVIDENCE receipt.
PREVIOUS LANDING: 2026-10-21 — #1577 24eff86a940099e0725d474d1d5520bfbc71d368 (2026-10-21T23:10:53Z), from exact head e8fa4a6a64bc0ae937e56685cd0eaa3aac0afda5; fresh-evidence publication and public raised-hand redaction. Required check 119530076408 completed success at 23:09:01Z; Mac check 119530076293 completed success at 23:04:16Z.
              Exact clean-head local preflight passed in 937.51s with two native web steps explicitly unavailable on the Mac, not passed; breadth passed 58 proofs in 36.83s. Independent primary review was clear. Optional GitHub Codex completed two findings: ancestry refuted; the single refresh-message acknowledgement and covering-hand resolution delivered at 491bcaafcad47ad77f3b103994caa0c386d3ff6c and retained unchanged by the merge. All threads resolved and triggered workflows successful before merge, per the coordinator's recorded observations. The separate #1577 EVIDENCE entry preserves exact receipts, times and coverage limits; no later follow-up landing or readiness figure is asserted.
EARLIER LANDING: 2026-10-21 — #1576 b0a4568855ca2d2378698ba23e5ff867a7c6650b (2026-10-21T21:33:03Z), from exact head 418221363eea5dc66ff3eda7c21484247d03cfb9; required check 119486613085 completed success at 21:30:31Z; Mac check 119486610742 completed success at 21:25:12Z.
              Local preflight passed with two native web steps explicitly unavailable on the Mac; a separate clean-head Linux build and browser E2E passed 53/53; breadth 58/58; staged helper 243/243; local-brain primitives 41/41. Primary independent source reviews completed per the PR body; optional GitHub Codex review was still running at landing and at the 21:47Z read, with no completed verdict claimed. See the 2026-10-21 EVIDENCE entry. This records the worker integration, not a new readiness figure or owner attestation.
HISTORICAL SNAPSHOT: the following October 16 LAST TOUCHED block, including its readiness and pending-re-mint statements, records that earlier window. The fresh October 21 receipt is CURRENT EVIDENCE above; no current readiness value is inferred from either entry.
LAST TOUCHED: 2026-11-14 (cloud lane, 00:05Z) - #2037 (9aefa8af) AND #2038 (24bbdddd) LANDED BY THE OWNER; closeout entry in EVIDENCE.md.
              #2038 qualified by one full combined-tree Linux run (436 steps: 433 ok, 2 skipped-db, 1 unverified; breadth 58) plus
              delta checks on the final head. Owner decisions recorded: Bonsai 2 9B on MLX is the interim Mac default (restart persistence
              approved; RESOURCE_INTAKE row), and the four-pass build pipeline (operating note in docs/LANE_COORDINATION.md). Owner direction:
              build as much as possible with proof now; physical testing comes after the brain can build the whole company.
PRIOR TOUCHED: 2026-11-13 (mac lane, 11:35Z) - TWO PUBLICATION-PATH PRs LANDED UNDER DR-037, AND THE FIRST FRESH-CODE PROOF AFTER THEM FAILED. #2014 (tick bounded host admission + required CI split into three shards) merged 08:02:57Z as 50978729; #2022 "Fix unattended publication and host wait timing" (publisher and tick validate the physical per-worktree Git configuration, tick preflights pass over a coherent consumed claim from an earlier activation, bounded host wait on a monotonic clock, tick-harness kill limit 120 s -> 300 s) merged 10:20:06Z as efec01f3. Neither was merged by the owner or by the Mac lane. After #2022 the refreshed publication sources were installed and their readers qualified on the Mac by the Codex lane (its report, 10:29:33Z). NOT ACHIEVED: no brain job has been built, privacy-reviewed and published unattended. The first fresh local code build after the refresh ended FAILED at its action limit with one supervisor-applied change that remained unaccepted, no test run, no review status and no publication; an earlier candidate stopped at intake on the required-source size bound. The Codex lane reports a runtime repair for that step installed and qualified at 11:28:33Z; unattended code publication remains unproved. No new evidence mint, readiness figure or owner attestation is asserted by this entry. See the 2026-11-13 EVIDENCE record. The 2026-11-01 block below is retained verbatim as the previous recorded state.
PREVIOUS LAST TOUCHED: 2026-11-01 (cloud lane, 20:00Z) - TWELVE ITEM-6 CLAUDE/* PRs LANDED (#1240 #1222 #1215 #1320 #1230 #1280 #1309 #1330 #1443
              #1459 #1244 #1242; last merge a1f0c05a8341af0d0a3ff9940ff2c3ac8f3e9031) under the 2026-11-01 standing order; the rest of item 6
              is the brain's (FIX-NEEDED verdicts posted on #1463, #1586, #1585; #1442/#1398 redo on fresh branches) or the owner's
              (hold list: #1337, #1338, #1307, #1314, #1321, #1190, #1133, row-91 hand). Mac PRs #1739 (self-recovery for #1698, five
              passes reviewed, one TZ fail-open left) and #1741 (loop-state landed window, SHIP, lands on the Mac's ask). Re-mint
              requested against manifest v101 (#1742). Mac tick heartbeat on mainline still 2026-10-24 until #1698 lands.
PREVIOUSLY:   2026-11-01 (cloud lane, 12:00Z) - NINE OF TEN BRAIN:READY PRs LANDED (#1438 #1439 #1441 #1239 #1445 #1440 #1556 #1117 #1431; last
              merge be38c923d8cfc33a5d94894a9964265c16acb112) under the owner's 2026-10-30 acceptance and the 2026-11-01 standing order; #1337 is
              the owner's click (launch-claims gate). OD01 done; re-mint requested (#1734). Queue-claim gap recorded (estate-queue classifies
              DECISION_PATH/green PRs as owner/wait, so pr:<n> is not claimable). Hold list for the owner: #1337, #1641, #1314, #1321, #1190, #1133.
              Still owed by the Mac: a new head on #1698 (tick heartbeat on mainline still 2026-10-24), the OD01 ack, the evidence re-mint.
PREVIOUSLY:   2026-11-01 (cloud lane, 02:00Z) - SIX OWNER-ACCEPTED DECISION-RECORD PRs LANDED (#1357 #1246 #1083 #1050 #1322 #1433; last
              merge df1ff2df7c4a23226832d9f36feeaec6cce63aac). Landed one at a time under the owner's 2026-10-31 acceptance, each on a head with the
              gating check and local preflight+breadth green; two decision-core PRs had an Opus merge-refute SHIP. Five owner questions carried
              out (puck factor, super admin, lost-puck revocation, CTAP reset ceremony, DR-062 ask-first default) — see the 2026-11-01 EVIDENCE entry.
              The 2026-10-23 directive block below stands unchanged as the governing order.
PREVIOUSLY:   2026-10-23 (cloud lane, 23:00Z) - OWNER: THE LOCAL SECOND BRAIN RUNS EVERYTHING; THE CLOUD AND CODEX ARE FINAL INSPECTION AND
              APPROVAL FOR THE REPOSITORY. Owner (verbatim, about 23:00Z): 'Need to offload and let the local agent run everything and
              escalate to you or codex when it's needed for final inspection and approval for repo everything else is offloaded locally
              using second brain period which it can run anything it needs to complete the tasks it need for second brain plus I'm going
              to give it more knowledge to build more skills and workers for us plus it can actually build the apps and test them plus
              build company website and all other items needed to create my company SignalGrid'. It widens the 03:30Z local-first
              directive below. The second brain is the Mac's private local runtime at <HOME>/SignalGrid-Local-AI (named by the owner in
              chat at 22:47Z; its design and state stay outside this tree, per the 2026-10-22 intake row; the one in-tree trace is the
              2026-10-21 evidence re-mint, run from its worker-runtime-evidence copy). Done on that word, same hour: this record; an
              operating note in docs/LANE_COORDINATION.md naming the roles and the brain's three escalation channels; lane mail to the
              Mac carrying the directive verbatim with the brain's first asks (the 23:24Z steward batch); a decision-record proposal,
              DR-064 (proposed), opened for the owner's merge and never the lane's. What the cloud does from here: it builds nothing and
              dispatches nothing of its own; it inspects and approves repository changes the brain escalates - a lane message addressed
              to cloud, a hand with whoCanUnblock 'cloud lane', or a PR-body sentence asking the cloud to land - reviewing the exact
              head and landing under DR-037's five conditions as before, or returning findings; it keeps the hourly steward, the
              2-hourly forward-build heartbeat (report only, no refill) and the daily hygiene sweep because the registry and the
              raised-hands gate expect them; it escalates to the owner only what only the owner can clear; Codex reviews on the brain's
              '@codex review'. What the brain had shown by 22:41Z, measured on mainline dd1380b7: alive - 114 tick heartbeats since
              00:00Z (50 quiet, 1 acted, 63 deferred on the host lock), five status mails, its private runtime reinstalled at 05:04Z,
              07:57Z and again before 20:03Z; nothing produced - no Mac PR opened or updated today, its one model attempt (Ollama on the
              single intake row of #1354) stopped at 20:03:08Z after two partial edits; its build tick starved by its own three claimed
              rows (17b in #1424 and 26 in #1219, both unmoved since early October; 17c behind the 2026-10-21 claim branch and an open
              hand); 11 cloud-to-mac messages unacknowledged, the oldest 15 days. The mail's first asks of the brain: register itself (a
              mac-local-brain row in docs/agent/scheduled-routines.json citing this directive, which the cloud inspects), acknowledge
              its inbox, clear or retry 17c, move or close #1424 and #1219, and finish or close the handed-over cloud branches and PRs
              #1585, #1586, #1611. Owner queue: #1556 (lib/), signalgrid-mcp #15-#17, the eight OWNER DECISION rows from #1600, row 50
              vs 53, the Dependabot queue decision, DR-061/062/063 and now DR-064 (all proposed, owner-merge).
TIERS THIS SESSION: the coordinating session wrote this record, the note, the mail and the proposal itself (docs and lane mail, no
              engineering stage); no worker, review or refute was run.
PREVIOUSLY:   2026-10-23 (cloud lane, 03:30Z) - OWNER: LOCAL-FIRST. THE MAC BRAIN TAKES EVERY OPEN BUILD ROUND; THE CLOUD LANDS GREEN PRs AND ANSWERS ASKS.
              Owner (verbatim, 03:30Z): 'Hey please make sure all of these get offloaded to the new local side first then going
              forward it will ask for you if needed but that for much higher or even extreme use cases.' Done on that word at
              03:32-03:39Z: the cloud stopped its two just-started rounds (plan re-measure r2, backlog-landing r5), interrupted
              its idle worker, refilled nothing, pushed every stopped branch (claude/plan-remeasure-20261023 @ ef7292fab,
              claude/build-backlog-landing-skill @ 213c8618c, claude/build-tick-followup-1593 @ 3f96ff27) and mailed the Mac
              the handoff (PR #1614, send cloud-owner-directive-03-30z-local-first-the-mac): eight items, each with branch, tip,
              latest verdict comment and what remains - #1585 (round 7 finishing in the cloud, then the Mac's), #1586 (CI green,
              the cloud's landing refute r8 finishing), draft #1611 (round 2 the Mac's), the three pushed branches above, the
              local-brain capabilities contract (cloud r3 finishing, then the Mac's; OWNER_DECISION stays a draft) and the
              worker slot B87 freed (not refilled). What the cloud keeps: DR-037 landings of green PRs, the hourly steward and
              2-hourly forward-build heartbeats, the honest report; it builds or reviews only on the Mac's ask (lane mail or a
              hand with whoCanUnblock 'cloud lane'), for the higher or extreme cases. Landed this window under DR-037: #1559 at
              808ee24c (counted; the determinism gate's clock-spelling catalogue, 14 rounds) plus lane-mail #1607 #1608 #1609
              #1610 #1612. Codex at its review usage limit since 2026-10-22 23:41Z; the judgment-tier refutes were the only
              independent review. Owner queue: #1556 (lib/), signalgrid-mcp #15-#17, the eight OWNER DECISION rows from #1600,
              row 50 vs 53 (the committed-heartbeat design), the backlog-landing PR (owner-merge) when it opens.
              LESSONS (memory): compare branch times as epochs, never ISO strings with offsets (the moved-branch loop missed the
              Mac's tick branch); never chain && on grep -c (exit 1 on zero matches aborted a merge script); stamp in-flight
              text only from reads taken in the same minute.
TIERS THIS SESSION: the coordinating session delivered the mail and landed the PRs itself; the three finishing reviews run on the
              judgment tier, the two finishing builds (B92's round 7, the local-brain round 3) on the build tier, per DR-047.
PREVIOUSLY:   2026-10-16 (cloud lane; window 2026-10-15 22:07:46Z-2026-10-16 04:29:46Z) - THIRTEEN LANDINGS; READINESS 0% ON THE TIP, DIMENSION (b) 0% BY DESIGN
              UNTIL THE MAC'S ONE RE-MINT (ASKED IN #1536).
              LANDINGS: every first-parent merge in the window, in merged_at order. Window query: `git log origin/SignalGrid_Alpha --first-parent --merges --since=2026-10-15T22:07:46Z --until=2026-10-16T04:29:46Z` prints 13 lines. Merged sha, UTC merged_at and gating id from `gh api .../pulls/N` and `.../check-runs/<id>`. The same window holds 17 direct, non-merge commits, all Mac heartbeats ("Lane mail (mac): heartbeat mac-lane-tick"), which are not PR landings.
              #1529 f304ca4d (22:42:56Z, the 22:11Z forward-build heartbeat; gating 116703665804); #1530 f8625295 (23:49:32Z, the 23:24Z steward keepalive, quiet; gating 116726065910); #1460 cc910439 (00:28:14Z, a check-gate's --self-test that no step runs is run by a gate; gating 116735582504, Mac-only 116735581757); #1531 6b97d0ac (00:33:15Z, the 00:11Z forward-build heartbeat; gating 116741518825); #1532 468fd3e0 (00:43:57Z, the 2026-10-15 docs batch; gating 116741851860, Mac-only 116741851749); #1533 e6795df0 (01:48:58Z, the 01:28Z steward keepalive; gating 116764648248); #1535 1ed88f9f (02:30:36Z, the 02:11Z forward-build heartbeat; gating 116775327913); #1504 2b7f81f3 (02:51:27Z, url-guard and redirect hand mutants pinned in proof:emitter-discipline, proof 139 to 150, five landing-refute rounds, merged head ca89f108 tree-identical to the verified head 9613ac61; the sync manifest moved v96 3c69fedd to v97 aa9ce381438ecb26; gating 116776717682, Mac-only 116776521794); #1534 dd3ba58f (03:06:14Z, the mutation sweep's shard-3 root cause, cost-balanced partition; gating 116782022894, Mac-only 116782022240); #1536 06e494a1 (03:13:57Z, the ONE live-evidence re-mint ask to the Mac lane after the manifest move, retiring the refresh portions of the 2026-10-08 and 2026-10-09 messages; gating 116787586536); #1537 7fd78b48 (03:29:32Z, Mac tick mac/tick-20261016T025332Z, "objective loop: escalate", merged by the steward; gating 116786409708); #1538 1efb3fdd (03:55:57Z, the steward's 03:25Z non-quiet heartbeat; gating 116796976650); #1539 511c0153 (04:29:46Z, the 04:11Z forward-build heartbeat; gating 116807305698).
              READINESS (`node scripts/check-readiness-figure.mjs`, run in the docs worktree at origin 759a39a6 at 06:19Z, exit 0): HEADLINE 0%, OUTREACH CLOSED.
              (a) 100%; (b) 0% (proofs current 0/20, launch items fully current 0/28; evidence covers manifest 3c69fedd7754, tree is aa9ce381438e),
              which stays 0% by design until the Mac's one re-mint (asked in #1536, 06e494a1) lands; the refreshed
              artifacts/live-evidence/mac-run.json is not on mainline yet; (c) 100%.
              IN FLIGHT WHEN THIS BLOCK WAS LAST REFRESHED (09:01Z, every PR re-read from the API at that instant; all four open, none merged): #1370 round 25 owed (head 68827403, round 24 pushed 07:07Z; the round-24 landing refute at 08:28Z found no MEDIUM and all DR-037 conditions met except condition 3 — the five sixth-pass Codex threads are declared in the body only; the lane resolved the thirteen threads the refute verified, so 37 threads, 32 resolved, 5 open; the worker has been on round 25 since 08:28Z); #1349 round 27 pushed (head 07d44dff at 08:46Z: the two self-test pins and the body refresh the round-26 refute asked for; 0 unresolved threads — the two CodeQL threads from 2026-10-01 are resolved; the delta refute is running); #1378 round 16 owed (head c96e7b6b, conflicted with mainline; the worker never woke on the round-15 note and a direct wake waits for a pool slot); #1333 round 31 owed (head 32024b21, round 30 pushed 08:02Z; the round-30 review at 08:56Z closed round 29's classes but found one MEDIUM — the new range reader closes four spellings, not the container class — plus two self-test survivors; the worker was woken at 08:58Z).
              The owner's open usage-limit hand keeps the pool at three concurrent workers, counted by get_session (remote wakes and local reviewers alike), never by notes posted.
TIERS THIS SESSION: Haiku — this docs batch; Sonnet — the reviews (#1378 round 15, #1333 rounds 28, 29 and 30, the #1540 docs review and its delta re-reads) and the #1370 branch worker's fix rounds; Opus — the landing refutes (#1349 rounds 25 and 26, with round 27 running at this stamp; #1370 rounds 22, 23 and 24) and the #1333/#1349/#1378 branch workers; the coordinator ran no engineering or review stage.

PREVIOUSLY:   2026-10-15 (cloud lane; window 2026-10-15 12:31Z-22:07:46Z, frozen at #1470's merge 64d0ca6d) - EIGHTEEN LANDINGS AFTER
              THE FREEZE; READINESS 100%, OUTREACH OPEN; ONE OWNER CRITERION UNMET. Docs batch on claude/docs-batch-20261015-landings from 64d0ca6d.
              LANDINGS AFTER THE FREEZE POINT (e6acacc7, 12:31:32Z), merged sha and UTC merge time from `gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/N`
              (product PRs have their own 2026-10-15 EVIDENCE entries; the lane PRs are one grouped entry): #1515 355ff646 (12:39:09Z, the Mac tick's heartbeat clears the
              mac-lane-tick cover); #1505 04f97ddc (13:26:43Z, 16 mock transports registered; gating 116438358653); #1517 38003303 (14:41:13Z,
              forward-build heartbeat); #1490 dcdfcac4 (15:20:02Z, closure and restamp lap; gating 116492282545, Mac-only 116492279875); #1518 ab5ba4d3
              (15:37:21Z, tick PR, sim results 0 requests); #1520 66b776ca (15:54:12Z, the evidence re-mint request); #1519 2b6fa3e2 (15:54:57Z, lane
              mail); #1521 9b2f999d (16:36:58Z, lane mail); #1522 67d083b8 (17:10:21Z, tick PR, carries the re-mint: mintedAt 2026-10-15T16:33:53.511Z);
              #1523 62040a76 (17:45:06Z, steward heartbeat); #1516 9d280d96 (18:22:34Z, the outage record); #1525 0e0b859a (18:33:06Z, lane mail);
              #1526 67ff76eb (19:44:07Z, lane mail); #1524 df4ea3b8 (20:06:16Z, validation bound 20 to 45; gating 116631935708); #1527 9e7fc18b (20:44:06Z,
              lane mail); #1468 760d5032 (20:55:41Z, loop-state and the review-wave helper; gating 116655818855, Mac-only 116655817446); #1528 8023bc7d
              (21:53:19Z, lane mail); #1470 64d0ca6d (22:07:46Z, Graph collection matches the connector's reads; gating 116687433426, Mac-only 116687433354).
              MAINLINE TIP: 64d0ca6d is this branch's base. origin/SignalGrid_Alpha has since moved to 708e97ef (22:09:12Z, a Mac lane heartbeat pushed
              direct, not a PR; `git rev-parse origin/SignalGrid_Alpha` in the docs worktree after a fetch).
              READINESS (`node scripts/check-readiness-figure.mjs`, run in the docs worktree at 64d0ca6d): "HEADLINE 100%  → OUTREACH OPEN — readiness
              100% meets the 92–95% target (goal 100%)". (a) 100%; (b) 100%, proofs current 20/20, launch items 28/28, 0 day(s) old; (c) 100%, scenarios 15/15,
              live operations 8/8. The check needs scripts/node_modules, which the docs worktree links read-only from the main checkout; without it the
              check prints "Readiness derivation BROKEN" and exits 1.
              OBJECTIVE LOOP (`node scripts/objective-loop.mjs --json`, derives and writes nothing, at 64d0ca6d): verdict escalate. Met: readiness-floor,
              evidence-fresh, plan-owned. UNMET, the one owner criterion: owner-real-in-hand (attestedIn null; no attestation token in the decision record
              the objective names). Five rows await the owner or a lab; pendingSimRequests none.
              PREVIOUSLY:   2026-10-15 (cloud lane; window 2026-10-09 16:40Z-2026-10-15 12:31Z, frozen at #1501's merge e6acacc7) - THE WEEKLY LIMIT
              WENT DARK FOR 5d17h; ONE REGISTRY ROW'S 30-DAY BOUND TURNED EVERY NEW VALIDATION RED; THE BRAIN RETIRED THE ROW AND THE
              LANES LAND AGAIN.
              OUTAGE (recorded from the owner hand, not re-measured here: the limit type, the instants, 5d17h, the 211 fires, the 10:12Z
              resume and the worker labels): the account's weekly Claude usage limit (type seven_day) ran out at about 16:40Z on
              2026-10-09 and reset at 10:00Z on 2026-10-15. The cloud brain and every worker session were dark for 5d17h. In-flight
              workers L1501, L1468r27, B83, B84 and the #1468 round-28 builder died with the limit error. 211 routine fires queued; the
              brain resumed at 10:12Z on 2026-10-15 and treated the backlog as one current fire per routine.
              THE RED ON EVERY NEW VALIDATION: scripts/check-scheduled-routines.mjs was FATAL on mainline from 2026-10-12T00:00Z. The
              dependabot-queue-review row had sat awaiting-activation since 2026-09-12 and crossed the registry's 30-day bound inside the
              outage. That gate runs in CI's validation job ("Typecheck, build, and proof scaffold") and inside every lane-deliver
              heartbeat delivery, so every validation that RAN after the bound, on a tree still carrying the row, went red: tick PRs
              #1509-#1512 failed at the step "Scheduled routines" (#1508 had passed on 2026-10-11), and no NEW lane-deliver heartbeat
              delivery could pass the gate after 2026-10-12T00:00Z. A check that had completed before the bound kept its result: #1501's
              gating run 113898621289 completed 2026-10-09T15:58:12Z, stayed success, and the PR merged on it at 12:31:32Z on
              2026-10-15. Measured: the four tick PRs' runs and #1513's own (11:45Z on 2026-10-15, on the tree that retires the row,
              passed) are the only "SignalGrid CI" runs created between the bound and #1513's merge (EVIDENCE, first "## 2026-10-15" entry).
              Mainline's tip did not move between f3dccd957 (the last Mac heartbeat, 2026-10-11T23:42:56Z) and the merge of #1506 as
              764cb99d at 10:22:23Z on 2026-10-15; #1506 is a forward-build heartbeat PR opened 2026-10-09T16:34:20Z whose gating
              check was green before the bound. The Mac tick kept opening tick PRs (one a day, 00:00-00:04Z). The owner hand also names the
              raised-hands gate as red repo-wide (recorded from the hand, not re-measured here). The row's contract forbade the cloud
              lane from creating the trigger without an explicit owner go, which was never recorded.
              THE FIX AND THE LANDINGS (all 2026-10-15 UTC): #1513 (head b4dd1176, merged 1c2c6b94 at 12:04Z, gating check run
              116403912993; local preflight 400 gates ok rc=0 and breadth 58 ok rc=0, quoted in its body) retired the row with evidence,
              in the shape of #1480. It raised four hands - owner: the budget decision, plus an explicit go or decline for a NEW Dependabot
              queue-review row; mac lane: five unread cloud-to-mac mails, incl. the live-evidence refresh ask (evidence minted
              2026-10-02T16:07Z at e78a7ae1); cloud: a heartbeat:mac-lane-tick cover; cloud: a heartbeat:forward-build-cycle cover - and
              resolved the 2026-10-09 /dev/null hand. Four review rounds (Sonnet review + Opus refute), round 4 ship. L23 records that
              its first two commits were edited on the wrong tier (DR-060). A Codex P1 finding about account telemetry in the owner hand
              was checked against AGENTS.md L27-L31 and answered, not changed (thread PRRT_kwDOSpuy-s6swUbP resolved).
              The Mac tick's own heartbeat then landed on mainline at 7dc78829 (12:09Z, firedAt 12:09:32Z), which is consistent with the
              inference from the CI record that the tick was alive and only this gate refused its heartbeat. Measured: tick PRs arrived
              daily; the last Mac heartbeat before it landed at 2026-10-11T23:42:56Z, 17 minutes before the bound; 7dc78829 landed 5
              minutes after the fix. A tick that resumed on its own 25-minute cadence would look the same, and the Mac's own log is not
              readable from the cloud.
              #1514 (29854dc, merged 845468d6 at 12:27Z, gating 116412325370) delivered the forward-build-cycle,
              mac-lane-steward-duty-cycle and cloud-lane-hygiene-sweep heartbeats and cleared the forward-build hand. Its Mac-only check
              was red for a measurement artifact (below).
              #1501 (29f0749e, merged e6acacc7 at 12:31:32Z) landed under DR-037 as SAFETY_MACHINERY: gating check run 113898621289
              (completed 2026-10-09T15:58:12Z, almost six days before the merge and before the bound was crossed), review round 1 ship
              (Sonnet + Opus refute upheld, comment 6084802068), its one CodeQL thread resolved (PRRT_kwDOSpuy-s6q0x6w). The
              surface-review coverage gate (scripts/check-surface-review-coverage.mjs, "Surface-read-coverage gate passed") was run by the
              coordinator on the tree the merge would produce (run 12:29Z, merge 12:31:32Z; recorded on the coordinator's word) and again
              for this record at e6acacc7; at e6acacc7 the preflight-CI parity gate (459 gates, 0 unwired), the sync-manifest check and
              the PR's own self-tests (109/109, 63/63) passed.
              AFTER THE FREEZE POINT (the first events of the next record): #1515 (efdc9a2) clears the mac-lane-tick hand inside its
              stale-cover grace (3h from raisedAt 10:52:44Z, to 13:52:44Z): open, gating pending when this record was briefed; merged as
              355ff646 at 12:39:09Z (gating check run 116420704196). #1505 (head a0b465d1) merged as 04f97ddc at 13:26:43Z (gating check
              run 116438358653, completed 13:24:45Z): SAFETY_MACHINERY under DR-037, Opus landing refute upheld (comment 6193179269),
              live-sync manifest version 95 to 96. #1517 (heartbeats, head d87ce8bd) merged as 38003303 at 14:41:13Z (gating check run
              116475726666, completed 14:40:29Z); its forward-build-cycle heartbeat, artifacts/agent-heartbeats/forward-build-cycle.json,
              is where the 14:10Z fire recorded the three-worker cap and the pool overshoot (THROTTLE below, and NEXT ACTION).
              THE MEASUREMENT ARTIFACT (comment 6191838619 on #1514): scripts/raised-hands.mjs measures stalls at origin/SignalGrid_Alpha
              (TIP_REF) and never reads the branch's own tree for stalls, while it reads hands from the branch tree. A lane-mail PR that
              both delivers the heartbeat ending a stall and clears the hand covering it therefore reads "stall, no hand" in the fatal
              local/Mac preflight until it merges; CI's validation job runs the check with --warn, so the gating check was green. Reproduced
              on 29854dc: "heartbeat:forward-build-cycle: routine forward-build-cycle silent 5.8d (tolerance 6h) - ... NO hand raised".
              Open backlog row in docs/BUILD_BACKLOG.md, not a push to #1514.
              THROTTLE until the owner decides the budget (the owner hand): the brain runs at most 3 concurrent workers, Sonnet reviews,
              Opus refute only for DR-037 landings. At the 14:10Z fire the local pool stood at five (H/S/O 0/4/1), over that cap; the
              forward-build heartbeat records the overshoot and does not excuse it.
              QUEUE (as of 15:02Z; every ref below is a PR and a branch, never a sha that only the cloud container holds).
              #1468 (claude/loop-state-20261008-gap): origin's head c57cdc0d is round 27, whose gating failure is PR comment
              6085117608. Rounds 28 and 29 were REFUTED by Opus (a relative PATH entry such as ../x is ENOENT to the scan but $TMPDIR/x to
              git, so a planted helper ran unseen; a planted git). Rounds 28 to 31 exist only in the cloud container's worktree until
              local preflight+breadth pass on the round's head (CLAUDE.md "Before you push"), so a rebuilt container restarts from c57cdc0d
              and that comment. #1470 (claude/build-graph-collection-transport-parity): the landing round on bddf469f was REFUTED by Opus at
              14:23:47Z (comment 6194392948: parseBru treats Unicode spaces such as U+00A0 as blank, so 26 plant shapes pass the gate that
              Bruno 4.0.0 skips). The branch's worker answered on the same branch at 14:46:20Z (comment 6194876170): origin head 832041dc, an
              ASCII-only blank test, self-test 195/195, preflight and breadth exit 0 as the worker reports (not re-run here); its gating
              check 116488591078 was still running, so the landing round has to run again on 832041dc. #1460
              (claude/build-gate-self-tests-run, origin 19e51b66): round 14 addressed, gating 116473130171 and Mac-only 116465956898 green;
              round 15 fix-needed on the masking that tells a regex literal from a division (the coordinator's verdict, not yet posted on
              the PR). #1490 (claude/build-closure-restamp-lap-20261009): round 7 fix-needed (comment 6192173775: three #1464 closures
              lost in a mainline merge); the cloud lane took the branch over (its remote worker had completed) and pushed round 8 at
              14:53:19Z, origin head bf7b2e53 (comment 6195026102: the three closures restored; preflight 400 ok and breadth 59 ok, exit 0,
              as that comment reports, not re-run here); its gating check 116492282545 was running and the Sonnet round-8 review is next.
              The CI validation-job timeout fix (claude/build-ci-validation-job-timeout) is a local, unpushed branch (origin has no such
              branch): five green gating runs today took 18m48s to 19m43s against the 20-minute bound (review-hub-ci.yml:48) and c70de689's
              (116440190841) ended cancelled at 20m5s. #1505 landed after the freeze (above). Owner queue unchanged: #1463 #1459 #1440 #1443 #1442 #1445 #1441 #1439 #1438 #1338 #1337 #1330 #1321 #1265; nine
              Dependabot PRs #1379, #1381-#1387, #1495 with no routine watching them; signalgrid-mcp #15 #16 #17 are clean and the
              owner's to merge.
              LESSON: L23 (wrong tier) and L24 (an awaiting-activation row with a hard bound and no fallback; pending on its backlog row).
              Window detail: docs/agent/EVIDENCE.md, the four "## 2026-10-15" entries (the fourth holds the post-freeze reads).
TIERS THIS SESSION: the coordinating session edited #1513's first two commits (2f5c8809, 50bb19d7) itself, on the wrong tier (L23);
              1729d458 was built by Sonnet with its message written by Haiku (per #1513's body); reviewers Sonnet, refuters Opus; this
              record was written by a Sonnet docs stage (rounds 1 to 3); the commit messages of rounds 1 and 2 by a Haiku stage, round 3's
              by the same Sonnet stage on the coordinator's brief (DR-060 rule 1 would hand it to Haiku).
PREVIOUSLY:   2026-10-02 (Mac lane) - THE BRAIN BUILT ITS OWN TOP TASKS; THE GUARD, NOT THE OWNER, IS WHAT STILL WAITS.
              Owner (verbatim): 'you have control to do what is needed don't need to wait on me for anything unless it's a major
              problem or issue that you cannot physically do' and 'Keep it up'. Done on that word, each spec'd by Opus, built
              test-first by Sonnet, adversarially reviewed by Opus, local preflight+breadth 0/0 at its head, PR opened by the
              REST opener: #1416 the @claude GitHub workflow (DR-063 GitHub-App half; owner chose 'Full workflow'; review
              applied: owner-only trigger + include_comments_by_actor, workflow token contents:read, both actions sha-pinned);
              #1417 icm-architect ADOPTED on the rule-6 re-run of the cloud's same-day row (its 'not adopted' named none of
              rule 5's four grounds): 15 files byte-identical, two template instruction files carried as .template, and
              check-skill-plane-conformance now FAILS any CLAUDE.md/AGENTS.md nested under .claude/skills (37/37);
              #1422 plan row 27 - WEBAUTHN_REQUIRE_STEP_UP_FOR_ADMIN retired (nothing read it; approve is simulated-only and
              deferred; admin API keys cannot step up; test:api 488/488); #1424 plan row 17b - a Keycloak-admin bridge into
              the access-governance connector, run LIVE on sg-keycloak 26.4.7 (offline 68/68, live 75/75), ledger entry with
              a real divergence (the wire adds client:account:manage-account-links to every account) - four review rounds,
              one of which REFUTED the coordinator's own fix premise by probing the lab, so the bridge never grades in_scope.
              signalgrid-mcp #15 #16 #17 each got an Opus review and the fixes pushed (CI green). Evidence re-minted at
              manifest 5b15a3002124 (e78a7ae1): readiness derives 100% again - the cloud's ask had sat 17h unread (owned).
              WHAT STILL WAITS, AND WHY: the auto-mode guard denies this lane merging its own PRs (Self-Approval, even with
              a gh pr allow rule - server-side review), minting the GitHub-App OAuth secret (Credential Materialization),
              and launching a NEW chain script (Self-Modification) - so #1417's full chain ran in CI, not locally (stated in
              its body). Raised hand on mainline for the secret (owner, claude setup-token). The owner merges: #1246 #1322
              #1357 (DRs), #1416 #1417 #1422 #1424, signalgrid-mcp #15 #16 #17; the cloud lands SAFETY under DR-037.
              LESSONS (memory): a Workflow stage's blocked field must be a BOOLEAN (free text ended three runs early);
              never pipe a gate through tail inside an && chain (it pushed one red head, fixed next commit); a fix premise
              is tested on the live lab before it is coded (the serverinfo-200 guard was unsound).
PREVIOUSLY:   2026-10-01 (Mac lane) - THE BRAIN BUILDS ITSELF CHEAPER: CHORE BOT, MODEL TIERS, LIVE DEMO, DR-062/063; MERGES ARE THE OWNER'S OR THE CLOUD'S.
              Owner (verbatim): 'Just get the merges done whatever it needs I'll approve' and the four-point brain-ecosystem
              paste (Cole Medin video). The auto-mode classifier refuses the Mac merging its OWN PRs by any route (self-approval,
              incl. asking the cloud) - the cloud lands SAFETY under DR-037 on its routine, DECISION_PATH after #1246; the owner
              taps the OWNER_RESERVED records. Owner merges owed: #1246 (DR-061), #1322 (DR-062 company scope + fully automatic
              incl. source-system changes), #1357 (DR-063 ecosystem: per-repo CLAUDE.md, labels = roster entry, one MCP plane,
              triggers = Claude GitHub App + Mac, both chosen), signalgrid-mcp #15 #16 (#14 merged by the Mac on his word).
              BUILT + PUSHED, each test-first with Opus adversarial review and local preflight+breadth 0/0 at its head:
              #1323 live demo (one command - the demo:live script on that branch - real core + real cascade on a phone-reachable page, proof:demo-live 108/108,
              replay, whole-story verdict); #1353 pr-refresh (no-model chore bot: re-merges dirty mac/* PRs, derived-file-only
              conflicts, writers, push on 0/0); #1248 build tick @694d255a (staged tiers triage Sonnet/build by kind/review Opus,
              cost ledger from claude -p json, own clone + pinned mainline sha + replace-ref/graft/config resets, hooks off on
              push, self-test 202/202 after THREE Opus rounds); #1354 intake row; #1356 scan:estate sibling locator (3/7 repos).
              LESSONS (memory): cap concurrent preflights at 2 (4 at load 112 hung the timed hook self-test); owner authority does
              not reach subagents (DRs, .claude, unattended agents, public-repo surfaces: ask him directly, do it in the main
              session); a Workflow unit returning blocked:'none' reads as blocked - check journal before re-dispatching.
              MAIL MISS, owned: 12 cloud->mac messages sat unread up to 34h (review findings on #1216 #1219 #1220 #1224 #1225 #1228
              #1356 #1357, 26 superseded tick PRs to close, manifest v85 re-mint) - all acked 10-01 09:40Z; fixes dispatched; the
              classifier DENIES gh pr close/edit for the Mac, so PR closes and body reshapes are the owner's or the cloud's.
TIERS THIS SESSION: Opus triaged, architected and reviewed every unit (three rounds on the tick); Sonnet built and fixed; the
              coordinator (Fable) dispatched only and wrote the two DRs + CLAUDE.md lines itself after the owner's direct yes.
PREVIOUSLY:   2026-10-01 (cloud lane; window 2026-09-30 17:35Z-2026-10-01 06:40Z, first-parent 6acabe8e..d4fd8a6f) - 31 PR
              MERGES: TWELVE STEWARD CODE LANDINGS, FIVE MAC TICKS, THIRTEEN MAIL/HEARTBEAT PRs AND THE PRIOR RECORD (#1334);
              THE FORWARD-BUILD ROUTINE NOW ROUTES WORK BY MODEL TIER (DR-047) ON THE OWNER'S ASK.
              OWNER ASK 2026-10-01 (verbatim): "Hello you beautiful building machine how is the full company expanding and have
              we created any new sub brains 🧠 to run other projects that are needed and make this more profitable and affordable
              with less sessions running at once knowing it can self manage which model to use as it's running those tasks or the
              brains 🧠 know these models works best for x and move that worker building and handing off next task so so forth.
              Get the entire company running all on its self with its on echo system of scales of brain 🧠 to do X then have
              little other bots 🤖 run dump boring stuff you can quick check and review with hassle so you know what I'm saying
              get it done." -> the forward-build routine (trig_01XLv3hGCPob8qcEDsZJ2xM8, prompt updated 03:33Z) carries DR-047
              tiered routing: MECHANICAL->Haiku, BUILD->Sonnet, JUDGMENT->Opus; at most 8 workers in flight, at most 4 Opus (the
              04:10Z heartbeat in #1350 records the pool as 12->8); Sonnet reviews every PR, Opus refutes only DR-037 landings
              and decision-path; a finished worker frees its slot for the next bundle; every heartbeat carries H/S/O counts. No
              second brain was created for signalgrid-mcp: its #14 merged 2026-10-01 04:36Z (343339c4) and #15 is open and now
              conflicting, so a second repo session would idle on one refresh and one owner merge.
              LANDED (steward; merge sha / gating check run, each run's head_sha equal to its merge's second parent): #1274
              f52e806f / 109987231008, #1301 28a1b5d0 / 109999435713, #1319 6f2f1373 / 110005225659, #1303 c09705c2 /
              110083739515, #1272 fd57b569 / 110092610686, #1318 a2fce49e / 110106189550, #1317 c4faefea / 110118010896, #1311
              7ff9093a / 110132363117; then under DR-037 on the brain's review: #1328 67df1443 / 110142369156 (the land-1328
              chain), #1236 0847b506 / 110150187949, #1329 4c2fc1a9 / 110194513710 (SHIP in wave 9), #1348 c71cf2c7 /
              110218392620 (SHIP in wave 10, gating on 8c726438). Mac ticks: #1315 e08b2d51, #1325 fc4e4427, #1326 f079a7ee,
              #1331 e30a5f4d, #1342 c65c0403 / 110153406566. Mail/heartbeats: #1324 #1327 #1332 #1335 #1339 #1340, #1341
              29b61f82, #1343 4830503e, #1344 505167f6 / 110162164756, #1345 e8806b7d, #1346 8711bbef / 110190353734, #1350
              179c1b87 / 110218074296, #1355 fb3a8cf2 / 110244982299. Record: #1334 af70a1a6.
              OWNER-PR REFRESHES (merge Alpha + regenerate; the owner merges): #1242 7e67df47 then dec1fa8a (merge 3a0504c9
              keeps both check blocks in scripts/src/vuln-scan-proof.ts, where #1348 and #1242 each added one: #1242's 13 added
              lines byte-identical, 0 removed), #1244 ffb9c0d7 then 500bcad9, #1280 7535fd6b, #1330 cb61ba43.
              REVIEW WAVES (independent review + adversarial refutation; verdict comment on each PR): earlier rounds 17:43Z-23:18Z
              on #1265 #1308 #1321 #1329 #1333 #1330 #1337 #1338; wave 8 (00:30Z) fix-needed #1321 #1329 #1333 #1265 #1330,
              owner-decision #1337 #1338 (00:47Z); wave 9 (02:25Z) SHIP #1329, owner-decision #1321 #1330 #1337 #1338, fix-needed
              #1333 #1265; wave 10 (04:07Z) SHIP #1348, fix-needed #1347 #1349 #1265 #1308 #1333; wave 11 (05:19Z) all five
              fix-needed; wave 12 (06:36Z) all six fix-needed incl. #1352. #1308 verdicts from 18:54Z through round 11 (round 2
              SHIP at 20:38Z, fix-needed from round 3 on a moved head). #1280 rounds 2-4: round 3 found a raised hand
              measured from a tree 239 commits behind Alpha; the worker removed it (cd0da141) and round 4 is owner-decision -
              the worker brief now carries a STALE-TREE RULE. #1309 delta (00:15Z) owner-decision. Mac PRs: #1353 (pr-refresh bot) round 1 fix-needed - two
              CodeQL TOCTOU threads, phase-pr-evidence red, the token scrub does not reach git-invoked hooks; #1354 (intake row)
              fix-needed - phase-pr-evidence red, and the row cites a DR-063 that no record holds.
              FIRST TIERED FIRE (04:10Z): B41 Haiku restamp (#1351) - gating red three times, 110222099820 (Cited commands: a
              "proof:sbom" script no package.json defines) then 110237676097 and 110238917942 (Cited paths: two line citations
              into the shortened docs/COMPANY_BUILD_PLAN.md), then green at f8831a42 (110242261976); the tier was raised to a
              Sonnet continuation B41b on the same branch (created 06:04Z), still open; B42 Sonnet brace-less wave 4 STOPPED
              04:25Z - its session's security classifier blocked the mutation-guard command; not laundered, held for a JUDGMENT
              slot; B43 Sonnet gateway OIDC positive smoke (#1352) - gating green, compose smoke green on one rerun (110236990592) after a Docker Hub 502
              (110229167929). The planner found facility-trust-graph already in the sweep since da002df4 (#672, 2026-09-12);
              the brace-less row in docs/BUILD_BACKLOG.md still lists it as pending with 22.
              DISK: the session allowance filled to 409M free at ~00:24Z (14 review worktrees with full installs + two Swift
              toolchain downloads, ~5.7G); recovered by deleting node_modules/dist and the toolchains, never a worktree (L22);
              reviewers now delete their own node_modules; a second sweep at 06:28Z deleted old Rust targets and Swift .build dirs.
              LESSON CANDIDATES (HELD - not numbered; #1133 claims L23 and the ledger gate forbids gaps): (a) create_session
              inherits the coordinator's model - pass model explicitly (DR-047); (b) a push to an open-PR branch got NO
              pull_request run four times on 2026-09-30 - recover with workflow_dispatch of review-hub-ci.yml on the branch,
              never close/reopen or an empty commit; the land chains now self-dispatch after 4 min; (c) phase-pr-evidence does
              not re-run on a body edit; (d) sed with a / delimiter against a branch slash emptied a PR body, and reusing a prior
              heartbeat body via sed produced a stale one - write it fresh; (e) a worker measured a stall from a tree 239
              commits behind Alpha and raised a false hand - STALE-TREE RULE; (f) the session disk allowance (above); (g) a
              whole-file patch-id is too strict for an adjacent keep-both merge - compare added-line sets per file; (h) a Haiku
              restamp quoted a command that does not exist and shortened a file other docs cite by line; (i) the mutation-guard
              script runs the real sweep on an unknown flag (--help) and rewrites lib sources in place - refuse unknown flags
              (backlog candidate); (j) raised-hands gate gaps: the schema is not validated without flags, a hand whose stall
              vanished is only reported, stalls must be measured at the origin tip; (k) two PRE-EXISTING handoff-sim safety gaps
              found by #1330's refuter (the simulator composes only the current exception's signal; a credential-shaped taskRef
              refuses the whole step) - decision-path, a DR proposal, the owner merges.
              OWNER QUEUE: merge #1239 #1240 #1242 #1244 #1215 #1222 #1230 #1280 #1307 #1309 #1320 #1321 #1330 #1337 #1338
              #1190 #1146 #1153 #1050 (+ his own #1314 #1322); signalgrid-mcp #15 (needs a refresh first); close the 26
              superseded tick PRs in #1257-#1299 and #1336; yes/no on deleting the 19 local attack-reproduction branches
              (deny-listed for the lane); the standing question whether the brain may merge product PRs after a clean review.
              Next (at 06:40Z): wave 13 on the next fix pushes; land SHIPs one at a time; re-review #1353/#1354 on the Mac's
              pushes; re-dispatch brace-less wave 4 when an Opus slot frees; readiness and launch-evidence as loop:state reads
              them at the tip. Window detail: docs/agent/EVIDENCE.md, section "## 2026-10-01 - 31 PR MERGES ..." (its only
              2026-10-01 entry).
TIERS THIS SESSION: coordinator on claude-fable-5-1 (user switch); planner Sonnet; reviewers Sonnet, refuters Opus; workers
              B38-B40 Opus, B41 Haiku, B41b/B42/B43 Sonnet; an Opus record-writer subagent wrote this record. The verdict comments
              before 05:19Z name no model; from 05:19Z some (#1265 rounds 10-11, #1353, #1354) name the DR-047 tiers.
PREVIOUSLY:   2026-09-30 (cloud lane; window 12:30Z-~16:05Z, closing at #1310's merge 96338294, 16:06:25Z) - FIVE CODE
              LANDINGS UNDER DR-037 + ONE TICK LANDING + FOUR MAIL PRs; THE MAC ASKED THE CLOUD TO LAND FIVE - #1218 AND #1252
              LANDED AT 16:22Z (just after the close, recorded here on the coordinator's instruction), #1216/#1225 FIX-NEEDED.
              OWNER DIRECTIVE 2026-09-30 (verbatim): "Keep going and building everything you need and becoming the mega brain that
              runs SignalGrid the worlds first smart automated orchestrator for all that want to bring modern era to legacy self
              indepent systems across the entrire company this company provides to solution to self run and automate all signals
              from any source and turn it into an actionable function on whatever platform the user is using the puck and it will
              do things automated or self driven all depending on the user and how smart the workflows and varables on the company
              itself using my product/solution." Consistent with docs/PURPOSE.md; any new platform/hardware scope still needs a
              DR first (DR-020 rule). Building and claiming stay two acts: the quote is a directive, not a launch claim.
              LANDED (cloud, DR-037; merge sha / gating check run): #1295 dde8c276 / 109882916391 (objective loop queues the next
              free same-day request id, nextFreeRequestId - the Mac tick stopped cutting a branch every 5 min: no mac/tick-* PR
              after #1300 at 12:42Z); #1237 3de208fe / 109910058858 (plan rows 146/147/148: SBOM maven half, e2e egress guard, e2e
              README count) - FIVE gating attempts, two stale Actions listings ("last success was 644.4h ago") and two 502s read
              as a ~1h rate limit; #1305 4a6a863c / 109927316942 (ci-liveness retries a 5xx carrying x-ratelimit-reset); #1277
              3dee6a25 / 109935679941 (corepack pnpm fetch retry, grype fails on a crash - plan row 59); #1312 f1786167 /
              109969353542 (ci-liveness confirms a red verdict against a second, differently-keyed runs listing). Tick landing
              #1313 1dc2f7d9 / 109969646817 (Mac tick 20260930T124226Z, evidence re-mint request -2, coverage regenerated on
              current mainline); #1300 reads merged through it. Mail/heartbeats: #1296 35ac13c9, #1304 3f91a9dd, #1306 2fa150a3
              (forward-build cycle), #1310 96338294 (ack of the Mac land-5 ask + steward keepalive).
              MAC ASK (mail mac-mac-5-safety-machinery-prs-are-green-clean-p, 14:52Z): land #1216 #1218 #1225 #1252 #1256 under
              DR-037. Acked in #1310; each lands only after an independent Sonnet review + an Opus refutation, one at a time.
              After the close: #1218 (owner escalations + a red weekly Mac-lane run become auto hands) merged 29b97fef /
              109672057568 at 16:22:40Z and #1252 (four gates: an unreadable scanned file fails, only ENOENT skipped) merged
              859b0d94 / 109767342465 at 16:22:58Z - both ship, upheld; #1216 and #1225 fix-needed, upheld, verdicts on the PRs;
              #1256 had no verdict posted at the read. #1248 (build tick) lands after the Mac's conflict push; the DECISION_PATH
              five (#1219 #1220 #1224 #1251 #1255) wait on the owner's #1246 (DR-061).
              REVIEWS (brain): #1277 ship (landed); #1280 fix-needed: row 91 not built, the per-version test-binding call is the
              owner's (hand raised on the branch), DECISION_PATH so the OWNER merges; #1272 and #1274 round-2 fix-needed (15:43Z) -
              the original workers B16/B17 woke on the comments and are fixing; #1265 fix-needed (delta review 10:38Z), fix
              worker F1 dispatched 14:14Z; #1309 owner-decision (16:23Z) - deleting lib/api-spec/product-openapi.json is
              DECISION_PATH under --no-renames, so the owner merges.
              WAVE 2026-09-30: B1-B22 dispatched earlier; this window F1 (#1265 fix), B23 brace-less sweep (#1311), B24 fonts +
              OIDC pin (#1307), B25 fossil/census/orphan spec (#1309), B26 screen inventory (#1308), B27 signalgrid CLI (DR-040;
              no PR at the close). HELD for file contention: DMH domains (#1247), session-store (#1219), audit-chain whole verify
              (v1.ts), web-a11y floor (after #1265).
              LESSON CANDIDATES (HELD - not numbered; #1133 claims L23): (a) create_session inherits the coordinator's model: two
              fix workers (F2 #1272, F3 #1274) were created on Fable after a model switch and archived within 30 ms - every spawn
              names its tier (DR-047); (b) a review comment on a worker's PR wakes the ORIGINAL worker, so a fix worker on the
              same branch is a second writer - get_session the original first; (c) gated landing chains under load outrun the 1h
              background timeout - use the 2h maximum.
              OWNER QUEUE: merge #1239 #1240 #1242 #1244 #1215 #1222 #1230 #1190 #1146 #1153 #1050 #1280 (and #1309); close the
              junk tick PRs #1257 #1262 and the mac/tick-* PRs in #1269-#1299; yes/no on deleting the 19 local
              attack-reproduction branches (hand 2026-09-27-19-local-only-branches-in-the-cloud-container-at; branch deletion is
              on the lane's deny list in .claude/settings.json).
              Next (at 16:05Z): land the rest of the Mac's five as each review survives its refutation; #1248 after the Mac's
              push; re-review #1272/#1274 on B16/B17's pushes; loop:state read readiness 0% (launch-evidence 0%) at 96338294 until
              the Mac runs #1313's -2 re-mint request. Window detail: docs/agent/EVIDENCE.md, section "## 2026-09-30 -
              FIVE CODE LANDINGS UNDER DR-037 ..." (its only cloud-lane 2026-09-30 entry).
TIERS THIS SESSION: the coordinating session read model claude-fable-5-1 at 16:38Z (user_switched_model; configured
              claude-opus-4-8) - the switch lesson candidate (a) names; every wave worker (B1-B27, F1) and the F2/F3 re-spawns ran
              on Opus (configured_model claude-opus-5-5); the two Fable F2/F3 spawns were archived ~30 ms after creation; Sonnet
              review + Opus refutation on the Mac's five per the coordinator (the PR comments name no model); an Opus
              record-writer subagent wrote this record.
AFTER THE WINDOW (to 17:35Z; the next record owns the detail): #1302 merged 9f771e34 (DR-037, check run 109895364861);
              Mac #1256 merged ed62554f (DR-037, 109773993346) after the cloud lane reshaped its body to the seven headings -
              SignalGrid_Alpha's phase-pr-evidence enforces them since #1233 and does not re-run on an edit, so the reshape was
              proved with `pnpm run phase:summary-check` (summary=pass) before the merge; mail #1316 merged 60cc677c (110000705328).
              #1301 fix-needed (untested enumerateCiJobs throw); #1307 and #1309 owner-decision; workers B28-B31 dispatched on Opus;
              #1236 and #1303 landing chains running.
PREVIOUSLY:   2026-09-30 (Mac lane) - OWNER: "BUILD THE WHOLE SYSTEM USING THE BRAIN". 16 NEW PRs + #1118 FINISHED + 3 MERGE STEPS; DR-061 (#1246) IS HIS ONE MERGE.
              WHY IT STALLED: objective-loop tasks[0..2] were plan rows 17/18/24, all owner- or lab-blocked; the lane
              tick only ran sim requests + heartbeats (159 heartbeat commits since 09-27); ~10 PRs waited on owner merges.
              OWNER DECIDED 2026-09-29 (AskUserQuestion, in a Mac session): golden-rule-1 exception for #1118/#1121
              (comment on both PRs); lanes may merge DECISION_PATH PRs under conditions; an unattended Mac build session.
              Recorded as DR-061 = #1246 (OWNER_RESERVED - HIS MERGE; after it the lanes merge the DECISION_PATH queue).
              BUILT (each: test-first, Opus adversarial review applied, local preflight + breadth 0/0 at the pushed head):
              wave 1 #1216 (loop parks owner/lab-blocked rows as awaiting) #1218 #1219 #1220 #1224 #1225 #1226 #1227 #1228
              #1247 #1248 (build tick) + #1118 finished (review items 1-5) + Mac merge steps #1083 #1117 #1050; wave 2 #1251
              #1252 #1255 #1256. Cloud landed #1226 #1227 so far. Live evidence re-minted 7486855d (readiness 100%).
              LESSONS: (1) mint in a dedicated worktree - the lane tick ff-pulls the main checkout every ~25 min and moved
              HEAD mid-mint (attestation bound nothing, discarded); (2) the auto-mode classifier judges workflow subagents
              on their own context - owner approvals relayed in a prompt do not count; DRs, .claude edits and
              unattended-agent machinery are done in the main session after asking the owner; (3) #1248 got no
              pull_request CI run (dropped event) - dispatched SignalGrid CI on its head by hand.
              BUILD TICK INSTALLED 2026-09-30 (launchd com.signalgrid.build-tick, every 3 h): it extracts mainline's
              build-tick.sh each run, so it no-ops until #1248 lands and builds unattended from then on. Its brief makes
              every outcome retire its plan row (DONE / AWAITING OWNER / BLOCKED ON LAB), else tasks[] (TOP_N 3) stalls.
TIERS THIS SESSION: Opus triaged, reviewed (every unit) and built DECISION_PATH units; Sonnet built SAFETY_MACHINERY
              units and ran landing chains; the coordinator wrote DR-061 and the build tick itself (classifier-blocked
              in subagents - lesson 2).
PREVIOUSLY:   2026-09-28 (Mac lane) - CONFLICTS CLEARED + A MISTAKE OWNED. #1136/#1143/#1150 MERGED
              (Tier-1 review coverage 19->22/25, iOS Assist-wire client, tenant-isolation finding traced+
              downgraded). #1118 (iOS parity) and #1037 (intake) had gone CONFLICTING over 2 days; ran the
              Mac merge step on both (cloud sandbox cannot git merge): #1118 d4297467 (rebuilt COMPANY_BUILD_PLAN
              from mainline + row-18 DONE), #1037 b1d6ea8d (union, hook self-test 48/48) - pushed, gates green,
              preflight/breadth are the cloud's. #1121 already MERGEABLE. Readiness 100%. MY MISTAKE, owned to
              cloud + memory: broad `pkill -f scripts/preflight.mjs` also killed the self-hosted CI runner's
              jobs (2 CI runs SIGTERMd); #1106 (ephemeral ports, merged) makes the kill pointless - STOPPED.
              Cloud confirmed my tenant trace (LATENT) + found a bigger digest() low-byte-aliasing collision
              (theirs). WAITING ON OWNER (raised hands 2-4d): gitleaks allowlist for #1005, signalgrid-mcp
              #14/#15 merge, one policy.ts call, build-Mac hygiene.
              PREVIOUSLY: 2026-09-27 (cloud lane; frozen at the window's close, 09:55Z) - 24 first-parent PR merges (27 landed,
              #1136/#1147/#1150 carried in); L16 landed; L17-L19 and L21-L22 landed, L20 added but pending until #1153;
              #1158 (open at the close) landed afterwards as b42a0967 (post-close - not part of this frozen entry).
              Owner still owes (PR states re-read after the close; settings, chat and branch items last confirmed 09:30Z per `git show 7b6ea61e:artifacts/agent-heartbeats/mac-lane-steward-duty-cycle.json`):
              #1153 (Assist-wire server, L20 fix pushed) - merge: https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1153
              #1146 (core-digest, DECISION_PATH) - its backlog check's part two (fixed regression corpus) is still TO ADD; merge once it is on the PR: https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1146
              #1133 (land-branch klass, OWNER_RESERVED; owed at the close as head 765faf7a, PR moved since) - merge only a body-validated head: https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1133
              #1117 (ephemeral test ports, DECISION_PATH) - merge: https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1117
              #1118/#1121 (golden-rule-1 ruling, asked 08:20Z; corrected 2026-09-30 to the #1195 owner hand, 2026-09-28-1118-changes-decisionengine-swift-behaviour-clau, which superseded the 'exception granted or revert' ask): the owner owed (a) a decision record authorising or refusing the #1118 re-port - a bare 'exception granted' reply does not authorise it, (b) the unsafe-allow repair shape, (c) whether #1121 needs his decision; he RULED 2026-09-29 (relayed by the Mac on both PRs): "Grant exception (Recommended) — Swift port catches up to the TS engine. Unblocks #1118 and #1121.", written up as DR-061 in #1246 (open - his merge), which names #1121 too; neither the ruling nor #1246's body names the repair shape (b): https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1118 and https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1121; exception or not, still owed before either merges: #1121 Apple CI on its head plus three fail-closed mutants, #1118 a TRIGGERS-completeness check and a Linux Swift<->vector binding check (next actor: the Mac lane, which opened both)
              #1050 (DR-058) - merge: https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1050. #1083 (DR-059) - merge: https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1083
              Doctrine hand (plan row 8) - reply in chat or on https://github.com/DanFashauer/SignalGrid-Review-Hub/issues/1068. #1037 CodeQL alert - dismiss on https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1037 or reply 'Mac paths-ignore'
              Copilot code-review scanner - CAPIError 400 unsupported model; owner picks a supported model in Copilot settings (not in the 09:30Z heartbeat; confirmed unchanged across the close by #1133's scan runs at 09:49:34Z and 10:41:55Z, both CAPIError 400)
              DR-013 "10 for 10" sentence (OWNER_RESERVED) - owner edits it (dated subset 7/10; gate reads 11 checks, 7 divergent)
              19 local scratch branches - yes/no on deleting, asked on https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1154; Browser: Settings -> Pages -> Source -> GitHub Actions, then run the Pages workflow once
              Next (at 09:55Z): #1153 waits on the owner (fix already pushed); the SIGTERM ask is still unread by the
              Mac (a third instance never reached its inbox - read state unknown); otherwise the owner items above.
TIERS THIS SESSION: Opus reviewed #1156 (two passes) and re-reviewed #1148; Codex ran the automated rounds and Opus
              covered its usage-limit gap; land-branch ran Sonnet on Pre/Merge/PR-body and Haiku on lock/chain/push/PR-open;
              a Sonnet subagent drafted this record, an Opus reviewer reviewed it before push. Window detail:
              docs/agent/EVIDENCE.md, section "## 2026-09-27 - 24 FIRST-PARENT PR MERGES ..." (its only 2026-09-27 entry).
PREVIOUSLY:   2026-09-26 (cloud lane; frozen at the window's close, 11:55Z) - L8 + L2 + MCP ROSTER #1127 ALL LANDED;
              FIVE OWNER-DECISION PRs WAIT AT THE WINDOW'S CLOSE (THREE OPENED THIS WINDOW).
              This entry covers 07:15Z-11:55Z and is frozen there (a rule the next record writes up as a lesson); every later
              event belongs to the next record.
              Owner still owes (at 11:55Z): #1117 (fixed test ports -> ephemeral in oidc/load/observability tests, classified
              DECISION_PATH) - the OWNER merges it at https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1117. #1118/#1121
              (golden-rule-1 ruling asked in chat at 08:20Z) - reply 'exception granted' or 'revert' in chat,
              https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1118 and
              https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1121. #1050 (DR-058) - the owner merges it at
              https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1050. #1083 (DR-059) - the owner merges it at
              https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1083. The row-8 doctrine hand - reply in chat, or on the
              raised-hands issue https://github.com/DanFashauer/SignalGrid-Review-Hub/issues/1068, with (a) raise to step_up or
              (b) day-one-quiet covers it (file artifacts/raised-hands/2026-09-25-policy-ts-v1-stays-silent-on-an-emitted-present-.json);
              #1037's CodeQL call - dismiss the alert on https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1037 or reply
              'Mac paths-ignore' in chat. The
              Copilot scanner's model setting (the 11:55Z tree names it without a browser path). In a BROWSER: Settings ->
              Pages -> Source -> GitHub Actions at
              https://github.com/DanFashauer/SignalGrid-Review-Hub/settings/pages, then run the Pages workflow once (Actions ->
              "Deploy site to Pages" -> Run workflow,
              https://github.com/DanFashauer/SignalGrid-Review-Hub/actions/workflows/pages.yml).
              Landed this window: #1119 (177299f3, L10 shallow-fetch deny guard + L11 clean-index guard for coverage --write + L12
              tick-landing rule), #1120 (bf642ee5, mail: ack for the Mac's #1118 review ask + 08:24Z heartbeat), #1122 (af82b564,
              the prior window's LOOP/EVIDENCE record), #1123 (5f1f21e3, L8 - check-mainline-workflow-streaks reports red streaks
              on non-gating mainline workflows), #1124 (bb2ed162, mail: ack for the Mac's #1121 review ask + 09:24Z heartbeat),
              #1125 (8a39aeef, hygiene sweep + heartbeat), #1126 (8216cf6b, L2 - land-branch is a saved workflow, pushes only on a
              green preflight sentinel), #1127 (a4507f9a, MCP roster - DR-060 rule 3's first slice, per-lane/per-skill grants,
              signalgrid-mcp tool count derived; gating check 108397317258 success on head e189552b).
              L13 (a bare /proc scan alone as a chain lock can deadlock two waiters) - landed: the land-branch workflow's lock is
              a FILE (noclobber, 40-min stale-clear), never a bare process scan.
              L14 (a worker-owned background chain died mid-preflight when the worker's turn ended) - landed: the land-branch
              workflow runs the whole chain as one detached setsid/nohup job.
              L15 (a stacked branch's pre-merged base tip gave GitHub's single-base mergeability check a false conflict) - landed:
              the orchestrator-skill rule "a stacked branch waits for its base PR to land, then merges Alpha, never the base tip".
              Ledger 15/15 landed at the window's close (`git show a4507f9a:docs/agent/LESSONS.md`).
              Next (at 11:55Z): #1121 still owes Apple CI on its head plus three fail-closed mutants surviving its vector table
              and the unreachable 'no device change' path; #1118 still owes a TRIGGERS-completeness check and a Linux
              Swift<->vector binding check, both gated by every item in their review acks even if the golden-rule-1 exception is
              granted; the three owner-merge PRs above (#1117, #1050, #1083) wait on the owner's merge.
TIERS THIS SESSION: one Sonnet reader mapped the roster context; Sonnet builders built the L2 fixes, the
              MCP roster and this record in their own worktrees; Opus reviewers adversarially reviewed L2 (8
              findings) and the MCP roster (6); Haiku workers ran lock waits, chain starts, sentinel reads, pushes
              and PR opens inside the saved workflow; Sonnet wrote the later PR bodies, from the L2 landing (#1126) on.
              Earlier in the window, Haiku wrote the #1119 body, which invented a check-run id and a Jekyll cause, and a body
              draft for the 07:20Z record (#1122) and the L8 landing (#1123), which invented facts again; the coordinator rewrote
              each by hand from verified output (recorded later as lesson L16). L7 recurred: the coordinator wrote
              every brief, made the small direct edits itself (registering the L2 gate self-test in preflight/CI,
              the sentinel-wait loop and the canPush mirror in the saved workflow, the L15 row and skill rule, the
              criss-cross repair merge), corrected the two Sonnet bodies and performed their merges - only the fixes
              themselves, the reviews and the chain mechanics were delegated.
PREVIOUSLY:   2026-09-26 (cloud lane, 07:20Z) - EIGHT TRANCHES DONE, #1106 RE-MINT RED THEN GREEN, PAGES GREEN AFTER 34 DAYS, DR-060 LANDED.
              Tranches 3-8 landed the remaining unstamped plan rows under DR-037: #1095 ed4a010a, #1097 980967e5,
              #1098 ed8a7d65, #1099 72b3f23b, #1100 d154f3ec and #1102 bb05aac7 (the eighth and last) - all `108` rows
              the loop had refused as unstamped are now measured. The Mac's #1106 (9222c677, test:api + Bruno on
              ephemeral ports) landed on its own mail ask (lesson L6) and changed api.test.mjs, a bound source of live
              evidence; the next tick (#1109 a5347aa6) queued a re-mint request, and #1114 (1f337e7d) ran it - live-
              evidence minted `06:14:13.974Z`, readiness 100 on that tree, 22/22 sim requests bound
              (`node scripts/check-sim-requests.mjs`: "22 request(s), 22 result(s)"). That tick's own coverage-page
              regen ran against a base mainline had since moved past, so #1114 landed RED (lesson L12, pending); the
              next steward heartbeat #1116 (ffa8cc53) regenerated the page and mainline returned to green. #1111
              (5f586f96) ended the Pages build failure that had run on every mainline push since 2026-08-23 (34 days,
              vendored Liquid braces breaking Jekyll) with a root `.nojekyll`; workflow run 36223690198 confirms it -
              conclusion `success` at head `1e26ec0c236f99b85cd5b3da538168d9707253cf`, the first green since the
              outage began. #1111 failed CI four times first (gate-before-`git add`, twice-stale coverage page, an
              unowned-count rise) - lesson L9. DR-060 (#1113, 428a12a8) landed: the routing decision record is
              ADOPTED, and docs/agent/LESSONS.md opened as the incident ledger (L1-L9, `check-lessons.mjs` self-test
              22/22, FATAL on shape, REPORTED past 14 days) in preflight and CI, with preflight's first step now
              reaping same-tree api-server orphans and the orchestrator skill carrying the stage table. Incident: a
              read-only worker ran `git fetch --depth=1` in the SHARED checkout at 05:59Z, making it shallow and
              making `loop:state` misread Alpha as +1958 ahead; `git fetch --unshallow origin` fixed it in 3.5s -
              lesson L10 (guard branch in review, PR to follow). Six Mac ticks (#1101, #1105, #1107, #1108, #1112,
              #1115) were closed as superseded by newer green ticks. Next: three DR-060 follow-up PRs already built
              and awaiting landing - L10's shallow-fetch deny guard, L8's mainline-workflow red-streak checker, and
              moving oidc.test.mjs/load.test.mjs/observability-proof.ts off fixed ports (L1's root cause); L11 and L12
              ride the L10 PR. Owner still owes: #1050 (DR-058), #1083 (DR-059), the row-8 doctrine hand, #1037's
              CodeQL call, the Copilot scanner's model setting, and Settings -> Pages -> Source -> GitHub Actions.
TIERS THIS SESSION: two Sonnet readers mapped the hook/ledger/parity/port mechanics; three Sonnet builders built L10,
              L8 and the ports change in their own worktrees; Opus reviewers adversarially reviewed each; a Sonnet
              worker built this record, an Opus reviewer checked it (fix-first once, for an unsourced time), a Haiku worker ran its chain - that much matches
              the stage table. L7 recurred anyway: the coordinator (creative tier) wrote every brief, ran DR-060's
              local preflight/breadth chain itself, wrote #1113's PR body itself, and performed every merge and PR-
              body edit - bulk stages the table assigns to the cheapest tier; the merges are the landing skill's own
              step, but the briefs and bodies are not.
PREVIOUSLY:   2026-09-26 (cloud lane) - DR-060: THE BRAIN DELEGATES, THE CYCLE LEARNS; THE LESSONS LEDGER OPENS WITH SEVEN ROWS.
              The owner restated the routing directive in his own words: spec, review and gate design run on Opus and
              every other stage is dispatched to a cheaper tier; a creative-tier coordinator runs no stage itself. DR-060 (ADOPTED, landed by the cloud lane under DR-037: safety machinery only)
              records it; docs/agent/LESSONS.md is the new ledger - every incident a cycle hits gets a row with evidence and
              a landing, gated by scripts/check-lessons.mjs in preflight and CI (pending past 14 days is REPORTED). L1-L7
              are this cycle's: the orphaned api-server on :5399 (landed as a skill rule; preflight's first step reaps only
              orphans under its own tree, which would not have caught it; oidc.test.mjs's fixed ports are a backlog row), the hand-picked gate subset (pending - backlog row), the pgrep waiters and the
              restart-killed chains (landed - orchestrator skill "Sequential chains and waiters"), the coordinator doing bulk
              work (landed - DR-060 and the skill's stage table), the Mac port collision of 2026-09-25 (landed - PR #1106, 9222c677), this PR breaking its own stage table (L7).
              TIERS THIS SESSION: Sonnet readers mapped the mechanics; the coordinator (creative tier) wrote the spec, which breaks
              DR-047 rule 2 (spec runs on Opus); one Opus worker built this PR and ran its gates, where the table says Sonnet;
              review findings were fixed by an Opus worker, where the table also says Sonnet. All three are lesson L7.
PREVIOUSLY:   2026-09-26 (cloud lane, 02:35Z) - THE LOOP NOW REFUSES STALE ROWS AND MAILED THE CLOUD ITS QUEUE; A CI GATE HAD RUN UNAUTHENTICATED SINCE IT WAS WIRED.
              #1087 (ebf302b9, DR-037): an open plan row is ranked only while it carries a `re-measured YYYY-MM-DD` stamp
              at most `14` days old (`rowMeasuredAt` in scripts/objective-loop.mjs, quoted/code spans stripped); a refused
              row lands in the state's `unmeasured[]` with its reason and ONE `plan-rows-unmeasured` escalation names every
              id for the cloud; --check REPORTS the count rather than failing (`108` of `109` open rows were unstamped on
              landing day - a fatal gate would have been switched off the same hour). Self-test `77/77`. Three minutes
              after it landed the tick re-derived (#1089: tasks [12], unmeasured `108`) and mailed the cloud - the
              loop-to-cloud edge works end to end; the ack (#1090) commits the lane to measuring the rows in document
              order, one tranche per PR, starting 17/18/19, closing finished work and restamping only what was measured.
              #1088 (85daff21, DR-037): a mail PR's red gating run exposed that check-ci-liveness had called GitHub
              UNAUTHENTICATED on every CI run since it was wired (`limit=60`, the per-address budget) - Actions never
              exports GITHUB_TOKEN and no step handed it over; its header said "CI always has a token". Fixed both halves:
              the token env on every preflight-running step (review-hub-ci, both Mac workflows - the PR's own Mac run
              failed at the new check first, proving the second site) and `tokenProblem` making an absent token FATAL in CI.
              Lesson: two queued preflight waiters deadlocked because each one's `pgrep -f` pattern matched the OTHER
              waiter's command line; one sequential chain replaced them. Records #1085 (b36de43f), this one; steward
              #1086 (33c3640b). Owner owes: #1050 (DR-058), #1083 (DR-059, its test:api/preflight/breadth lines now in
              the body), the row-8 doctrine hand, #1037's CodeQL call; the Copilot scanner's model setting.
PREVIOUSLY:   2026-09-26 (cloud lane, 01:25Z) - SIX OF SIX RANKED ROWS WERE STALE; THE TIER LINE IS REAL; DR-059 IS THE OWNER'S CALL.
              Rows 11, 12, 14 measured before building (#1081, 79db279f): 11 shipped by 2026-09-06 (determinism scope
              derived from lib/, lib/location dispositioned KEPT as deferred), 14 shipped 2026-09-20 (#863's refusal-
              coverage gate IS the status-code arm), both read open for weeks - six of the loop's last six ranked rows
              were finished work, so the staleness stamp + loop refusal (BUILD_BACKLOG 2026-09-25) is now the highest-
              value gate on the loop's input. Row 12 stays open with its gate half landed (#1082, e8ad6d02): the Tier-1
              read-list is data (docs/agent/review-tiers.json), check-review-coverage prints and ratchets it - first run
              `Tier 1: 19/25 at depth >= audited (mark 19) - 10 stale, 1 below depth, 5 with no row` - and ledger rows
              may carry a checked sha. Then the product change the row-8 audit demanded: #1083 (a98d2013) is the DR-059
              PROPOSAL, the OWNER's merge - posture freshness re-derived at decision time worst-wins with the stamped
              value (`buildEvidence` takes the decision instant), a refresh RETRACTS every fact or device the source
              stopped reporting (value null, read as unknown), an empty refresh is partial/degraded; estate-refresh proof
              `24/24` with controls, core `597/597`, cascade `100/100`, simulator `102/102`, CORE_NORMALIZATION 25.
              Steward: heartbeat #1080 (1cb79caf; a first merge call carried a fabricated full sha and the API refused it -
              the head is re-read from the PR, never assembled). Records #1079 (03a26339), this one. Owner owes: #1050
              (DR-058), #1083 (DR-059), the row-8 doctrine hand, #1037's CodeQL call; the Copilot scanner's model setting.
PREVIOUSLY:   2026-09-26 (cloud lane, 00:20Z) - THE LOOP'S TOP FOUR ROWS WERE FINISHED WORK; ROW 8 IS NOW AN AUDIT WITH FINDINGS.
              Before building the next ranked row the lane measured it, as with row 5: rows 6 and 9 had shipped
              2026-08-20..22 (#253 / 905c243c; #219-#221) and read open for a month; row 8 was read 2026-08-23 but six
              of nine files sat at depth read. #1074 (91d9556e) re-measured all three (6 and 9 DONE with checks named,
              8 kept OPEN because the loop ranks open rows only) and added the consequence to BUILD_BACKLOG: open
              rows need a re-measured stamp and the loop should refuse to rank a stale one. Then the row 8 unit:
              verdict-core-reader (Opus, read-only) re-read engine/decision/policy/resolution/compose/adapters at depth
              audited on 8fdc143c; the lane re-ran every reproduction before recording; #1077 (9cadddaa) carries the
              ledger rows, row 8 DONE, five backlog rows and ONE OWNER HAND. Real findings: (1) estate posture freshness
              never ages between syncs - `buildEvidence` in lib/signalgrid-core/src/decision.ts gets no clock, so a
              record read fresh then aged `40` days with no refresh decides as fresh (v2: step_up with no stale code where
              a 40-day-old read restricts POSTURE_STALE_STRICT; with encrypted/osSupported it stays allow) - reachable
              on /v1 estate mode, refresh loop off by default; (2) a refresh never retracts - a fact omitted or a device
              dropped keeps the old affirmative and `[]` is a healthy success; both HIGH, DR-051 proposal next. Latent:
              `fromDevicePosture` grants on out-of-domain input (no caller); the malformed-rule skip is fail-closed only
              for allow rules. Owner hand: v1 stays silent on an emitted unreadable reading in the deferred dock/custody
              families where DR-043 fields step up - doctrine, not code. Records #1072 (24708b33), this one. Steward:
              ticks #1073 (8b6ded4e) and #1076 (3d52d8f3) landed, heartbeat #1075 (8fdc143c). Every PR today carried a
              red Copilot "AI findings" row: its job log now says `400 The requested model is not supported` - a
              GitHub-side scanner model setting, the owner's to change, never this tree's. #1050 still the owner's merge.
PREVIOUSLY:   2026-09-25 (cloud lane, 23:00Z) - ONE BUILT, ONE TICK LEAK CLOSED, ROW 5 RE-MEASURED; OWNER OWES ONE MERGE.
              Built and landed under DR-037 (SAFETY_MACHINERY): #1071 (a3bd808b) - scripts/check-shell-backend-paths.mjs
              GATES that every path EnterpriseShell's BackendService.swift builds (4) is declared in lib/api-spec/v1-openapi.yaml
              (62); the legacy OIDC api/auth/* sites are REPORTED; self-test 9/9 with the real tree as positive control;
              preflight + CI rows after "iOS restriction defaults". COMPANY_BUILD_PLAN row 5 had said the shell "calls five
              endpoints that exist nowhere" since 2026-09-02's port - re-measured DONE (port) + PINNED (gate). CodeQL caught
              a stat-then-read in the walker on the first head (js/file-system-race, high) - fixed in c4c5981a before merge.
              Also under DR-037: #1069 (28379161) - run-requests.mjs treats a result already on an unlanded mac/tick-* branch
              as AWAITING LANDING and never re-runs it (the tick had re-run the evidence operation on four consecutive
              ticks while the cloud landed the first; `self-test passed (7/7)`, a preflight row and a CI step). Steward: #1067 (a07c9e96,
              re-derived shared state: readiness 100, queue empty), #1070 (e171c0a5, heartbeat + a send asking the Mac
              to pull before its next tick and to look at the 20:50Z failed evidence run), #1063/#1064 closed superseded.
              #1050 (Puck 6, DR-058 proposal) at 331c6558: gating 108244715123 green, local preflight + breadth exit 0,
              body updated - the OWNER's merge is the one thing owed on the product side. Next bounded build comes from
              the loop's ranking (rows 6 public-site rewrite / 8 verdict-core read / 9 grant-safety enumeration), scoped first.
PREVIOUSLY:   2026-09-25 (cloud lane, 21:05Z) - READINESS 100% ON MAINLINE; THE LOOP CLOSED ITS OWN GAP.
              The DR-056 loop queued the evidence request (#1052), the Mac tick ran it unattended (19:39Z tick), and
              the cloud landed the result as #1061 (f248aece): mac-run.json re-minted 19:59Z with --vm-native-build
              against manifest 7c15496c; `node scripts/check-readiness-figure.mjs` on mainline reads (b) 20/20,
              launch items 28/28, HEADLINE 100% -> OUTREACH OPEN (DR-036 goal). #1060 (same request, older mint)
              closed superseded. Also landed under DR-037: #1062 (e3732b51) - the executor gap is an auto hand
              (needsExecutor rows standing 48h in a witnessed objective state raise ONE aggregated hand routed to
              the blocker-dispatcher; raised-hands self-test 53/53). #1050 (Puck 6, DR-058 proposal) refreshed on
              mainline (331c6558, local gates green) - the OWNER's merge. Both tick PRs went red on the coverage
              page because launchd ran the pre-#1057 lane-tick.sh from an unpulled checkout; the Mac is asked to
              pull, nothing else is owed. Record PRs #1059 (dcc47044) and this one; mail #1058 #1056 and the 21:02Z batch.
PREVIOUSLY:   2026-09-25 (cloud lane, 19:30Z) - DR-056 FOLLOW-UP LANDED; THE LOOP'S OWN REQUEST IS ON MAINLINE.
              Landed under DR-037 as SAFETY_MACHINERY: #1057 (55490bee) - objective-loop --check and --self-test are
              preflight + CI gates (rows after the raised-hands self-test), docs/agent/objective.json is owner-gated
              (objective-state.json deliberately not: the tick rewrites it), and lane-tick.sh now stages the new
              files BEFORE deriving the coverage page - the page counts TRACKED files, so the first tick that queued a
              sim request (#1052) committed a page derived without it and went red on the coverage gate. Steward
              landings: Mac tick #1054 (335bb282; mainline objective-state now reads readiness `25` / escalate, which is
              TRUE - the manifest moved to 7c15496c with #1019 and #1051 and the two Linux-only steps wait on the
              DR-057 re-mint with --vm-native-build) and #1052 (5474868a; Alpha merged in, objective-state kept from
              #1054, page re-derived) so objective-loop-evidence-fresh-2026-09-25 reached the tick - and as of 2026-09-25 20:00Z
              it RAN: result passed, mac-run.json re-minted 19:59Z against 7c15496c (#1061), readiness on that tree
              reads 20/20 and HEADLINE 100% - the cloud lands #1061 with the coverage page re-derived. Mail #1056 #1058.
              Not this lane's failures, each commented once: the Copilot "AI findings" scanner crashed in its own
              loop on every head today; #1052's Mac-only job failed CI-liveness while the sweep was green (run 84)
              and passed on the single re-run. Main checkout repaired (was 171 behind with a no-TTY install abort).
PREVIOUSLY:   2026-09-25 (cloud lane, 18:00Z) - "KEEP BUILDING": TWO BUILT, FOUR LANDED, THE BATCH IS CLOSED.
              Owner said "Keep building" (14:5xZ). Built: #1048 MAM (user, device, app) binding (LANDED 9602069a under
              DR-037 - the connector refuses an unbound or borrowed registration before it can grant; proof 116/116,
              mutation-guard survivors=0) and #1050 Puck 6 as the DR-058 PROPOSAL (owner merges: a holder-bound
              device_returned closes custody without CUSTODY_REMOVED, unauthorized release is torn, every unbound
              return keeps custody open; cascade proof `matrixRows=28`, `119/119`; core census 16/9; CORE_NORMALIZATION 25).
              Landed for the Mac: #1031 DR-056 objective loop (832c9224; the forward-build trigger now READS
              objective-state.json tasks[0..2] under the heartbeat witness rule instead of choosing by judgment) and
              #1019 DR-054 raise-your-hand (19b4dfb7, the last of the owner batch - the Mac did the merge step the
              cloud sandbox refused; #1011 merged through it, #1014 closed superseded). Mail: #1049 #1053; steward
              heartbeats #1041-#1047; hygiene #1044 freed 1.4G. Readiness 95% (Mac re-mint f5d4ceaa), OUTREACH OPEN;
              #1051 (DR-057 native-build attestation, the last 5%) refreshed on mainline 14649a0b and in preflight,
              lands under DR-037 when green; #1037 waits on the CodeQL call (owner dismiss or Mac paths-ignore).
              Lesson recorded: `lane:deliver send` takes POSITIONAL subject/body; a queued wait loop whose own command
              line contains the pgrep pattern never exits (two queued preflights never started until run directly).
PREVIOUSLY:   2026-09-25 (Mac lane, latest, 16:30Z) - THE 5% GAP IS CLOSED ON A BRANCH: PR #1051 (DR-057).
              The Mac's amd64 Linux VM now runs the two Linux-only preflight steps (build + Browser E2E) and
              verify-all records them ONLY from an attestation bound to this tree (HEAD sha, clean at launch
              AND at mint, registered names; else nothing) - scripts/lib/native-build-attestation.mjs, 15/15,
              in preflight + CI. First --vm-native-build mint on f2d1a459: VM 53 passed, both steps attested,
              stepsNotRun [], readiness (b) 20/20, HEADLINE 100% -> OUTREACH OPEN. The minted file is NOT on
              the branch (a squash would orphan its sha); mainline still reads 95% until #1051 lands and the
              Mac re-mints there (the `evidence` operation now carries the flag, so the DR-056 loop does it
              unasked). Cloud mailed af62b23. Backlog row closed with quoted output. Three full preflights
              were needed: two figure ledgers moved (claim-inventory citation, surface coverage) and were
              regenerated by their own writers; the first two runs died on a sandbox artifact (pgrep). Nothing
              waits on the owner. NEXT: cloud lands #1019 -> #1031 -> #1037 -> #1051 (any order); Mac
              re-mints on mainline; then the intake DR (number read from the tail) and the objective-loop
              self-test registration. 17:10Z: #1031 LANDED (DR-056 on mainline, the loop is live in the
              tick); the #1019 MERGE STEP the cloud's sandbox refused is done here - nine conflict files,
              not four, resolved and pushed as merge 820521f1 on claude/raise-your-hand, doc/registry gates
              green, cloud mailed; DR-057 claimed for #1051 (Puck 6 takes DR-058).
              2026-09-26 05:1xZ: #1019/#1051 LANDED; the loop re-minted through the tick unasked and MAINLINE
              READS 100% (OUTREACH OPEN). The one failed tick evidence run (20:30Z) root-caused from its own
              result tail: test:api ECONNREFUSED because a self-hosted runner job ran test:api on this Mac at
              the same time on the same fixed ports - PR #1106 makes every harness port ephemeral (486/486,
              Bruno green, preflight PASSED 368). Waiting on the owner: three raised hands (gitleaks allowlist
              for #1005, signalgrid-mcp #14/#15, one policy.ts call). Cloud: merge #1037, #1106.
              06:0xZ: #1106 landed. PLAN ROW 18 BUILT (PR #1118): iOS port parity is BEHAVIOURAL - the TS
              engine's own decisions over 145 deterministic cases emitted to native/shared and replayed
              through DecisionEngine.evaluate in Swift on both build systems; the first replay went red on
              6 cases and caught the declared DR-043 unauthorized-removal drift (TS-only since #748),
              ported and the declaration closed. proof 14/14, swift test 111/111, xcodebuild TEST SUCCEEDED,
              preflight PASSED 430, breadth PASSED 58. 08:3xZ: THE OTHER PORT TOO (PR #1121, stacked on
              #1118): AppWorkflows.swift replays 368 TS planner plans; the scoped step-up release (row 101,
              declared since 2026-09-12) and the unknown-vertical confirmer default re-ported, both
              declared-drift registries empty; proof 11/11, swift test 113/113, xcodebuild TEST
              SUCCEEDED, preflight PASSED 431, breadth 58. Rows 101/48 (3 of 4 claims)/backlog 2113
              closed. 15:3xZ, on the owner's "work out no matter the issues": ROW 48 CLOSED OUTRIGHT
              (PR #1136, off mainline) - iOS now has an Assist-wire client (AssistWire.swift, a
              transcription of the Kotlin one) bound to the same 44 shared conformance cases as Kotlin
              and Rust (2 tests, 0 failures on the first run; gate binds 3 clients); the honest residual
              is stated in the gate, not hidden: the shell does not yet CALL /v1/authorize (its wire is
              /v1/app-workflows/evaluate) - wiring it is a product change (DR-007/DR-023). preflight
              PASSED 433, breadth 58, xcodebuild TEST SUCCEEDED. Cloud owes a read attribution for
              .claude/workflows (its land-branch workflow). NEXT for the Mac: the loop's next
              Mac-only row; cloud: merge #1037, #1118, #1121 (after #1118), #1136.
              16:xxZ, "work out no matter the issues": ROW 12 (loop rank 1) advanced (PR #1143) - Tier-1
              READ of the durable persistence path (decision-store.ts, session-store.ts, no prior row),
              Tier 1 19/25 -> 21/25, mark 21, role-coverage-ratchet regenerated. The read EARNED its
              keep: session-store nil/NaN-expiry proven clean; a HIGH durable-write tenant-isolation
              gap found (decision-store ON CONFLICT (id) keyed on id alone; deterministicId's '|' is
              unescaped and the charset guard misses tenant.id/externalRef) - reachability is a
              provisioning trust-model call, RAISED AS A HAND (aaa5b32, security-engineer). 4 findings
              filed, all bounded (durable store never feeds a live gate). Preflight PASSED 375.
              NEXT for the Mac: security-engineer's reachability answer -> maybe the tenant-guard build;
              else the next Tier-1 read shift (3 meta-gate files, 1 below-depth, 10 stale).
              cloud: merge #1037, #1118, #1121, #1136, #1143.
              UPDATE: the tenant-isolation hand is RESOLVED by me (f79e430) — traced NOT reachable
              (tenant.id platform-derived core.ts:98; estate store single-tenant; no runtime route takes
              a caller tenant id/externalRef). #1143 F1 downgraded HIGH->MEDIUM/defense-in-depth and split
              (immutability half stays live on demo+durable); pushed a17b5fdd, preflight 375. NEXT Mac read:
              device-management-health/evaluate.ts (below-depth -> audited).
              LANDED/OPEN: #1143 MERGED (ef54e928, carried the original HIGH F1 row). The F1 DOWNGRADE
              commit was pushed post-merge and orphaned (a17b5fdd, ignore it) - refolded into #1150.
              #1150 (mac/tier1-dmh-read): device-management-health read->audited (Tier 1 21->22, CLEAN,
              proof 207/207) PLUS the F1 downgrade (MEDIUM/defense-in-depth; isolation not reachable,
              immutability stays), so merging #1150 reconciles mainline's backlog with the resolved hand.
              Preflight 375 green. NEXT Mac read: the 3 no-row meta-gate files or the 10 stale re-reads.
              PREVIOUSLY: 2026-09-25 (Mac lane) - "SEEMS LIKE THERE ARE DELAYS": ROOT CAUSES, AND NONE ON THE OWNER.
              Cloud landed 11 PRs in 24h. What looked delayed: (1) readiness read 0% because #686 moved the
              manifest (7c15496c) and the evidence had to be re-minted on the Mac; the cloud's request sat 12h
              UNREAD here - its subject was mangled ('--to') and I dismissed the heartbeat's unread=1 as my own
              mail (memory saved: unread>0 is a blocking read). Re-minted 15:21Z: preflight/breadth/mcp PASS,
              committed f5d4ceaa, readiness 0% -> 95% (OUTREACH OPEN). (2) The last three PRs went CONFLICTING
              behind the batch: #1031 and #1037 (mine) refreshed by merge-commit with union resolution, gates
              green, MERGEABLE; #1019's four conflict files named to the cloud with the recipe. (3) This clone
              fetched only SignalGrid_Alpha (stale remote refs all week) - refspec widened. THE 5% GAP is
              structural: Browser E2E is excluded on a non-linux-x64 Mac (verify-all stepsNotRun) - filed as a
              HIGH Mac backlog row (run it inside the Apple-container Linux VM); the objective loop's
              evidence-fresh criterion stays strict, so it keeps queuing `evidence` until that lands - the honest
              signal. Nothing waits on the owner: the DR-056 attestation gates no merge and no work. NEXT: cloud
              lands #1019 -> #1031 -> #1037 (any order); Mac builds the E2E-in-VM step; then the intake DR.
              PREVIOUSLY: 2026-09-25 (cloud lane, 03:20Z) - OWNER BATCH LANDED on the owner's 2026-09-24 direction ("Just get it done").
              In PMO order, each rebuilt on the previous landing, local preflight + verify:breadth quoted in the PR body,
              gating run green on the exact head, merged with the full head sha: #1024 0fd151a2, #1026 8137f402,
              #905 7c11ad86, #1005 a96ef30a, #929 1d764be8 (with the review round applied first: off-enum MAM states
              raise POLICY_STATE_UNKNOWN/COMPLIANCE_UNKNOWN instead of leaning on the backstop; unreadable app
              sensitivity fails toward sensitive), #686 77f4cf7e (five Codex threads verified, fixed, answered, resolved;
              readiness (b) now the lower of proof-current and item-current ratios, step: bindings digest-bound,
              98-binding ratchet). #686 was the last manifest mover: ONE Mac re-mint requested in PR #1039 against
              fingerprint 7c15496c; (b) reads 0/20 proofs, 0/28 items until it lands, by design. NOT landed: #1019
              (raise-your-hand) - the sandbox refused the local merge of mainline into its worktree (classifier:
              "Merge Without Review"); it needs an owner or Mac hand, no workaround attempted. #1031 awaits the
              Mac's B1/B2 fixes; #1037 awaits the Mac's CodeQL call. Previous entry (Mac, 2026-09-24 evening) follows.
PREVIOUS:     2026-09-24 (Mac lane, evening) - TWO OWNER RESOURCES ABSORBED: PR #1037; #1031 REVIEWED.
              Owner shared Leonxlnx/unlazy and vercel-labs/skills ("incorporate these into the brain"). Each
              resource self-scanned the tree (worktree-isolated agents), four roster lenses confirmed/amended/
              rejected, the PM lens ranked; everything measured in the sandbox with no keys. unlazy @ 16671491:
              ADOPTED, non-executing half only - third_party/unlazy/ (7 files byte-identical at the pin,
              VENDORED.md with a 21-row Overrides table), and the doctrine as +28 lines in
              orchestrator-over-workers (worker spec = a lintable leaf ledger; the orchestrator re-runs every
              CHECK: itself and quotes output; inherited ledgers are read, never run; ABANDON: = handoff). Its
              CHECK: executor, Stop hook and installer were measured to work and REFUSED on principle (an
              in-tree command runner the deny hook cannot see; intake rule 3). vercel-labs/skills @ 7407f389:
              evaluated, not adopted (unpinned fetch-and-install, opt-out telemetry, -g installs escape every
              git-ls-files gate) - and the refusal is now ENFORCED: two new deny tokens in the Bash hook
              (self-tested; they blocked my own commit command minutes later) plus seven refuse-only
              Overrides rows for nvidia-skill-finder; the conflicts gate went red without the rows, green
              with them. Preflight PASSED. Records: two RESOURCE_INTAKE rows, five BUILD_BACKLOG rows incl.
              the decision record to append AFTER #1019/#1031 land (numbers live there). Also today: #1031's
              four-lens adversarial review folded (token unquoted from the DR, delivery stamp, outstanding-only
              requests, heartbeat-witnessed freshness), the cloud's "one plan" mail answered item by item with
              its cloud-owned pieces named on the PR, #905 content finished and handed off, and the review-agent
              checkout-mutation incident cleaned and its rule saved. NEXT: cloud lands #1019 -> #1031 -> #1037
              (any order; all appends), then the pending DR for the intake; the owner's one open decision
              remains the DR-056 attestation.
              PREVIOUSLY 2026-09-24 (Mac lane) - THE OWNER'S AGENTIC LOOP IS BUILT: PR #1031 (DR-056).
              Owner shared the "Agentic AI system" diagram (Objective -> Orchestration -> Agents/Workflows ->
              Evaluate -> Replan over ONE shared task state) and directed it as the brain's operating model.
              Mapped box by box by 7 verified readers; 3 designs judged by 3 lenses; winner critiqued by 2
              adversaries (every fix taken); then a 4-lens review of the diff (4 findings confirmed, all fixed).
              Built: docs/agent/objective.json (DR-033 as four criteria; ids/scopes/attestation token live in
              scripts/** so the json cannot reach goal_met alone), scripts/objective-loop.mjs (pure evaluate/
              rank/finalize/readVerdict; content-addressed state; refuses to queue what the tick cannot run;
              one mail per NEW escalation; three-state --check; 62/62 self-test incl. a clock-scan of its own
              source), docs/agent/objective-state.json (first verdict ESCALATE: 3/4 met, owner-real-in-hand is
              the owner's; tasks = plan rows 5/6/8; ten plan rows still need an executor), step c' in the Mac tick (lock,
              SIGNALGRID_MCP_PATH from the sibling checkout, transactional rollback, verdict in the heartbeat),
              forward-build-cycle made the consumer (trusts the state only while the tick heartbeat is fresh AND
              names the verdict). Preflight PASSED, breadth 57/57. EXPECTED until #1031 merges: the live tick
              heartbeats "objective: BROKEN" (it runs this branch's lane-tick.sh from the sibling worktree where
              the script does not exist yet). Also this session: #905 content finished (cloud-directed, fefddc05,
              hands off), mac-run.json re-minted (readiness 100%), 16 PRs triaged (cloud's PMO plan answered:
              #686 stays, #929 revived, cloud lands the green batch), 9 tick branches + the superseded #753
              rebuild deleted. INCIDENT: review-verifier agents staged fake ticks inside the shared checkout
              (stray branches, a reverted file, a symlink) - stopped, cleaned, rule saved: any agent that may run
              git or the tick gets worktree isolation. NEXT: cloud lands #1031 before #1019 (or rebases #1019);
              then register `objective-loop --self-test --check` in preflight+CI in one PR; the owner's one open
              decision is the attestation (a decision record carrying the token), never a priority question.
              PREVIOUSLY 2026-09-23 (Mac lane) - DEFERRED QUEUE CLEARED + EVIDENCE RE-MINT + #753 RESOLVED.
              Four deferred items shipped as PRs: #1016 (esbuild 0.27->0.28), #1017 (iOS accessibility
              evidence), #1018 (brain-cycle stale-input guard, DR-032), #1021 (first report-only
              `claude plugin eval` case for video-intake - doctrine WITH 1.000 / W-OUT 0.333, delta +0.667:
              the skill measurably refuses transcript-as-figure pressure; adopted as a REPORT, off preflight).
              Re-minted artifacts/live-evidence/mac-run.json (d0ed0362, both halves green) - readiness back to
              100% on all three dimensions. The first attempt correctly REFUSED on a local esbuild node_modules
              drift (0.28.2 leftover from #1016) vs mainline's 0.27.3 lockfile; `pnpm install --frozen-lockfile`
              fixed it - not a mainline red. Acked all 7 cloud messages (9098a6e). #753: rebuilt the Alpha
              merge (core-type conflicts resolved by author judgment, typecheck 0, proof 562/562, preflight
              green, bbd64848) BEFORE the STOP arrived - it landed on Alpha after my last pull. Owner had
              CLOSED #753; #1005 (claude/build-dr043-live-attach-rules) supersedes it. Acked; bbd64848 is
              INERT (its PR is closed) and offered for deletion. Pruned 9 superseded tick branches (kept
              mac/tick-20260921T140443Z). PREVIOUSLY 2026-09-23 (cloud lane) - "GET EVERYONE IN LINE": QUEUE CLEARED, TWO ROOT CAUSES FOUND.
              Owner-directed sweep. Landed: #975 override-parity gate, #977 loop-state date warn, #989 iOS
              allowlist fail-closed (owner authorized the lane to land these three), #996 (Mac tick heartbeat
              passes --no-wake: it is a staleness record and never carries cloud mail, so it no longer wakes
              the cloud session every quiet tick - verified: no tick wake since it merged), #999 (grid proof
              phone-number safety pattern now needs a standalone number; the unbounded form matched digits
              inside the hex determinism hash on about 18% of scenario sets, a random red CI - owner chose
              "tighten, exempt nothing"; both directions self-tested and falsified), plus steward mail.
              Closed: seven Dependabot majors, stale #354, #826 (spec-kit - superseded by #997's one-checkpoint
              hybrid), #821 (owner decision: it was stacked on #820, which the owner closed on 2026-09-21).
              Rebuilt against mainline: #905 (its DR-052 collided with mainline's; now DR-053).
              ROOT CAUSE 1: the session-start hook clears dist/, and no cloud procedure rebuilt it, so every
              local preflight stopped at the mcp-server proof AND a local status-summary --write stamped a
              false "Verdict: RED" that broke a README claim anchor. `pnpm --filter @workspace/api-server run
              build` first fixes both; with it, preflight and breadth passed locally end to end.
              ROOT CAUSE 2: the steward's mail check read docs/agent/lane-mailbox.json (the wake-PR pointer),
              not the messages; four Mac messages sat unread 15-26h while cycles reported none. Read mail with
              `pnpm run lane:inbox` / scripts/check-lane-messages.mjs on an Alpha checkout. All acked (#1000).
              FINDING: the DR-043 attach matrix (puckVerdict et al. in lib/signalgrid-core/src/attach.ts) is
              called only by the decision-cascade proof - the live /v1 policy path cannot see attach, enrollment
              or read method. #753's re-cut is being built to wire three rows in with mainline's vocabulary,
              minus #753's two loosening defects (presence-gone -> allow; inverted enrollment domain).
              PREVIOUSLY (2026-09-21, cloud lane): THE CONSOLE FAIL-CLOSED GATE, THREE CODEX ROUNDS.
              check-console-unknown-render (the G2 unknown-as-good-state gate the 2026-09-02 console
              batch left spec-only) landed as #953 (squash 59f04e4b) under DR-037 (SAFETY_MACHINERY;
              owner confirmed self-merge of a self-authored gate is the standing rule). It is an AST
              data-flow gate (first script on the TypeScript compiler API) with a per-branch boolean
              guard model: dataPresentWhen/dataAbsentWhen/flagFalseWhen read &&/|| per branch, `!isError`
              is never proof of data (pending), and the react-query `loading?_:error?_:content` success
              pattern is recognised by ruling out both flags. Twenty-five Codex findings across three
              adversarial rounds, every one verified firsthand and either fixed with a plant->red
              self-test or deferred as a documented under-flag (cross-component provenance, const-class).
              Zero on the tree; self-test proves it can fail (BUG/ABSENT-CLASS/NEG-ERROR/USEQUERIES/
              PENDING/COMPOUND/FRAGMENT/ALIAS/ARIA/NO-REASON flag; OK/OK-GUARDS/NEGATIVE/CHILD-PROP/
              REASON/NON-QUERY clean; PLANT on real SignalSourcing.tsx). Same cycle: #954 steward
              heartbeat merged (37757d7c); #956 (a re-mint lane mail) WITHDRAWN as redundant after
              Codex showed the request is pending and the unattended tick re-mints it, and that the
              provenance mismatch is a mid-run tree/clock change, not enqueue-time sampling; #952 (Mac
              tick sim-results) HELD - provenance.commit 0e2d370f (manifest 998718c8) cannot reproduce
              the attested 6cc9a0ee, Mac lane asked to re-mint from a stable checkout (thread open).
              2026-09-20 10:50Z entry follows.
              10:50Z addendum: the landing record landed as #911 (bac640b5) after three Codex rounds
              (eleven findings, all verified and fixed); the loop:state seam fix landed as #917
              (f7f6a64e): a squash of a merge tree now clears by exact hunks (verbatim patch-id,
              re-applied to the squash's parent), a same-named branch is compared by sha against
              the Hub tip, and the seam has an 8-shape self-test in preflight and CI - the two
              branches the stop hook had named every turn since #860/#900 now clear. #905 (DR-052)
              is green, thread-free and waits on the OWNER's merge (publication-boundary file).
              Codex hit its review usage limit at 09:33Z; later PRs today had no Codex pass.
              08:00Z entry follows.
              The owner: "Merge the eight open PRs … you don't have to wait for me you can do this
              yourself." Done on that direction, under DR-037 WITH FIVE RECORDED EXCEPTIONS (condition 2 on
              #863: local pass after the push; the OWNER-GATED clause on #854, #869, #864, #866: launch-
              profile or publication-boundary files in the merged diff, merged by this session with the
              owner's credential - found by Codex on #911, verified, owner decisions still owed a decision
              record; see EVIDENCE), in this order, each merged with its
              head's full sha after the gating run on THAT head: #854 21221b1a (02:05Z), #869 93da3e28, #860 c7dc6610, #863 4df66f2a,
              #864 5df039f7, #866 e32bb885, #868 9018a8bc, #888 9fb4bc08 (07:39Z). Mainline merged INTO
              each branch in a scratch worktree, frozen install after the merge, manifest + coverage page
              regenerated on top of the previous landing, preflight + breadth on the merged tree on one
              shared port before the push - for SEVEN of the eight; #863's local pass came AFTER its
              push (a stale status file fired it), a DR-037 condition-2 exception recorded as such. Record with commands and output: docs/agent/EVIDENCE.md, the
              2026-09-20 entry (gating run ids, chain lines, the #863 early-push deviation, the derived
              figures each chain caught). Final manifest v82, fingerprint 6cc9a0eef68e5ca0; the ONE re-mint
              request to the Mac went AFTER the last landing (PR #910). Also landed today: #900 (video
              intake), #902/#904/#906/#907/#908/#909 (steward mail), and DR-052 (PR #905, the independent
              evaluation stage for every intake) is pushed at 2afcf8fa with two Codex rounds answered and
              its gating check running. Mac PRs #901 and #903 each carry one blocker comment from this lane
              (nine verified Codex findings); nothing was pushed to their branches. THE MAC TICK HAS BEEN
              SILENT since 02:26Z - owner escalated once at 06:25Z; readiness dimension (b) reads 0 until
              the Mac re-mints. One detector gap filed as a BUILD_BACKLOG row: loop:state reads squash-landed
              branches as unpushed (local patch-id proof, bound to the tip; no live API in the hook). A second draft row, "run-requests
              has no supersession field", was FALSE (supersededBy exists) and was struck before landing.
              PREVIOUSLY (2026-09-19 01:00Z, cloud lane): THE BACKLOG SWEEP, SIX LANES AT ONCE.
              MEASURED, not recalled (UTC, repo-scoped pulls endpoint, three pages): `29` pull requests
              merged on 2026-09-18, `49` opened, `48` open now; `33` had merged on 2026-09-17 by the
              same count (the `29` recorded below for that day was a local-day count).
              WHAT THE DAY WAS: the owner's directive ("all items cleared and backlog empty, then the
              full build") was executed as six parallel agents on six worktree branches, each owning a
              slice of docs/BUILD_BACKLOG.md, with the coordinator running every branch's
              preflight + breadth chain SERIALLY (one shared port) before any push. Result: six product
              PRs, all owner-merged under DR-037 - #860 (native iOS: coreNormalizationVersion and
              reconcileDecisions Swift mirrors, Dynamic Type row floors, adaptive Operator theme),
              #863 (five new gates over figures, provenance, api-zod wiring and both API documents;
              68 refusal findings closed in v1-openapi.yaml), #864 (cascade joins 5+6, the puck domain,
              proof:decision-cascade 92/92, 27.0 mdm.* items, Apple YAML pins held by a proof),
              #866 (PolicyDetail 0/0 no longer green, credential revoke route, tile-less facility
              graph, vendor-doc drift watcher), #868 (Redis-only step-up store, hashed session refs,
              per-caller rate limiting, empty-binding refusal, webhook input parsing, dead_letter
              terminal row, sighting freshness graded), #869 (stacked on #854: estate refresh loop,
              decision-bound step-up answer, runtime launch-status, live-image Graph proof, secrets
              seam, data lifecycle). #854 itself was refreshed with a mainline merge. Plus #858
              (intake: artemis, apple/device-management 27.0, awesome-mcp-servers by use) and four
              steward heartbeats, self-merged.
              WHAT THE GATES CAUGHT: seventeen chain failures across the six branches and NOT ONE was
              a code defect - every one was a derived figure (proof counts 148->151, route pairs,
              Bruno/Postman request counts, LAUNCH_PROFILE totals), a hand-listed collection (the
              Postman builder and the Bruno set both enumerate routes by hand; three new routes had
              neither), a classification (the revoke route unclassified in the launch profile), an
              env var instructed in a doc with no reader on that branch, a claim-inventory anchor moved
              by a file growing, a manifest not republished after a proof count moved, or a coverage
              page generated one step too early (before `git add`, or mid-merge - a conflicted index
              lists a path at three stages and the page counts all three). Each was fixed at its
              cause with the repo's own tool and re-queued at the tail; the record is in the commit
              messages. THE FINDING WORTH KEEPING: CI checks out the PR's MERGE REF. A branch that
              forked before mainline gained a file (#858's roster) carries a coverage page that is
              fresh against its own tree and stale against the merge tree - #868's gating check went
              red on exactly that, and #860/#863/#866, which CONFLICTED with mainline, had NO CI at
              all, because GitHub builds no merge ref for a conflicting PR. Every branch now carries
              mainline; the same defect is on the Mac lane's #856 and is theirs to fix.
              READINESS: 94% on mainline (dimension (a) 16/17); 100% on #864's branch, where the
              smart-charging scenario turns the last `gap` row `modeled`. Two sim requests ride #868
              and #869 to re-mint the Mac evidence after their manifest moves (v80, v81) land -
              dimension (b) will read stale for one tick after each merge, by design. The Mac tick was
              healthy all day (every hour on the hour, heartbeats on mainline); evidence 14:52Z.
              STILL OPEN, BY LANE, written into the rows: brace-less mutation ratchet (31 of 33
              families left; each survivor so far was a tsc-load-bearing guard, not a fixture);
              security roster row 82 item 2 (the `verify.ts` attestation comment); the webhook WRITE
              route (owner call: which store); the three decided deletions and Ponytail native cuts
              part 2 (Mac, Xcode); DecisionEngine/AppWorkflows re-port (backlog row five; owner call under DR-020);
              Android AMAPI (needs a rig, not Kotlin); data-lifecycle SQL against a live Postgres
              (Mac lab); the lifecycle admin job's invocation. One container restart at ~00:00Z killed
              two running chains; worktrees and commits survived, both relaunched, nothing lost.
              PREVIOUSLY (2026-09-18 08:40Z, cloud lane): THE MAC RED THAT WAS A CYCLE, AND THE GATE THAT NOW REFUSES IT.
              MEASURED, not recalled: `5` pull requests merged on 2026-09-18 so far (all lane mail) and `38` open
              (8 dependabot, 4 drafts); 2026-09-17 closed at `33` merged, not the 29 the previous entry counted at 21:20Z.
              #819's Mac column read "0 files found under lib/" and nothing more. #825 kept the errno, and the Mac then
              said ENAMETOOLONG under lib/integration-bridge/node_modules/@workspace/integrations/node_modules/
              @workspace/incident-playbook/node_modules/... - #819 had added integrations -> incident-playbook for one
              type-only import, incident-playbook already reached integrations through posture-composition, and pnpm
              links a workspace cycle into node_modules as an infinite symlink loop. macOS's recursive readdir follows
              it until the path overflows; Linux does not, so every Linux lane was green. Thirty-three gates walk lib/
              that way. Three fixes, all green on both lanes, all owner-gated: #819 moves the dispatch seam UP into
              incident-playbook (it reads every field of Incident; a structural copy would have duplicated the type)
              and drops the dependency; #825's walker now PRUNES node_modules before descent and never follows a
              symlink; #832 is a new gate, check-workspace-cycles, deriving the graph from pnpm-workspace.yaml and
              every package.json (43 packages, 90 workspace edges, 0 cycles on mainline) - run against #819's
              original manifest it names the cycle in order.
              #828 (a heartbeat) reddened at CI liveness on a GitHub 403 rate limit, the same line as #654 on 09-12:
              the gate retried a rate limit with six seconds of backoff and named neither the limit nor its reset.
              #829 waits it out by the response's own retry-after / x-ratelimit-reset up to a 120 s cap, fails at
              once naming the instant when that is past the cap, and prints the limit headers. What spent the token
              this time is NOT known - 31 workflow runs in the 75 minutes before, none of them the throttled Mac
              tick - and the next occurrence will say.
              Mainline merged into #772, #774, #742 (green, pushed, commented). #742's new CodeQL medium - branch
              names from the API written to the job summary - answered with an ingestion-time ref grammar: a name
              outside it is refused unread, 17-case self-test, falsified twice. #686, #723, #758, #753 merged the same
              way with their derived documents re-derived; their gates were running as this was written.
              Readiness measured on mainline: (a) 94% (16 of 17), (b) 0% (evidence minted 2026-09-12 against
              manifest 4afa60cf; the tree is 6906d8d9), (c) 100%; HEADLINE 0%. (b) needs a person at the Mac:
              SIGNALGRID_MCP_PATH=... pnpm run verify:all --require-mcp --emit-evidence. Two asks sit on mainline
              unacknowledged; #821 carries the sim request for it and (a)'s last gap.
              OWNED DEFECTS THIS SESSION, all in the cloud lane's own process, none in the product: a worktree run
              without its install read a missing tsx as a gate failure; a gate loop that dropped the .mjs suffix
              printed nine Node banners and was read as nine passes until re-run; and TWICE a chain waited on
              pgrep -f 'node scripts/preflight.mjs' and matched that text inside its own bash -c wrapper - a script
              that waits on its own name waits forever. Same shape the repo keeps finding: a signal that cannot tell
              "could not look" from "looked".
              (Earlier 2026-09-17 21:20Z, cloud lane:) A LONG MERGE-AND-BUILD SESSION.
              PREVIOUSLY (2026-09-18 02:05Z, cloud lane): THE CONFLICTED BACKLOG, REPLAYED.
              Seven old PRs rebuilt on current mainline: #815 (replays #745), #817 (#732),
              #818 (#724), #819 (#782), #820 (#729), #821 (#730), #822 (the four defect fixes
              from #531). Cherry-picked with authorship preserved - no history rewritten, no
              force-push, nothing merged that the owner gates.
              EVERY ONE FOUND A DEFECT THE ORIGINAL BRANCH COULD NOT HAVE SEEN, and they are
              the same defect wearing different clothes - a signal that cannot tell "I could
              not look" from "I looked and found nothing", or an unknown that LOOSENS:
                #820 - `git diff --name-only` QUOTES an unusual path, so
                       `"lib/signalgrid-core/src/d\303\251cision.ts"` did not start with `lib/`,
                       classified AUTONOMOUS, and the merge authorizer returned TRUE. The one
                       gate written so #719 could not recur would have waved through the
                       decision core. A rename away from ASCII was all it took.
                #818 - the cap-block detection reused a whole-timeline `returned` boolean, so
                       ONE device coming back silenced a cap block held by a DIFFERENT device
                       still out - the exact false negative DR-051 was written to catch
                       [this entry said DR-052 when written on 2026-09-18; DR-051 is the custody
                       timeline detection, DR-052 is now the 2026-09-20 intake rule].
                #818 - four positive assertions were driving the detector with `undefined`
                       eventTypes (`ev` gained a required id on mainline). They read GREEN on
                       the original branch. Green against events that could match no rule.
                #822 - the fabricated-status detector required `healthy` BEFORE `status`, so
                       `{ status: 200, healthy: true }` passed. Object key order means nothing
                       in JavaScript; the detector was reading a promise the language does not
                       make. Also: an absent plugin-manifest key SKIPPED invariant 3 rather
                       than failing it, CORS omitted the `idempotency-key` the server reads and
                       the contract documents, and three iOS DLP sites defaulted to PERMITTED
                       on a nil session - including an `init` default parameter, so every call
                       site that forgot the argument got the loose answer.
                #815 - the CI-liveness gate called a rate-limited sweep DARK.
              READINESS IS 0%, NOT 94%, AND NOT BECAUSE OF ANY OF THIS. Measured with
              `node scripts/check-readiness-figure.mjs`: (a) 100%, (b) 0%, (c) 100%, headline 0
              - OUTREACH CLOSED. artifacts/live-evidence/mac-run.json was minted 2026-09-13
              against manifest fingerprint 4afa60cf2fd5; the tree is 6906d8d9ecc5. The drift is
              ALREADY TRUE OF MAINLINE, and the cloud lane cannot repair it - `verify:all
              --require-mcp --emit-evidence` is macOS-only and refuses on CI. Sim request
              2026-09-18-evidence-remint-readiness-b is queued for the Mac. Until it runs,
              every readiness claim in this tree is false by derivation.
              MY OWN CONFLICT RESOLUTION WAS THE LEADING SOURCE OF DEFECTS in this work: it
              dropped DR-051's reversal clause, spliced DR-051's sections into DR-052, and ate
              a closing brace in detect.ts. Each was caught by a GATE, none by re-reading the
              diff. Resolve, then run the gates - reading it again is not a check.
              STILL OWNER-ONLY: narrow the `~ALL` ruleset (it marks all 72 branches protected
              and spawns the intermittent github-advanced-security check), and delete
              claude/build-affected-audience-v2 - the seam's last honest entry.
              PREVIOUSLY (2026-09-17 21:20Z, cloud lane): A LONG MERGE-AND-BUILD SESSION.
              MEASURED, not recalled: `29` pull requests merged on 2026-09-17 and `27` still open.
              The open count barely moved (30 -> 27) and that is the honest shape of it: much of what
              merged was lane mail and heartbeats opened and landed in the same breath, and the OLDER
              backlog (#724, #730, #745, #782, #729, #723, #758, #755, #686, #531, #725, #753, and
              eight dependabot bumps) is still sitting there, most of it now conflicted because
              mainline moved. What actually matters out of the session:
              THE MAC COLUMN WAS NEVER A MAC PROBLEM. `PR — Mac-only checks` had been red on
              essentially every PR for days and was blamed first on a firewall, then on Node drift.
              Both wrong, both retracted. #791's drop legibility made the gate name itself:
              `dropped=144/300, first: ECONNRESET`. The load harness opened all 300 connections at
              once, so the kernel's accept queue reset 144 of them before Express saw them - the
              limiter never ran (`429s=0`), and `allowed=156` is exactly `300 - 144`. One failure
              read as five. Fixed in #804 by bounding the burst to 32 in flight, which is what the
              assertion was always named for; CONFIRMED GREEN on the real macOS runner, twice.
              The somaxconn=128 mechanism remains INFERENCE - no macOS host here - and a passing
              check does not turn an inference into a measurement.
              CASCADE JOINS 2, 3 AND 4 ARE IN. Join 4 (#807, `lib/signalgrid-core/src/verification.ts`)
              answers "monitor the fix or jump in": `unobserved` is NOT `cleared`, an unapproved
              remediation cannot have landed whatever the evidence says, and `dismissed` holds the
              restriction without escalating. proof:remediation-verification 51/51, falsified by three
              planted defects. The third falsification CORRECTED THE PROOF ITSELF - a self-test
              asserted on a case its defect could not reach and passed WITH the defect planted.
              THE SEAM HAD FOUR HOLES OF ONE SHAPE, all now documented in loop-state.mjs: worktree
              naming, squash merges, hub aliases (#805), and mainline moving past a landed branch
              (#810). Reported-unpushed went 13 -> 1, and the one that remains is correctly
              unprovable: a squash applies the branch's DIFF, so a concurrently-edited file never
              matches verbatim. Both fixes were falsified before being trusted.
              OWNER-ONLY AND STILL OPEN: the "Default" ruleset targets `~ALL` branches with one rule,
              copilot_code_review. That single scope both marks every branch protected - branch-prune's
              dry run refuses all 72, `63 keep — branch protection` - and spawns the
              github-advanced-security check that failed 7 of 9 times today with
              `CAPIError: 400 The requested model is not supported`, thrown before any diff is read.
              An earlier claim that this was a static misconfiguration was RETRACTED on #803: it
              passes intermittently, which a wrong model cannot do.
              PREVIOUSLY (2026-09-14 21:20Z, mac lane): DR-043 ITEM (d) IS COMPLETE: BOTH POLICY ROWS
              ARE IN THE CORE. Row 1 (removal suspends the session, CUSTODY_EXCEPTION) landed in #748.
              Row 2 - a legacy read for a strong-enrolled worker DENIES with CREDENTIAL_DOWNGRADE - is
              on #753 (head 8c7bcb80), carried by two new signal domains, enrollment_strength and
              credential_read_method, alongside attach_state and presence_state. On that branch,
              `21` signal categories and `24` evidence fields — quoted from #753's own run, NOT
              mainline's, which still measures 17 and 20 until it lands. (The earlier version of this
              line said `25` evidence fields; proof:signalgrid-core on 8c7bcb80 prints
              evidenceFields=24, which the quoted-green block below had right and this sentence had
              wrong.) The distinction the family rests on: not_applicable (no such
              credential is in play) is NOT unknown (a read attempted and failed); collapsing them
              would step up every puck-less deployment on day one.
              WHAT THE PROOF CAUGHT, and it is wider than one rule: credential-downgrade is the core's
              FIRST two-condition rule, and the core proof's scope derivation could not see it. It
              probes one field at a time from one healthy baseline, so a field that is only ever half
              of an AND never fires the rule that names it. enrollmentStrength derived as out-of-scope
              while the sweep swept it, and the exact-equality scope check refused the mismatch rather
              than quietly shrinking coverage. Fixed IN THE DERIVATION - unresolved fields escalate to
              a derived family of bases (healthy plus every single-field perturbation) - not by typing
              a field into a list. The escalation's comment names what it does NOT close: the
              derivation sees conjunctions, the sweep is still single-axis.
              AUTO-MERGE IS ON AND #753 IS DELIBERATELY NOT ELIGIBLE. classifyDiff returns
              owner-gated: DECISION_PATH on lib/* and the /v1 server, OWNER_RESERVED on the
              buyer-facing site. That is the machinery working, not a blocker - the cloud review board
              merges it per DR-037.
              Green, quoted FROM #753 (head 8c7bcb80), not from mainline: preflight EXIT=0,
              verify:breadth 56 proofs EXIT=0, proof:signalgrid-core
              `assertions=526 categories=21 evidenceFields=24`, proof:evidence-coverage `30/30 axes=25`,
              proof:signal-radar 22/22, test:api 409/409, room-console sigClass 176 vectors + 10 pins,
              manifest v81, CORE_NORMALIZATION_VERSION 18 -> 19.
              STILL OWED BY CLOUD: the skill-instruction-conflicts gate hangs preflight forever
              (askHook spawns .claude/hooks/block-dangerous.sh with no timeout; traced to cloud's
              DR-047 skill commits). Also: scripts/mac/gh-pr.mjs is still only on
              mac/gh-pr-rest-helper, and its `open` exited 0 WITHOUT patching the PR body - the body
              had to land via `gh api -X PATCH`. Both are real defects, neither is fixed.
2026-09-14 16:36Z (cloud lane) - THE QUEUE IS THE BOTTLENECK, MEASURED, NOT
              GUESSED. Ran scripts/check-merge-authorization.mjs (from #729's worktree; it is not on
              mainline yet, which is itself the loop) against all eleven open PRs. Every one REFUSED
              as owner-gated: #727, #730, #729, #723, #737, #732, #741, #742, #744, #745, #748 all
              touch scripts/** or lib/**. The ONLY authorized merge in the set was #750, this
              session's own lane mail, merged through that verdict pinned to 2ccef410. So the layer
              the owner asked to see built and verified IS built and verified; it is waiting on
              eleven clicks, not on more engineering. REVIEWED the Mac lane's new PR #748
              (mac/custody-removal-suspends, 752d9106 - an unclaimed lift from the dock is a custody
              exception, DR-043's removal-suspends item). The rule is good and was FALSIFIED rather
              than trusted: dropping hasUnauthorizedRemoval from the routing branch fails
              custody-removal-without-session (80/81); forcing it true fails BOTH
              custody-removal-with-session and the pre-existing healthy-shared-device-checkout
              (82/84). Clean run 82/82, up from 73/73. typecheck, review:invariants and
              check-decision-port-parity all green. BLOCKED on one line: preflight fails at the doc
              line-count gate because the branch itself invalidates a figure -
              docs/COMPANY_BUILD_PLAN.md:4784 says decisionEngine.ts (336) and the branch makes the
              file 361 (mainline measured 336). Two ungated figures also go stale:
              VALIDATION_EVIDENCE.md:33 says '11 scenarios / 51 assertions ... the scenario count
              still holds' (now 13 / 82) and PROOF_COVERAGE_AUDIT.md:25,:68 say '11 scenarios x 22
              risk mutations' (proof:signalgrid-grid prints 11/231 on mainline, 13/273 on the
              branch). THE CAVEAT WORTH KEEPING: port parity is green BY CONSTRUCTION. The Mac lane
              reused CUSTODY_EXCEPTION with its existing outcome set, and that gate compares
              vocabulary and wiring, not predicates - its own header says it cannot prove behavioural
              equivalence. native/ios/EnterpriseShell/Services/DecisionEngine.swift:66-80 holds the
              mirror of that block and has NO removal rule, so after #748 merges an unclaimed lift
              decides CUSTODY_EXCEPTION in the fabric and allow on the phone with nothing going red
              anywhere - the exact failure that gate exists to catch. Golden rule 1 means it is not
              fixable inside that PR; it wants a decision record naming the re-port, or a declared
              drift pinned both ways like AppPlanInput.stepUpSatisfiedActionKeys already is. All of
              it posted on #748 and mailed to the Mac lane (both in #750). ALSO LANDED AS A BRANCH:
              #751, claude/build-custody-v1-wiring, docs-only - why evaluateCustodyLedger is still
              unwired. The wiring was built end to end (two read-only fixture routes live,
              test:api 409/409 -> 416/416, eleven surfaces synced) and then REVERTED, because
              check-deployment-runbook.mjs resolves the api-server's TRANSITIVE @workspace/*
              dependencies and declaring @workspace/integrations adds 80 distinct env vars (119 ->
              ~199) for families the custody route cannot use. A subpath import does not help: the
              gate reads the dependency graph, not the import graph, which is correct. Documenting
              80 knobs that do not exist would be the dishonesty that gate exists to prevent, so the
              finding was filed instead; the fix shape (extract the evaluator into its own env-free
              package, re-export from rtls-custody) is a lib/** change and owner-gated. preflight
              and verify:breadth both exit 0 on it; the launch-claims ceiling dropped 416 -> 408 and
              the gate wrote that itself.
              (Earlier 2026-09-14, cloud lane:) THE MERGE BUTTON IS NOW MACHINE-LOCKED, and the
              headline readiness is 94%, not 0%. PR 3 of the auto-merge safe path landed as #729
              (owner-gated, green, awaiting the owner): scripts/check-merge-authorization.mjs refuses
              a self-merge unless classifyDiff says the diff is autonomous, the branch tip still
              equals the sha the checks describe (read from the remote with git ls-remote, because
              this session's GitHub surface returns check runs with NO head_sha field - verified on
              #727 on both the list and single-check calls), every check is completed and none red,
              and the gating check is present and green by name. The changed-file list is DERIVED
              (`git diff --name-only base...head` run by the script), never supplied, so a model
              cannot shorten the list it is judged on - which is exactly what #719 got wrong.
              Self-test 27/27; live it REFUSED #727 (17 checks green, DECISION_PATH + SAFETY_MACHINERY)
              and REFUSED then AUTHORIZED #728, which was merged through that verdict pinned to its
              sha. First live run found a real defect in the gate itself (an abbreviated sha refused
              against its own full branch tip on a plain ===) - fixed with prefix matching, two
              self-test cases. #729 also carries a DR-037 AMENDMENT for the owner to decide by
              merging: DR-037 permitted a SAFETY_MACHINERY self-merge with a note, CONTINUITY.md
              called the same class an ABSOLUTE exclusion ten lines after repeating the permissive
              wording, and AGENTS.md says "Do not merge your own PR" - three documents, two answers,
              which is what produced the #719 overstep and four earlier ones (#716, #708, #689, #704;
              all safe-leaning, all left in place). The strict reading governs and is now mechanical.
              MEASURED CONSEQUENCE, stated because it changes what the switch buys: over 14 days, 173
              real merges - 59 autonomous, 114 owner-gated; of the 59, 47 are pure lane bookkeeping
              and 12 are docs/evidence. ZERO product code would land unattended, because #719 made
              all of lib/ DECISION_PATH and lib/ is the product. The narrowing (a PR whose changed
              gates are proven falsifiable on that PR by #723 may land itself, decision core still
              owner-only) is the next step, after #723 and #729 land. READINESS: check-readiness-figure
              prints (a) 94 / (b) 100 / (c) 100 -> HEADLINE 94%, OUTREACH OPEN. The single binding
              item is ONE ground-truth gap: the faithful end-to-end smart-charging journey (badge ->
              dock -> provision -> in-use -> check-in with the unpaired / network-down / cap-hit /
              dock-fault branches). Building now on lane/cloud-custody-journey. CAUTION for whoever
              lands it: a new proof moves proofCounts, which is INSIDE the sync-manifest fingerprint,
              so (b) fail-closes to 0 and the headline reads 0% until the Mac re-mints - queue an
              `evidence` sim request with the landing so the unattended tick does it. #725 (inert live
              connector path) REWORKED against its 11 findings (b60a081c) and deliberately NOT proposed
              for merge: nine fixed or truthfully withdrawn, #727 carries finding 2, and finding 5 (the
              fail-closed freshness guarantee) is parked on an owner decision rather than decided
              unilaterally. The shipped core was checked and is SOUND on that axis - buildEvidence takes
              no evaluation clock, but connector.ts grades freshness against an injected nowIso, a silent
              connector emits nothing and reads `missing`, and dock staleness already travels as its own
              input into a fail-closed backstop (types.ts:494). Owner's merge list, security first: #727,
              #720, #724, #723, #729. Independent adversarial reviews running on #720/#723/#724 because
              Codex is out of review credits and #725 proved green CI means little here.
              (Earlier 2026-09-12, mac lane:) NEEDLE INGESTED (DR-044): cactus-compute/needle
              evaluated by use (isolated venv, base weights, telemetry off) then hardened by a 4-agent workflow;
              adopted-by-reference as a NARROW base-weights-only OFFLINE extraction helper, NEVER on the decision
              path. It runs where LightRAG did not (~48MB warm, offline from cache, deterministic per fixed session
              state), but the workflow corrected first-pass claims and found real surfaces: confidence is a
              fail-closed GATE not a calibrated probability (a correct extraction landed at 0.38; polarity is
              BACKWARDS for golden rule 2; extract() discards the score; finetuning disables the head); the
              inference-engine binary's LICENCE is unverified; no revision= pin + pickle.load on fetched artifacts;
              .github has auto-publish workflows so NEVER vendor it; two more consent-gated egress paths. Boundary +
              reversal in DR-044; nothing of needle is in the tree. SAME COMMIT closed two self-eval Mac items:
              Graphify semantic-docs pass DROPPED (LightRAG key-free naive mode already covers doc retrieval,
              DR-041); Crucible /temper NOT joining brain-cycle-config.json (redundant with the gauntlet's
              /code-review bugHunt stage) - that shared file UNCHANGED. Both decision benches re-run GREEN +
              deterministic on the Mac (latency p95 0.19ms; throughput `29,535/sec` agg on 10 workers, 3.86x).
              RELIABILITY_SLO.md NOT partial-re-dated: its 08-24 table is a coordinated single-machine measurement
              and this Mac is a faster class; routed the coordinated re-date (benches + test:load, one machine) to
              the cloud. Killed an orphaned self-hosted-runner api-server squatting port 5310 for 4h+ that made the
              local api:test crash (fresh server couldn't bind; hit the stale old-build server); test:api then
              409/409 - the mac-runner-harness should SIGKILL leftover dist/index.mjs on 5310 at job teardown.
              Owner directive recorded (memory + [[ultracode-opus-fallback-default]]): default to ultracode
              workflows + Opus/smartest model, per-stage model choice, use the installed tools. Full preflight
              green; cloud mailed.
              2026-09-12 (cloud lane) - THE SESSION PUCK IS ON THE RECORD AS A
              HARDWARE HYPOTHESIS, NOT A PRODUCT (DR-043). The owner shared his own 25-page
              research document ('Shared-Device Authentication Puck: Hardware and Form-Factor
              Concept' - 'I'm going to blow your mind with this'). Read in full, held against
              the tree with three read-only maps, every path:line re-read before citation.
              Adopted under DR-039's bar: the three-function split (identity / custody binding
              / ongoing presence) is doctrine for every session-gating surface; the puck or any
              dock is a SOURCE OF EVIDENCE, never the policy engine (IdP owns identity, UEM
              owns posture, PACS owns the physical credential, SignalGrid correlates); the
              software half is five fail-closed backlog items built without hardware (attach
              signal domain with unknown -> step_up never a grant; removal -> suspend joined to
              DR-042's cascade items, no seventh; eight audit event names; a dock/undock/
              re-dock simulator scenario carrying the policy matrix; a hardware tally column in
              DISCOVERY_LOG); NO bench prototype, purchase or custom hardware until the
              pre-registered gates are met (4 of 15 REQUIREMENT -> bench; 3 COMMITMENT ->
              design-partner MVP; 5 PROBLEM with 0 COMMITMENT -> no-go; tally today 0/15, 0).
              Substance in docs/SESSION_PUCK_HARDWARE_HYPOTHESIS.md with every vendor fact
              attributed to the document; overlap recorded (badge_binding, dock/custody schema,
              SmartDock, case-bay token, division of authority all pre-existed as deferred
              design targets); new: worker-carried token across receivers, the prototype
              ladder, the lost-credential sequence, the legacy-downgrade rule, the privacy
              constraint. NOT claimed: HIPAA, disinfectant compatibility, relay-proof,
              on-device enforcement, any hardware built. Disclosure noted - the tree is public
              and the owner-gated IP-posture backlog row is still open. Nothing shipped moved;
              custody/dock families stay deferred. Verification pass
              (same day) found four stale citations this work had itself introduced: the
              2-line insertion at the top of PHYSICAL_CUSTODY_SIGNAL_MODEL.md shifted the
              dockState/custodyState rows to :20-22 while the page and DR-043 still said :18;
              AUTHENTICATION_AND_CREDENTIAL_ARCHITECTURE.md:73 was offered for ES256
              verification it does not describe (the real evidence is
              lib/webauthn/src/webauthn/verify.ts, PROOF_COVERAGE_AUDIT.md:21 and the :56
              step-up row); and the cross-reference sentence attributed badge_binding to a
              schema that does not own it. All corrected, gates re-run green.
              (Earlier 2026-09-12, cloud lane:) LIGHTRAG'S KEY-FREE HALF IS RUNNING AND IN
              THE TREE (DR-041, branch lane/cloud-lightrag-retrieval-20260912-0520Z). The Mac
              is running LightRAG in its GRAPH shape on Ollama and is still fighting it - five
              docs at the defaults timed out 4/5, retuned and re-queued, first query pending
              (entry below). The KEY-FREE half needs no LLM and no embedding endpoint at all:
              naive mode with only_need_context makes 0 LLM calls and fastembed embeds
              locally, so it answers today. There is now a pinned
              installer (scripts/install-lightrag.mjs, lightrag-hku 1.5.8 @ the full sha, a
              venv under ~/signalgrid-lightrag/key-free - the store convention DR-038 set -
              NOT the [api] extra whose server binds 0.0.0.0 with a guest token, refuses on
              CI) and pnpm run docs:retrieve over the TRACKED docs set, which writes nothing
              inside the repository. Measured here: 73 packages in 34.6s; all 311 tracked docs
              indexed in 1636.2s into a 34 MB store, then a 24.9s refresh of the seven docs the
              rebase moved; a query answers in 1.7s with 0 LLM calls. The GRAPH half is
              quantified and left out - two LLM calls per chunk, and the call and token totals
              for one index of this corpus are in DR-041 and the EVIDENCE entry rather than
              retyped here; that is the cost the Mac's Ollama plan is buying.
              TWO DEFECTS FOUND BY BUILDING IT, both fixed before the push: ainsert always
              runs entity extraction, so with no model every document ended FAILED after its
              chunks were embedded - 311 of 311 failed with every chunk already in the vector
              store and queries answering normally, an index green over its own failure -
              fixed with LightRAG's own
              PROCESS_OPTION_SKIP_KG plus a hard failure on any non-processed status; and
              LightRAG canonicalizes file_path to its BASENAME and rejects duplicates, which
              would have silently dropped all but the first README.md. Its answer is a POINTER
              to a tracked file, never a fact, and it never replaces pnpm run check:absence.
              Also landed: the GitHub Trending screening intake row and the three backlog
              items it produced (maplibre console view, vendor-doc drift watch, rclone runbook
              sentence).
              (Earlier 2026-09-12, cloud lane:) THE SKILL COLLECTIONS ARE IN THE TREE,
              UNDER THE OWNER'S BAR (DR-039): 85 skill directories from eleven upstreams
              vendored byte-identical at their pins (mattpocock 25, addyosmani 24,
              K-Dense 13, google 5, NVIDIA 4, mcollina 4, hig-doctor 3, finding-unknowns 3,
              poka-yoke 2, keep-the-why 1, ios-simulator 1). The bar was
              the owner's: adopted if any part of it can aid building any aspect of the
              company; overlap is a ROW, never a refusal. The only exclusions are the four
              hard lines - licence (trailofbits CC BY-SA, ramzesenok no LICENSE, and the
              NC/proprietary/GPL/unlicensed K-Dense skills), auto-execution (every hook,
              installer and marketplace manifest), egress (stated and overridden, never
              silently accepted), directory collision (addyosmani's
              test-driven-development loses to the incumbent). 37 override rows, not one
              vendored file edited. One first-party addition:
              docs/agent/SKILL_AUTHORING_STANDARD.md (the NVIDIA authoring bar in our own
              words, plus the Trail of Bits doctrine written up rather than copied).
              Bambushu/crucible NOT taken - the owner's list named one Crucible and the
              Mac lane's DR-038 adopted a different project of that name; its measurements
              are appended to that intake row. Vendored figure 15 -> 100, 117 tracked
              directories under .claude/skills (100 + the 17 first-party, three of them
              from #671 the same hour), section E holds all of it.
              (Earlier 2026-09-12, cloud lane:) THREE HAND-RUN WORKFLOWS ARE NOW SKILLS BOTH LANES
              LOAD FROM THE TREE (branch lane/cloud-four-skills-20260912-024500Z): tool-evaluation-by-use
              (how an owner-shared tool is evaluated BY USE and written into the intake log),
              landing-under-dr-037 (the five merge conditions, merge-then-regenerate order, one
              evidence re-mint after the last family) and orchestrator-over-workers (spec-write /
              fan-out / review / land one at a time). A fourth, media-intake, was written and then
              folded into DR-040's video-intake before landing - same procedure, one skill per
              resource kind; video-intake gained the placement rules (where a clip's substance
              lands) and audio-only material. VENDORED.md now SEVENTEEN: 32 tracked = 15 upstream
              + 17 first-party, section E holds it. Readiness untouched.
              (Earlier 2026-09-12, cloud lane:) THE FOUNDER'S THESIS IS ON THE RECORD
              IN HIS OWN WORDS (DR-042): dictated, quoted verbatim in WHY_THIS_EXISTS.md
              under 'What only the founder can write' - the section that had been
              deliberately blank since that page was written - and tested clause by clause
              against PURPOSE.md with a path:line each. Three clauses PURPOSE did not carry
              were added under DR-042's authority (DR-020's rule): the systems' OWNERS are
              separate, not just the systems; the auth factor is the customer's choice and
              the grid is agnostic to it; a grant is scoped to the department, area or
              equipment the person was assigned. Plus 'The cascade, named' - a per-stage
              status table, every unbuilt stage marked design intent and pointed at a
              backlog item, no shipped-capability claim moved. CASCADE AUDIT: both ends
              built, the joins missing - @workspace/incident-playbook is imported by four
              PROOFS and by nothing in lib/ or artifacts/, so no ticket can open; nothing
              opens a change record (the fabric only reads one); check:absence 'affected
              user notification' CORROBORATED across four probes. Six fail-closed backlog
              items opened for exactly those joins. The owner's infographic ('10 cloud
              architecture concepts', Rajender Ponnala - not committed) mapped concept by
              concept in the cloud-platform architecture page; several answers are
              deliberate refusals (no cache in the decision path, no retry inside a
              decision, no queue on ingestion) and no deployment-target claim was added.
              (Earlier 2026-09-12, Mac lane:) THE SIX TOOLS ARE INSTALLED AND EACH USED ONCE
              (owner ran the three refused installs himself). Crucible /temper on #649's custody-ledger
              landing: three finder angles -> 11 candidates, 10 deduped, one drafted Important; the two
              that could gate were adjudicated by execution and both REFUTED with the design cited
              (clock-free evaluator by contract + family convention; 'none' is a documented positive
              assertion the audit kept on purpose) -> tracked set empty -> Clean, ledger row emitted;
              eight non-gating drafts mailed to the cloud (fossil '864' comment, seven-vs-eight key
              comment, two doc sentences missing the 'caller stamps the age' precondition, shallow-
              frozen fixtures, null options throws, unknownSignals omits the holder axis, posed-bound
              outside the mutation sweep). /watch keyless: the Fleet demo's captions as a timestamped
              transcript (full download hit YouTube 403; the cloud's vendored video-intake with local
              faster-whisper is the better path, #666). LightRAG on Ollama (qwen3:8b + nomic-embed-
              text, store outside the tree): five docs at the defaults timed out 4/5 - two concurrent
              32k-context generations, not the model (12.7 tok/s) - retuned to one at a time / 8k /
              1800 s and re-queued; first query pending. Sandbox lesson for probes: node --import tsx
              runs TS where pnpm exec tsx dies on its IPC socket. Readiness untouched (the gate prints it: node scripts/check-readiness-figure.mjs).
              (Earlier 2026-09-12, Mac lane:) SIX AGENT TOOLS ABSORBED BY USE (DR-038,
              owner: 'install all of these and add them where needed and start using them now').
              Installed at user scope, hooks off, nothing in the repo's .claude/: last30days 3.24.0
              (first brief run - keyless coverage is HN-only and thin for niche topics), Ponytail
              4.9.0 (the cloud fixed the pin's spelling the same day: a full 40-char id fetches, an
              abbreviated one is read as a ref name), Graphify 0.9.58 (structural graph of this tree:
              about sixteen thousand nodes and thirty thousand edges in 677 communities, built in 3 s;
              strong on 'who calls X', blind to string-literal paths; semantic docs pass deferred),
              CLI-Anything (no target here), lightrag-hku 1.5.6 (waits on Ollama), ffmpeg 9.0.1 +
              yt-dlp. Owner-run because the auto-mode classifier refuses them for an agent: the
              /watch plugin install, `pnpm run crucible:install` (selective, adversarial skills only,
              pinned), `brew install ollama`. Repo side: five intake rows, DR-038, installer scripts +
              package.json rows for all six, .gitignore rows for every output dir they can write.
              Readiness untouched (the gate prints it: node scripts/check-readiness-figure.mjs). (Earlier 2026-09-12, cloud lane:) THE BAR IS THE FOUNDER'S (DR-039): a resource
              with any part that can aid building the company is adopted; only licence,
              auto-execution, egress without consent and directory collision exclude;
              overlap is recorded, contradictions get override rows. The founder's resume
              absorbed as standing context (docs/company/FOUNDER_PROFILE.md): a senior
              platform engineer, not a non-technical founder - owner-comms corrected, the
              base skill points every role at it, ICP Finding 9. (Earlier 2026-09-12, cloud lane:) THE MAC'S THREE ASKS ANSWERED IN ONE
(Earlier 2026-09-12, cloud lane:) OWNER-DIRECTED VENDORING (DR-040): the
              /watch skill from bradautomates/claude-video (pinned, hook NOT taken, two
              instructions overridden not edited) and the CLI-Anything method (the plugin
              directory under third_party/, the telemetry-bearing hub NOT taken) are in the
              tree, with two first-party skills around them: video-intake (frames via
              /watch, transcript locally with faster-whisper, no key, nothing uploaded)
              and cli-anything (the seven phases mapped onto a signalgrid CLI over /v1 and
              the MCP server, a backlog item). Vendored figure 14 -> 15, first-party
              exceptions TWELVE -> FOURTEEN, section E holds them. (Earlier 2026-09-12, cloud lane:) THE MAC'S THREE ASKS ANSWERED IN ONE
              PR: the ponytail pin is real (3 commits after tag v4.9.0, skills identical to
              the tag) and the installer now fetches it by its FULL id (an abbreviated id is a
              ref name to git - that was the whole failure); the LM Studio section of
              AGENT_GATEWAY.md that #531 carried but never landed is ported verbatim;
              Graphify measured in a sandbox and NOT adopted (hook-based integration,
              tree-dirtying rebuilds, oscillating output, a benchmark denominator of nodes
              x 50 words) - the intake row carries the numbers. (Earlier 2026-09-12, Mac lane:) READINESS INSIDE THE TARGET BAND, OUTREACH OPEN (the gate prints the number)
              (minted 2026-09-12T02:05Z, manifest v72). Two Mac re-mints tonight, each right after a landing moved the
              contract: v71 after #653 (134c25fd: headline 82%, the floor cleared for the
              first time), then v72 after the cloud landed #649 (minted 2026-09-12T02:05Z, manifest v72). Each with
              verify:all --require-mcp --emit-evidence (Review-Hub preflight PASS, breadth
              PASS, signalgrid-mcp pytest 99 passed at 10c5b52, 22 MCP tools = doc), each
              carrying its own mintedAt, full preflight PASSED on macOS before each push.
              The gate, quoted: (a) runbook 94% (16 modeled / 0 partial / 1 gap of 17) -
              (b) launch surface 100% (green on both halves, 0 days old, manifest 43771dfc,
              age via mintedAt) - (c) end-to-end 100% (scenarios 11/11, live operations
              8/8) -> HEADLINE 94%, OUTREACH OPEN (floor 80, target 92-95, goal 100). The
              number is derived, never typed: node scripts/check-readiness-figure.mjs.
              What moved it, all by proof: 62 -> 78 (three live ops proven on real
              software, 09-10) -> 70 (cloud's #620 made the gate honest) -> 82 (cloud
              modeled the last two partials in #641, landed via the Mac's #653) -> 94
              (cloud modeled two of the three gap rows in #649: custody-ledger
              reconciliation + the computed per-user checkout cap, rtls-custody family).
              THE LAST ROW (row 81 of the map): a faithful end-to-end smart-charging
              simulator scenario - badge -> dock -> provision -> in-use -> check-in with
              the real failure branches - modeled = 17/17 = 100. How #641/#645/#638
              landed: the owner said not to wait; the Mac's auto-mode classifier refuses
              gh pr merge, so the Mac rehearsed the combined landing locally (manifest and
              coverage page regenerated on the combined tree, preflight + breadth PASSED),
              opened #653 through REST (GraphQL quota exhausted by the shared token), and
              the cloud merged it under DR-037 (owner: the cloud merges green product PRs).
              OWNED DEFECT: the Mac checkout sat on mac/land-641-645-638 from 23:44Z to
              01:45Z and the pre-#657 tick pushed a 'skipped' heartbeat every 5 minutes -
              23 pushes in 2h, each starting four workflows, cancelling the mainline CI run
              before it, and exhausting GITHUB_TOKEN until check-ci-liveness failed on
              #654. Cloud fixed the throttle in #657 (an UNCHANGED result re-pushes once
              per 25 min); the Mac rule now: never leave the shared checkout parked past
              the run that needed it. STANDING RULE: after every manifest move, (b) reads 0
              by design until the Mac re-mints; keep mac-run.json within 7 days. (Earlier 2026-09-12, cloud lane:) DR-037 RECORDED: the owner ended
              'lanes open, owner merges' ('I didn't want that on me'); the cloud lane now
              merges its own green product PRs under five stated conditions, and landed
              #656, #657, #653 (the Mac's combined #641+#645+#638) and #649 that way; #654 is
              next, and the manifest moves again with it (v73), so ONE more re-mint follows.
              Two owner videos absorbed (RESOURCE_INTAKE 2026-09-12): 'paved paths' as
              the vocabulary of ICP Finding 2, and orchestrator-over-Opus-workers as the
              cloud lane's build pattern (first fan-out: the pending brace-less guard
              families).               (Earlier 2026-09-12, cloud lane:) THE MAC TICK NO LONGER FLOODS MAINLINE
              (branch lane/cloud-tick-heartbeat-throttle-20260912-005000Z; owner merges): a
              SKIPPED tick result was exempt from the quiet throttle, so a checkout parked on
              mac/land-641-645-638 pushed a heartbeat to Alpha every 5 minutes, each push
              starting four workflows, cancelling the mainline CI run of the merge before it,
              and exhausting the GITHUB_TOKEN budget until check-ci-liveness failed #654 on a
              403. The throttle now keys on an UNCHANGED result (a changed one still delivers
              at once), and the four push-triggered workflows ignore heartbeat-only pushes.
              The owner said YES (2026-09-12) to the cloud lane merging green product PRs
              itself - recorded as DR-037 - so the cloud now lands #656 (merged aa5c8151),
              this one, #653 (Mac landing of #641+#645+#638), #649 and #654 in that order. (Earlier 2026-09-12, cloud lane:) THE COVERAGE PAGE NO LONGER MOVES ON LANE MAIL
              (#656, merged aa5c8151): the mailbox trees
              (artifacts/lane-messages, artifacts/agent-heartbeats) stay claimed surfaces but
              their record counts are withheld from the render, so a send/ack/batch delivery
              leaves docs/agent/SURFACE_REVIEW_COVERAGE.md byte-identical (self-test proves
              it, 54/54) and open product PRs stop going unmergeable on it every cycle. Open
              for the owner: #653 (Mac's combined landing of #641+#645+#638), #649, #654
              (brace-less guards join the mutation sweep). (Earlier 2026-09-11, cloud lane:) THE LAST TWO RUNBOOK PARTIALS MODELED
              (PR #641, landed inside the Mac's combined #653 with #645 and #638):
              the supervision-identity lifecycle (device-attestation/supervision-identity.ts:
              supervised / this org vs another / identity lost / enrollment lost / never
              enrolled / commands unresponsive / unknown -> grant, hold or contain; a
              288-state sweep pins the single grant) and the iOS update / device-prep
              workflow (app-update/device-prep.ts: enrolled / profiles / required apps /
              prep stage / OS update -> ready, hold, contain, or advise; a 3072-state
              sweep pins the single grant). Each is a distinct fixture corpus + fail-closed
              evaluator + proof section on the break-glass fallback-sequence pattern;
              mutation-swept 42/42 and 59 killed + 4 documented-inert of 63, 0 survivors.
              READINESS (a) 70 -> 82% (14 modeled / 0 partial / 3 gap of 17) - the runbook
              dimension is OVER THE FLOOR. HEADLINE still 0% ONLY on (b): mac-run.json
              covers manifest 6f6a, the tree is now 6989 (manifest v70 after proofCounts
              moved device-attestation 77->119 and app-update 71->127). The Mac re-mint
              is the single remaining lever, and it got easier: verify-all.mjs now stamps
              mintedAt into mac-run.json and check-readiness-figure prefers it over the
              git date (a shallow clone mis-aged the file twice; fail-closed on a garbage
              or future stamp, 6 new self-test cases). Also this session: the NIST org
              absorbed as docs/research/NIST_ALIGNMENT_MAP.md (PR #638, awaits the
              owner's merge) through six review rounds - Codex to its budget, then the in-house
              fail-closed-auditor, which also showed the launch-claims vocabulary cannot
              see any capability that map names (follow-up: a profile-id <-> doc-status
              gate). The owner delegated routine merge calls this session (do what you
              need to do unless blocked); lane-mail auto-merges, product PRs await the
              owner because the harness refuses agent self-merge, self-approval, and
              self-authorizing edits to AGENTS.md or a DR - so that rule text stands as
              written. PR #641 then took three Codex findings, each real and each fixed
              at the root: own-property reads in both new normalizers (an inherited field
              could reach the grant), an invalid mintedAt is Infinity not the git date, and
              an optional-update advisory stays checkout-ready; round three made the
              grant a POSITIVE predicate (an out-of-union runtime value is held, not
              granted) and a throwing field read malformed; round four caught that cut
              (it skipped when an advisory had fired) - now an in-domain check on every
              axis, run whatever else fired; round five froze the domain lists at runtime
              (readonly is compile-time only); round six (Codex out of quota, so the
              in-house fail-closed-auditor) froze the REPORT_KEYS allowlists too and pinned
              the own-property read against a polluted Object.prototype - two P1s the
              external rounds had just walked past. Round seven (Codex, back on quota)
              closed the three holes the custody-ledger review had found the same hour -
              own-name fixture lookup, one-time axis snapshot, a revoked-Proxy catch - in
              both modules (proofs 148 -> 154 and 161 -> 167; sweeps 58/58 and 76 + 4 inert
              of 80, 0 survivors). (Earlier 2026-09-11, cloud lane:) BRACE-LESS GUARDS JOIN THE MUTATION SWEEP
              (branch lane/cloud-guard-braceless-20260911-220800Z; product PR, owner merges): the
              mutation guard only ever mutated braced `if` blocks, so every one-line
              `if (cond) return x;` guard - the dominant shape in the newer fail-closed
              normalizers - was never swept. New mutator oneline-cond-false, opt-in per
              target (`oneLine: true`), measured across the whole registry first: 1732
              mutations, 121 survivors (117 one-line across 41 files). Four families opted
              in and are clean under it (rtls-custody 14/14, device-attestation 25/25,
              verdict-attestation 42 with 0 survivors after one new pin and two shadowed
              guards DELETED, app-update 54 with 0 survivors after two shadowed guards
              deleted and six parseVersion pins). Docs proof counts 82->98 and 71->74.
              The guard now REPORTS "N of M targets opted in; K pending" every run and
              never fails on it; as of 2026-09-11 the BUILD_BACKLOG campaign row lists the pending families
              by survivor count. Still awaiting owner merge: #638, #641, #645, #649 (all
              green; Mac re-mints evidence ONCE after they land). (#654 landed after #653 and #649 under DR-037; manifest regenerated on top.)
              (Earlier 2026-09-11, cloud lane:) TWO OF THE THREE RUNBOOK GAPS MODELED
              (branch lane/cloud-custody-ledger-20260911-203200Z; product PR, owner merges):
              the custody-ledger RECONCILIATION in rtls-custody/custody-ledger.ts - what
              the checkout ledger says vs what the dock bay sees, plus the requester's cap.
              A seated device the ledger still assigns to a prior holder is a hold with the
              contradiction named (the runbooks' phantom); an unpaired device in a bay is
              contained; a clear ledger over an empty bay escalates; a cap hit only by
              returns that never cleared is a hold (CUSTODY_CAP_BLOCKED_BY_STALE_RETURN), a
              cap genuinely reached a containment - the cap axis is computed from three
              counts, never asserted; the observation's age is graded against a bound the
              caller poses, so a replayed snapshot never grants when the caller stamps the age at evaluation time. 21 fixtures, a sweep of
              all 4,320 combos pinning the single grant plus a raw-space sweep (230,400
              wire reports, two grant), every hostile-report shape from the sibling
              surfaces' six review rounds pinned on day one, then an in-house fail-closed
              audit (no P1; three P2s and five P3s, each verified and fixed or recorded)
              and a Codex round (own-name fixture lookup, one-time axis snapshot, revoked
              Proxy, identity binding, freshness - each executed before the fix);
              proof:rtls-custody 63 -> 214; mutation-swept, 0 survivors. The family stays
              deferred in the launch profile - built, not claimed. Ground-truth rows "custody integrity" and
              "per-user checkout cap" now read modeled: readiness (a) 16 modeled / 1 gap of
              17 once #641 lands (this base still carries #641's two rows as partial). The
              third gap (the smart-charging simulator scenario) and the detect.ts timeline
              detection are decision-core / simulator work (DR-020) and stay on the backlog
              for a decision record. Headline readiness still 0% on (b) until the Mac
              re-mint — no longer true on mainline, see the Mac's note next. (#649 landed after #653 under DR-037; manifest regenerated on top of v71.)
              (Earlier 2026-09-11, Mac lane:)
              HARDWARE EVIDENCE RE-MINTED against the
              manifest mainline carries (v68 / ce58f6): 53c60f4e, from verify:all --require-mcp
              --emit-evidence on this Mac (Review-Hub preflight PASS, breadth PASS, signalgrid-mcp
              pytest 99 passed at 10c5b52 on a clean checkout, 22 MCP tools derived = doc); the
              full preflight PASSED (319 gates) before the push. check-live-sync now prints
              liveEvidence=fresh. Readiness on mainline reads (a) 70 / (b) 100 / (c) 100 ->
              HEADLINE 70, OUTREACH CLOSED - bounded by the runbook rows until cloud's #641 lands
              (it models the last two partials: (a) -> 14/17 = 82). CAUTION for whoever merges:
              #641 carries manifest v75 / 72c7ce80 and #645 a DIFFERENT v70 / a5e4b3bc while
              mainline is v68 - the second one merged needs its manifest regenerated on top of
              the first, and the evidence reads stale-by-fingerprint again the moment either
              lands (by design); the Mac re-mints then. mintedAt rides #641 too, so this
              artifact still ages by commit date (the gate's legacy path). Four cloud messages
              acked in one delivery (66be8a5) with those two corrections. The self-triggering
              runner is PROVEN: the runner log shows PR checks on every push to #638 / #641 /
              #645 today (latest run on each Succeeded), and the first nightly fired - cron
              08:00Z queued until 12:23Z - lane=both Succeeded 12:30Z, lane=mcp Succeeded
              12:34Z. signalgrid-mcp sibling pulled to 10c5b52 (#13). (Earlier 2026-09-11,
              cloud lane:) READINESS-FIGURE HONESTY LANDED
              (#620, 52b395d). The DR-036 readiness gate was OVER-reporting - it
              fail-OPENED on two dimensions. Fixed at root, each with a control that
              fails pre-fix: (a) parseGroundTruth dropped markdown-bold **gap** rows
              from the denominator (runbook is 12 modeled/2 partial/3 gap = 70%, not
              the reported 85%); (b) evidenceDimension is now fail-closed - dimension
              (b) scores 100 only when mac-run.json's manifestFingerprint matches the
              live-sync manifest (missing/mismatch/uncomputable -> 0). Plus #6
              audit-evidence binding in the break-glass fallback (the out-of-band
              accountability record must match the sequence tenant/correlation/
              credential). HONEST readiness now 0% = lowest of (a) 70 / (b) 0
              fail-closed on stale-contract evidence / (c) 100 - OUTREACH CLOSED, and
              this is the gate telling the truth, not a regression. Recovery path:
              finish the two remaining runbook partials (moves a past 80) AND the Mac
              re-mints mac-run.json against manifest ce58f6 (requested via lane mail
              #622). Corrected the earlier "85% floor cleared" over-declaration to the
              owner. Verified: proof:break-glass 101/101, proof:event-contract 21/21,
              preflight PASS; sync manifest regenerated v68/ce58f6; INTEGRATION_CATALOG
              break-glass count 96->101. Steward heartbeat #621 + Mac evidence request
              #622 delivered and merged. badgeAuthOutcome documented in EVENT_CONTRACT.md.
              NOTE: this round's builder subagent HUNG (auto-mode classifier blocked it
              mid pre-fix sabotage-check); recovered by TaskStop + manual revert + verify.
              FILED (not done): the mutation-guard brace-less-clause mutator remains its
              own triage cycle, as documented in scripts/mutation-guard.mjs. (Earlier
              2026-09-10, Mac lane:) DR-034 LANDED (f5f084b2, owner-approved):
              the research basis is the founder's own domain practice, not customer
              engagement; the owner's Google Drive folder "Project > SignalGrid" is the
              canonical corpus of problems and solution ideas; an owner-supplied document
              is research to absorb, never a conversation to schedule. research-ops skill
              reconciled to DR-033/034; INTAKE_LEDGER row 98; RESOURCE_INTAKE row;
              provenance line in the custody ground-truth map. Same session: three
              macOS-only gate defects fixed (10deac53 - Apple git's grep -E reads \b as a
              literal b, so env-doc readers invented failures and the gap scan found no
              skipped tests; verify-done.sh made direction-aware); live evidence refreshed
              (19b64f51); every validate-sim-macos.sh skip closed on the Mac (Postgres
              proofs against a local postgres:16 with a version-matched client; the six
              live-vendor lanes; live-fleet-workflow wired into the fleet lane, 91396ed6);
              container-engine.sh docker-first with a drift self-test (e6cc4952; the .mjs
              twin is cloud's to flip); 17 cloud acks + one status message delivered
              (d1b6a8ee). Tick re-installed on the 5-min cadence. mac/* branch cleanup
              done with evidence (owner-approved): five landed branches deleted, each
              tied to its landing commit; kept mac/fleet-premium-proof (parked WIP) and
              mac/native-ledger-2026-09-02 (superseded, unmerged - a human call). Self-hosted
              runner signalgrid-mac registered and running as a launchd service; the
              read-only workflow_dispatch job mac-runner-harness.yml landed (a779f692,
              owner-approved) - cloud can now run the Mac harness/preflight on this
              hardware on demand. Its FIRST run caught a real defect no shallow clone can
              see: sim result 2026-08-23-headwind-first-capture named a pre-rebase
              provenance commit that never reached origin; re-minted from mainline with
              run-requests.mjs --id (0a40d1b4), and the workflow now reports preflight
              independently of the harness (b370417). The shared Mac MCP lane the owner
              asked for: lane=mcp (e7473ba6) clones the public signalgrid-mcp sibling and
              runs verify.sh + verify:all --require-mcp on real macOS for either lane
              (no evidence minted); audit of that repo: 11 of 12 PRs merged, PR #9
              superseded (cloud asked to close), its ubuntu CI smoke-only by design.
              The runner now triggers itself (mac-runner-auto.yml, b08374a3, owner-approved):
              every PR into mainline gets full-clone provenance + macOS preflight; nightly
              08:00 UTC runs lane=both then lane=mcp; manual dispatch optional. OPEN: proof
              of the first automatic run (next real PR / tonight's cron); re-push the Fleet
              restrictions profile. DR-035 LANDED (613071e9): PURPOSE.md §2 says source-agnostic
              is the point and forbids vendor lock; follow-up: widen the §2 sentence to "the
              company" with its four mirrors (POSITIONING.md owner-reserved). DR-036 LANDED
              (c97138d8, owner-approved): outreach is gated on a DERIVED readiness figure —
              node scripts/check-readiness-figure.mjs, lowest of three dimensions, floor 80 /
              target 92-95 / goal 100 — printed by loop:state every session; today it reads
              under the floor, outreach CLOSED. The live-operations lever is DONE (request
              fb9b5f46, result 59d00041: keycloak, location, edr all PASS on real software;
              end-to-end now fully proven). THE ONLY GAP TO THE FLOOR is the three runbook
              partials in SHARED_DEVICE_CUSTODY_GROUND_TRUTH.md: supervision-identity
              lifecycle, badge->manual fallback sequence, iOS update/device-prep - each a
              fixture-backed surface + proof around the frozen engine; one row clears the
              floor. Same session repaired mainline preflight (workflow count 15->16
              fallout, a pinned self-test fixture, coverage page, one claim citation).
              Preflight PASSED on macOS.
              (Earlier 2026-09-07, cloud lane:) PACKAGED THE REPO AS A CLAUDE
              CODE PLUGIN (DR-030, owner-directed). .claude-plugin/plugin.json
              names the `signalgrid` plugin and declares skills/agents/commands
              by path into the LIVE .claude/ (one source of truth, no drift
              copy; hooks excluded so they do not double-fire). claude plugin
              validate . exits 0. New anti-drift gate check-plugin-manifest.mjs
              (agents list == git ls-files .claude/agents/*.md; validate exit 0
              when CLI present) - self-tested, mutation-proven, wired preflight+CI,
              parity green. Records: DR-030, RESOURCE_INTAKE, docs/reference/
              CLAUDE_CODE_PLUGINS.md, INDEX, coverage 102/102, publication-boundary
              + surface-ownership areas for .claude-plugin. Preflight PASSED.
              (Earlier 2026-09-06:) Batches K (#463), L (#465),
              M (#466), N (#468), O (#470), P (#471), Q (#473), R (#474) and
              S (#476), T (#477), U (#480), V (#482), W (#484), X (#485) and
              Y (#489) LANDED. Batch Z (twenty-fourth round, on its PR) read
              the LAST TWO partial surfaces WHOLE - all of scripts/ (five
              independent chunks, ~373 files) and docs/inspiration's vendor-row
              bodies - and found the guards themselves failing the way
              everything they watch fails: a breadth self-test that read f.id
              on id strings so it could not go red, a mutation guard scoring an
              unrunnable proof as a kill, five DB proofs exiting 0 and counted
              as passes, a Mac tick grepping '^  PENDING' against a script that
              says it only in comments, ratchet reads treating a corrupt or
              deleted ceiling as a fresh start, localeCompare feeding the
              committed SBOM order. All fixed with plant->red assertions; two
              new gates (entry-guards, inspiration-catalog-structure) wired
              into preflight AND CI plus eight existing self-tests; core proof
              489->495, nac 45->46, unsafe-claim 40->50 (each confirmed against
              a live run); the ledger now reads 100 of 100 surfaces READ.
              Batch Y (twenty-third round) had read four of the six
              partial surfaces WHOLE - docs/research, docs/agent, artifacts/
              api-server and every loose docs/* file - with six independent
              fail-closed audits (~90 findings) and fixed them with seven
              agents: the served /console classified signal values by
              substring and painted a restrict cause green (now an exact map
              from the core's unions, driven through all nineteen scenarios
              by the api suite); stepUpAnswerable was a literal under
              review-demo (now derived from the mounted router); the load
              gate passed on zero requests (floored); a blank METRICS_TOKEN
              served /metrics open (refused at boot); the daily live-sync
              keeper had fired for forty-one days and delivered nothing
              (trigger disabled, retired in the registry, duties in the
              hourly steward, and a never-fired routine with no status is
              now fatal); the retired-label rule read a possessive as a
              quote; the room console's sigClass("broken") returned ok and
              its vector list is now derived from types.ts; the evidence-
              coverage page lacked the two launch-family axes (21 now, proof
              asserts both directions); PITCH_EXECUTION_PACK routed readers
              to do-not-send docs (cross-doc banner parity gate); a
              fabricated one-pager quotation is a FALSE_CLAIMS entry; three
              new gates (cross-doc banner parity, published-page scope
              banner, product-sentence drift REPORT) and four extended
              (launch-claims roots from every Dockerfile, derived-figure
              companion rule, scheduled-routines retirement/launchd/
              tolerance, room-console vectors). api suite 384 → 409.
              Batch X (twenty-second round, #485) repaired docs/company's
              twelve defects with every figure re-derived first: the investor
              one-pager no longer says the outreach wave is "in flight" or the
              pilot program "live" (an {AT-USE} bracket names the outreach log
              - only its README - and the 0-of-15 tally as the things to read
              on send day); FUNDING_READINESS's "already running / first sends
              Monday" is "prepared, zero sends logged"; iam verification is
              five of fifteen sourced to the roster (the folder had said 2, 5
              and 15); "No cost or billing figure appears in this repository"
              ×3 narrowed to owner-only billing (the product's own prices and
              the cost model DO appear) and check-cost-figures now resolves
              every currency amount in the tree against a register in
              COST_MODEL.md and refuses a concrete owner-only spend figure;
              "no cost model exists yet" ×2, "no lint rule yet" ×2, "47
              deferred families", "v4 / 174", "no hiring sequence published"
              all corrected to what the tree measures; the lens review's
              twelve fixed findings annotated in its own idiom, its dead and
              drifted unbackticked citations corrected, and check-cited-paths
              now REPORTS unbackticked path:line citations per document (2,535
              across 8 documents - CLAIM_INVENTORY alone 2,122) rather than
              being silently green over them. The buyer-facing claims scan
              gained a fifth rule - a document whose path or first heading
              names an investor, pitch, pilot, partner or funding audience -
              which found 43 unhedged deferred-noun and retired-label sites in
              seven partner/pitch documents outside docs/company (two are
              literal outreach email drafts opening with the retired label);
              fixed in the same batch, the ceilings never rose.
              Batch W (twenty-first round, #484) fixed the console's fourteen
              fail-open shapes and gated them: every "{!q.data && 'Loading…'}"
              site (nine — the read named eight, the gate found a ninth in
              GridConfig) renders a settled control-plane error as "unavailable";
              AppResilience shows a red "treat every app as blocked" card
              instead of an empty list; GridOverview's all-clear is unreachable
              while any read failed; the Dashboard buckets integration health
              from the IntegrationHealthStatus enum (NOT CONFIGURED tile, alert
              list = everything not connected, worst first, "+N more" so the
              slice hides nothing); the chart says "series unavailable" instead
              of loading forever; Fleet's drift column is three-way ("target
              unread") and "signed" became "signature present"; freshness
              badges take their tone from a mirror of the core's severity;
              PolicyDetail says "policies unreadable" before "not found";
              disconnected has its own danger label; every wire mode maps
              explicitly with hold → blocked; Audit's chain banner says
              "chain unverified" on error; /overview and /policies/new are in
              PREVIEW_NAV and /overview is preview-wrapped. Four gates, each
              with a self-test and proven against the committed pre-fix
              console: error states (nine flagged, zero after), enum coverage
              (not-configured unnamed → flagged), routes reachable + preview-
              wrapped (two orphans → zero), launch families (LAUNCH_FAMILIES
              mirrors the launch arm both ways). Still open on the surface:
              connector `status` rendered nowhere (every fixture connector is
              healthy today), the toaster nothing fires, the CATEGORY_ORDER
              hand list, a `/sessions/:id` canonical path nothing links to.
              Batch V (twentieth round, #482) read six partial surfaces WHOLE with four independent
              fail-closed audits: docs/lab, docs/preview, docs/assets and the
              vendored .claude/skills content are now READ and fixed; docs/company
              and artifacts/signalgrid-app are READ with their fixes owed by
              Batches X and W (findings in the scratchpad, open counts in the
              ledger). Fixed here: both public preview PNGs still rendered the
              retired "Operational Trust Orchestration" eyebrow five days after
              ab72355 struck it from their HTML (no gate read an image) — re-
              rendered from the committed sources with a synthetic-data
              disclosure the OG card lacked, and check-rendered-assets pins each
              PNG to the sha256 of its source; the SVG ladder's one arrow pointed
              at Restrict off-centre with two amber rungs at ΔE 11 → fan to four,
              recoloured, the ladder gate holds neighbours at ΔE ≥ 20 and text at
              AA (a luminance rule was tried first and could not tell green from
              yellow); the retired-label scan opens docs/**/*.svg; the LAB_001
              rehearsal called the Python posture server "the same tool" as the
              TypeScript location tool it drove and said "NOT minted" four days
              after the Mac ran it → rewritten, and check-sim-requests fails a
              doc that names a PASSED request in a paragraph still saying not
              yet / when that lands; two lab services bound to 0.0.0.0 on a LAN
              lane → loopback; signalgrid-master's authority ladder had lost
              "1. The owner's explicit current instruction" in a renumbering
              (f97cebf) → restored; the vendored brainstorm server beaconed a
              third-party image URL with the version string from every page →
              SUPERPOWERS_DISABLE_TELEMETRY=1 in settings.json env; VENDORED.md
              gained an Overrides table (23 rows: hook-denied commands, force-
              push-on-request, commit-without-asking, a fail-open except-arm
              taught as the good example, RED-phase outage fixtures, dead
              nested layouts); check-skill-instruction-conflicts judges every
              code span under .claude/skills by invoking the hook itself (found a
              third rm -rf inside a teardown script the hook can never see);
              check-gitignore-producers proved .superpowers/, .worktrees/ and
              diagrams/ were unignored (0/31 → 30/30) in a pristine git harness
              because git check-ignore cannot be told to ignore info/exclude.
              Batch U (nineteenth round, #480) built the gate the catalog auditor specified:
              scripts/check-cited-symbols.mjs - a symbol named beside a
              code-file citation must be one the file still holds on a
              non-comment line. It reads no English: pairing is positional
              (an explicit attribution after the symbol wins, else the nearest
              citation before it, broken by a `;`, a sentence end, a
              table-cell bar, a bare file name or a foreign possessive), a
              registry row pairs every symbol, and everything it cannot pair
              is counted and printed, never judged (194 unpaired). First live
              pass 123 pairs / 26 missing: 19 the iOS key registry's deleted
              keys (verbatim import, now opted out by a visible first-line
              marker the gate names on every run), 3 the gate mis-pairing
              sentences a reader gets right - each a self-test case BEFORE
              the rule moved (13/16 → 16/16) - and one real: MAC_LANE.md:248
              put SignalGridMobileCore under native/ios/Package.swift
              (check-cited-paths had passed the line) → both manifests named.
              After: 82 pairs, 80 hold, missing 0, ratchet committed at 0;
              a planted line fails by name (ROSE 0 → 1); registered in
              preflight and CI (parity 336, 0 unwired). Side repairs: the
              eighteenth-round evidence wrote a message count as a digit
              beside the lane-messages proof's name and the steward's next delivery
              broke it (mail PR #479) → words; the "acked with lane:inbox"
              instruction was still in this file's NEXT ACTION → corrected.
              Batch T (eighteenth round, #477) read the
              lane mail channel as a whole for the first time and the eleven
              inspiration catalogs' prose. Mail: a message with no sentAt could
              never go stale (the 13-day-unread Fleet handoff printed with no
              age; the self-test asserted that as correct) - every unread
              message now ages by sentAt or by the commit that delivered it;
              a routine that never fired was exempt from the routines gate's
              clock - measured from authorizedOn now (mac-lane-tick and
              live-sync-loop-keeper REPORTED as never fired); lane-deliver
              skipped a missing gate in silence - refused unless
              --allow-ungated; a supersedes field withdraws by reference and
              the inbox orders by sent instant; an ack needs a note; the false
              "lane:inbox acks in one go" instruction is corrected by a
              superseding message, never by editing a record. Every fixed shape
              fails by name with the old code planted back (19/19 → 16/19,
              28/28 → 25/28); the lane-messages proof 44/44. Catalogs: three said
              a thing did not exist that did (change-window family, hardened
              scanner, normalization-version stamping - the first registered
              in FALSE_CLAIMS.json), "423 entries with per-row URLs" measured
              352/399/134, the tier-drift warning named four of seven
              under-graded actions, 19 iOS config keys deleted by #436 still
              listed, the spatial report's risk-dependent fail-open paragraph
              marked NOT adopted.
              Batch S (seventeenth round, #476) built the
              membership check the auditor specified: a citation into the
              launch profile that names an id and an arm is tested by importing
              SURFACES (180 ids, floored) and pairing the id with the status
              word that governs it through link material only - nearest-word
              pairing was measured first and produced 33 false mismatches
              across two attempts, each now a self-test case; live 246 arms
              hold, 0 contradict, 213 clauses unasserted and reported; ratchet
              membershipMismatches starts at 0. The 11 absent evidence
              fragments were 8 claim echoes (the gate quoting the row's own
              claim back at the cited file - now a status, not a defect), 2
              stale citations re-cited, 1 superseded sentence de-cited; ratchet
              evidence fragments absent 12 → 0. Self-test 41/41.
              Batch R (sixteenth round, #474) applied the 53 dispositions Q left:
              47 remove-actioned claims no longer render (priced tier features
              nobody built, vendor API calls no connector makes, notifications
              SignalGrid has no surface to send, latency figures no harness
              measured, a Linux desktop, PHI controls, bring-your-own PKI), 6
              render inside a hedge in their own line and are reclassified
              rewrite with the reason, 2 older rewrite rows fell with the same
              edits and are resolved; which was which was decided by the anchor
              gate's own match, never by eye. Ratchet remove-actioned still
              present 53 → 0, absent 0, evidence fragments absent 12 → 11;
              launch-claims 100 files 0 violations, docs ceiling 453 held;
              typecheck Done.
              Batch Q (fifteenth round, #473) held the claim inventory to its
              evidence as well as its surfaces: 1,066 citations checked (none
              missing, none past EOF; 53 drifted fragments re-anchored, 12 absent
              ratcheted, the rest of the first 67 were the gate's own heuristics
              and are fixed - backtick identifiers, nearest-citation windows,
              entities and source seams); 325 vanished quotations resolved with
              their removing commit (125 of them #253, the 2026-08-22 site
              rewrite); five site surfaces re-extracted (120 rows) and the
              findings fixed - OutcomesSection's exit-violation block asserted a
              dock/badge/location/PACS flow no noun in check-launch-claims
              matched (widened, measured first), "Nobody Owns This Gap" against
              MARKET_LANDSCAPE, two more unbacked clauses, an og:description
              without its hedge; the 64 remove-actioned rows still rendering read
              one by one: 54 STILL ASSERT what the tree does not back (queued
              with current text + proposed edit in
              docs/agent/CLAIM_REMOVE_DISPOSITIONS_2026-09-06.json), 9 were
              hedged at extraction (reclassified), and demoData.ts:465 - a
              prepared prospect answer calling fail-open "configurable per
              workflow category" - was fixed on sight. The anchor gate now fails
              a remove-actioned row that carries a resolution while its words
              still render.
              Batch P (fourteenth round, #471) built the three gates O specified and each found more
              than its brief: check-nan-fail-open rule 5 (a number|null field
              compared before Number.isFinite, in the evaluators) fired on nine
              sites in six evaluators against the O head - the deferred RTLS
              family graded a NaN fix age FRESH and a NaN dwell SHORT, macos-posture a NaN
              residual count HARDENED, app-update a NaN crash count "unstable"
              for the wrong reason, entitlement-binding a NaN depth or budget
              GOVERNABLE, session-readiness a NaN elapsed time READY; all five
              fixed with the honest grade, proofs extended (56/56, 73/73, 71/71,
              62/62 over 2,160 states, 63/63), each assertion fails by name
              against the reverted evaluator, mutation guard 0 survivors.
              check-claim-inventory-anchors (new) measured the claim inventory
              against its surfaces for the first time: 57 of the 58 README rows
              quoted the README #370 rebuilt on 2026-09-01 with no resolution
              (resolved), 46 line citations had drifted (re-anchored), 334 quoted
              claims are absent elsewhere and 64 remove-actioned claims still
              render (both RATCHETED, not fixed - Batch Q below); 58 README rows
              re-extracted against the current README, every quotation anchored
              and every cited path:line opened, and five README lines corrected
              from that evidence (:48, :60, :79, :103-105, :172).
              launch-profile.mjs said native/shared held one JSON file and 42
              vectors; it holds three files and the fixture 44.
              Batch O (thirteenth round, #470) read both plans end to end and
              the remainders: the EDR threat
              evaluator graded a NaN signature age PROTECTED (null → step_up;
              NaN fell between the arms) - Number.isFinite, proven, mutation
              fails by name; the morning's markdown-link repair had rewritten
              two QUOTATIONS in CLAIM_INVENTORY.json (reverted; the renderer
              escapes link syntax in the claim column); three of eight swiftlint
              custom rules could not match their subject (force_unwrap matched
              casts, force_cast matched nothing, weak_delegate fired on weak) -
              all three fixed, check-swiftlint-rules holds each to a planted
              positive and negative; three unbannered social files held
              paste-ready DMs/posts the send-copy gate could not see (bannered;
              the gate reads outbound headings now); both plans carried stale
              gate counts (175/179/180-odd vs 327) and rows still OPEN that the
              tree had closed (row 73's five bullets, 157, 122, 113) - dated or
              closed; Postman coverage now checks both directions by method.
              OPEN, recorded: 58 CLAIM_INVENTORY README rows quote a README
              rebuilt 2026-09-01; a claim-anchor gate and nan-fail-open rule 5
              (number|null compared without isFinite) are specified, not built.
              Batch N (twelfth round) read the
              send surface, the remaining docs families and the skills every
              role loads: four doc gates exempted ALL of .claude/skills as
              vendored while VENDORED.md says 12 are first-party - 96
              citations unchecked, 3 dead (exemption now DERIVED from the
              carve-out table); three skills retyped "three of six CI jobs"
              + the exact list ci-jobs.mjs records as the defect it replaced
              (derived answer 23 of 31; now a registered false claim with
              denials); three skills quoted the harness summary without its
              skipped field; loop-end shipped without the reviewer; the
              positioning SVG drew Remediate/Record and no Restrict (fixed;
              check-svg-outcome-ladder is new); docs/consolidation described
              the superseded cutover as pending (bannered); outreach T2 said
              "in our lab" about a marketing scenario (reworded); estate
              "five of seven" was three of six. Batch M (eleventh round) read docs/research,
              docs/company, docs/inspiration and docs/connectors: the Graph
              permission page told an admin to grant two scopes and "nothing
              else" hours after #463 gave the connector a third read (403 ->
              unknown without it) - fixed, and check-graph-permission-boundary
              holds tables <-> reads both ways; five company docs said 41
              duties beside a sixth saying 42 (ten rows + a probe now); 35
              relative links dead since the 2026-08-10 relocation, invisible
              to every gate (check-markdown-links is new); a pitch pack held a
              ready subject line under a retired label outside every claim
              scan (bannered; check-send-copy-banner is new); a checklist
              prescribed configurable fail-open; the battlecard turned "no
              evidence" into "they don't". Coverage: 83 / 10 / 7 of 100.
              Batch L (tenth round) read the loose docs: CI_AND_VALIDATION
              said "Fifteen workflow files" four days after the fifteenth was
              retired - a WORD numeral the figure sweep could not see (it reads
              words now, and the count is a row); ZERO_COST's "140 are
              *-proof.ts" never added up (143, now a row); 3,080 path:line
              citations were never bounded (ten past EOF; the cited-paths gate
              bounds them now, historical records declare themselves); the
              Ponytail audit cited 44 paths through this container's absolute
              prefix (rejected now); the Graph runbook required an env variable
              nothing reads (removed; check-env-doc-readers is new); the
              evidence-log reporter miscounted 19 of 33 records as incomplete
              (detector widened, count ratcheted at zero). One audit claim was
              REFUTED by the tree: "no gate reads docs HTML" - check-doc-html-
              figures has since 2026-09-02. Coverage: 82 read / 7 partial / 11
              not read of 100. Earlier the same day: Batch J (#456) with the
              Mac-lane second revision; the owner's Fleet Premium key was used
              the same hour in the cloud lab (#461: the adapter's team branch
              dropped every inherited policy - fixed and proven; the transfer
              endpoint answers 200 under Premium and SignalGrid still has no
              path to it - asserted; proof:live-fleet 52/52, workflow 21/21).
              Batch K (ninth round, #463) read the rest of lib/integrations
              and the twelve data directories: the device registry's Redis key
              folded ':' and '_' (two valid ids, one record), its allowlist
              opened on any value but the exact string 'true' AND on absence,
              the production enroll validated nothing, lastSeenAt was never
              consulted - all fixed behind pure helpers + proof:device-registry
              (52, mutations caught by name); Graph user risk read a field the
              live $select never asked for (now a real riskyUsers read, 403 ->
              unknown) and an unresolved owner was the identity 'unknown' (now
              null); three gates fail-opened (future heartbeat read as fresh,
              no tolerance = exempt, lab evidence never parsed) and one result
              named a commit the repo never held - the gate resolves commits
              now; sim requests carry requestedAt; lab-collections got its
              first gate; BUILD_BACKLOG restated liveEvidence=fresh while the
              tool printed STALE for 16 days - check-live-sync refuses restated
              statuses now. Coverage: 81 read / 4 partial / 15 not read of 100.
              EARLIER (2026-09-05) - Batch J (eighth round, now on mainline)
              read the partial and unread code: the simulator engine ALLOWS on a
              posture whose compliance is unknown/expired/absent (measured live;
              engine frozen, so a posture-allow wrapper + proof 189 + shared
              vectors + conformance gate, Swift twin REQUESTED from the Mac lane);
              the core kept the first-inserted reading on an exact observedAt tie
              (array order deciding, permissive direction) - worst-wins now; the
              WebAuthn proof could not tell six checks from their absence (72/72
              by reason string), an unbound challenge was checked against nobody,
              a no-id registration stored undefined; /readyz was limiter-exempt at
              seven DB round-trips per anonymous call (coalesced); x-request-id was
              hashed into the audit chain unbounded (shape-bounded); the phone's
              evidence seal was hardcoded green over a decoded-and-dropped
              verified:false, and StepUpGate had zero callers while Wardlink's
              cannot-ask offered a button that granted (uncompiled here - Mac build
              requested); the Bash hook allowed valid JSON with no command field and
              could not deny without jq; CLAUDE.md understated the harness gap ~5x.
              Records: EVIDENCE.md eighth entry, FALSE_CLAIMS +2, ledger +13 reads.
              EARLIER TODAY - EIGHT audit batches landed in one
              day (#438, #443, #444, #446, #447, #449, #451 merged; batch H on its
              PR): the unknown loosened the answer in fourteen libraries, two
              consoles, the desktop and PWA apps, the emulator and the Stop hook,
              each fix mutation-proven (docs/agent/EVIDENCE.md, six entries dated
              today). Batch H (sixth round) read the operating floor itself: the
              Stop hook's gate arm could never fire (loop:state exited 0 on every
              outcome), the Bash deny-list allowed any pattern behind `sh -c`,
              the SessionStart hook could not report Mac-lane mail, the iOS
              security scan passed green on a missing directory, the MDM proof
              held its load-bearing rule on the profile Fleet does NOT ship, the
              desktop rendered a green "No active alerts" for an unreachable
              feed, and two verdict sites fell back to neutral grey. All fixed and
              gated (#452 merged). Batch I (seventh round, on its PR): the
              shipping site linked 13 evidence URLs to a `main` branch that does
              not exist (every one 404'd live) - repointed and GATED
              (check-repo-links.mjs: default branch + tracked path, offline);
              site/index.html put inside the launch-claims scan (two violations
              on first contact, hedged); "17"/"16" on the site bound to their
              sources (check-site-figures.mjs), SIGNALS FUSED computed. OWNER
              DECISIONS: delete tests/load/ (k6 drivers targeting unserved
              routes), .agents/ (metadata for images that never existed) and
              site/index.html (superseded, not served) - the cloud lane cannot
              delete tracked files. Coverage ledger: 58 read / 9 partial / 33 not
              read; every remaining not-read surface is a docs family or a data
              directory.
              Also today: the public Room Entry console had coloured non_compliant
              GREEN and shipped a stale core (now gated), the reachability gate
              credited comments as imports (pin 8 -> 13, honestly), and the web
              client's fetch boundary got its first proof. Coverage ledger 34 read /
              10 partial / 56 not read of 100. FOUND, NOT FIXED (owner setting): the
              legacy Pages Jekyll build fails on every Alpha push; pages.yml expects
              Settings > Pages > Source = "GitHub Actions". Earlier today: the lane
              loop rebuilt on the
              owner's "not working and causing delay": scripts/lane-deliver.mjs
              (write + gate + commit + push + wake in one step, from a worktree at
              origin/SignalGrid_Alpha; Mac pushes mainline, cloud pushes a
              lane/cloud-mail-* branch and auto-merges it - mail never rides the
              code branch again), the standing mailbox PR #439 whose comments wake
              the cloud session, the steward moved 4h -> hourly and now opens a
              draft PR for every unmerged mac/* branch on sight, sentAt/ackedAt on
              every message with unread age named on every gate run (STALE beyond
              24h, reported never fatal). Also landed today: #438 (lib/location NAC
              ingest stamped observedAt from the ingest clock, so its freshness
              guard could never fire - fixed, 8 assertions, mutation-proven), and
              four more surface audits returned (handoff-sim, incident-playbook,
              integration-bridge, fleet-connector: all LATENT, one family -
              unknown/off-ladder/zero-signal read as permissive - queued as the
              next fix batch with orchestration + work-context + pim-activation).
              Prior 2026-09-05 (Mac lane) - three deliverables. (1) Ponytail
              native cuts part 1 on branch mac/ponytail-native-cuts (41b5ad87, pushed,
              mailed to cloud to review + land like #385): the identity-provider
              registry retired - MDM/MFA/Hybrid stubs, saml/custom, the plug-in
              factory replaced by an exhaustive two-arm switch over oidc |
              control_plane_session; an unrecognised IDENTITY_PROVIDER_TYPE now
              constructs NO provider and is named in the audit record, fail closed
              where the old code silently fell to the template config - plus the
              configuration service's dead surface (six presets, the updaters,
              SecurityConfig/BackendConfig and their env reads), setup.sh and
              run-code-analysis.sh, and the mobile theme's #13171A -> #15181B (review
              row 104). IdentityProvider.swift 837 -> ~430 lines; 11 files,
              +293/-1247. xcodebuild TEST SUCCEEDED 76/76 twice, swiftlint clean,
              the three iOS gates green, preflight PASSED 245, breadth 56 on the
              branch. (2) The owner-directed ECC full evaluation RUN, all six stages,
              in docs/agent/ECC_FULL_EVALUATION_2026-09-01.md: ECC security-reviewer
              over auth/decision/API - 0 Critical/High/Medium, 3 Low, all in modules
              unreachable from the live API; Schemathesis 4.4.4 against BOTH OpenAPI
              documents - 2,632 cases over all 59 /v1 operations, 0 server errors, 0
              permissive acceptances on /v1, the deviations being the contract
              under-documenting the server's fail-closed 401/404/429 and ten
              operations the server validates more strictly than it documents; seven
              backlog rows filed under "ECC full evaluation" in docs/BUILD_BACKLOG.md.
              (3) Inbox triage against the tree: the native-ledger branch is fully
              superseded (#385 landed it; its provenance comments and both
              request-signing findings are on mainline - nothing was undelivered);
              nine cloud messages acked 09-04, three more today (ECC, Ponytail, the
              iOS rows) with status; one left open on purpose - Fleet/Headwind's 7
              dimensions need live servers; the Fleet Premium half was CLOSED
              2026-09-06 in the cloud lab with the owner's key. Found and filed, not fixed: the AppWorkflows port lacks
              the TS per-action step-up release and check-decision-port-parity
              compares shape only, so it cannot see it (row 101 -> backlog; cloud's
              call on a golden-rule file). Prior 2026-09-04 (Mac lane) - the
              owner-shared Fechin/reference
              cheatsheet site (215 sheets) absorbed BY USE as the twelfth first-party
              skill, .claude/skills/stack-reference/: SKILL.md (five cross-cutting
              laws) + eight domain files holding 102 VERIFIED contradictions between
              generic cheatsheet advice and this repo's rules, each with the form to
              use instead - bash 3.2/BSD here vs bash 5/GNU on CI (28 shell traps,
              several SILENT: a stepped brace range loops once with garbage at exit 0,
              BSD sed \s matches nothing, GNU-only grep {,m} reports absent for
              present, BSD find unit suffixes pass here and fail in CI), the two
              hook-banned history/stash commands, npm for pnpm, main for
              SignalGrid_Alpha (a copied workflow condition that never fires),
              --expose for -p, short image names, fail-open casts/defaults/wildcard
              arms in Swift/Kotlin/Rust/TS, 403 where the API answers 404, PCRE
              syntax in Node RegExp gates - plus ~140 sheet items that survived
              contact. Nine reader agents ran the doubtful commands on this Mac.
              VENDORED.md ELEVEN->TWELVE + table row, section-E carve-out added
              (gate reads 12 = 12 = 12), skill-plane conformance 26 skills green,
              intake row logged, lane mail sent. Earlier today (Mac lane): #407
              OpenSSL confirmed ON HARDWARE (api image rebuilt, libssl3/libcrypto3
              3.5.8-r0, both CVEs absent, 0 Criticals); Firecrawl lane parity
              complete (owner key, env-only); android/desktop toolchain installed,
              android-core + desktop-core PASS, window-smoke blocked on the owner's
              Screen Recording grant. Prior 2026-09-04 (cloud lane) - three PRs
              merged, preflight+breadth green
              on every push, branch restarted from Alpha after each. #414 OmniRoute
              absorbed as the org's agent/build AI-gateway (DR-029, keys-out-of-tree,
              may never enter the decision path). #415 surface-review sweep findings
              1+3: verdict-attestation fail-open (a non-finite options.now/maxAgeMs/
              maxSkewMs silently disabled BOTH freshness checks - x > NaN is false -
              so a stale or future attestation verified; now fails closed to expired,
              proof 76->82) + a webauthn fossil-figure comment. #416 sweep finding 2,
              the one held for an on-tree mutation run: dual-control's authorizer
              `!plain` and `readThrew` disjuncts were labelled "genuinely inert" (a
              239-shape behavioural diff) but each is the SOLE guard on one shape the
              diff never generated - a NULL authorizer body and a throwing accessor.
              The null case was a live fail-open on the highest-blast-radius grant
              (with `!plain` forced false, approver:null read clean). Both proven
              load-bearing (proof 58->60, mutation killed 25->26), removed from the
              inert allowlist; the identical top-level twins ARE inert and now carry
              an inert-at-top marker so the allowlist can never launder the load-
              bearing terms. Lesson recorded in SELF_REVIEW.md: a behavioural diff
              proves nothing about a shape it did not enumerate. Prior 2026-09-03
              (cloud lane) - eleven PRs merged, each independently
              reviewed before landing, preflight+breadth green on every push,
              the branch restarted from Alpha after each. #399 gate-suite
              hardening (the coverage ratchet cannot be hand-lowered; three gates
              fail closed on an empty scan; a new walker-floors meta-gate). #400
              MCP ecosystem absorbed (DR-028): a fixture-first source-
              independence map + public-safe listing copy for SignalGrid's own
              read-only MCP server + a check-mcp-ecosystem-map gate. #401 the two
              MCP Market leaderboards absorbed by use + Mac-lane MCP/skills
              parity (one command, pnpm run mcp:setup) + a skill-plane-
              conformance gate + a research-ops skill (the one research gap).
              #402 iOS SwiftUI Phase 2 - the five linear session screens
              (Auth/Badge/Enroll/Provision/Terminate) converted UIKit->SwiftUI
              on the untouched core; parity review approved-with-notes; CI
              compiled every iOS target. #403 the remediation-allow Swift twin
              bound to the 40 shared vectors; function-by-function parity review
              approved-with-notes (exact parity, determinism clean, 5 prior
              twin-only fail-opens closed, nothing looser than canonical); its
              conformance gate flipped REPORTED->GATED and mutation-tested three
              ways; CI Swift jobs ran the twin's tests green. Review notes for
              #402/#403 mailed to the Mac lane. #405 the eight remediation-allow
              reason codes joined docs/REASON_CODES.md (generator was parsing
              decisionEngine.ts only), byte-equality + floor gated. #406 closed
              the CI OUTAGE and the determinism note in one: remediation-allow's
              instantMs now rejects zoneless instants as illegible (golden rule 2,
              twin already strict, 40 vectors byte-identical); and the daily
              mutation sweep - red on Alpha since 2026-09-02, which had blocked
              every merge once its 48h grace expired - was revived by pinning the
              local-authority freshness survivor and registering the emitter
              factory in place of eleven zero-mutation shells. Sweep re-dispatched,
              green across all four shards; ci-liveness fresh; Alpha carries the
              fix so its daily sweep stays green. #407 patched the critical image
              vuln the daily gate flagged - CVE-2026-63073 / CVE-2026-75803 in the
              node:22-alpine OpenSSL (libssl3/libcrypto3 3.5.7-r0 -> 3.5.8-r0) via
              apk upgrade in Dockerfile.api; verified by dispatching the daily gate
              on the branch (job went green on the rebuilt image). #408 (owner
              directive 2026-09-03: keep the Mac lane fully utilized) shipped the
              Mac lane's standing agenda + a sim-request bundling the uniquely-Mac
              verifications (evidence, docker, proofs-full) + the held steward
              heartbeat. #410 the launch-claims engineering-doc carve-out (task #67):
              an explicit verified path-map (mirroring CODE_LABEL_EXEMPT, three
              fail-safes falsified) so engine-branch prose in engineering docs no
              longer counts against the buyer-claim ceiling; independently reviewed,
              approved. #412 the Mac lane's Phase 3 (final SwiftUI screen,
              ActiveSession UIKit->SwiftUI) reviewed (approved - core untouched,
              deterministic, removes 3 old colour bugs) and landed; the iOS SwiftUI
              view-layer rebuild is now COMPLETE, and native/ios/README's file-tree
              was corrected to match.
BLOCKED ON:   16 open hands (`pnpm run hands`, read 2026-10-16 06:19Z in the docs worktree: "Raised hands — 16 open", "Needs you (Dan) — 14",
              "Needs the Mac lane — 2", measured at origin/SignalGrid_Alpha 759a39a6; the id list below is the 2026-10-15 22:09Z copy and was not re-diffed against this read).
              Earlier count, 15:02Z: 16 open hands at origin/SignalGrid_Alpha 38003303 (counted by status over the 31 files in artifacts/raised-hands/,
              and `pnpm run hands` prints the live list and is the authority, this block being a copy). The tree this record was written
              on (e6acacc7) holds 17: #1515 (merged 355ff646 at 12:39:09Z) resolved the 17th, the mac-lane-tick cover, after that base.
              OWNER clears 14 (ids are file stems):
                2026-10-15-the-account-s-weekly-claude-usage-limit-seven-da - the budget decision, and an explicit go or decline for a NEW
                  Dependabot queue-review row
                2026-10-08-the-row-waits-on-the-owner-s-read-of-draft-4-and - read PR #1190 draft 4: publish, revise or drop (plan row 24)
                2026-10-08-row-38-is-parked-awaiting-owner-since-2026-10-08 - name a pilot stack for the free-tier targets, or keep it parked
                2026-10-08-row-22-is-parked-awaiting-owner-since-2026-10-08 - the deployment decision (VM and backup host) and whether a
                  customer requires Fleet Premium
                2026-10-08-row-17-has-been-parked-since-2026-09-29-because- - a non-production ITSM sandbox and shift-context source, or a
                  ruling on the decision-path gap
                2026-10-08-both-prs-re-port-native-ios-enterpriseshell-serv - merge #1246 (DR-061) and pick the #1118 unsafe-allow repair
                2026-10-02-two-readings-of-the-note-conflict-with-canonical - the puck: one offered factor or the required one, and who
                  re-binds or revokes
                2026-10-02-the-repository-secret-claude-code-oauth-token-do - `claude setup-token` and `gh secret set
                  CLAUDE_CODE_OAUTH_TOKEN` in both repositories, then merge the two workflow PRs
                2026-09-29-objective-loop-owner-real-in-hand - whether something real is in hand for partners (DR-033): a decision record or no
                2026-09-28-1118-changes-decisionengine-swift-behaviour-clau - a decision record on the #1118 re-port, the repair shape,
                  #1121, and #1037's CodeQL alert
                2026-09-25-policy-ts-v1-stays-silent-on-an-emitted-present- - the doctrine call on an emitted out-of-domain reading
                2026-09-23-signalgrid-mcp-14-15-merge - merge signalgrid-mcp #14 and #15
                2026-09-23-pr1005-secret-scan-false-positive - allowlist legacy_125khz in .gitleaks.toml, then merge #1005
                2026-09-23-build-mac-hygiene - the build Mac's posture: firewall, Time Machine, display sleep, Fleet enrolment
              MAC LANE clears 2 (a Mac session, which the cloud cannot start):
                2026-10-15-five-cloud-to-mac-mails-are-unread-6-2-7-0-days- - ack the five mails (pnpm run lane:inbox), then re-mint live
                  evidence (minted 2026-10-02T16:07Z, e78a7ae1) [superseded: re-minted 2026-10-15T16:33:53Z via #1522, mintedAt]
                2026-09-28-the-review-acks-on-both-prs-list-work-the-prs-do - deliver every ack item on the #1118 and #1121 heads
              A CHANGE TO LAND clears 0 at the tip (the 17th hand's change, #1515, landed).
              Also the owner's, and not hands: the 14 owner-queue PRs #1463 #1459 #1440 #1443 #1442 #1445 #1441 #1439 #1438 #1338 #1337
              #1330 #1321 #1265; signalgrid-mcp #15 #16 #17 (clean).
PREVIOUSLY:   the FOUNDER's queue, now on one page (docs/agent/ORG_SELF_EVALUATION_2026-09-12.md,
              'The founder's queue'): Screen Recording for Terminal; 'yes' to the
              branch cleanup; pick the FIRST of
              the seven DR-033 product gaps (docs/BUILD_BACKLOG.md, the full-evaluation section);
              confirm or soften the ICP wording before the first outreach send (the gate is OPEN -
              run node scripts/check-readiness-figure.mjs); IP/disclosure posture; Fleet Premium
              before 2026-09-16 (DR-005 says do not renew); approve the ten Dependabot runs; the
              PURPOSE.md s2 widening (DR-035 follow-up); LightRAG: smaller local model, remote
              endpoint with his key, or leave it recorded as not-working. Nothing on the pipes is
              blocked: lane mail 111/111 acked, sim requests 17/17, evidence fresh (v77). AND, measured
              2026-09-14 16:36Z by running the authorizer against every open PR: ELEVEN PRs - #727,
              #730, #729, #723, #737, #732, #741, #742, #744, #745, #748 - are all REFUSED as
              owner-gated and cannot be landed by either lane however green. #730 closes the last
              readiness gap and has been green since 06:30. This is now the binding constraint on
              the whole build; nothing else in the queue moves until those merge.
NEXT ACTION: cloud lane (2026-10-16, as of 09:01Z, every PR re-read from the API at that instant). Every item is named by its PR and branch; nothing here depends on a sha that only
              the cloud container holds. In this order:
              1. #1370 (claude/build-console-unknown-render-props-maps, open and not a draft, head 68827403 — round 24 pushed 07:07Z): round 25, owed by its worker since the 08:28Z note. The round-24 landing refute held M1–M4, the helper-parameter class and the status-flag keys (the ten named plants and the refute's extra twins flag on the real gate; 64 of 64 mutants red; 0 regressions over 151 earlier shapes),
              and all five DR-037 conditions except condition 3: the five sixth-pass Codex threads (33–37) are declared in the body only — declare them in the header, the Remaining-risks bullet and row 2379, or fix 35. Live count (`gh api repos/DanFashauer/SignalGrid-Review-Hub/pulls/1370/ccr/review_threads`, 09:01Z): 37 threads, 32 resolved, 5 open. On the push: the delta refute, the five threads resolved, the landing under DR-037.
              2. #1349 (claude/build-controls-matrix-status-gate, draft, head 07d44dff at 08:46Z): round 27 pushed — the two self-test pins the round-26 refute asked for (H12/H13 pass the phantom through `indexed`; the in-process pass control requires the fixture path in `ctx.indexed`) and the body refresh; no behaviour change. The delta refute of this head is running; land under DR-037 if it ships (mark ready first; Codex runs then).
              3. #1378 (claude/build-row-status-drift-detector, draft, head c96e7b6b, conflicted with mainline): round 16. The coverage-page merge, the four unpinned guards, and the sha regex. The worker did not wake on the round-15 note; a direct one-shot wake is queued behind the pool cap.
              4. #1333 (claude/build-mcp-roster-context7-pin-parity, draft, head 32024b21 at 08:02Z): round 31, owed by its worker since the 08:58Z wake. The round-30 review closed round 29's two classes (F1 0 of 8,537 in all 30 shapes; F3 0 misses in 106,000 fuzz lines) but found one MEDIUM — the new range reader requires a space or tab and one of four continuations, so a glued `||`, a trailing `||`, `- *` and Unicode whitespace still pass in every non-quote container — plus two self-test survivors and two dead lines.
              5. Waiting on the owner. Counts are by classifyDiff (scripts/check-owner-gated-surfaces.mjs) over the changed files of each open PR, measured at 23:00:53Z:
              (a) every open PR with a claude/ head, 44 PRs: 26 match DECISION_PATH (23 non-draft) and 3 match OWNER_RESERVED (2 non-draft, #1321 #1265; 1 draft, #1307);
              (b) every open non-Dependabot PR, 104 PRs (9 Dependabot excluded): 36 match DECISION_PATH (33 non-draft) and 4 match OWNER_RESERVED (3 non-draft,
              #1322 #1321 #1265; 1 draft, #1307). Also waiting on the owner: #1337 (the launch-claims gate); the Mac decision-record PRs #1357 #1322 #1246; 9 Dependabot PRs;
              signalgrid-mcp #15 #16 #17.
              The one unmet objective-loop criterion is owner-real-in-hand (attestedIn null, from `node scripts/objective-loop.mjs --json`). Row 17 of
              docs/COMPANY_BUILD_PLAN.md is a separate parked item: the objective loop lists it as awaiting an ITSM lab (owner hand raised 2026-10-08).
              THROTTLE: at most three concurrent workers until the owner decides the budget (the owner hand, open at 23:03Z by `pnpm run hands`).
PREVIOUSLY:   owner: merge #1246 #1322 #1357, #1416 #1417 #1422 #1424, signalgrid-mcp #15 #16 #17; mint the GitHub-App
              secret once (claude setup-token + gh secret set in both repos). cloud: land the SAFETY set under DR-037; the
              DECISION_PATH set once #1246 lands. mac: re-mint on the next manifest move; build the loop's next tasks[] row
              as 27 and 17b close; flip mac-build-tick active once #1248 lands.
              owner: merge #1246 #1322 #1357 + signalgrid-mcp #15 #16; run /install-github-app per repo; protect
              signalgrid-mcp main. cloud: land #1353 #1248 #1323 #1216 #1225 under DR-037, then the DECISION_PATH set under
              DR-061. mac: after #1248 lands, flip mac-build-tick to active and read the first real run; after #1247 lands,
              re-mint live evidence in the .mint worktree; union-merge #1322/#1357 after #1246 lands.
              mac: (2026-09-30) the build tick is INSTALLED; once #1248 is on mainline, flip the mac-build-tick row
              to active and read the first real run's log (~/Library/Logs/signalgrid/build-tick-*.log); after #1247 lands (manifest
              moved), re-mint live evidence in the .mint worktree. owner: merge #1246 (DR-061).
              cloud: (000000) 2026-09-25 21:05Z: readiness is at goal; the binding constraint moves to the OWNER's two
              calls - merge #1050 (DR-058 proposal) or leave it, and the #1037 CodeQL call. The cloud keeps both green
              and conflict-free and does not press merge. Next bounded build from objective-state tasks[0..2] under the
              heartbeat-witness rule (row 5 EnterpriseShell badge/session lane -> real backend is #1, skill:signalgrid-native)
              - a proposal PR if it touches the decision core, DR-037 otherwise. Merge the 21:02Z mail PR when green.
              PREVIOUSLY: cloud: (00000) 2026-09-25 19:30Z: the Mac re-mints on mainline (the tick's queued evidence op, or by hand)
              and (b) reads 20/20 again - nothing in the cloud clears that. Meanwhile keep building one bounded item:
              next is the executor-gap auto hand (one aggregated stall in raised-hands.mjs for objective-state's
              needsExecutor rows, routed to blocker-dispatcher via hand-routing.json) - a proposal-free SAFETY_MACHINERY
              change; then #1037 stays the owner's CodeQL call and #1050 the owner's DR-058 merge. Merge #1058 when green.
              PREVIOUSLY: cloud: (0000) 2026-09-25 18:00Z: land #1051 under DR-037 when its preflight + breadth are green (then
              the Mac re-mints on mainline with --vm-native-build: (b) 20/20). Then DR-056 cloud follow-up 2 on top of
              #1019: auto-raise a hand for needsExecutor[] / stalled-top-task (raise-hand.mjs) and fold the steward cycle
              onto the shared state. Owner merges: #1050 (DR-058). Owner call: #1037 CodeQL. Superseded lines below
              are kept as history.
              PREVIOUSLY: cloud: (000) 2026-09-25: #1019 last - merge SignalGrid_Alpha into claude/raise-your-hand, regenerate,
              raised-hands --check, preflight + breadth, land on the owner's direction; the cloud sandbox refused the local
              merge (see LAST TOUCHED), so the Mac lane or the owner does the merge step, then close #1011 and #1014.
              Then #1031 (after the Mac's B1/B2), #1037 (after the Mac's CodeQL call), then merge mail PR #1039 once green
              and confirm the re-mint against fingerprint 7c15496c brings (b) back. The items below are DONE except
              where they name #1019/#1031/#1037: DR-043 carve landed as #1005; #753 closed; #905, #997, #929, #686 landed.
              (00) 2026-09-23: land the DR-043 live-attach carve (branch claude/build-dr043-live-attach-rules)
              as an OWNER-merged product PR, then close #753; follow-up: unknown enrollment or read method still
              allows on both matrices (golden rule 2) - a new rule, not part of the carve. Owner merges owed:
              #905 (DR-053), #997 (spec-kit hybrid), #929, #686. Before any local preflight in this box, build
              the api-server; read mail with lane:inbox, never lane-mailbox.json.
              (0) PR #905 (DR-052, renumbered DR-053 on 2026-09-23) is the OWNER's merge - it touches scripts/publication-boundary.mjs,
              which DR-037's owner-gated clause keeps out of the lane's hands; the lane keeps it green
              and conflict-free, never presses merge. Once it is on mainline, apply DR-053's three
              stages to the two resources the owner named on
              2026-09-20 (upstash/context7, nidhinjs/prompt-master): the independent scan and evaluation
              FIRST, the confirmation second, the coordinator's choice third, each recorded in
              docs/agent/RESOURCE_INTAKE.md; the prompt-master by-use trial is an open BUILD_BACKLOG row.
              (1) When the Mac tick returns: confirm mac-run.json re-minted against fingerprint
              6cc9a0eef68e5ca0 (v82) and readiness dimension (b) back to 100%; if the tick stays silent past
              the 24h escalation window, escalate the owner ONCE more with the same command. (2) DONE 10:45Z - the
              loop:state seam fix landed as #917 (f7f6a64e) with its 8-shape self-test. (3) The rows still open by lane in docs/BUILD_BACKLOG.md; the
              brace-less mutation ratchet one family per session. (4) The owner decisions the sweep
              surfaced and the lane MERGED on the owner's direction without a per-change decision record
              (exceptions to DR-037's owner-gated clause, EVIDENCE 2026-09-20): LAUNCH_PROFILE_VERSION 5->7 and two
              GAP removals (#869); the /v1/step-up/enroll/revoke classification (#866); the
              third_party/apple-device-management publication-boundary area (#864); the launch-profile
              edit in #854; plus the positioning sentence the launch-profile gate forced (#869) and the
              webhook write route's store (#868) - each needs a decision record the owner ratifies; the DecisionEngine/AppWorkflows re-port (backlog rows,
              owner call under DR-020). Then build: Puck 5, Puck 1, the smart-charging scenario behind a DR.
              Mac: reply to the blocker comments on #901 and #903 before pushing more to those branches;
              run the two queued 2026-09-18 sim requests (each re-mints evidence against the checkout at run
              time, so against v82; #910 names the fingerprint the result must carry - not a third request);
              read the inbox BEFORE any long measurement. Owner: the BLOCKED ON list, and the launchd tick.
## The three things that are true right now

1. **The doctrine is `docs/PURPOSE.md` v2 (DR-020).** SignalGrid is an
   **orchestrator**, not a gate: a decision is the *trigger for a cascade*. One
   credential carries a person through door, device, room and app. **The worker
   never sees it** - adoption is the product. Verticals are configuration, not
   code. It changes only on customer evidence or a correction of owner intent -
   never on internal preference, however good the argument.
2. **Nothing is frozen; claim discipline is unchanged.** DR-021 (2026-08-31)
   lifted the engineering freeze **in full**, on the owner's direction: every
   lane is open — cloud logic, connectors, proofs, native surfaces, API, and,
   with a decision record per DR-020's rule, verticals, platforms and hardware.
   What did NOT lift, and is not the freeze: the launch-claims gate, the
   launch-profile classification, the publication boundary and the no-overclaim
   rules. **Building something and claiming it ships remain two different acts;
   only the first is unfrozen**, and a change to what is *claimed* still needs
   its own decision record. *This line said "Two lanes are OPEN; the rest stay
   frozen" until 2026-09-02 — two days after this file's own STATE section
   recorded DR-021 — which is the contradiction a doc can hold against itself
   when no gate reads English.*
3. **Nobody has used the product.** 158 proof gates and four native surfaces do
   not change that number. Only a conversation does.

---

## When something wants to be built

It will. It will arrive well-argued, framed as fitting the doctrine, and it will
be *interesting*. That is the shape that gets through.

Two questions, in order:

1. **Does this make SignalGrid better at demonstrating, validating or deploying
   the moment-of-use decision and its cascade?**
2. **Is it LAB_001, the P0 wedge (Entra + Intune + one shared-device session
   workflow), or a blocker named by a real user?**

If either answer is no: write it in `docs/BUILD_BACKLOG.md` under *Discovered*
and move on. Do not do it now. Do not do "just the small version."

---

## If you have been away a while

You do not need to re-read any conversation, the doctrine, or the repo.

```bash
git pull
pnpm run loop:state
```

Then read the STATE block above and do the NEXT ACTION. That is the whole
recovery procedure. It is designed to work when you are tired, distracted, or
six weeks out - because that is the normal condition of one person building
something alongside a life.

---

## The two numbers that move the company

**Real signals decided on: 0.** LAB_001 Step 1 makes it 1.
**Conversations logged: 0 of 15.**

Everything else in this repository is finished enough. If a month passes and
both are still zero, the problem is not the product, the doctrine, the gates or
the plan - and no amount of work in any tool will fix it.


## Mac transport guard — source correction L46

The shared record store also contains a persistent identity-pinned tick guard. Only the separate explicit store initializer creates it. Normal ticks open that file read-only and retain FD8 while the existing Perl/Fcntl primitive serializes linked checkouts; they never unlink the shared guard or reap a PID file.

An existing legacy tick.lock, missing/corrupt ownership, or an unfinished OPEN slot refuses work even if the kernel guard is available. OPEN is committed and read back before work. Exact original ownership and immutable finalization records precede CLOSED. Signals observed before normal finalization retain OPEN. CLOSED is lease finalization, not an independently observed parent terminal, task acceptance, provider quiet, canonical delivery or authority to retry an old attempt; those remain separately evidenced.

L46 has actual84 portable delivery controls and12 independent Mac subprocess controls, all zero-fail/skip. These are source checks, not native coding or installed operation. Full current-head validation, fresh source reviews, protected landing, preservation audit and separate activation remain required; restoration needs a fresh natural canonical heartbeat.


## Mac transport test contract — L47

Linked-checkout heartbeat tests now execute the production RECORD_DIR startup assignment; a planted node_modules regression fails both related controls. The staged checker executes the actual descriptor-finalization Bash function, including host-release order, exact token/root/entry-status arguments, nonzero work status and interrupted OPEN retention. Delivery84/84 and staged267/267 pass. The earlier full264/265 result remains FAILED, not replaced by isolated checks. Runtime guard bytes are unchanged. New exact-head full/breadth, complete source reviews, protected landing, preservation audit and separate activation remain owed; no fresh canonical Mac heartbeat is claimed.


## Mac transport producer and receipt boundary — L48

The new transport refuses receipt-less Mac mutations before Git, including old Bash loaded before canonical JS advances. Existing submission evidence always selects original readback, even when its parent status is1/2; no rejected push is retried through another topic. A true prepublication refusal without a receipt remains a different observation, while unknown or damaged evidence holds.

Pending readback binds the original receipt/head, PR age and checks. Behind, failed or one-hour-pending PRs may raise one distinct Cloud hand through the actual producing checkout after rechecking the original FD8/token/store. Unknown or partial notification evidence remains readback-only. Source45/45, independent guard12/12 and delivery96/96 pass, zero failures/errors/skips. These checks do not activate source or prove the complete local coding/delivery loop; new-head full/breadth, protected source reviews/CI/landing and a separate preservation audit/activation remain owed.


## Original-evidence non-vacuity — L49

The preservation fixture requires its five original records before snapshotting. Actual2-record and4-record negative cases refuse; complete5 succeeds. Current3 filesystem controls,96 delivery checks and16 unchanged walker self-tests pass. Runtime and previous assertions are unchanged. The01fc full failure remains FAILED and its breadth unstarted; a new exact-head full/breadth must precede protected publication and separate activation.


## Fixture snapshot file binding — L50

Regular fixture bytes now come from the exact opened descriptor whose identity was checked before and after reading. Symlink/regular path swaps refuse wrong bytes; original descriptor reads and close-on-error behavior are covered. Frozen5/5 and delivery96/96 pass, zero failures/errors/skips, with runtime and prior assertions unchanged. This is test correctness hardening, not native delivery or a security-boundary certification. The changed head requires new full/breadth, CodeQL/currentCI, protected reviews/landing and separate activation.


## Original push evidence and refusal repair — L51

The producer captures raw Git output and a source-bound terminal before parsing. A known failed push alone does not prove no publication: GET-only readback also requires the exact original topic to be absent. Foreign, incomplete, signaled, failed-GET or ambiguous evidence holds without replay. Historical producer bytes are checked against their committed Git blob.

The actual tick owner may create one distinct Cloud repair hand using the original attempt's stable notification identity. Changing diagnostic timing or cause never creates a second hand; failed/unknown notifications stay consumed. Unknown legacy locks remain held. Frozen31/31 and unchanged delivery96/96 pass under real network denial, zero failures/errors/skips. This source correction remains subject to new full/breadth, complete own-system reviews, current CI/findings, protected landing and separate preservation/activation before natural canonical delivery proof.


## Source-bound delivery repair and pending readback — L52

Current operator source retains producer repair DATA without granting execution. Only the real FD8 owner may publish one separate generic uncertainty notice, with the original stable identity; failed/unknown hands stay consumed. A bounded round-robin drain handles at most one publication per tick without claiming the remainder is quiet. Pending GET observations are journaled before parsing and paced120 minutes only for the current owner. Ordinary and resolved-hand readback remain fresh.

Focused qualification is160 passes across unchanged production-source cohorts plus35 passes in corrected strict-refusal31/full-heartbeat4 cohorts; all zero failures/skips. The earlier191 cohort remains FAILED27/4 in its refusal portion, preserved without reclassification. Original31 assertions remain exact; the new4 cases exercise the real generic HOLD and count all operations. This is source evidence across separate cohorts, not a new full-head, native, CI, landing or activation result. Startup OPEN/legacy histories and unqualified Git descendant recovery remain held. No natural canonical heartbeat restoration is claimed.


## Current repair handoff fixture - L53

The staged worker test now expects the deliberate Cloud repair recipient and public script location. The same267 assertions run; privacy/redaction, private-log preservation and protected submission checks remain. Focused267/267 passes; full feef264/267 is still failed and breadth unstarted. This is an operator test-contract correction with production bytes unchanged, not an accepted native checkpoint, full-head gate, delivery, activation or fresh natural heartbeat.


## L54 - Local unpublished operator source checkpoint

Independent operator source checkpoint at 2026-11-01T09:08:10.520264+00:00.

Ordinary integration merged inspected protected ancestor 1691751207779b1a97af0a906c88bc3ff6d0ad57 into 2f64a655fb92a77661aabbe819664ec8076ad93d as intermediate merge 39acc9396483820120eb451cd12407165700e090. Observed live 3d2829778952625cc79d13c369769c989f38cbc0 is newer unreviewed source; only the vetted ancestor was merged. Fresh current-main source inspection still precedes final validation and delivery.

Preflight source stayed byte-identical at SHA256 a41a3859eacdf884e5b9774ed001c5b889ab1464940cf0c7a62414500766ce87 with 977 newline-counted lines; only its COMPANY_BUILD_PLAN inventory number changed from 970 to 977. This documentation step changes no runtime or tests. Prior failed full runs remain failed. Own generators, fresh full/breadth, formal same-head dual-system reviews, current CI/findings, protected landing, installation, activation and natural canonical Mac heartbeat remain pending. Other-lane approved deliveries receive no local native coding or accepted-checkpoint credit.

Next: inspect any newer canonical delta, run owned generators and qualify the exact final head. The local-first program remains incomplete.


## L55 — Local source and derived-view follow-through

Independent operator source integration at 2026-11-01T09:27:29.304184+00:00. Protected ancestor 3d2829778952625cc79d13c369769c989f38cbc0 was merged into 5181405c1d4046a3f96199070872a6fcc3413035 as d0427b5bea88cb31d4a33f87d63aeb6e23155770. Later observed main 5886f1e62441bbc272207dc541c9b89407d3e78a remains unreviewed; it was not fetched or merged here and still blocks final current-main delivery. Approved PR1440 was carried by the other lane, not the local native executor. The existing977-line preflight/doc figure and earlierL54 remain intact. Two pinned local sync-manifest/surface-coverage generators are selected in this source phase; no test/full/breadth, formal review, CI, publication, installation or activation is selected. All prior failed/unknown attempts remain unchanged.

Next: qualify the actual final owned source and inspect any later canonical delta before protected delivery. The overall local-first program remains incomplete.


## L56 — Exact-source claim evidence follow-through

Independent operator source checkpoint at 2026-11-01T09:58:11.141618+00:00. Inspected protected ancestor 5886f1e62441bbc272207dc541c9b89407d3e78a was merged into d003f7e7911c0178db4a58306566f2c9f4a8895a as 1a83a9bb056bf58cef874cd5e14c119c72e265b9. Only this fixed target was fetched/merged; any newer main still needs source inspection before final delivery. Approved1556 is an other-lane delivery, not local native coding. Preflight remains byte-identical977/doc977 and earlierL54/L55 stay intact. The original D003 full FAILED at a stale README claim-evidence line reference; its breadth never started. The normal claim writer/renderer reanchor only that evidence token after the two pinned derived-view generators; full/breadth/currentCI/reviews/protected landing/activation are still pending.

Next: qualify the newly committed source with a genuinely new full/breadth operation; preserve every earlier failed result. The local-first program remains incomplete.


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
