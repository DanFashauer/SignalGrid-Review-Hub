import { getHealthCheckQueryKey, useHealthCheck } from "@workspace/api-client-react";
import { LiveRegion } from "@/components/LiveRegion";

/**
 * The sidebar's API status, read again every 15 s so that it cannot outlive an outage.
 * `networkMode: "always"`: by default an offline browser pauses the read and reports no
 * error, so the last good status would stay up.
 */
export function ApiStatus() {
  const { data: health, isError, errorUpdateCount } = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), refetchInterval: 15_000, networkMode: "always" } });
  // A read that never had an answer goes back to pending on every retry; it stays unreachable.
  const unreachable = isError || (!health && errorUpdateCount > 0);
  const isHealthy = health?.status === "ok";
  return (
    <div className="flex items-center gap-2 text-xs font-mono">
      {/* The message is empty during an outage, so the recovery changes it and is announced. */}
      <LiveRegion message={health && !unreachable ? `API status: ${health.status}.` : ""} alert={isError || unreachable ? "API unreachable." : ""} />
      <div className={`w-2 h-2 rounded-full ${unreachable ? 'bg-red-500' : !health ? 'bg-muted-foreground' : isHealthy ? 'bg-green-500' : 'bg-red-500'}`} />
      <span className="text-muted-foreground">API: {unreachable ? 'Unreachable' : !health ? 'Checking…' : isHealthy ? 'Operational' : 'Degraded'}</span>
    </div>
  );
}
