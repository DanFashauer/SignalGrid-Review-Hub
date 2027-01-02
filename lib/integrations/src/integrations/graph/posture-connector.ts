import {
  GraphConnectorError,
  type DeviceComplianceState,
  type DeviceManagementState,
  type DeviceRegistrationState,
  type GraphCollection,
  type GraphManagedDeviceRaw,
  type GraphPostureSignal,
  type GraphRiskyUserRaw,
  type GraphUserRaw,
  type IdentityStatus,
  type UserRisk,
} from "./types";
import { createReadOnlyGuard } from "../../utils/guardReadOnly";

/**
 * Read-only Microsoft Graph posture connector.
 *
 * Reads identity + device posture from Microsoft Graph and normalizes it into
 * SignalGrid's posture vocabulary. It is READ-ONLY by construction — every path
 * goes through `get()`, which hard-codes the GET method and runs a read-only
 * guard, so a non-GET request throws instead of ever mutating a customer's
 * tenant. The HTTP transport is INJECTED, which lets the proof exercise real
 * request/response/pagination/error flow offline against a deterministic mock,
 * with no network and no live tenant.
 */

export interface GraphRequest {
  method: "GET";
  url: string;
  headers: Record<string, string>;
}

export interface GraphHttpResponse {
  status: number;
  ok: boolean;
  json: () => Promise<unknown>;
}

export type GraphTransport = (req: GraphRequest) => Promise<GraphHttpResponse>;

export interface GraphConnectorConfig {
  /** Bearer access token with READ-ONLY Graph scopes (e.g. User.Read.All, DeviceManagementManagedDevices.Read.All). */
  accessToken: string;
  /** Graph base URL. Default the v1.0 endpoint. */
  baseUrl?: string;
  /** Hard cap on pages followed via `@odata.nextLink` (loop/DoS guard). Default 500. */
  pageLimit?: number;
}

/** Fail closed on any non-GET method — the connector must never write. */
export const guardReadOnly = createReadOnlyGuard(
  (method) => new GraphConnectorError("read_only_violation", `The Graph posture connector is read-only; refused a ${method} request.`),
);

export class GraphPostureConnector {
  private readonly accessToken: string;
  private readonly baseUrl: string;
  private readonly pageLimit: number;
  private readonly transport: GraphTransport;

  constructor(config: GraphConnectorConfig, transport: GraphTransport) {
    this.accessToken = config.accessToken;
    this.baseUrl = (config.baseUrl ?? "https://graph.microsoft.com/v1.0").replace(/\/$/, "");
    this.pageLimit = Math.max(1, config.pageLimit ?? 500);
    this.transport = transport;
  }

  /** Cheap read to confirm the token + scopes work. Never throws — reports health. */
  async healthCheck(): Promise<{ healthy: boolean; status: number }> {
    try {
      const res = await this.rawGet(`${this.baseUrl}/deviceManagement/managedDevices?$top=1`);
      return { healthy: res.ok, status: res.status };
    } catch {
      return { healthy: false, status: 0 };
    }
  }

  /** Read all users, following pagination up to `pageLimit`. */
  async listUsers(): Promise<GraphUserRaw[]> {
    return this.getAllPages<GraphUserRaw>(
      `${this.baseUrl}/users?$select=id,userPrincipalName,accountEnabled`,
    );
  }

  /** Read all managed devices, following pagination up to `pageLimit`. */
  async listManagedDevices(): Promise<GraphManagedDeviceRaw[]> {
    return this.getAllPages<GraphManagedDeviceRaw>(
      `${this.baseUrl}/deviceManagement/managedDevices`,
    );
  }

  /**
   * Read the at-risk users, following pagination. Identity Protection lists ONLY
   * the users it has flagged; a user absent from this list has no detected risk.
   * Needs the IdentityRiskyUser.Read.All scope — a tenant without it answers 403,
   * and that must surface as `unknown` risk, never as "none".
   */
  async listRiskyUsers(): Promise<GraphRiskyUserRaw[]> {
    return this.getAllPages<GraphRiskyUserRaw>(
      `${this.baseUrl}/identityProtection/riskyUsers?$select=id,riskLevel,riskState`,
    );
  }

