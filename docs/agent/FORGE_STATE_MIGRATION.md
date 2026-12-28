# Forge state migration: GitHub-era data on the Mac, for GitLab

> **Retired. Do not follow this page.** All work is on GitHub since 2026-12-26 and GitLab is only a backup copy; the current flow is `docs/LANE_COORDINATION.md`. Never run `scripts/mac/migrate-forge-state.mjs --apply`: it would move the Mac's checkouts back to GitLab. It is kept as a record.

Owner direction (2026-12-04): take the data on the Mac that came from the GitHub era and convert it for GitLab so the independent brain can work as intended. The cloud lane cannot see the Mac's disk. This page is the evidence-backed map of every on-disk store the repo's code touches that carries GitHub identity, and the runbook for `scripts/mac/migrate-forge-state.mjs`, the converter the Mac runs itself.

Map taken at Alpha `5a5a971b0e2fa450680b99482ac5faef6277fdec`, read from the code. Where a GitHub-era shape is quoted it comes from the writer code or from history (`ae214be1a^`). Open merge requests !10, !11 and !12 change other files; this map reads Alpha.

## The short answer

Almost nothing on the Mac can be converted by rewriting bytes, and the code is the reason:

- Receipts, journals, publication attempts and the estate ledger are evidence of past GitHub events and are hash-bound to each other. Rewriting `repository` or a PR number breaks every binding and makes history lie. The converter reports them and leaves them.
- The brain's intake, re-file and ledger stores (`public-ready-issue-intake`, `public-ready-issue-refile`, `autonomous-intake`, any `ledger.json`, `brain-memory`) are not converted and not archived. See "The brain's intake, re-file and ledger stores stay as they are".
- The brain's other stores (`merge-queue.json`, `github-workbench`) are not in this repo (the brain's Python is not tracked). The repo proves nothing about their shape, so the converter does not touch them.
- What the repo proves is mechanically convertible: the `origin` remote of a checkout (the publisher refuses anything but one exact SSH URL). That is rule `git-origin/v1`.
- Issue numbers are converted only through `docs/agent/forge-issue-map.json` (23 entries, built from the GitLab issue titles `(GitHub #NNNN)` on #3 to #25), and only in a store the Mac names with an explicit descriptor (rule `json-issue-fields/v1`). An unmapped number leaves its record untouched and is reported. No number is guessed.

## Store map

Treatment: CONVERT, ARCHIVE (move aside, keep a copy) or LEAVE. "GitLab path" says what a reader does when it meets a GitHub-era record.

| Store (path pattern) | Writer | Reader | GitHub identity fields | GitLab path | Treatment |
| --- | --- | --- | --- | --- | --- |
| `<git-common-dir>/signalgrid-lane-records/` and marker `signalgrid-lane-records.json` | `scripts/lib/lane-attempt-store.mjs:17-25` | `lane-attempt-store.mjs:26-38` | none (path, dev, ino) | fine. Moving the directory breaks the marker (`:35` "delivery store missing, replaced or incompatible") | LEAVE |
| `.../<prefix>.submission.json` (receipt) | `scripts/lane-deliver.mjs:758-759` | `lane-deliver.mjs:341` (check-transport, case-insensitive), `:466` (readback, exact), `scripts/lib/lane-repair.mjs:118,130`, `scripts/mac/lane-tick.sh:397,432,454` | `repository` (GitHub slug) | held: `lane-deliver.mjs:322-327` exits 7 (`GITLAB_DELIVERY_HOLD`) for every mutation, `readback` and `check-transport` before any receipt is read; `lane-tick.sh:586-593` turns that into a permanent READBACK ONLY hold | LEAVE (evidence, hash-bound by `receipt_sha256`) |
| `.../*.submission.json.push(.raw).json`, `.push-ref(.raw).json` | `lane-deliver.mjs:763-764`, `:419-428` | `lane-deliver.mjs:383-396,449-459`, `lane-tick.sh:421-446` | `repository`; GitHub push text in stdout/stderr | same hold | LEAVE |
| `.../<receipt>.readback.journal`, `.readback-blobs/`, `.readback-index.json` | `scripts/lib/lane-readback.mjs:82-84`, `lane-deliver.mjs:515-535` | `lane-readback.mjs`, `lane-deliver.mjs:475-481` | raw `gh pr view` JSON (PR number, check rollups) in the blobs | same hold. Blobs are hash-verified on read, so an edit corrupts the journal | LEAVE |
| `.../.sg-heartbeat-*.{log,exit}`, `.sg-last-heartbeat-attempt`, `.sg-last-heartbeat-result` | `lane-tick.sh:216-254,707-716` | `lane-tick.sh:565-640` | github.com URLs and PR numbers as log text | an unresolved GitHub-era attempt holds every new heartbeat (`lane-tick.sh:586-593`); deleting the pointer beside evidence is damage (`:638-640`) | LEAVE |
| `.../pending-heartbeat-<sha>.*`, `repair-*.repair-request.json` | `lane-tick.sh:482-546`, `lane-repair.mjs` | `lane-repair.mjs:207-245` | `repository`, `pr_number`, github.com `where` URL (`lane-tick.sh:525`) | held (exit 7). `lane-tick.sh:525` still mints github.com URLs (pinned file, owner-side) | LEAVE |
| `~/.local/state/signalgrid/brain-publications/activation.json` | by hand from `scripts/brain-activation-print.mjs` | `lane-tick.sh:1258-1277`, `scripts/lib/brain-activation-check.mjs` | none | refuses: `:1272-1275` needs the publisher and tick sha256 to match, and they changed. Owner re-issues | LEAVE old bytes; owner re-issues |
| `.../brain-publications/attempts/<job>/{intent,readback,stdout.raw,...}`, and the mirror directory beside the state directory (`lane-tick.sh:1287`) | `lane-tick.sh:1802-1811`, `:1643-1692`, `:1759-1761` | `lane-tick.sh:1431-1445` | `repo` (GitHub slug), `prUrl`, `public_url` (github.com) | read as CONSUMED and skipped, never republished. The anchor pins the dev/ino of these directories (`:1293-1294`) | LEAVE in place, never move |
| the publication anchor file in `~/.local/state/signalgrid/` (named at `lane-tick.sh:1288`) | owner activation (not in repo) | `lane-tick.sh:1288-1294` | none | breaks if state, mirror or attempts directories move | LEAVE |
| `~/.local/state/signalgrid/estate-attempts.jsonl`, `.claims/`, `<lane-records>/.sg-estate-cursor` | `scripts/mac/estate-queue.mjs:313,296-306` | `estate-queue.mjs:277` (header `repo` must equal its slug) | header `repo`; per-line `number` is a GitHub PR number | the code still defaults to the GitHub slug and `gh`, so it keeps operating on GitHub and accepts the old ledger | LEAVE (numbers collide with MR iids) |
| `~/SignalGrid-Local-AI/brain-state/autonomy.sqlite3` | brain (not in repo) | `scripts/mac/brain-proposal-pr.mjs:225,1193-1194` | `repo` column is the project name `SignalGrid-Review-Hub` | accepted as is. Converting the column to the GitLab spelling makes the publisher refuse every job | LEAVE |
| `brain-state/auto-publish-review/clearances`, `brain-state/contained-publication/**` | brain, not in repo | `brain-proposal-pr.mjs:601-640,743-880` | none | expired (1 h TTL) and bound to the old publisher hash | LEAVE |
| `<checkout>/.git/config` `remote.origin.url` / `pushurl` | `git` | `brain-proposal-pr.mjs:1025` (must equal `CANONICAL_REMOTE` exactly), `lane-tick.sh:1370-1372`, `scripts/loop-state.mjs:33,728-739` | the GitHub URL itself | the publisher refuses publication | CONVERT (`git-origin/v1`) |
| `~/Library/Caches/signalgrid/build-tick/**`, `<repo>.build` clone | `scripts/mac/build-tick.sh:143,413-428` | same | none in the ledger; `<repo>.build` origin is rewritten every run (`:413-428`) | self-heals | LEAVE |
| `~/.config/gh/` (gh auth) | `gh` | `lane-deliver.mjs:745`, `estate-queue.mjs`, `scripts/mac/gh-pr.mjs`, `build-tick.sh:731,950` | host credential, not repo identity | n/a | LEAVE, owner |
| `~/.config/signalgrid/gitlab-token`, Keychain item | owner | `scripts/lib/forge.mjs:94-116` | none (GitLab credential) | n/a | never read, printed or moved |
| launchd plists `com.signalgrid.*` | `scripts/mac/install-launchd.sh:63-93` | launchd | none (label, WorkingDirectory, PATH, HOME) | WorkingDirectory is a runtime copy at a GitHub-era commit until the installer is re-run | LEAVE; owner re-runs the installer |
| work-queue claims `refs/queue/claims/<hex>` | `scripts/work-queue.mjs:22,355-373` | same | `pr` (GitHub PR number), `task` ids `pr:<n>`, `issue:<n>` | remote forge refs, not on disk. GitHub claim records are refused by the GitLab claim journal (`scripts/lib/gitlab-claim-journal.mjs:22-28`) | LEAVE |
| saved route runs, intake snapshots, admission inputs | route runner, brain | `scripts/mac/local-brain/route-runner.mjs:389-397`, `scripts/work-queue.mjs:432-505`, `scripts/mac/local-brain/admission-check.mjs:343` | `repository`, GitHub `number`, `repository_url` | each parser refuses the other forge's snapshot whole | ARCHIVE by the owner if any are stored; never convert `iid` and `number` |
| `brain-state/public-ready-issue-intake/<n>-{intent,observed,note}.json`, `brain-state/public-ready-issue-refile/<n>-*.json`, `brain-state/autonomous-intake/ledger.json` | brain Python, **not in this repo** | brain Python, not in this repo | the issue number is the FILE NAME, repeated inside as `issue_number` | accepted as is: an old `<n>-intent.json` is what stops an old issue being taken in again; GitLab-era records are written as `gitlab-<n>-*` | LEAVE; a `--rules` descriptor aimed here refuses the whole run |
| brain merge queue, workbench | brain Python, **not in this repo** | not in this repo | unknown | unknown | LEAVE; see questions below |
| tracked `docs/agent/lane-mailbox.json` | by hand | `lane-deliver.mjs:803-810`, `scripts/raised-hands.mjs:497`, `scripts/src/lane-messages-proof.ts:192` | `pr` 2536, `url`, `branch` | not reached on GitLab (exit 7 first) | needs a decision in a merge request: the wake mechanism (`gh pr comment`) has no GitLab twin |
| tracked `docs/agent/scheduled-routines.json:58` `retiredEvidence.repositoryUrl` | by hand | `scripts/check-scheduled-routines.mjs:405-407,446-448` | exact GitHub URL | refuses if rewritten (both paths) | LEAVE |
| tracked `artifacts/lane-messages/**` (650 files), `artifacts/raised-hands/**` (140), `artifacts/agent-heartbeats/**` | `scripts/lane-message.mjs:273,314`, `scripts/mac/lane-tick.sh:525` | `scripts/check-lane-messages.mjs`, `scripts/check-raised-hands.mjs:152-155` | free text only (`#NNNN`, github.com URLs, run ids); `where` URL on 19 hands | no reader validates a number or host | LEAVE (history) |
| tracked `artifacts/sim-requests/**`, `sim-results/**`, `live-evidence/**` | `scripts/mac/run-requests.mjs:46,487` | `scripts/check-sim-result-provenance.mjs:11-20`, `scripts/check-live-sync.mjs` | none (the slug hits are local checkout paths in captured output) | a later commit to a cited log or png turns the provenance gate FATAL | LEAVE |
| tracked `docs/agent/estate-20261023/**` | one-off | no reader | `repository`, 79 PR numbers, two scripts that delete GitHub branches | n/a | LEAVE; mark do-not-run |
| tracked `docs/agent/VENDOR_DOC_MANIFEST.json`, `CLAIM_INVENTORY.json` | by hand | `scripts/check-vendor-doc-drift.mjs`, `scripts/check-claim-inventory-anchors.mjs:38-47,508` | github.com URLs as keys and quoted fragments | converting falsifies the verified dates, and a changed quote raises the absent-fragment ratchet | LEAVE |
| `scripts/cutover/**` and any mono clone with remotes `home`, `dev-source` | one-off | none | GitHub remotes | n/a | ARCHIVE or LEAVE by the owner |

No digest, hash or seal covers any GitHub-bound field in `artifacts/**`, `docs/agent/**` or `config/**`. The only hard coupling is `scheduled-routines.json:58` above.

## What the converter does and does not do

`scripts/mac/migrate-forge-state.mjs` (Node, no dependencies):

- **Default is a dry run.** It prints one line per store (store, records, action, reason) and exits 0 changing nothing. `--apply` is required to change anything.
- **`git-origin/v1`** (`--checkout <dir>`, repeatable): rewrites `remote.origin.url` to `git@gitlab.com:DanFashauer/signalgrid-review-hub.git` when it is a GitHub form of this project (https, ssh, scp style, with or without `.git`) or a non-canonical GitLab form, and removes any GitHub `pushurl`. Any other URL, a second origin section, or an `insteadOf` rewrite is UNRECOGNISED and untouched. The values are read with `git config`, so a linked worktree (where `.git` is a file) works and the edit lands in the main repository's configuration.
- **Evidence stores** (`--lane-records`, `--state-dir`, `--brain-state`): inventory only. It counts and names, reads a receipt only for its `repository` field, and never rewrites or moves them. It says so in its output.
- **`json-issue-fields/v1`** (`--rules <descriptor.json>`, repeatable): the Mac supplies the shape explicitly. A descriptor names a root (`brain-state`, `state-dir`, `lane-records` is refused, `home`), a directory, a filename pattern, a marker field holding the repository (GitHub value to GitLab value), and for `convert` the JSON pointers of integer issue-number fields. A record converts only when its marker is the GitHub repository, every issue field is in the map, and its bytes round-trip exactly. A marker already at the GitLab value is a no-op. A descriptor aimed at a receipt, journal, attempt, readback, anchor, clearance or secret-named path is refused. `action: "archive"` moves matching GitHub-marked records out after the backup copy exists.
- **Protected brain stores.** A descriptor (`convert` or `archive`) whose target has a path segment named `public-ready-issue-intake`, `public-ready-issue-refile`, `autonomous-intake` or `brain-memory`, or that can match a file named `ledger.json`, refuses the whole run with exit 2 before anything is written. No flag overrides it.
- **Output.** Paths are printed relative to the directories passed on the command line (`<checkout 1>`, `<brain-state>`, `<backup-dir>`), never as absolute paths, and never with the user name.
- **Backup first.** `--backup-dir` must be outside every git tree and every converted root; the converter refuses otherwise. Each touched file is copied to `<backup-dir>/<stamp>/files/NNNN`, read back and compared byte for byte, and a `restore-manifest.json` with before and after hashes is written and read back. If any read-back differs, nothing is changed.
- **Stamp.** `--stamp YYYYMMDDTHHMMSSZ` is an argument. The conversion logic reads no clock.
- **Strict by default.** Any UNRECOGNISED or UNMAPPED record makes `--apply` refuse with exit 3 and change nothing. `--no-strict` applies only the recognised subset and still reports the rest.
- **Idempotent.** A second run changes nothing and prints `no-op`.
- **Secrets.** Paths or names matching token, key, credential, password, `.ssh`, `~/.config/gh`, `~/.config/signalgrid`, Keychains are skipped and named only. A record whose content matches a credential pattern is not parsed, printed or copied. Symlinks are refused, never followed out of the root.
- **`--restore <manifest>`** puts every file back from the backup. It refuses to overwrite a file that is neither the original nor the converted bytes.
- It does **not** touch launchd, the Actions runner, credentials, the Keychain, activation or its anchor, any receipt, journal, attempt, readback or ledger, `autonomy.sqlite3`, or any tracked file.

Exit codes: 0 ok or dry run, 1 self-test failure, 2 usage or refusal, 3 strict stop, 4 backup or restore failure, 5 post-apply check failure.

## The brain's intake, re-file and ledger stores stay as they are

`public-ready-issue-intake`, `public-ready-issue-refile` and `autonomous-intake/ledger.json` are not converted and not archived. The brain reads the issue number from the file name (`<n>-intent.json`) and refuses a record whose inner `issue_number` differs, and the records are hash-bound to each other, so renumbering one breaks it and moving one lets an old issue be taken in a second time. Nothing needs separating either: the brain already writes its GitLab-era records under `gitlab-<n>-*` names, so old and new records do not collide. The ledger also holds private notes, which is one more reason the converter never opens it.

## Commands for the Mac

Replace the paths with the real ones. The checkout is the fixed checkout; `<lane-records>` is `$(git -C <checkout> rev-parse --path-format=absolute --git-common-dir)/signalgrid-lane-records`.

```sh
cd <checkout>                      # a clean checkout of the branch that carries the converter
# 1. dry run: prints a plan, changes nothing
node scripts/mac/migrate-forge-state.mjs \
  --checkout <checkout> --checkout <checkout>.build \
  --lane-records "<lane-records>" --state-dir "$HOME/.local/state/signalgrid" \
  --brain-state "$HOME/SignalGrid-Local-AI/brain-state"
# 2. review every line before going on
# 3. apply (the backup directory is outside every git tree)
node scripts/mac/migrate-forge-state.mjs <same arguments> \
  --apply --backup-dir "$HOME/SignalGrid-Migration-Backups" --stamp "$(date -u +%Y%m%dT%H%M%SZ)"
# 4. verify: a second dry run must report nothing to change
node scripts/mac/migrate-forge-state.mjs <same arguments>
# 5. restore if needed
node scripts/mac/migrate-forge-state.mjs --restore "$HOME/SignalGrid-Migration-Backups/<stamp>/restore-manifest.json"
```

Only `--stamp` takes the clock, and only in the shell, never in the converter. Pass `--no-strict` only after reading the UNRECOGNISED and UNMAPPED lines.

## Questions only the Mac can answer

Names and counts only; never paste contents.

1. `git -C <checkout> remote -v` and `git config --get-regexp 'url\..*insteadof'` for the fixed checkout, `<checkout>.build`, the tick worktree, `DEV` and `signalgrid-mcp`. Which still point at GitHub?
2. `ls "<lane-records>" | wc -l`, and for every `.sg-heartbeat-*.exit` file the digit it holds. Is any attempt unresolved (exit absent, 1, 2 or 3)? What case does the origin URL in the oldest receipt use (`repository` in `*.submission.json`)?
3. `ls -la ~/.local/state/signalgrid ~/.local/state/signalgrid/brain-publications`, and `grep -l github.com ~/.local/state/signalgrid/brain-publications/attempts/*/readback.json | wc -l`. First line of `estate-attempts.jsonl` (header only).
4. `pnpm run brain:activation-check` (fixed words), and the `runtime-age=` line of `node scripts/mac/diagnose-independence.mjs`.
5. `grep -rIl -E 'github\.com|SignalGrid-Review-Hub' ~/SignalGrid-Local-AI/brain-state --include='*.json' --include='*.jsonl'` (file names only), and `sqlite3 -readonly autonomy.sqlite3 "select repo,kind,status,count(*) from autonomy_jobs group by 1,2,3"`.
6. For `merge-queue.json` and `github-workbench` only: the key names of one record (not values), which field holds the repository, which holds the issue or PR number, and whether the number is an integer. Do not write a descriptor for `public-ready-issue-intake`, `public-ready-issue-refile` or `autonomous-intake/ledger.json`: the converter refuses it (see the section above).
7. Is `gh` on PATH and authenticated? If yes, `estate-queue.mjs` runs hourly against GitHub (`lane-tick.sh:1052`).
8. Is gitlab.com in `known_hosts`, is the account SSH key registered on GitLab, and does `~/.config/signalgrid/gitlab-token` or a Keychain entry exist (yes or no only)?
9. Where does the route runner keep `route-runner.config.json` and the claim holder token (`work-queue.mjs:517` stores only a hash remotely)?
10. Is there a post-merge journal or continuation store on disk, and where? The repo names none.

## Stays with the owner

- launchd jobs and re-running `install-launchd.sh` so the tick runtime is a GitLab-era commit; `publisher-autoapprove` (needs `gh`; porting it is an owner decision); `mobile-viewer`.
- The GitHub Actions runner.
- Credentials: `gh` auth, the GitLab token, SSH keys, Keychain.
- Re-issuing `activation.json` and re-sealing the publication anchor (`brain-activation-print.mjs` cannot write it).
- Registering GitLab lane delivery (the exit 7 hold in `lane-deliver.mjs:322-327` is deliberate) and any edit to the pinned files.
- The wake mechanism for the cloud lane (`docs/agent/lane-mailbox.json`).
- Publisher approval.

## Public-safety note

This page and the converter name store paths and field names only. No receipt, ledger or brain content is quoted. The converter never prints a record's values.
