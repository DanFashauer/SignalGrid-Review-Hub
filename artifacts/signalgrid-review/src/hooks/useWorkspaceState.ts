import { useState, useEffect, useCallback } from "react";
import type { IntegrationStatus } from "@/data/integrationData";
import type { MilestoneStatus } from "@/data/activationData";

const STORAGE_KEY = "signalgrid-workspace-v1";

export interface OutreachBatchState {
  sendDate: string;
  responsesCounted: number;
  qualifiedConversations: number;
  status: "planned" | "sent" | "complete";
  notes: string;
}

export interface WorkspaceState {
  integrationStatuses: Record<string, IntegrationStatus>;
  integrationNotes: Record<string, string>;
  milestoneStatuses: Record<string, MilestoneStatus>;
  outreachBatches: Record<string, OutreachBatchState>;
  lastUpdated: string;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The saved values that pass `isKnown`, over the defaults. A section that is not an object gives the defaults. */
function keepKnown<T>(
  saved: unknown,
  defaults: Record<string, T>,
  isKnown: (v: unknown) => v is T
): Record<string, T> {
  const known = Object.entries(isPlainObject(saved) ? saved : {}).filter(
    (entry): entry is [string, T] => isKnown(entry[1])
  );
  return { ...defaults, ...Object.fromEntries(known) };
}

const isString = (v: unknown): v is string => typeof v === "string";
const isOneOf =
  <T extends string>(values: readonly T[]) =>
  (v: unknown): v is T =>
    (values as readonly unknown[]).includes(v);

/** One batch, field by field: a missing or wrong field comes from the default. */
function mergeBatch(saved: unknown, base: OutreachBatchState): OutreachBatchState {
  if (!isPlainObject(saved)) return base;
  const text = (v: unknown, fallback: string) => (isString(v) ? v : fallback);
  const count = (v: unknown, fallback: number) => (typeof v === "number" ? v : fallback);
  return {
    sendDate: text(saved.sendDate, base.sendDate),
    responsesCounted: count(saved.responsesCounted, base.responsesCounted),
    qualifiedConversations: count(saved.qualifiedConversations, base.qualifiedConversations),
    status: isOneOf(BATCH_STATUSES)(saved.status) ? saved.status : base.status,
    notes: text(saved.notes, base.notes),
  };
}

/** The stored state, with every missing or unknown value taken from the defaults, so a damaged
 *  store cannot make the dashboard index into undefined and render blank. Never throws. */
function loadState(defaults: WorkspaceState): WorkspaceState {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!isPlainObject(parsed)) return defaults;
    const batches = isPlainObject(parsed.outreachBatches) ? parsed.outreachBatches : {};
    return {
      integrationStatuses: keepKnown(parsed.integrationStatuses, defaults.integrationStatuses, isOneOf(INTEGRATION_CYCLE)),
      integrationNotes: keepKnown(parsed.integrationNotes, defaults.integrationNotes, isString),
      milestoneStatuses: keepKnown(parsed.milestoneStatuses, defaults.milestoneStatuses, isOneOf(MILESTONE_CYCLE)),
      outreachBatches: Object.fromEntries(
        Object.entries(defaults.outreachBatches).map(([id, base]) => [id, mergeBatch(batches[id], base)])
      ),
      lastUpdated:
        isString(parsed.lastUpdated) && !Number.isNaN(Date.parse(parsed.lastUpdated))
          ? parsed.lastUpdated
          : defaults.lastUpdated,
    };
  } catch {
    return defaults;
  }
}

function saveState(state: WorkspaceState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

const INTEGRATION_CYCLE: IntegrationStatus[] = [
  "not-started",
  "in-progress",
  "sandbox-validated",
  "demo-ready",
];

const MILESTONE_CYCLE: MilestoneStatus[] = [
  "not-started",
  "in-progress",
  "complete",
  "blocked",
];

const BATCH_STATUSES: OutreachBatchState["status"][] = ["planned", "sent", "complete"];

export function useWorkspaceState(
  defaultIntegrationStatuses: Record<string, IntegrationStatus>,
  defaultMilestoneStatuses: Record<string, MilestoneStatus>,
  defaultBatches: Record<string, OutreachBatchState>
) {
  const [state, setState] = useState<WorkspaceState>(() =>
    loadState({
      integrationStatuses: { ...defaultIntegrationStatuses },
      integrationNotes: {},
      milestoneStatuses: { ...defaultMilestoneStatuses },
      outreachBatches: { ...defaultBatches },
      lastUpdated: new Date().toISOString(),
    })
  );

  useEffect(() => {
    saveState(state);
  }, [state]);

  const cycleIntegrationStatus = useCallback((id: string) => {
    setState((prev) => {
      const current = prev.integrationStatuses[id] ?? "not-started";
      const idx = INTEGRATION_CYCLE.indexOf(current);
      const next = INTEGRATION_CYCLE[(idx + 1) % INTEGRATION_CYCLE.length];
      return {
        ...prev,
        integrationStatuses: { ...prev.integrationStatuses, [id]: next },
        lastUpdated: new Date().toISOString(),
      };
    });
  }, []);

  const setIntegrationStatus = useCallback((id: string, status: IntegrationStatus) => {
    setState((prev) => ({
      ...prev,
      integrationStatuses: { ...prev.integrationStatuses, [id]: status },
      lastUpdated: new Date().toISOString(),
    }));
  }, []);

  const setIntegrationNote = useCallback((id: string, note: string) => {
    setState((prev) => ({
      ...prev,
      integrationNotes: { ...prev.integrationNotes, [id]: note },
      lastUpdated: new Date().toISOString(),
    }));
  }, []);

  const cycleMilestoneStatus = useCallback((id: string) => {
    setState((prev) => {
      const current = prev.milestoneStatuses[id] ?? "not-started";
      const idx = MILESTONE_CYCLE.indexOf(current);
      const next = MILESTONE_CYCLE[(idx + 1) % MILESTONE_CYCLE.length];
      return {
        ...prev,
        milestoneStatuses: { ...prev.milestoneStatuses, [id]: next },
        lastUpdated: new Date().toISOString(),
      };
    });
  }, []);

  const setMilestoneStatus = useCallback((id: string, status: MilestoneStatus) => {
    setState((prev) => ({
      ...prev,
      milestoneStatuses: { ...prev.milestoneStatuses, [id]: status },
      lastUpdated: new Date().toISOString(),
    }));
  }, []);

  const updateOutreachBatch = useCallback(
    (id: string, patch: Partial<OutreachBatchState>) => {
      setState((prev) => ({
        ...prev,
        outreachBatches: {
          ...prev.outreachBatches,
          [id]: { ...(prev.outreachBatches[id] ?? defaultBatches[id]), ...patch },
        },
        lastUpdated: new Date().toISOString(),
      }));
    },
    [defaultBatches]
  );

  const resetAll = useCallback(() => {
    const fresh: WorkspaceState = {
      integrationStatuses: { ...defaultIntegrationStatuses },
      integrationNotes: {},
      milestoneStatuses: { ...defaultMilestoneStatuses },
      outreachBatches: { ...defaultBatches },
      lastUpdated: new Date().toISOString(),
    };
    setState(fresh);
  }, [defaultIntegrationStatuses, defaultMilestoneStatuses, defaultBatches]);

  return {
    state,
    cycleIntegrationStatus,
    setIntegrationStatus,
    setIntegrationNote,
    cycleMilestoneStatus,
    setMilestoneStatus,
    updateOutreachBatch,
    resetAll,
  };
}