  /**
   * Read users + devices and emit one normalized posture signal per managed
   * device, joined to its owning user. `observedAt` is injected so the emitted
   * provenance is deterministic in tests.
   */
  async fetchPosture(observedAt: string): Promise<GraphPostureSignal[]> {
    const [users, devices, riskRead] = await Promise.all([
      this.listUsers(),
      this.listManagedDevices(),
      // The risk read fails INDEPENDENTLY of the two inventory reads: a tenant
      // missing IdentityRiskyUser.Read.All still has users and devices. Its
      // failure is kept, named, and turned into `unknown` for every subject —
      // never swallowed into "no risk detected".
      this.listRiskyUsers().then(
        (rows) => ({ ok: true as const, ...indexRiskyUsers(rows) }),
        (err: unknown) => ({ ok: false as const, reason: err instanceof Error ? err.message : String(err) }),
      ),
    ]);
    const personFor = readDirectory(users);

    return devices.map((device) => {
      const person = personFor(device);
      const subjectId = person.subjectId;
      // Risk: one resolved person + a successful risk read → the flagged level, or "none"
      // when Identity Protection lists nobody by that id (its contract: absent means
      // not flagged). No resolved person, a failed risk read, or a list with a row that
      // names nobody (it may be about anybody) → "unknown".
      const userRisk: UserRisk =
        !riskRead.ok || riskRead.nameless || person.resolvedId === null ? "unknown" : readUserRisk(riskRead.byId.get(person.resolvedId));
      return {
        sourceSystem: "microsoft-graph",
        correlationId: `${subjectId ?? "unresolved"}:${device.id}`,
        observedAt,
        subjectId,
        identityStatus: person.status,
        userRisk,
        deviceId: device.id,
        deviceComplianceState: normalizeCompliance(device.complianceState),
        deviceManagementState: normalizeManagement(device.managementState, device.managementAgent),
        deviceRegistrationState: normalizeRegistration(device.deviceRegistrationState),
        deviceLastSeenAt: device.lastSyncDateTime ?? null,
        ownership: device.managedDeviceOwnerType === "company" ? "corporate" : device.managedDeviceOwnerType === "personal" ? "personal" : "unknown",
        enrollmentType: nonBlank(device.deviceEnrollmentType),
        enrollmentProfileName: nonBlank(device.enrollmentProfileName),
        encrypted: typeof device.isEncrypted === "boolean" ? device.isEncrypted : null,
        operatingSystem: nonBlank(device.operatingSystem),
        osVersion: nonBlank(device.osVersion),
        jailBroken: readJailBroken(device.jailBroken),
        enrollmentProfileUnassigned: device.enrollmentProfileName === "",
      };
    });
  }

  // ── internals ────────────────────────────────────────────────────────────────

  private async getAllPages<T>(firstUrl: string): Promise<T[]> {
    const out: T[] = [];
    let url: string | undefined = firstUrl;
    let pages = 0;
    while (url && pages < this.pageLimit) {
      const res = await this.rawGet(url);
      if (!res.ok) {
        throw errorFor(res.status);
      }
      let body: GraphCollection<T>;
      try {
        body = (await res.json()) as GraphCollection<T>;
      } catch {
        throw new GraphConnectorError("bad_response", "Graph response was not valid JSON.", res.status);
      }
      if (!Array.isArray(body.value)) {
        throw new GraphConnectorError("bad_response", "Graph collection had no `value` array.", res.status);
      }
      out.push(...body.value);
      url = body["@odata.nextLink"];
      if (url && !sameOrigin(url, firstUrl)) {
        // The token and the trust in the answer belong to the configured host alone.
        throw new GraphConnectorError("bad_response", "Graph named a next page on another host.", res.status);
      }
      pages += 1;
    }
    // Exiting the cap with a next-page cursor still in hand means the inventory is
    // INCOMPLETE, and a short list is indistinguishable from a complete one. Refuse
    // rather than pass a partial inventory off as a whole one; the cap itself stays,
    // because it is the loop/DoS guard against an endless cursor.
    if (url) {
      throw new GraphConnectorError(
        "incomplete_read",
        `Graph read hit the ${this.pageLimit}-page cap with more pages remaining. ` +
          "Refusing to return a partial inventory as if it were complete; raise pageLimit to read further.",
      );
    }
    return out;
  }

