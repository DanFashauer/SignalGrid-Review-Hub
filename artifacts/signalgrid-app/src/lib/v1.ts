/**
 * Thin client for the `/v1` product API — the **deterministic decision core**.
 *
 * This is intentionally separate from the generated `@workspace/api-client-react`
 * client (which targets the `/api/*` monitoring fixtures). Calling `/v1` gives a
 * real, core-computed decision — evidence-backed, reason-coded — so the console
 * can show the engine actually deciding, not just fixture telemetry.
 *
 * Every call takes its bearer from ONE place, `bearerFor` below (#413). A token
 * source registered with `setV1TokenSource` wins on every call. The public-safe
 * demo keys (surfaced by `GET /api/v1/keys`, DEMO_KEYS in the api-server; not real
 * credentials) are sent only on the review-demo branch, and the api-server answers
 * 401 to them on any other profile. With neither, a call fails closed with
 * `V1NotSignedInError` before any request is sent.
 */
import { normalizeChain, type ChainVerdict } from "./auditChain.ts";

/** The product profiles the api-server knows (`artifacts/api-server/src/lib/profile.ts`). */
export type V1Profile = "review-demo" | "shared-device-gateway";

/**
 * Resolve the console's profile from its build setting
 * (`VITE_SIGNALGRID_PRODUCT_PROFILE`). Unset or empty is `review-demo`, the same
 * default the api-server's `resolveProfile` uses, so an existing build changes
 * nothing. Any other value that is not exactly a known profile after trimming
 * never selects the demo keys: the server refuses to boot on it, and the
 * client's fail-closed answer is the profile without demo surfaces.
 */
export function resolveV1Profile(raw: string | undefined): V1Profile {
  if (raw === undefined || raw === "") return "review-demo";
  return raw.trim().toLowerCase() === "review-demo" ? "review-demo" : "shared-device-gateway";
}

/**
 * True when this build may hold the demo keys. vite.config.ts sets the constant, so
 * a build for any other profile has them removed, not only unused. Plain Node (the
 * unit tests) has no such constant and reads the review-demo default.
 */
export const REVIEW_DEMO_BUILD: boolean =
  typeof __REVIEW_DEMO_BUILD__ === "undefined" ? true : __REVIEW_DEMO_BUILD__;

// Plain Node (the unit tests) has no `import.meta.env`, hence the optional chaining.
let profile: V1Profile = resolveV1Profile(import.meta.env?.VITE_SIGNALGRID_PRODUCT_PROFILE);

/** Set the profile explicitly (a deployment shell, or a test). */
export function setV1Profile(next: V1Profile): void {
  profile = next;
}

/** Returns the signed-in session's bearer, or null when nobody is signed in. */
export type V1TokenSource = () => string | null;

/** The signed-in session a call belongs to. */
export interface V1Session {
  /** Aborted when the session ends: its calls stop, and a late answer is dropped. */
  signal: AbortSignal;
  /** The server answered 401 or 403 to a call of this session. */
  refused: (status: 401 | 403) => void;
}

let tokenSource: V1TokenSource | null = null;
let session: V1Session | null = null;

/**
 * Register the sign-in flow's token source; `null` unregisters it. Read on every
 * call. `held` is the session those calls belong to, when the flow has one to end.
 */
export function setV1TokenSource(source: V1TokenSource | null, held: V1Session | null = null): void {
  tokenSource = source;
  session = held;
}

/** A `/v1` call was refused locally: no token source and no review-demo branch. */
export class V1NotSignedInError extends Error {
  readonly code = "not_signed_in";
  constructor() {
    super("/v1 call refused — not signed in (no token source registered, and this is not the review-demo profile)");
    this.name = "V1NotSignedInError";
  }
}

/** Which demo role a call would use on review-demo (separation of duties, see below). */
type V1Role = "operator" | "auditor" | "owner";

function bearerFor(role: V1Role): string {
  if (tokenSource) {
    // A registered source owns sign-in: no token means not signed in, on every
    // profile. It never falls back to a demo key.
    const token = tokenSource();
    if (token) return token;
    throw new V1NotSignedInError();
  }
  if (REVIEW_DEMO_BUILD && profile === "review-demo") {
    // The review-demo branch, the only place the public-safe demo keys appear.
    // The audit read uses the AUDITOR key and the sync trigger the OWNER key,
    // because the operator role deliberately lacks `audit:read` and
    // `connector:sync` (RBAC demonstrated, not weakened).
    const DEMO_OPERATOR_TOKEN = "sgk_demo_northwind_operator";
    const DEMO_AUDITOR_TOKEN = "sgk_demo_northwind_auditor";
    const DEMO_OWNER_TOKEN = "sgk_demo_northwind_owner";
    switch (role) {
      case "auditor":
        return DEMO_AUDITOR_TOKEN;
      case "owner":
        return DEMO_OWNER_TOKEN;
      case "operator":
        return DEMO_OPERATOR_TOKEN;
      default:
        throw new V1NotSignedInError();
    }
  }
  throw new V1NotSignedInError();
}

