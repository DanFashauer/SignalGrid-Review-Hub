import type { EstateSubject, OwnerType } from "@workspace/signalgrid-core";
import type { GraphPostureSignal } from "./types";

/**
 * Turn what the read-only Graph connector observed into the subjects an estate
 * core is built from. A mapping reads only what was observed or what the operator
 * declared; anything else stays unknown:
 *
 *   - ownership is the connector's reading of `managedDeviceOwnerType`; absent
 *     reads as `unknown`. `shared` needs a corporate device AND an enrollment
 *     profile name exactly matching one the operator declared (Graph has no
 *     shared-device-mode property), never enrollment type or absence. Once a
 *     profile is declared, a corporate device whose profile name was not reported
 *     reads as `unknown`: it may be a shared one. "None assigned" is a report;
 *   - a device with no resolvable owner is SKIPPED and counted — an ownerless
 *     device is not a subject the core can decide about, and inventing one
 *     would give every such device a shared synthetic identity;
 *   - `in_grace_period`, `missing` and `unknown` compliance never read as
 *     compliant; only `compliant` does, and only `unknown`/`missing` stay unknown;
 *   - only `managed` reads as managed; `retire_pending` and `unknown` do not;
 *   - encryption and OS support are NOT read by the posture connector, so they
 *     are left absent — the core evaluates absent as "unknown" and allow refuses.
 */
export interface GraphEstateMapping {
  subjects: EstateSubject[];
  /** Devices the source reported with no resolvable owner: counted, never guessed. */
  skippedOwnerless: number;
}

export function toEstateSubjects(
  signals: readonly GraphPostureSignal[],
  options: { sharedEnrollmentProfiles?: readonly string[] } = {},
): GraphEstateMapping {
  const subjects: EstateSubject[] = [];
  let skippedOwnerless = 0;
  for (const signal of signals) {
    if (signal.subjectId === null) {
      skippedOwnerless += 1;
      continue;
    }
    const compliance =
      signal.deviceComplianceState === "compliant"
        ? "compliant"
        : signal.deviceComplianceState === "non_compliant" || signal.deviceComplianceState === "in_grace_period"
          ? "non_compliant"
          : "unknown";
    const ownerType = ownerOf(signal, options.sharedEnrollmentProfiles ?? []);
    subjects.push({
      identity: {
        externalRef: signal.subjectId,
        displayName: signal.subjectId,
        state: signal.identityStatus,
        assignedRole: "unassigned",
      },
      device: {
        externalRef: signal.deviceId,
        name: signal.deviceId,
        osPlatform: "unknown",
        osVersion: "unknown",
        ownerType,
        managementAgent: signal.deviceManagementState === "managed" ? "intune" : "unknown",
      },
      posture: {
        identityEnabled: signal.identityStatus === "enabled",
        managed: signal.deviceManagementState === "managed",
        compliance,
        lastSyncAt: signal.deviceLastSeenAt,
        sourceReference: `${signal.sourceSystem}:managedDevices#${signal.deviceId}`,
      },
    });
  }
  return { subjects, skippedOwnerless };
}

function ownerOf(signal: GraphPostureSignal, sharedProfiles: readonly string[]): OwnerType {
  const ownership = signal.ownership ?? "unknown";
  if (ownership !== "corporate" || sharedProfiles.length === 0) return ownership;
  if (signal.enrollmentProfileName) return sharedProfiles.includes(signal.enrollmentProfileName) ? "shared" : "corporate";
  return signal.enrollmentProfileUnassigned === true ? "corporate" : "unknown";
}
