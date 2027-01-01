import type { EstateSubject, IdentityState, OwnerType } from "@workspace/signalgrid-core";
import { strictestIdentity } from "./posture-connector";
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
 *   - a device listed more than once keeps the strictest of its rows, whatever their order, and hands on
 *     what each row says, so a rule against any of it still fires: managed only
 *     when every row says so, the worst compliance, the oldest sync, and none when one row's is unreadable;
 *     personal when any row says so, and an unknown owner when the rows disagree in another way; a supported OS only when every row's version reads as supported;
 *   - encryption is handed on only when Graph says exactly `true` for a device whose
 *     owner is known and that is listed once. Anything else, a reported `false` included,
 *     stays absent: the core evaluates absent as "unknown", and allow refuses it for every workflow tier;
 *   - a person's rows are handed on in the same way. A person is `enabled` only when every row that names them says enabled AND reads their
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
 * Intune adds the build to macOS versions (`10.15.3 (19D2064)`); only a release build after a macOS version is dropped.
 * A beta build ends in a small letter and, like any suffix on another system, leaves the version unread.
 */
function readOsSupported(signal: GraphPostureSignal, minimums: MinimumOsVersions | undefined): boolean | undefined {
  if (signal.jailBroken !== false) return undefined;
  const system = (signal.operatingSystem ?? "").toLowerCase();
  const minimum = minimums?.get(system);
  const reported = signal.osVersion ?? "";
  const actual = versionComponents(system === "macos" ? reported.replace(/ \(\d{1,3}[A-Z]\d{1,6}\)$/, "") : reported);
  if (minimum === undefined || actual === null) return undefined;
  for (let i = 0; i < Math.max(minimum.length, actual.length); i += 1) {
    const difference = (actual[i] ?? 0) - (minimum[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

/** Device ids that differ only in letter case are one device. */
function deviceKey(signal: GraphPostureSignal): string {
  return String(signal.deviceId).toLowerCase();
}

function worstCompliance(rows: readonly GraphPostureSignal[]): "compliant" | "non_compliant" | "unknown" {
  const states = rows.map((row) => row.deviceComplianceState);
  if (states.some((state) => state === "non_compliant" || state === "in_grace_period")) return "non_compliant";
  return states.every((state) => state === "compliant") ? "compliant" : "unknown";
}

/** One row: its own time, as reported. Several: the oldest, or none when one of them cannot be read. */
function oldestSync(rows: readonly GraphPostureSignal[]): string | null {
  const times = rows.map((row) => row.deviceLastSeenAt);
  if (times.length === 1) return times[0] ?? null;
  let oldest: string | null = null;
  let oldestMs = Number.POSITIVE_INFINITY;
  for (const time of times) {
    const ms = typeof time === "string" ? Date.parse(time) : Number.NaN;
    if (!Number.isFinite(ms)) return null;
    if (ms < oldestMs) [oldest, oldestMs] = [time, ms];
  }
  return oldest;
}

/** Personal when any row says so; else the one owner all rows name; else unknown. */
function strictestOwner(owners: readonly OwnerType[]): OwnerType {
  if (owners.includes("personal")) return "personal";
  const first = owners[0] ?? "unknown";
  return owners.every((owner) => owner === first) ? first : "unknown";
}

/** False when any row is too old, true only when every row is supported, else unread. */
function allSupported(readings: readonly (boolean | undefined)[]): boolean | undefined {
  if (readings.includes(false)) return false;
  return readings.every((reading) => reading === true) ? true : undefined;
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
  const rows = new Map<string, GraphPostureSignal[]>();
  const people = new Map<string, IdentityState>();
  const personRows = new Map<string, (boolean | "unknown")[]>();
  // Built once for each device, however many rows it has.
  const readings = new Map<string, NonNullable<EstateSubject["posture"]["rows"]>>();
  for (const signal of signals) {
    const { subjectId, identityStatus, userRisk } = signal;
    rows.set(deviceKey(signal), [...(rows.get(deviceKey(signal)) ?? []), signal]);
    if (subjectId === null) continue;
    const vouched = identityStatus === "enabled" && !isLowRisk(userRisk) ? "unknown" : identityStatus;
    people.set(subjectId, strictestIdentity([people.get(subjectId) ?? "enabled", vouched]));
    personRows.set(subjectId, [...(personRows.get(subjectId) ?? []), identityStatus !== "enabled" ? false : vouched === "enabled" ? true : "unknown"]);
  }
  for (const signal of signals) {
    if (signal.subjectId === null) {
      skippedOwnerless += 1;
      continue;
    }
    const listed = rows.get(deviceKey(signal)) ?? [signal];
    const managed = listed.every((row) => row.deviceManagementState === "managed");
    const owners = listed.map((row) => ownerOf(row, options.sharedEnrollmentProfiles ?? []));
    const ownerType = strictestOwner(owners);
    const otherOwnerTypes = [...new Set(owners)].filter((owner) => owner !== ownerType).sort();
    const encrypted = signal.encrypted === true && ownerType !== "unknown" && listed.length === 1;
    const supported = listed.map((row) => readOsSupported(row, options.minimumOsVersions));
    const osSupported = allSupported(supported);
    const said = personRows.get(signal.subjectId) ?? [];
    const each = readings.get(deviceKey(signal)) ?? listed.map((row, i) => ({
      managed: row.deviceManagementState === "managed",
      compliance: worstCompliance([row]),
      encrypted: row.encrypted === true && owners[i] !== "unknown" ? true : undefined,
      osSupported: supported[i],
      lastSyncAt: oldestSync([row]),
    }));
    readings.set(deviceKey(signal), each);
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
        ...(otherOwnerTypes.length > 0 ? { otherOwnerTypes } : {}),
        managementAgent: managed ? "intune" : "unknown",
      },
      posture: {
        identityEnabled: !said.includes(false),
        ...(said.length > 1 ? { personRows: said } : {}),
        managed,
        compliance: worstCompliance(listed),
        ...(encrypted ? { encrypted } : {}),
        ...(osSupported === undefined ? {} : { osSupported }),
        lastSyncAt: oldestSync(listed),
        ...(listed.length > 1 ? { rows: each } : {}),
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