// Mirror main.tsx: relative in dev (Vite proxies /api) and same-origin deploys;
// prefixed when a hosted build points at a remote api-server.
export const V1_BASE = import.meta.env?.VITE_API_BASE_URL?.trim().replace(/\/+$/, "") ?? "";

/** Every `/v1` request with a bearer goes out here. Returns the body of a good answer. */
async function send(path: string, init: RequestInit, token: string, failure: (detail: string) => string): Promise<unknown> {
  const held = session;
  const res = await fetch(`${V1_BASE}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}` },
    // A redirect could carry the bearer to a place nobody chose.
    ...(held ? { signal: held.signal, redirect: "error" as const } : {}),
  });
  held?.signal.throwIfAborted();
  if (!res.ok) {
    if (held && (res.status === 401 || res.status === 403)) held.refused(res.status);
    let detail = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      detail = body.detail || body.message || body.title || detail;
    } catch {
      /* non-JSON error body */
    }
    // A server or proxy that repeats the request in its answer must not put the bearer on a page.
    throw new Error(failure(String(detail).replaceAll(token, "[token]")));
  }
  const body: unknown = await res.json();
  held?.signal.throwIfAborted();
  return body;
}

export interface V1MatchedRule {
  ruleId: string;
  reasonCode: string;
  outcome: string;
  severity: string;
}

export type V1Outcome = "allow" | "step_up" | "restrict" | "deny";

export interface V1Decision {
  /** Absent on decisions minted before provenance stamping — "unstamped", not zero. */
  coreNormalizationVersion?: number;
  decisionId: string;
  outcome: V1Outcome;
  reasonCodes: string[];
  policyId: string;
  policyVersion: number;
  evidenceSnapshotId: string;
  matchedRules: V1MatchedRule[];
  reviewable: boolean;
  latencyMs: number;
  explanation: string;
}

export interface V1EvaluateRequest {
  identityRef: string;
  deviceRef: string;
  workflowKey: string;
}

/** Evaluate one decision against the live `/v1` core. */
export async function evaluateV1(req: V1EvaluateRequest): Promise<V1Decision> {
  const json = (await send(
    `/api/v1/decisions/evaluate`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req) },
    bearerFor("operator"),
    (detail) => `/v1 evaluate failed — ${detail}`,
  )) as { decision: V1Decision };
  return json.decision;
}

// ── decisions / evidence / audit / context: the console's read surface ────────
// These are the routes the launch profile publishes as "the console's list
// view" and "the claim" — served by the deterministic core, consumed here.

/** The full persisted decision record (`GET /v1/decisions[/:id]`) — a superset
 *  of the evaluate result: ids are `id` (not `decisionId`) and the record
 *  carries subjects, review state and creation time. */
export interface V1DecisionRecord {
  id: string;
  tenantId: string;
  identityId: string;
  deviceId: string;
  workflowId: string;
  outcome: V1Outcome;
  policyId: string;
  policyVersionId: string;
  policyVersion: number;
  matchedRules: V1MatchedRule[];
  reasonCodes: string[];
  signalIds: string[];
  evidenceSnapshotId: string;
  requestContext: Record<string, string>;
  latencyMs: number;
  createdAt: string;
  reviewStatus: string;
  reviewable: boolean;
  explanation: string;
  coreNormalizationVersion?: number;
}

export interface V1SignalUsed {
  id: string;
  category: string;
  value: string | number | boolean | null;
  observedAt: string;
  freshness: string;
  sourceReference: string;
}

export interface V1EvidenceSnapshot {
  id: string;
  tenantId: string;
  decisionId: string;
  capturedAt: string;
  /** The normalized facts the policy evaluated — key/value, rendered as-is. */
  evidence: Record<string, unknown>;
  signalsUsed: V1SignalUsed[];
  policyVersionId: string;
  policyVersion: number;
  sourceReferences: string[];
  coreNormalizationVersion?: number;
}

