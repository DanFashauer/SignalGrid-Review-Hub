// Pure logic of the Grid overview page, lifted out of `pages/GridOverview.tsx` so it loads under plain
// `node` (no bundler, no React, no `@/` alias, no value import). Inputs are small structural types, so
// nothing is imported at all. Behaviour is unchanged from the component, defects included: the
// suspected ones are listed in issue #112 for the brain to fix afterwards, not here.

export interface GridCoverageInput {
  basis?: string;
  coveragePct: number;
  handled: number;
  total: number;
}
export interface GridSourcingInput {
  unavailable?: number;
  wireable: number;
  total: number;
}
export interface GridConfigInput {
  valid?: boolean;
  summary: { errors: number; workflows: number; signals: number };
}
export interface GridFleetInput {
  blocked?: number;
  workable: number;
  total: number;
}
export interface GridPlanInput {
  steps: readonly unknown[];
  matched?: boolean;
}
export interface GridInput {
  coverage?: GridCoverageInput;
  sourcing?: GridSourcingInput;
  config?: GridConfigInput;
  fleet?: GridFleetInput;
  plan?: GridPlanInput;
}

/** The derived facts the page reads: is coverage a projection, and the gap, blocked and config-valid defaults. */
export function gridFacts(input: GridInput): { covProjected: boolean; gaps: number; blocked: number; configOk: boolean } {
  return {
    // `/cp/v1/grid/coverage` serves a projection (states inferred from acquisition method, nothing contacted),
    // so these figures are a ceiling, not a reading. Green is reserved for exactly "observed": any other basis, even a missing one, fails closed.
    covProjected: input.coverage ? input.coverage.basis !== "observed" : false, // no coverage object: nothing has loaded yet
    gaps: input.sourcing?.unavailable ?? 0,
    blocked: input.fleet?.blocked ?? 0,
    configOk: input.config?.valid ?? false,
  };
}

/** The named caveats, in order: projected coverage, signal gaps, blocked apps, config errors. */
export function gridCaveats(input: GridInput): string[] {
  const { covProjected, gaps, blocked, configOk } = gridFacts(input);
  const { config } = input;
  const caveats: string[] = [];
  if (covProjected) caveats.push("coverage is a ceiling, not a reading — no signal was observed");
  if (gaps > 0) caveats.push(`${gaps} signal gap${gaps === 1 ? "" : "s"}`);
  if (blocked > 0) caveats.push(`${blocked} app${blocked === 1 ? "" : "s"} blocked`);
  if (config && !configOk) caveats.push(`${config.summary.errors} config error${config.summary.errors === 1 ? "" : "s"}`);
  return caveats;
}

/** The names of the surfaces whose read settled as an error, in the order given. */
export function failedSurfaceNames(surfaces: ReadonlyArray<readonly [{ isError: boolean }, string]>): string[] {
  return surfaces.filter(([q]) => q.isError).map(([, name]) => name);
}

export type GridHeadlineKind = "failed" | "loading" | "caveats" | "partial" | "clear";

/**
 * Which headline the page shows: failed, not loaded, caveats, partial or all clear, in that order of
 * precedence. The sentences themselves stay in the component: the claim inventory quotes them from
 * `pages/GridOverview.tsx` at cited lines, and moving the text would take the quotations out of their file.
 */
export function gridHeadlineKind(args: { failed: readonly string[]; caveats: readonly string[]; anyLoaded: boolean; allLoaded: boolean }): GridHeadlineKind {
  const { failed, caveats, anyLoaded, allLoaded } = args;
  if (failed.length > 0) return "failed";
  if (!anyLoaded) return "loading";
  if (caveats.length > 0) return "caveats";
  if (!allLoaded) return "partial";
  return "clear";
}

export type PillarTone = "ok" | "warn" | "bad";

/**
 * The one-line summary and tone of each pillar card, or `undefined` until that pillar's surface has loaded.
 * The component shows its own fallback line (and no tone) for an absent pillar, so a good-state tone is
 * never painted from data that has not arrived.
 */
export function pillarSummaries(input: GridInput): {
  intelligence?: { line: string };
  sourcing?: { line: string; tone: PillarTone };
  config?: { line: string; tone: PillarTone };
  provisioning?: { line: string };
  resilience?: { line: string; tone: PillarTone };
} {
  const { covProjected, gaps, blocked, configOk } = gridFacts(input);
  const { coverage, sourcing, config, plan, fleet } = input;
  return {
    intelligence: coverage
      ? { line: `${coverage.coveragePct}% ${covProjected ? "ceiling" : "coverage"} · ${coverage.handled}/${coverage.total} ${covProjected ? "reachable" : "handled"}` }
      : undefined,
    sourcing: sourcing
      ? { line: `${sourcing.wireable}/${sourcing.total} wireable · ${gaps} gap${gaps === 1 ? "" : "s"}`, tone: gaps > 0 ? "warn" : "ok" }
      : undefined,
    config: config
      ? { line: `${config.summary.workflows} workflows · ${config.summary.signals} signals · ${configOk ? "valid" : "invalid"}`, tone: configOk ? "ok" : "bad" }
      : undefined,
    provisioning: plan ? { line: `${plan.steps.length} steps · ${plan.matched ? "matched" : "no match"} · simulated` } : undefined,
    resilience: fleet ? { line: `${fleet.workable}/${fleet.total} workable · ${blocked} blocked`, tone: blocked > 0 ? "warn" : "ok" } : undefined,
  };
}

/** Some surface has loaded / every surface has loaded (the all-clear needs all five). */
export const anyLoaded = (loaded: readonly unknown[]): boolean => loaded.some((x) => Boolean(x));
export const allLoaded = (loaded: readonly unknown[]): boolean => loaded.every((x) => Boolean(x));
