export function integrationStatus(status: string): { label: string; tone: string | null } {
  switch (status) {
    case "connected":
      return { label: "Connected", tone: "bg-signal-nominal" };
    case "degraded":
      return { label: "Degraded", tone: "bg-signal-anomalous" };
    // A disconnected integration is configured but down, so it needs its own
    // label and critical tone rather than the not-configured presentation.
    case "disconnected":
      return { label: "Disconnected", tone: "bg-signal-critical" };
    case "not-configured":
      return { label: "Not Configured", tone: "bg-signal-unknown" };
    default:
      return { label: status, tone: null };
  }
}