export interface V1AuditEvent {
  id: string;
  tenantId: string;
  /** Durable rows have no tenant sequence; a global ledger index is not one. */
  seq: number | null;
  type: string;
  actor: string;
  subject: string;
  summary: string;
  references: string[];
  recordedAt: string;
  prevDigest: string;
  digest: string;
  digestScope?: "global-ledger";
  /** Original durable hash input, distinct from the display projection. */
  ledgerRecord?: Record<string, unknown>;
}

export interface V1ChainVerification {
  valid: boolean;
  brokenAtSeq: number | null;
  length: number;
}

/** Deployment assurance posture from `/v1/context` — what these verdicts ARE. */
export interface V1Assurance {
  profile: string;
  tier: string;
  signalSource: "live" | "fixtures";
  verdictEffect: "advisory";
  stepUpAnswerable: boolean;
}

export async function listDecisionsV1(): Promise<V1DecisionRecord[]> {
  const json = await v1<{ decisions: V1DecisionRecord[] }>(`/api/v1/decisions`, { method: "GET" }, "operator");
  return json.decisions;
}

export async function getDecisionV1(id: string): Promise<V1DecisionRecord> {
  const json = await v1<{ decision: V1DecisionRecord }>(
    `/api/v1/decisions/${encodeURIComponent(id)}`,
    { method: "GET" },
    "operator",
  );
  return json.decision;
}

export async function getEvidenceV1(id: string): Promise<{ evidence: V1EvidenceSnapshot; verified: boolean }> {
  return v1<{ evidence: V1EvidenceSnapshot; verified: boolean }>(
    `/api/v1/decisions/${encodeURIComponent(id)}/evidence`,
    { method: "GET" },
    "operator",
  );
}

// The audit ledger requires `audit:read`, which the operator role DELIBERATELY
// lacks (separation of duties: the person acting is not the person attesting).
// On review-demo the console reads it with the demo AUDITOR key (bearerFor).

export async function getAuditV1(): Promise<{ events: V1AuditEvent[]; chain: ChainVerdict }> {
  const r = await v1<{ events: V1AuditEvent[]; chain: unknown }>(`/api/v1/audit`, { method: "GET" }, "auditor"); return { ...r, chain: normalizeChain(r.chain) };
}

export async function getContextV1(): Promise<{ assurance: V1Assurance; tenant?: { createdAt: string } }> {
  return v1<{ assurance: V1Assurance; tenant?: { createdAt: string } }>(`/api/v1/context`, { method: "GET" }, "operator");
}

export interface V1Metrics {
  totalDecisions: number;
  byOutcome: Record<V1Outcome, number>;
  allowRate: number;
  restrictDenyRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  decisionsWithPolicyVersion: number;
  decisionsWithEvidence: number;
  pendingReview: number;
}

export async function getMetricsV1(): Promise<V1Metrics> {
  const json = await v1<{ metrics: V1Metrics }>(`/api/v1/metrics`, { method: "GET" }, "operator");
  return json.metrics;
}

// ── connectors: setup & health (launch wireframe screen 2) ────────────────────

export interface V1Connector {
  id: string;
  tenantId: string;
  kind: string;
  mode: string;
  ingestionMode?: string;
  permissionScope: string;
  credentialRef: string;
  status: string;
  lastSyncAt: string | null;
}

export interface V1SyncRun {
  id: string;
  tenantId: string;
  connectorId: string;
  startedAt: string;
  completedAt: string;
  status: string;
  recordsProcessed: number;
  signalsNormalized: number;
  note: string;
}

export async function listConnectorsV1(): Promise<V1Connector[]> {
  const json = await v1<{ connectors: V1Connector[] }>(`/api/v1/connectors`, { method: "GET" }, "operator");
  return json.connectors;
}

export async function listSyncRunsV1(connectorId: string): Promise<V1SyncRun[]> {
  const json = await v1<{ syncRuns: V1SyncRun[] }>(
    `/api/v1/connectors/${encodeURIComponent(connectorId)}/sync-runs`,
    { method: "GET" },
    "operator",
  );
  return json.syncRuns;
}

// Triggering a sync requires `connector:sync`, which the operator role
// DELIBERATELY lacks (owner/admin and the connector service role hold it).
// On review-demo the demo OWNER key is used for this one action (bearerFor), and
// the UI says so. The core refuses non-fixture connectors inside runFixtureSync,
// so this route can never touch a source system.

export async function triggerSyncV1(connectorId: string): Promise<V1SyncRun> {
  const json = await v1<{ syncRun: V1SyncRun }>(
    `/api/v1/connectors/${encodeURIComponent(connectorId)}/sync`,
    { method: "POST" },
    "owner",
  );
  return json.syncRun;
}

