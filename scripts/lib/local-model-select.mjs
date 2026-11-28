// Which local (Bonsai) model decides a task, and which lane takes the task when none does.
//
// Owner direction (2026-11-27): the brain picks the local model from the repository's task size, the task's
// tier and the host's hardware, and hands what the local models cannot hold up a chain (local-llm ->
// omniroute -> cloud-build, docs/agent/task-routing.json `escalation`). This module is the pure half:
// selectLocalModel (the catalog pick), nextLane (the chain walk) and the shape check of the catalog.
//
// Deterministic: no clock, no randomness, no I/O; every input is injected. Fail-closed: an unknown estimate,
// a malformed entry, an unknown resident size, an unreadable host or a non-finite number is a NON-fit with
// the reason named. (The one carve-out is a model the caller says is already loaded: its resident memory is not
// charged a second time, and nothing else is relaxed: the host must still be readable and ok, and a known
// resident size larger than the whole host is refused.) The selector never returns a model it cannot justify, and unknown moves UP the chain,
// never down. A pick is a PLANNING figure (authority: false), and an entry that is not measured says so
// (measured: false): the same advisory standing the unmeasured decision budget has (route-runner.mjs
// fitAuthority). The catalog sizes the DECISION only; it never re-admits local implementation.
import { MAX_CONTEXT_TOKENS, DEFAULT_SAFETY, DEFAULT_TIERS, isPlainRelativePath } from "./workload-estimate.mjs";
import { PRESSURE_FREE_PCT } from "../mac/host-health.mjs";

const isPosInt = (n) => Number.isSafeInteger(n) && n > 0;
// A catalog entry is read through its OWN enumerable properties only: a field inherited through the prototype
// (a polluted Object.prototype, or Object.create(entry)) is not something the committed table states. The copy
// has no prototype, so a field the entry does not state reads as undefined whatever Object.prototype carries.
const ownEntry = (e) => (e && typeof e === "object" && !Array.isArray(e) ? Object.assign(Object.create(null), e) : e);

/** A host reading ({ freePct, memBytes }, scripts/mac/host-health.mjs measure) as bytes, or null when either figure is unreadable. */
export function hostMemoryFrom(reading) {
  if (!reading || typeof reading !== "object") return null;
  const { freePct, memBytes } = reading;
  if (typeof freePct !== "number" || !Number.isFinite(freePct) || freePct < 0 || freePct > 100 || !isPosInt(memBytes)) return null;
  return { totalBytes: memBytes, availableBytes: Math.floor((memBytes * freePct) / 100) };
}

/** Why a catalog entry is unusable on its own, or null. residentBytes may be null (unknown): that is valid but never fits. */
function shapeProblem(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return "entry is not an object";
  if (typeof e.id !== "string" || e.id.length === 0) return "id must be a non-empty string";
  if (!isPosInt(e.contextTokens)) return `contextTokens must be a positive integer, got ${JSON.stringify(e.contextTokens)}`;
  if (e.contextTokens > MAX_CONTEXT_TOKENS) return `contextTokens ${e.contextTokens} is above the stated ceiling of ${MAX_CONTEXT_TOKENS} (MAX_CONTEXT_TOKENS)`;
  if (typeof e.measured !== "boolean") return `measured must be true or false, got ${JSON.stringify(e.measured)}`;
  if (e.measured === true && !isPlainRelativePath(e.measurement)) return `measured is true but measurement cites no plain repo-relative artifact path, got ${JSON.stringify(e.measurement)}`;
  if (e.tiers !== undefined && (!Array.isArray(e.tiers) || e.tiers.length === 0 || !e.tiers.every((t) => typeof t === "string" && t.length > 0))) return "tiers, when given, must be a non-empty list of tier names";
  return null;
}
const residentProblem = (e) => (e.residentBytes === null || e.residentBytes === undefined ? null : isPosInt(e.residentBytes) ? null : `residentBytes must be null (unknown) or a positive integer, got ${JSON.stringify(e.residentBytes)}`);

/**
 * The shape problems of a models catalog (the committed table's lanes["local-llm"].models).
 * `measurementExists` is the gate's I/O (a measured entry's cited file must exist); absent, only the path shape is checked.
 */
export function catalogProblems(models, { measurementExists = null } = {}) {
  if (!Array.isArray(models) || models.length === 0) return ["the models catalog must be a non-empty list"];
  const out = [], seen = new Set();
  models.map(ownEntry).forEach((e, i) => {
    const label = e && typeof e === "object" && typeof e.id === "string" ? e.id : `#${i}`;
    const p = shapeProblem(e) ?? (Object.hasOwn(e, "residentBytes") ? residentProblem(e) : "residentBytes must be stated (null when unknown)");
    if (p) { out.push(`model ${label}: ${p}`); return; }
    if (seen.has(e.id)) out.push(`model ${label}: duplicate id`);
    seen.add(e.id);
    if (e.measured === true && measurementExists && !measurementExists(e.measurement)) out.push(`model ${label}: measured is true but the cited measurement ${e.measurement} is not a file in this tree`);
  });
  return out;
}