  private async rawGet(url: string): Promise<GraphHttpResponse> {
    const req: GraphRequest = {
      method: "GET",
      url,
      headers: {
        authorization: `Bearer ${this.accessToken}`,
        accept: "application/json",
      },
    };
    // Belt-and-braces: prove at runtime that we only ever issue reads.
    guardReadOnly(req.method);
    return this.transport(req);
  }
}

function sameOrigin(url: string, base: string): boolean {
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

function errorFor(status: number): GraphConnectorError {
  if (status === 401 || status === 403) {
    return new GraphConnectorError("auth_failed", `Graph returned ${status} — token or scope is insufficient.`, status);
  }
  return new GraphConnectorError("upstream_error", `Graph returned HTTP ${status}.`, status);
}

/** A string with content, else null (empty string = Graph's "none assigned"; a non-string is garbled). */
function nonBlank(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function normalizeIdentityStatus(accountEnabled: boolean | undefined): IdentityStatus {
  if (accountEnabled === true) return "enabled";
  if (accountEnabled === false) return "disabled";
  return "unknown";
}

/** Graph documents a String whose default is empty. Only the words true and false are an answer. */
function readJailBroken(value: unknown): boolean | null {
  const text = typeof value === "string" ? value.toLowerCase() : "";
  return text === "false" ? false : text === "true" ? true : null;
}

/** An id or sign-in name in the one form it is compared in, or null when it cannot name anybody. */
function nameKey(v: unknown): string | null {
  return typeof v === "string" && v !== "" && v === v.trim() ? v.toLowerCase() : null;
}

/** The strictest of several readings of one person: disabled, then unknown, then enabled. None at all is unknown. */
export function strictestIdentity(states: readonly IdentityStatus[]): IdentityStatus {
  if (states.includes("disabled")) return "disabled";
  return states.length === 0 || states.includes("unknown") ? "unknown" : "enabled";
}

/**
 * Who a device belongs to, whatever order the directory rows come in. Every row that names the
 * device's user id or its sign-in name counts. If they name more than one person, or a row in
 * the directory has no readable id, nobody is vouched for: unknown, and still disabled if a row says so.
 */
function readDirectory(users: readonly GraphUserRaw[]) {
  const rows = users.map((u) => ({
    id: nameKey(u.id), upn: nameKey(u.userPrincipalName), subjectId: u.id, status: normalizeIdentityStatus(u.accountEnabled),
  }));
  const index = (key: "id" | "upn") => {
    const map = new Map<string, typeof rows>();
    for (const row of rows) {
      const k = row[key];
      if (k !== null) map.set(k, [...(map.get(k) ?? []), row]);
    }
    return (k: string | null) => (k === null ? [] : (map.get(k) ?? []));
  };
  const byId = index("id");
  const byUpn = index("upn");
  const nameless = rows.some((row) => row.id === null);
  return (device: GraphManagedDeviceRaw): { subjectId: string | null; resolvedId: string | null; status: IdentityStatus } => {
    const userId = nameKey(device.userId);
    const named = [...byId(userId), ...byUpn(nameKey(device.userPrincipalName))];
    const ids = new Set([...named.map((row) => row.id), ...(userId === null ? [] : [userId])]);
    const only = ids.size === 1 && named.length > 0 ? [...ids][0]! : null;
    if (only === null) {
      const states = named.map((row) => row.status);
      return { subjectId: nonBlank(device.userId) ?? nonBlank(device.userPrincipalName), resolvedId: null, status: strictestIdentity([...states, "unknown"]) };
    }
    const states = [...byId(only), ...named].map((row) => row.status);
    // One spelling whatever the row order: ids that differ only in letter case are one person.
    return { subjectId: byId(only).map((row) => row.subjectId).sort().at(-1)!, resolvedId: only, status: strictestIdentity(nameless ? [...states, "unknown"] : states) };
  };
}

/** One row per user. A user listed twice keeps only the id, which reads unknown: neither row is picked. A row without a readable id is counted. */
function indexRiskyUsers(rows: readonly GraphRiskyUserRaw[]): { byId: Map<string, GraphRiskyUserRaw>; nameless: boolean } {
  const byId = new Map<string, GraphRiskyUserRaw>();
  let nameless = false;
  for (const row of rows) {
    const key = nameKey(row.id);
    if (key === null) nameless = true;
    else byId.set(key, byId.has(key) ? { id: row.id } : row);
  }
  return { byId, nameless };
}

/** States in which the row's own level is the answer (Microsoft Learn, riskyUser `riskState`). */
const RISK_STATES_WITH_LEVEL = new Set(["none", "confirmedsafe", "remediated", "dismissed", "atrisk"]);

/** No row: not flagged. A confirmed compromise is high whatever the level says; an unread state or level is unknown. */
function readUserRisk(row: GraphRiskyUserRaw | undefined): UserRisk {
  if (row === undefined) return "none";
  const state = (row.riskState ?? "").toLowerCase();
  if (state === "confirmedcompromised") return "high";
  return RISK_STATES_WITH_LEVEL.has(state) ? normalizeUserRisk(row.riskLevel) : "unknown";
}

function normalizeUserRisk(riskLevel: string | undefined): UserRisk {
  switch ((riskLevel ?? "").toLowerCase()) {
    case "none":
      return "none";
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    default:
      return "unknown";
  }
}

function normalizeCompliance(state: string | undefined): DeviceComplianceState {
  switch ((state ?? "").toLowerCase()) {
    case "compliant":
      return "compliant";
    case "noncompliant":
    case "non_compliant":
      return "non_compliant";
    case "ingraceperiod":
    case "in_grace_period":
      return "in_grace_period";
    case "":
    case "unknown":
      return "missing";
    default:
      return "unknown";
  }
}

/**
 * Microsoft Graph `managementAgent` values that establish MDM enrollment.
 *
 * Deliberately an ALLOWLIST, and deliberately conservative: an agent this set does
 * not name yields "unknown" rather than "managed", which `posture-composition`
 * grades as step_up. Being wrong in that direction costs a challenge; being wrong
 * the other way admits an unmanaged device. Notably ABSENT and absent on purpose —
 * `eas` (ActiveSync only), `msSense` (Defender sensor) and `configurationManagerClient`
 * (SCCM without an MDM channel), none of which mean the device is MDM-managed.
 */
const MDM_ENROLLMENT_AGENTS = new Set([
  "mdm",
  "easmdm",
  "intuneclient",
  "configurationmanagerclientmdm",
  "configurationmanagerclientmdmeas",
  "microsoft365managedmdm",
  "googleclouddevicepolicycontroller",
  "jamf",
]);

function normalizeManagement(
  state: string | undefined,
  agent: string | undefined,
): DeviceManagementState {
  const s = (state ?? "").toLowerCase();
  const a = (agent ?? "").toLowerCase();
  if (s === "retirepending" || s === "retire_pending") return "retire_pending";
  if (s === "unmanaged" || a === "unknown") return "unmanaged";
  if (s === "managed") return "managed";
  // No explicit state. An agent NAME may still establish MDM enrollment — but only
  // if it is one of the agents that actually denotes it.
  //
  // This was `if (s === "" && a !== "") return "managed"`, and any non-empty string
  // earned the affirmative. Graph's own vocabulary makes that unsound: `eas` is
  // ActiveSync only and `msSense` is the Defender sensor — BOTH mean the device is
  // NOT MDM-managed — and a typo qualified just as well. Adding one arbitrary
  // string to one optional field moved a device from step_up to allow. The four
  // sibling normalizers in this file all fall through to "unknown" on silence;
  // this was the one that did not.
  if (s === "" && MDM_ENROLLMENT_AGENTS.has(a)) return "managed";
  return "unknown";
}

function normalizeRegistration(state: string | undefined): DeviceRegistrationState {
  switch ((state ?? "").toLowerCase()) {
    case "registered":
      return "registered";
    case "notregistered":
    case "not_registered":
      return "not_registered";
    default:
      return "unknown";
  }
}