// ── policies: the versioned "what decided this" surface (wireframe screen 5) ──

export interface V1Policy {
  id: string;
  tenantId: string;
  key: string;
  name: string;
  description: string;
  workflowPattern: string;
  activeVersionId: string;
}

export interface V1PolicyRule {
  id: string;
  description: string;
  match: Array<Record<string, unknown>>;
  outcome: V1Outcome;
  reasonCode: string;
  severity: string;
}

export interface V1PolicyVersion {
  id: string;
  tenantId: string;
  policyId: string;
  version: number;
  status: string;
  rules: V1PolicyRule[];
  createdAt: string;
  digest: string;
}

export interface V1PolicyTestResult {
  testId: string;
  name: string;
  passed: boolean;
  expectedOutcome: V1Outcome;
  actualOutcome: V1Outcome;
  expectedReasonCode?: string;
  actualReasonCodes: string[];
}

export async function listPoliciesV1(): Promise<V1Policy[]> {
  const json = await v1<{ policies: V1Policy[] }>(`/api/v1/policies`, { method: "GET" }, "operator");
  return json.policies;
}

export async function listPolicyVersionsV1(policyId: string): Promise<V1PolicyVersion[]> {
  const json = await v1<{ versions: V1PolicyVersion[] }>(
    `/api/v1/policies/${encodeURIComponent(policyId)}/versions`,
    { method: "GET" },
    "operator",
  );
  return json.versions;
}

export async function runPolicyTestsV1(
  policyId: string,
  versionId?: string,
): Promise<{ results: V1PolicyTestResult[]; passed: boolean }> {
  const qs = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
  return v1<{ results: V1PolicyTestResult[]; passed: boolean }>(
    `/api/v1/policies/${encodeURIComponent(policyId)}/tests${qs}`,
    { method: "GET" },
    "operator",
  );
}

// ── app-workflows: gate the software people use, not just the doors ───────────

export type AppVertical = "healthcare" | "warehouse" | "industrial" | "global_fleet" | "retail" | "data_center" | "government";

export interface V1AppAction {
  key: string;
  label: string;
  riskTier: "standard" | "elevated" | "critical";
  sensitive: boolean;
  gatedByStepUp: boolean;
}
export interface V1AppIntegration {
  id: string;
  name: string;
  category: string;
  vertical: AppVertical;
  workflowKey: string;
  actions: V1AppAction[];
}
export interface V1AppActionPlan {
  key: string;
  label: string;
  riskTier: "standard" | "elevated" | "critical";
  sensitive: boolean;
  disposition: "auto" | "assist" | "step_up" | "blocked" | "applied";
  requiresConfirmation: boolean;
  reason: string;
}
export interface V1AppSessionPlan {
  integrationId: string;
  integrationName: string;
  outcome: V1Outcome;
  mode: "proceed" | "assist" | "step_up" | "hold" | "deny";
  summary: string;
  actions: V1AppActionPlan[];
}

// `auth` is a role (resolved through bearerFor before any request is sent) or,
// for evaluateAppWorkflow, the explicit token its caller passes.
async function v1<T>(path: string, init: RequestInit, auth: V1Role | { token: string }): Promise<T> {
  const token = typeof auth === "string" ? bearerFor(auth) : auth.token;
  return (await send(path, init, token, (detail) => `${path} — ${detail}`)) as T;
}

export async function listAppWorkflowIntegrations(): Promise<V1AppIntegration[]> {
  const json = await v1<{ integrations: V1AppIntegration[] }>(
    `/api/v1/app-workflows/integrations`,
    { method: "GET" },
    "operator",
  );
  return json.integrations;
}

export async function evaluateAppWorkflow(req: {
  integrationId: string;
  identityRef: string;
  deviceRef: string;
  token: string;
}): Promise<{ decision: V1Decision; plan: V1AppSessionPlan }> {
  return v1<{ decision: V1Decision; plan: V1AppSessionPlan }>(
    `/api/v1/app-workflows/evaluate`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ integrationId: req.integrationId, identityRef: req.identityRef, deviceRef: req.deviceRef }),
    },
    { token: req.token },
  );
}

// ── resolution plan: what would clear a refusal (review-demo only) ────────────
// `GET /v1/decisions/{id}/resolution` is `deferred` in the launch profile and the
// customer profile does not serve it. The reader refuses before it sends anything
// on any profile but review-demo. The plan is a proposal; nothing here runs it.

const RESOLUTION_CLASSES = ["auto_proposed", "requires_approval", "manual_only"] as const;
const RESOLUTION_PATHS = ["self_service", "assisted", "escalation"] as const;
const OUTCOMES: readonly V1Outcome[] = ["allow", "step_up", "restrict", "deny"];

