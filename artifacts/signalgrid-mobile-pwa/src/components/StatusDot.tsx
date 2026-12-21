import React from "react";
import { statusDot } from "@/lib/status-dot";

export function StatusDot({ status }: { status: string }) {
  const { color, pulse } = statusDot(status);

  return (
    <span className="relative flex h-2.5 w-2.5">
      {pulse && (
        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${color}`} />
      )}
      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${color}`} />
    </span>
  );
}
