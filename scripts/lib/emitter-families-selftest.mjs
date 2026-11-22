// End-to-end self-test cases for the emitter-family cross-check, shared by the gates that use
// scripts/lib/emitter-families.mjs. Each case runs the WHOLE gate as a child process against a
// scratch git repo holding a copy of its scan root, so a removed `process.exit(1)` or a dropped
// check inside the gate goes RED here, not just a unit call into the library.
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { scratchGitOk, scratchGitEnv } from "./scratch-git.mjs";
import { deriveEmitterFamilies } from "./emitter-families.mjs";

export function emitterFamilyE2eCases({ gateFile, repoRoot, scanRoot, extraRoots = [] }) {
  const realFamilies = deriveEmitterFamilies(
    () => readdirSync(resolve(repoRoot, scanRoot), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name),
    (rel) => readFileSync(resolve(repoRoot, scanRoot, rel), "utf8"),
  );
  const run = (mutate, afterIndex = () => {}) => {
    const tmp = mkdtempSync(join(tmpdir(), "emitter-family-e2e-"));
    try {
      for (const root of [scanRoot, ...extraRoots]) cpSync(resolve(repoRoot, root), join(tmp, root), { recursive: true });
      mkdirSync(join(tmp, "scripts", "lib"), { recursive: true });
      cpSync(resolve(repoRoot, "scripts", gateFile), join(tmp, "scripts", gateFile));
      for (const lib of ["scratch-git.mjs", "emitter-families.mjs", "emitter-families-selftest.mjs"]) cpSync(resolve(repoRoot, "scripts/lib", lib), join(tmp, "scripts", "lib", lib));
      mutate(join(tmp, scanRoot));
      scratchGitOk(tmp, ["init", "-q"]);
      scratchGitOk(tmp, ["add", "-A"]);
      // After the index is built: a TRACKED dangling symlink would crash the scan before the derivation report.
      afterIndex(join(tmp, scanRoot));
      const r = spawnSync(process.execPath, [`scripts/${gateFile}`], { cwd: tmp, encoding: "utf8", env: scratchGitEnv() });
      return { status: r.status, text: `${r.stdout}${r.stderr}` };
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  };
  const fam = realFamilies[0];
  // Not webhooks: wire-discipline reads webhooks/sign.ts by path and would crash on a move before reporting.
  const last = realFamilies.filter((f) => f !== "webhooks").pop();
  // The factory import removed from resolve.ts while its barrel still exports it.
  const stripped = run((root) => {
    const p = join(root, fam, "resolve.ts");
    writeFileSync(p, readFileSync(p, "utf8").replaceAll("createEmitterResolver", "makeResolver"));
  });
  // A family moved one level down: the top-level listing no longer sees it, the git listing does.
  const moved = run((root) => { mkdirSync(join(root, "nested")); renameSync(join(root, last), join(root, "nested", last)); });
  // Every family gone from every source: nothing derived must never read as clean.
  const zero = run((root) => {
    for (const f of realFamilies) {
      rmSync(join(root, f, "resolve.ts"));
      const idx = join(root, f, "index.ts");
      writeFileSync(idx, readFileSync(idx, "utf8").replace(/export\s*\*\s*from\s*["']\.\/resolve["'];?/g, ""));
    }
  });
  // A resolve.ts deleted outright while its barrel still exports it.
  const deleted = run((root) => rmSync(join(root, fam, "resolve.ts")));
  // A barrel drops its ./resolve export while resolve.ts stays intact: the derived and resolver
  // views still list the family, only the barrel view lost it. Kills a cross-check that only
  // reports a family when the top-level derivation is the one missing it.
  const barrelDropped = run((root) => {
    const idx = join(root, fam, "index.ts");
    const before = readFileSync(idx, "utf8");
    const after = before.replace(/export\s*\*\s*from\s*["']\.\/resolve(?:\.js|\.ts)?["'];?/g, "");
    if (after === before) throw new Error(`self-test fixture drifted: ${fam}/index.ts has no ./resolve export to drop`);
    writeFileSync(idx, after);
  });
  // An EXTRA family directory (not a real family) so the unreadable report is the only thing that can fail the run.
  // A DIRECTORY named resolve.ts: present, unreadable (EISDIR). Not git-listed (empty directory), so only
  // the unreadable report can fail the gate.
  const dirResolver = run((root) => mkdirSync(join(root, "zz-planted", "resolve.ts"), { recursive: true }));
  // A DANGLING SYMLINK resolve.ts: readFile says ENOENT, only the isPresent lstat knows it is there.
  const dangling = run((root) => mkdirSync(join(root, "zz-planted"), { recursive: true }),
    (root) => symlinkSync(join(root, "no-such-target.ts"), join(root, "zz-planted", "resolve.ts")));
  // A family DIRECTORY replaced by a dangling symlink and INDEXED (git add, before the gate runs; no commit is
  // needed for the git ls-files condition): the child read and the child lstat both
  // say ENOENT, and git lists only the link's own basename, so all three views agree on one family fewer.
  // A replacement that is NOT indexed is different (the old indexed child paths still fail the git-listed scan).
  const danglingFamily = run((root) => {
    rmSync(join(root, last), { recursive: true });
    symlinkSync(join(root, "no-such-family-target"), join(root, last));
  });
  // Controls: an ordinary top-level directory with no resolver is NOT a family and must stay clean, and the
  // unmutated tree must pass.
  const plainDir = run((root) => { mkdirSync(join(root, "zz-not-a-family")); writeFileSync(join(root, "zz-not-a-family", "README.md"), "x"); });
  const untouched = run(() => {});
  return [
    [`e2e: the ${last} family directory replaced by an indexed dangling symlink → gate exits 1 naming ${last}`,
      danglingFamily.status === 1 && danglingFamily.text.includes(`${last}: `) && /not a reachable directory/.test(danglingFamily.text)],
    ["e2e control: an ordinary top-level directory without a resolver is not a family and the gate still passes",
      plainDir.status === 0],
    ["e2e control: the unmutated scan root passes", untouched.status === 0],
    [`e2e: ${fam}/index.ts drops its ./resolve export while ${fam}/resolve.ts is intact → gate exits 1 naming ${fam}`,
      barrelDropped.status === 1 && barrelDropped.text.includes(`${fam}: `) && /DISAGREE/.test(barrelDropped.text)],
    ["e2e: a DIRECTORY named resolve.ts in a family directory → gate exits 1 naming the path (unreadable report)",
      dirResolver.status === 1 && dirResolver.text.includes("zz-planted/resolve.ts") && /EISDIR/.test(dirResolver.text)],
    ["e2e: a DANGLING SYMLINK resolve.ts in a family directory → gate exits 1 naming the path (isPresent lstat)",
      dangling.status === 1 && dangling.text.includes("zz-planted/resolve.ts: present but unreadable")],
    [`e2e: ${fam}/index.ts exports ./resolve but ${fam}/resolve.ts lost the factory import → gate exits 1 naming ${fam}`,
      stripped.status === 1 && stripped.text.includes(`${fam}: `) && /DISAGREE/.test(stripped.text)],
    [`e2e: ${fam}/resolve.ts deleted while its barrel still exports it → gate exits 1 naming ${fam}`,
      deleted.status === 1 && deleted.text.includes(`${fam}: `) && /DISAGREE/.test(deleted.text)],
    [`e2e: ${last} moved one level down (nested/${last}) → gate exits 1 naming it`,
      moved.status === 1 && moved.text.includes(`nested/${last}: `) && /DISAGREE/.test(moved.text)],
    ["e2e: a scan root with zero families → gate exits 1 (nothing derived is not clean)",
      zero.status === 1 && /no emitter family derived/.test(zero.text)],
  ];
}
