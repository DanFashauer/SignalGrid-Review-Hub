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
// The tick's own shapes (lane-tick.sh activation(): JOB_RE and the cutover regex), kept in one place.
export const ACTIVATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export const NOT_BEFORE_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/;
export const ACTIVATION_FORMAT = "signalgrid-brain-publication-activation/v1";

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

export function liveSha(repoRoot, rel) {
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
  if (active.format !== ACTIVATION_FORMAT) return { ...out, activation: "unknown-format" };
  if (active.enabled === false) return { ...out, verdict: "switched-off", activation: "switched-off" };
  if (active.enabled !== true) return { ...out, activation: "malformed" };
  out.activation = "enabled";

  const cut = typeof active.not_before === "string" && NOT_BEFORE_RE.test(active.not_before) ? Date.parse(active.not_before) : NaN;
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

/** The pins a current activation must carry for the files under repoRoot, computed by the SAME
 *  reader and the SAME dependency list that assess() compares against. Throws if any pinned file
 *  or the dependency list cannot be read: an unreadable file is never pinned as anything. */
export function computePins(repoRoot) {
  let deps = null;
  try { deps = pinnedDependencies(regularFile(join(repoRoot, TICK)).toString("utf8")); } catch { deps = null; }
  if (deps === null) throw new Error("the tick's pinned dependency list could not be read");
  const need = (rel) => { const h = liveSha(repoRoot, rel); if (h === null) throw new Error(`pinned file unreadable: ${rel}`); return h; };
  return {
    publisher_sha256: need(PUBLISHER),
    tick_sha256: need(TICK),
    dependency_sha256: Object.fromEntries(deps.map((rel) => [rel, need(rel)])),
  };
}

/** The tick's rules for the two owner-chosen fields. `now` is passed in, never read here. */
export function validateActivationId(id) {
  if (typeof id !== "string" || !ACTIVATION_ID_RE.test(id)) throw new Error("activation id must be 1-128 characters of A-Z a-z 0-9 _ -, starting with a letter or digit");
  return id;
}
export function validateNotBefore(value, now) {
  if (typeof value !== "string" || !NOT_BEFORE_RE.test(value)) throw new Error("not-before must look like 2026-11-27T09:00:00Z (UTC, with Z or +00:00)");
  const ms = Date.parse(value);
  const [y, mo, d] = value.slice(0, 10).split("-").map(Number);
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (Number.isNaN(ms) || real.getUTCFullYear() !== y || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d) throw new Error("not-before is not a real UTC date and time");
  if (!(ms <= now)) throw new Error("not-before is in the future; the tick refuses an activation until that time has passed");
  return value;
}

// What the PRINTER will write: stricter than what the checker tolerates. No fractional seconds, no hour 24,
// only Z or +00:00, a real calendar date, and not in the future. assess() above keeps its older, wider reading.
export const PRINTABLE_NOT_BEFORE_RE = /^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d:[0-5]\d(Z|\+00:00)$/;
export function validatePrintableNotBefore(value, now) {
  if (typeof value !== "string" || !PRINTABLE_NOT_BEFORE_RE.test(value)) throw new Error("not-before must look like 2026-11-27T09:00:00Z (UTC, whole seconds, with Z or +00:00)");
  return validateNotBefore(value, now);
}

/** True only when `bytes` hash to the lowercase 64-hex `expected`. */
export function digestMatches(bytes, expected) {
  return typeof expected === "string" && SHA.test(expected) && createHash("sha256").update(bytes).digest("hex") === expected;
}

/** The activation object that assess() reads as "current" for the files under repoRoot. */
export function buildActivation({ repoRoot, id, notBefore, now }) {
  validateActivationId(id);
  validateNotBefore(notBefore, now);
  return { format: ACTIVATION_FORMAT, enabled: true, activation_id: id, not_before: notBefore, ...computePins(repoRoot) };
}

/** The exact bytes to write: sorted keys, two-space indent, one trailing newline. */
export function activationBytes(activation) {
  const sort = (v) => Array.isArray(v) || v === null || typeof v !== "object" ? v : Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
  return Buffer.from(JSON.stringify(sort(activation), null, 2) + "\n", "utf8");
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
