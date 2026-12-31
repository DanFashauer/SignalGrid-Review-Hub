import type { EstateSubject, IdentityState, OwnerType } from "@workspace/signalgrid-core";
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
 *   - encryption is handed on only when Graph says exactly `true` for a device whose
 *     owner is known and that is listed once. Anything else, a reported `false` included,
 *     stays absent: the core evaluates absent as "unknown", and allow refuses it for every workflow tier;
 *   - a person is `enabled` only when every row that names them says enabled AND reads their
 *     risk as `none` or `low`. A flagged or unread risk makes the PERSON unknown, so it stops
 *     an allow on every device, a colleague's or a shared one included, not only on their own;
 *   - OS support is the operator's declared line per operating system compared with
 *     `osVersion`, never compliance. No line, an unreadable version, or a device Graph
 *     does not report as not jailbroken: absent.
 */
export interface GraphEstateMapping {
  subjects: EstateSubject[];
  /** Devices the source reported with no resolvable owner: counted, never guessed. */
  skippedOwnerless: number;
}

/** Lowest accepted version per operating system: lower-case `operatingSystem` name to version components. */
export type MinimumOsVersions = ReadonlyMap<string, readonly number[]>;

/** Dotted digits, at most six components of nine digits (so every one is an exact number), else null. */
function versionComponents(text: string): number[] | null {
  return /^\d{1,9}(\.\d{1,9}){0,5}$/.test(text) ? text.split(".").map(Number) : null;
}

/**
 * Read `ios=18.0,android=14`. Returns null when any part is malformed: an empty entry, a
 * name declared twice (names ignore case), a version that is not dotted digits, or an
 * all-zero one, which would accept every device. Never a partial map.
 */
export function parseMinimumOsVersions(text: string): MinimumOsVersions | null {
  const minimums = new Map<string, readonly number[]>();
  for (const entry of text.split(",")) {
    const [, name, version] = /^([A-Za-z](?:[A-Za-z0-9 ()/-]*[A-Za-z0-9)])?)=([0-9.]+)$/.exec(entry) ?? [];
    const components = version === undefined ? null : versionComponents(version);
    if (name === undefined || components === null || components.every((n) => n === 0)) return null;
    const key = name.toLowerCase();
    if (minimums.has(key)) return null;
    minimums.set(key, components);
  }
  return minimums;
}

/**
 * True or false only when the device is reported not jailbroken, the operator declared this
 * exact `operatingSystem` name and the version reads; else undefined. `iPadOS` is its own name: an `ios` line never covers it.
 * Intune adds the build to macOS versions (`10.15.3 (19D2064)`); only that suffix is dropped.
 */
function readOsSupported(signal: GraphPostureSignal, minimums: MinimumOsVersions | undefined): boolean | undefined {
  if (signal.jailBroken !== false) return undefined;
  const minimum = minimums?.get((signal.operatingSystem ?? "").toLowerCase());
  const actual = versionComponents((signal.osVersion ?? "").replace(/ \([0-9A-Za-z]+\)$/, ""));
  if (minimum === undefined || actual === null) return undefined;
  for (let i = 0; i < Math.max(minimum.length, actual.length); i += 1) {
    const difference = (actual[i] ?? 0) - (minimum[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

/** Unread, hidden, medium, high: none of these is low. */
function isLowRisk(risk: GraphPostureSignal["userRisk"]): boolean {
  return risk === "none" || risk === "low";
}

export function toEstateSubjects(
  signals: readonly GraphPostureSignal[],
  options: { sharedEnrollmentProfiles?: readonly string[]; minimumOsVersions?: MinimumOsVersions } = {},
): GraphEstateMapping {
  const subjects: EstateSubject[] = [];
  let skippedOwnerless = 0;
  const rows = new Map<string, number>();
  const people = new Map<string, IdentityState>();
  for (const { deviceId, subjectId, identityStatus, userRisk } of signals) {
    rows.set(deviceId, (rows.get(deviceId) ?? 0) + 1);
    if (subjectId === null) continue;
    const vouched = identityStatus === "enabled" && !isLowRisk(userRisk) ? "unknown" : identityStatus;
    const states = [people.get(subjectId) ?? "enabled", vouched];
    people.set(subjectId, states.includes("disabled") ? "disabled" : states.includes("unknown") ? "unknown" : "enabled");
  }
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
    const encrypted = signal.encrypted === true && ownerType !== "unknown" && rows.get(signal.deviceId) === 1;
    const osSupported = readOsSupported(signal, options.minimumOsVersions);
    subjects.push({
      identity: {
        externalRef: signal.subjectId,
        displayName: signal.subjectId,
        state: people.get(signal.subjectId) ?? "unknown",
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
        ...(encrypted ? { encrypted } : {}),
        ...(osSupported === undefined ? {} : { osSupported }),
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