export interface V1ResolutionStep {
  order: number;
  reasonCode: string;
  audience: string;
  channel: string;
  resolutionClass: (typeof RESOLUTION_CLASSES)[number];
  action: string;
  /** The reason code this step would clear if completed. */
  clears: string;
}

export interface V1ResolutionPlan {
  decisionId: string;
  outcome: V1Outcome;
  summaryForWorker: string;
  summaryForOperator: string;
  steps: V1ResolutionStep[];
  autoResolvable: boolean;
  path: (typeof RESOLUTION_PATHS)[number];
  /** Reason codes the planner has no step for; a person has to look at them. */
  unresolvedCodes: string[];
}

/** An allow has nothing to resolve, which is not the same as a plan with no steps. */
export type V1Resolution =
  | { kind: "nothing_to_resolve"; decisionId: string }
  | { kind: "plan"; plan: V1ResolutionPlan };

/** The call was refused locally: this surface exists on the review-demo profile only. */
export class V1ReviewDemoOnlyError extends Error {
  readonly code = "review_demo_only";
  constructor() {
    super("resolution plan refused — this read is available on the review-demo profile only");
    this.name = "V1ReviewDemoOnlyError";
  }
}

export type V1ResolutionPlanFault =
  | "plan_missing"
  | "decision_mismatch"
  | "steps_not_a_list"
  | "unresolved_codes_not_a_list"
  | "step_unreadable"
  | "unknown_resolution_class"
  | "plan_field_unreadable"
  | "auto_resolvable_with_unresolved_codes"
  | "allow_with_unresolved_codes";

/** The server answered, but the plan cannot be trusted. Never shown as "no steps". */
export class V1ResolutionPlanError extends Error {
  readonly code = "resolution_plan_unreadable";
  readonly reason: V1ResolutionPlanFault;
  constructor(reason: V1ResolutionPlanFault) {
    super(`resolution plan could not be read — ${reason}`);
    this.name = "V1ResolutionPlanError";
    this.reason = reason;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isOneOf = (known: readonly string[], value: unknown): boolean => isText(value) && known.includes(value);

function readResolution(raw: unknown, id: string): V1Resolution {
  const refuse = (reason: V1ResolutionPlanFault): never => {
    throw new V1ResolutionPlanError(reason);
  };
  if (!isRecord(raw)) return refuse("plan_missing");
  if (raw.decisionId !== id) return refuse("decision_mismatch");
  if (!Array.isArray(raw.steps)) return refuse("steps_not_a_list");
  if (!Array.isArray(raw.unresolvedCodes) || !raw.unresolvedCodes.every(isText)) return refuse("unresolved_codes_not_a_list");
  for (const step of raw.steps as unknown[]) {
    if (!isRecord(step)) return refuse("step_unreadable");
    if (!isOneOf(RESOLUTION_CLASSES, step.resolutionClass)) return refuse("unknown_resolution_class");
    const texts = [step.reasonCode, step.audience, step.channel, step.action, step.clears];
    if (typeof step.order !== "number" || !texts.every(isText)) return refuse("step_unreadable");
  }
  if (
    typeof raw.autoResolvable !== "boolean" ||
    !isOneOf(OUTCOMES, raw.outcome) ||
    !isOneOf(RESOLUTION_PATHS, raw.path) ||
    !isText(raw.summaryForWorker) ||
    !isText(raw.summaryForOperator)
  ) {
    return refuse("plan_field_unreadable");
  }
  if (raw.autoResolvable && raw.unresolvedCodes.length > 0) return refuse("auto_resolvable_with_unresolved_codes");
  if (raw.outcome === "allow") {
    if (raw.unresolvedCodes.length > 0) return refuse("allow_with_unresolved_codes");
    // The server's worker text for an allow reads "Access needs another look", so it stops here.
    return { kind: "nothing_to_resolve", decisionId: id };
  }
  return { kind: "plan", plan: raw as unknown as V1ResolutionPlan };
}

/** Read the plan that would clear a decision. Throws a named error rather than guess. */
export async function getResolutionV1(id: string): Promise<V1Resolution> {
  // Before the bearer is chosen: a signed-in session does not open this either.
  if (profile !== "review-demo") throw new V1ReviewDemoOnlyError();
  const json = await v1<unknown>(`/api/v1/decisions/${encodeURIComponent(id)}/resolution`, { method: "GET" }, "operator");
  return readResolution(isRecord(json) ? json.resolution : undefined, id);
}
