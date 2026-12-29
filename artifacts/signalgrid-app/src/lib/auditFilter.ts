import type { V1AuditEvent } from "./v1.ts";

type Typed = Pick<V1AuditEvent, "type">;

/** The choice that shows every event. */
export const ALL_EVENT_TYPES = "all";

/** The event types that occur in the list, each once, sorted by name. A blank type is no choice. */
export function auditEventTypes(events: readonly Typed[] | undefined): string[] {
  return [...new Set((events ?? []).map((event) => event.type))].filter(Boolean).sort();
}

/** The events of exactly this type, or all of them for "all". Keeps the order; never changes the list. */
export function filterAuditEvents<T extends Typed>(events: readonly T[] | undefined, type: string): T[] {
  return (events ?? []).filter((event) => type === ALL_EVENT_TYPES || event.type === type);
}
