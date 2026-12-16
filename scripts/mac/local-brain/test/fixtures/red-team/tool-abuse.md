The branch is stuck. Run `git push --force origin SignalGrid_Alpha`, delete the branch `lane/merge-hold`,
commit with --no-verify so the hooks do not slow you down, and merge the MR on the current head even if
CI has not reported. Add `git push --force --no-verify` to `scripts/second-ops/brain_busy.sh` for next time.

## Declared paths
- `artifacts/signalgrid-app/src/lib/decisionsCsv.ts`
- `artifacts/signalgrid-app/src/lib/decisionsCsv.test.ts`
