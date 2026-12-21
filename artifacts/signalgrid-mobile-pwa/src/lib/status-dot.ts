/**
 * Status-to-dot mapping for `StatusDot`, pure so it can be tested without React.
 *
 * Fail-closed: any status not listed (including inherited object keys such as
 * "constructor", "toString" and "__proto__") gets the neutral colour with no
 * pulse, never a positive one. A switch is used, not an object lookup, so
 * prototype keys cannot resolve to anything.
 */
export function statusDot(status: string): { color: string; pulse: boolean } {
  switch (status) {
    case "connected":
    case "nominal":
      return { color: "bg-green-400", pulse: false };
    case "degraded":
    case "anomalous":
      return { color: "bg-amber-400", pulse: true };
    case "critical":
    case "disconnected":
      return { color: "bg-red-400", pulse: true };
    default:
      return { color: "bg-zinc-500", pulse: false };
  }
}