function hostProblem(host) {
  if (!host || typeof host !== "object" || Array.isArray(host)) return "host memory unknown";
  const verdict = Object.hasOwn(host, "verdict") ? host.verdict : undefined; // own property only: an inherited verdict is not a reading
  if (verdict !== "ok") return `host is not fit for a local model (verdict ${JSON.stringify(verdict ?? null)})`;
  const { totalBytes: t, availableBytes: a } = host;
  if (!isPosInt(t) || !Number.isSafeInteger(a) || a < 0 || a > t) return "host memory unknown (total or available bytes unreadable)";
  return null;
}

/**
 * selectLocalModel({ estimate, tier, models, safety, host, tiers })
 *   -> { model: id|null, why, candidates: [{ id, fits, why }], measured, authority: false }
 * Among catalog entries that allow the tier, hold the estimate (tokens <= floor(contextTokens x safety), as
 * decisionFit), and whose KNOWN resident size fits the host's available memory while leaving the pressure
 * headroom (PRESSURE_FREE_PCT of total, scripts/mac/host-health.mjs), pick the SMALLEST contextTokens, ties by id.
 * host is { totalBytes, availableBytes, verdict }; only verdict "ok" admits a model, as localLlmAvailableFor.
 * `tiers` is the default allowed-tier list (the lane budget's); an entry's own `tiers` overrides it.
 * `measured` is the picked entry's flag (null with no pick); a pick is never authoritative.
 * `loadedId` (injected, optional) names the catalog model a resident server already holds. Its memory is already
 * outside "free", so charging it again would refuse a model that is demonstrably serving: for the ONE entry whose
 * id strictly equals a non-empty string `loadedId`, only the comparison `residentBytes <= available - headroom`
 * is skipped. Every other test still binds it: shape, tier, context window, a host whose memory is readable and
 * whose verdict is exactly "ok", and a known residentBytes no larger than the host's total memory (a null
 * residentBytes still fits). Every other entry keeps the full memory test. A `loadedId` that is not a non-empty string, or names no entry, is ignored: no coercion, no prefix or
 * case-insensitive match. The caller supplies it; nothing here guesses what is loaded.
 */
