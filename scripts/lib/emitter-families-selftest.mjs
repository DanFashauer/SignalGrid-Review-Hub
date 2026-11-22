// End-to-end self-test cases for the emitter-family cross-check, shared by the gates that use
// scripts/lib/emitter-families.mjs. Each case runs the WHOLE gate as a child process against a
// scratch git repo holding a copy of its scan root, so a removed `process.exit(1)` or a dropped
// check inside the gate goes RED here, not just a unit call into the library.
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
  const run = (mutate) => {
    const tmp = mkdtempSync(join(tmpdir(), "emitter-family-e2e-"));
    try {
      for (const root of [scanRoot, ...extraRoots]) cpSync(resolve(repoRoot, root), join(tmp, root), { recursive: true });
      mkdirSync(join(tmp, "scripts", "lib"), { recursive: true });
      cpSync(resolve(repoRoot, "scripts", gateFile), join(tmp, "scripts", gateFile));
      for (const lib of ["scratch-git.mjs", "emitter-families.mjs", "emitter-families-selftest.mjs"]) cpSync(resolve(repoRoot, "scripts/lib", lib), join(tmp, "scripts", "lib", lib));
      mutate(join(tmp, scanRoot));
      scratchGitOk(tmp, ["init", "-q"]);
      scratchGitOk(tmp, ["add", "-A"]);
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
  return [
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
