// Read-only: does this Mac's brain-publication activation still match the files it pins?
//
// The tick (scripts/mac/lane-tick.sh, activation()) refuses to publish unless the private
// activation.json is enabled AND its publisher/tick/dependency sha256 pins equal the files on
// disk. Any landing that touches a pinned file therefore makes an existing activation stale,
// and until the tick itself says so the only public symptom is "brain publication disabled or
// unavailable". This answers the question in one run, on the machine that holds the file.
//
// It decides nothing and grants nothing: it never writes, never creates the activation, and a
// "current" verdict covers the pins only — custody, the cutover time's meaning for a job and
// the reviewed-job list are still the tick's to check. It prints fixed words and repository
// paths; never a hash, the state directory, or anything read from the private file.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const TICK = "scripts/mac/lane-tick.sh";
export const PUBLISHER = "scripts/mac/brain-proposal-pr.mjs";
const SHA = /^[0-9a-f]{64}$/;

/** The pinned dependency list, read from the tick's own literal so the two cannot drift. */
export function pinnedDependencies(tickSource) {
  const m = /^DEPENDENCIES = \(([^)]*)\)$/m.exec(tickSource);
  if (!m) return null;
  const names = [...m[1].matchAll(/'([^'\\]+)'/g)].map((x) => x[1]);
  const rest = m[1].replace(/'[^'\\]+'/g, "").replace(/[\s,]/g, "");
  return names.length > 0 && rest === "" && new Set(names).size === names.length ? names : null;
}

function regularFile(path) {
  // One descriptor for the check and the read: O_NOFOLLOW refuses a symlink at open, and the
  // regular-file test is made on the opened file, so nothing can be swapped in between.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("not a regular file");
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

function liveSha(repoRoot, rel) {
  try { return createHash("sha256").update(regularFile(join(repoRoot, rel))).digest("hex"); }
  catch { return null; }
}

function pinState(stored, live) {
  if (live === null) return "unreadable-file";
  if (typeof stored !== "string" || !SHA.test(stored)) return "missing-or-malformed-pin";
  return stored === live ? "current" : "stale";
}

/**
 * @returns {{verdict: "current"|"stale"|"not-activated"|"switched-off"|"unknown", activation: string, cutover: string, pins: {path: string, state: string}[]}}
 * Unknown is never folded into current: anything unreadable or malformed is "unknown".
 */
export function assess({ stateDir, repoRoot, now }) {
  const out = { verdict: "unknown", activation: "unreadable", cutover: "not-read", pins: [] };
  let raw;
  try { raw = regularFile(join(stateDir, "activation.json")); }
  catch (e) {
    if (e?.code === "ENOENT") return { ...out, verdict: "not-activated", activation: "absent" };
    return out;
  }
  let active;
  try { active = JSON.parse(raw.toString("utf8")); } catch { return out; }
  if (active === null || typeof active !== "object" || Array.isArray(active)) return out;
  if (active.format !== "signalgrid-brain-publication-activation/v1") return { ...out, activation: "unknown-format" };
  if (active.enabled === false) return { ...out, verdict: "switched-off", activation: "switched-off" };
  if (active.enabled !== true) return { ...out, activation: "malformed" };
  out.activation = "enabled";

  const cut = typeof active.not_before === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(active.not_before) ? Date.parse(active.not_before) : NaN;
  out.cutover = Number.isNaN(cut) ? "malformed" : cut <= now ? "passed" : "in-the-future";

  let deps = null;
  try { deps = pinnedDependencies(regularFile(join(repoRoot, TICK)).toString("utf8")); } catch { deps = null; }
  out.pins.push({ path: PUBLISHER, state: pinState(active.publisher_sha256, liveSha(repoRoot, PUBLISHER)) });
  out.pins.push({ path: TICK, state: pinState(active.tick_sha256, liveSha(repoRoot, TICK)) });
  if (deps === null) { out.pins.push({ path: "(dependency list)", state: "unreadable-file" }); return out; }
  const stored = active.dependency_sha256;
  const storedOk = stored !== null && typeof stored === "object" && !Array.isArray(stored);
  for (const rel of deps) out.pins.push({ path: rel, state: pinState(storedOk && Object.hasOwn(stored, rel) ? stored[rel] : undefined, liveSha(repoRoot, rel)) });
  if (storedOk) for (const extra of Object.keys(stored)) if (!deps.includes(extra)) out.pins.push({ path: "(a pin the tick no longer lists)", state: "missing-or-malformed-pin" });

  const states = out.pins.map((p) => p.state);
  if (out.cutover !== "passed" || states.some((s) => s === "unreadable-file" || s === "missing-or-malformed-pin")) out.verdict = "unknown";
  else out.verdict = states.every((s) => s === "current") ? "current" : "stale";
  return out;
}

export function render(result) {
  const lines = [`activation: ${result.activation}`, `cutover: ${result.cutover}`];
  for (const p of result.pins) lines.push(`pin ${p.path}: ${p.state}`);
  const say = {
    "current": "VERDICT: pins current — the activation still matches this checkout. This checks the pins only; custody and the reviewed-job list are the tick's.",
    "stale": "VERDICT: STALE — a pinned file changed after the activation was issued. The tick refuses to publish until the activation is re-issued for these files.",
    "not-activated": "VERDICT: NOT ACTIVATED — there is no activation on this machine. The tick will not publish.",
    "switched-off": "VERDICT: SWITCHED OFF — the activation says enabled: false. The tick will not publish.",
    "unknown": "VERDICT: UNKNOWN — something could not be read or is malformed. Unknown is not current; the tick refuses in this state.",
  }[result.verdict];
  lines.push(say);
  return lines.join("\n") + "\n";
}

export const EXIT = { "current": 0, "stale": 1, "not-activated": 1, "switched-off": 1, "unknown": 2 };