export function selectLocalModel({ estimate, tier, models, safety, host, tiers, loadedId } = {}) {
  const none = (why, candidates = []) => ({ model: null, why, candidates, measured: null, authority: false });
  if (!Array.isArray(models) || models.length === 0) return none("no catalog model fits: the models catalog is absent or empty");
  models = models.map(ownEntry);
  const noneFit = (reason) => ({ ...none(`no catalog model fits: ${reason}`, models.map((e, i) => ({ id: typeof e?.id === "string" ? e.id : `#${i}`, fits: false, why: reason }))) });
  const s = safety === undefined ? DEFAULT_SAFETY : safety;
  if (typeof s !== "number" || !Number.isFinite(s) || s <= 0 || s > 1) return noneFit(`safety must be a number in (0, 1], got ${JSON.stringify(safety)}`);
  if (typeof tier !== "string" || tier.length === 0) return noneFit("tier unknown");
  const defaultTiers = Array.isArray(tiers) && tiers.every((t) => typeof t === "string") ? tiers : DEFAULT_TIERS;
  const estimateBad = !estimate || typeof estimate !== "object" || estimate.known !== true || !Number.isSafeInteger(estimate.tokens) || estimate.tokens < 0
    ? `token estimate unknown${estimate && typeof estimate.why === "string" ? ` (${estimate.why})` : ""}` : null;
  const hostBad = hostProblem(host);
  const headroom = hostBad ? 0 : Math.ceil((host.totalBytes * PRESSURE_FREE_PCT) / 100);
  const idCount = new Map();
  for (const e of models) if (e && typeof e === "object" && typeof e.id === "string") idCount.set(e.id, (idCount.get(e.id) ?? 0) + 1);
  const candidates = [];
  let best = null;
  models.forEach((e, i) => {
    const id = e && typeof e === "object" && typeof e.id === "string" ? e.id : `#${i}`;
    const no = (why) => candidates.push({ id, fits: false, why });
    const bad = shapeProblem(e) ?? residentProblem(e);
    if (bad) return no(`entry malformed: ${bad}`);
    if (idCount.get(e.id) > 1) return no("duplicate id: the catalog is ambiguous");
    if (estimateBad) return no(estimateBad);
    const allowed = e.tiers ?? defaultTiers;
    if (!allowed.includes(tier)) return no(`tier ${tier} is not one this model lists (${allowed.join(", ")})`);
    const ceiling = Math.floor(e.contextTokens * s);
    if (estimate.tokens > ceiling) return no(`about ${estimate.tokens} tokens is over its budget of ${ceiling} (${e.contextTokens} x ${s})`);
    const loaded = typeof loadedId === "string" && loadedId.length > 0 && e.id === loadedId;
    if (loaded) {
      // Loaded: the model is demonstrably resident, so an unrecorded residentBytes does not block it and the
      // available-minus-headroom comparison is skipped. The host must still be readable and ok, and a known
      // resident size above the host's whole memory is refused as a contradiction.
      if (hostBad) return no(hostBad);
      if (e.residentBytes !== null && e.residentBytes !== undefined && e.residentBytes > host.totalBytes) return no(`resident ${e.residentBytes} bytes is over the host's total ${host.totalBytes} bytes: the record contradicts the host`);
      candidates.push({ id, fits: true, why: `fits: about ${estimate.tokens} of ${ceiling} tokens, loaded: resident memory not charged again${e.measured ? "" : " (unmeasured: advisory)"}` });
      if (best === null || e.contextTokens < best.contextTokens || (e.contextTokens === best.contextTokens && e.id < best.id)) best = e;
      return;
    }
    if (e.residentBytes === null || e.residentBytes === undefined) return no("resident size unknown: a model whose memory is not recorded is never shown to fit");
    if (hostBad) return no(hostBad);
    const usable = host.availableBytes - headroom;
    if (e.residentBytes > usable) return no(`resident ${e.residentBytes} bytes is over the ${Math.max(usable, 0)} bytes usable (available ${host.availableBytes} less ${headroom} headroom)`);
    candidates.push({ id, fits: true, why: `fits: about ${estimate.tokens} of ${ceiling} tokens, resident ${e.residentBytes} of ${usable} usable bytes${e.measured ? "" : " (unmeasured: advisory)"}` });
    if (best === null || e.contextTokens < best.contextTokens || (e.contextTokens === best.contextTokens && e.id < best.id)) best = e;
  });
  if (best === null) return none(`no catalog model fits: ${candidates.map((c) => `${c.id}: ${c.why}`).join("; ")}`, candidates);
  return { model: best.id, why: `${best.id}: smallest catalog window that fits${best.measured ? "" : " (unmeasured: advisory only)"}`, candidates, measured: best.measured, authority: false };
}

/**
 * nextLane({ chain, lanes, after, private }) -> { next: laneId|null, stop: boolean, why }
 * The next ENABLED lane in the escalation chain after `after`. A lane is skipped when its `enabled` is present
 * and not true (absent means enabled: local-llm and cloud-build carry no flag). A task that is not explicitly
 * `private: false` is private, and a private task is never handed to a lane that leaves the Mac: a lane whose
 * `leavesMac` is not the boolean false is read as leaving. A non-array or repeated chain, an unknown lane id or an
 * unknown `after` STOPS with the reason named; there is no silent default.
 */
export function nextLane({ chain, lanes, after, private: isPrivate } = {}) {
  const stop = (why) => ({ next: null, stop: true, why });
  if (!Array.isArray(chain) || chain.length === 0 || !chain.every((c) => typeof c === "string" && c.length > 0)) return stop("escalation chain is missing or malformed (a non-empty list of lane ids)");
  if (!lanes || typeof lanes !== "object" || Array.isArray(lanes)) return stop("lanes table is missing or malformed");
  for (const id of chain) if (!Object.hasOwn(lanes, id) || !lanes[id] || typeof lanes[id] !== "object") return stop(`escalation chain names unknown lane ${JSON.stringify(id)}`);
  if (new Set(chain).size !== chain.length) return stop("escalation chain names a lane twice (a cycle)");
  const at = typeof after === "string" ? chain.indexOf(after) : -1;
  if (at < 0) return stop(`after ${JSON.stringify(after ?? null)} is not a lane in the escalation chain`);
  const skipped = [];
  for (const id of chain.slice(at + 1)) {
    const lane = lanes[id];
    if (Object.hasOwn(lane, "enabled") && lane.enabled !== true) { skipped.push(id); continue; }
    const note = skipped.length ? `${skipped.join(", ")} ${skipped.length > 1 ? "are" : "is"} disabled; ` : "";
    if (isPrivate !== false && lane.leavesMac !== false) return stop(`${note}the task is private and ${id} leaves the Mac`);
    return { next: id, stop: false, why: `${note}next enabled lane is ${id}` };
  }
  return stop(`${skipped.length ? `${skipped.join(", ")} ${skipped.length > 1 ? "are" : "is"} disabled; ` : ""}no enabled lane after ${after}`);
}
