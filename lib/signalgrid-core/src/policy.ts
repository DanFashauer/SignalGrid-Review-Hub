import { canonicalJson, digest } from "./util";
import { badgeEscalationRung, evidenceWorlds } from "./evidence";
import {
  CoreError,
  type DecisionOutcome,
  type BadgeEscalationSettings,
  type DecisionEvidence,
  type MatchedRule,
  type PolicyRuleSpec,
  type PolicyTest,
  type PolicyTestResult,
  type PolicyVersion,
  type RuleCondition,
  type Severity,
} from "./types";

/** Severity of a degraded-evidence outcome, worst-first for precedence. */
const OUTCOME_RANK: Record<DecisionOutcome, number> = {
  deny: 4,
  restrict: 3,
  step_up: 2,
  allow: 1,
};

export interface PolicyEvaluation {
  outcome: DecisionOutcome;
  reasonCodes: string[];
  matchedRules: MatchedRule[];
  explanation: string;
}

/** Deterministic digest of a rule set — makes a policy version tamper-evident. */
export function ruleSetDigest(rules: PolicyRuleSpec[]): string {
  return digest(canonicalJson(rules));
}

// ── Rule validation (untrusted input hardening) ──────────────────────────────
//
// Policy rules can arrive from an authenticated caller (POST a new draft
// version). Without structural validation, a malformed rule (e.g. one missing
// `match`, or a condition with a bad `field`/`in`) would flow untouched into
// `evaluatePolicy`, where `rule.match.every(...)` or `condition.in.includes(...)`
// would throw a raw TypeError on the *next* evaluation — turning an authoring
// request into a stored, deferred denial-of-service. Validation is enforced at
// the write boundary so only well-formed rules can ever be persisted, and the
// values are re-materialised into fresh objects so unexpected/prototype-y keys
// are dropped.

/** Upper bound on rules per policy version — bounds evaluation cost and body size. */
export const MAX_POLICY_RULES = 64;
/** Upper bound on conditions per rule. */
export const MAX_RULE_CONDITIONS = 16;
/** Upper bound on any string field in an authored rule. */
const MAX_RULE_STRING = 200;

const VALID_OUTCOMES = new Set<DecisionOutcome>([
  "allow",
  "step_up",
  "restrict",
  "deny",
]);
const VALID_SEVERITIES = new Set<Severity>([
  "low",
  "medium",
  "high",
  "critical",
]);

// Condition fields whose value is `equals: boolean | "unknown"`.
const TRISTATE_FIELDS = new Set([
  "identityEnabled",
  "deviceManaged",
  "deviceEncrypted",
  "osSupported",
]);
// Condition fields whose value is `equals: boolean`.
const BOOL_FIELDS = new Set(["criticalSignalsPresent"]);
// Condition fields whose value is `in: <enum>[]`, with the allowed members.
const IN_FIELDS: Record<string, ReadonlySet<string>> = {
  deviceCompliance: new Set(["compliant", "non_compliant", "unknown"]),
  postureFreshness: new Set(["fresh", "stale", "expired", "missing", "unknown"]),
  ownerType: new Set(["corporate", "personal", "shared", "unknown"]),
  workflowRiskTier: new Set(["low", "standard", "elevated", "critical"]),
  custodyState: new Set([
    "checked_in",
    "checked_out",
    "overdue",
    "exception",
    "maintenance",
    "unknown",
    "unreadable",
  ]),
  chargeState: new Set([
    "charging",
    "charged",
    "low",
    "critical",
    "not_present",
    "unknown",
    "unreadable",
  ]),
  batteryHealth: new Set(["healthy", "degraded", "failing", "unknown", "unreadable"]),
  tamperState: new Set([
    "none",
    "suspected",
    "confirmed",
    "sensor_unavailable",
    "unknown",
    "unreadable",
  ]),
  dockState: new Set([
    "occupied",
    "empty",
    "reserved",
    "faulted",
    "offline",
    "unknown",
    "unreadable",
  ]),
  baselineState: new Set([
    "aligned",
    "partial",
    "drifted",
    "not_assessed",
    "unknown",
  ]),
  benchmarkSelectionState: new Set([
    "confirmed",
    "misfit",
    "unverified",
  ]),
  shiftContextState: new Set([
    "confirmed",
    "misfit",
    "unverified",
    "not_applicable",
  ]),
  badgeState: new Set([
    "present",
    "removed",
    "forced",
    "absent",
    "unknown",
    "unreadable",
  ]),
  managementHealthState: new Set([
    "healthy",
    "degraded",
    "broken",
    "unknown",
  ]),
  localAuthorityState: new Set([
    "verified",
    "withheld",
    "unverified",
  ]),
  attachState: new Set(["attached", "removed", "unknown", "not_applicable"]),
  enrollmentStrength: new Set(["strong", "legacy_125khz", "unknown", "not_applicable"]),
  credentialReadMethod: new Set(["strong", "legacy_125khz", "unknown", "not_applicable"]),
};

function reject(message: string): never {
  throw new CoreError("validation", message, 400);
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    reject(`${label} must be a non-empty string.`);
  }
  if (value.length > MAX_RULE_STRING) {
    reject(`${label} exceeds the ${MAX_RULE_STRING}-character limit.`);
  }
  return value;
}

function validateCondition(input: unknown, ruleId: string): RuleCondition {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    reject(`Rule "${ruleId}" has a condition that is not an object.`);
  }
  const record = input as Record<string, unknown>;
  const field = record["field"];
  if (typeof field !== "string") {
    reject(`Rule "${ruleId}" has a condition with a missing/invalid field.`);
  }

  if (TRISTATE_FIELDS.has(field)) {
    const equals = record["equals"];
    if (typeof equals !== "boolean" && equals !== "unknown") {
      reject(
        `Condition on "${field}" requires equals to be a boolean or "unknown".`,
      );
    }
    return { field, equals } as RuleCondition;
  }

  if (BOOL_FIELDS.has(field)) {
    const equals = record["equals"];
    if (typeof equals !== "boolean") {
      reject(`Condition on "${field}" requires equals to be a boolean.`);
    }
    return { field, equals } as RuleCondition;
  }

  const allowed = IN_FIELDS[field];
  if (field === "badgeEscalation") {
    const members = record["in"];
    const settings = record["settings"] as Record<string, unknown> | undefined;
    if (!Array.isArray(members) || members.length === 0 ||
        members.some((rung) => !["retry", "mfa", "reauth", "none"].includes(rung)) ||
        !settings || typeof settings !== "object" || Array.isArray(settings)) reject("Invalid badge escalation condition.");
    for (const key of ["badgeRetryLimit", "badgeIssueLimit", "badgeIssueWindow"]) {
      if (!Number.isSafeInteger(settings[key]) || (settings[key] as number) <= 0) reject(`Badge setting ${key} must be a positive safe integer.`);
    }
    if ((settings.badgeIssueWindow as number) > 8_640_000_000_000_000) reject("Badge issue window exceeds the supported date range.");
    return { field, in: [...members], settings: {
      badgeRetryLimit: settings.badgeRetryLimit, badgeIssueLimit: settings.badgeIssueLimit, badgeIssueWindow: settings.badgeIssueWindow,
    } } as RuleCondition;
  }
  if (allowed) {
    const members = record["in"];
    if (!Array.isArray(members) || members.length === 0) {
      reject(`Condition on "${field}" requires a non-empty "in" array.`);
    }
    if (members.length > MAX_RULE_CONDITIONS) {
      reject(`Condition on "${field}" has too many members.`);
    }
    for (const member of members) {
      if (typeof member !== "string" || !allowed.has(member)) {
        reject(`Condition on "${field}" has an unsupported value.`);
      }
    }
    return { field, in: [...members] } as RuleCondition;
  }

  reject(`Rule "${ruleId}" references an unknown condition field "${field}".`);
}

function validateRule(input: unknown, index: number): PolicyRuleSpec {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    reject(`Rule at index ${index} is not an object.`);
  }
  const record = input as Record<string, unknown>;
  const id = requireString(record["id"], `Rule[${index}].id`);
  const description = requireString(
    record["description"],
    `Rule "${id}".description`,
  );
  const outcome = record["outcome"];
  if (typeof outcome !== "string" || !VALID_OUTCOMES.has(outcome as DecisionOutcome)) {
    reject(`Rule "${id}" has an invalid outcome.`);
  }
  const reasonCode = requireString(record["reasonCode"], `Rule "${id}".reasonCode`);
  const severity = record["severity"];
  if (typeof severity !== "string" || !VALID_SEVERITIES.has(severity as Severity)) {
    reject(`Rule "${id}" has an invalid severity.`);
  }
  const match = record["match"];
  if (!Array.isArray(match) || match.length === 0) {
    reject(`Rule "${id}" requires a non-empty "match" array.`);
  }
  if (match.length > MAX_RULE_CONDITIONS) {
    reject(`Rule "${id}" has too many conditions (max ${MAX_RULE_CONDITIONS}).`);
  }
  const conditions = match.map((condition) => validateCondition(condition, id));
  // Re-materialise as a clean object so only known keys survive.
  return {
    id,
    description,
    match: conditions,
    outcome: outcome as DecisionOutcome,
    reasonCode,
    severity: severity as Severity,
  };
}

/**
 * Validate an untrusted rule set from an authenticated authoring request.
 * Returns fully-typed, re-materialised rules on success; throws a
 * `validation` CoreError (HTTP 400) on any structural problem. This is the
 * single choke point that guarantees `evaluatePolicy` only ever sees
 * well-formed rules.
 */
export function validatePolicyRules(input: unknown): PolicyRuleSpec[] {
  if (!Array.isArray(input) || input.length === 0) {
    reject("A policy version requires a non-empty array of rules.");
  }
  if (input.length > MAX_POLICY_RULES) {
    reject(`A policy version may contain at most ${MAX_POLICY_RULES} rules.`);
  }
  const seen = new Set<string>();
  const rules = input.map((rule, index) => {
    const validated = validateRule(rule, index);
    if (seen.has(validated.id)) {
      reject(`Duplicate rule id "${validated.id}".`);
    }
    seen.add(validated.id);
    return validated;
  });
  const badgeSettings = rules.flatMap((rule) => rule.match.flatMap((condition) =>
    condition.field === "badgeEscalation" ? [canonicalJson(condition.settings)] : []));
  if (new Set(badgeSettings).size > 1) reject("Badge escalation rules must share the same policy settings.");
  return rules;
}

/**
 * Evaluate normalized decision evidence against a versioned policy.
 *
 * Guarantees (verified by the core proof):
 *  1. Every firing rule contributes a reason code and an outcome.
 *  2. The final outcome is the most restrictive firing outcome (deny > restrict
 *     > step_up > allow).
 *  3. Fail-closed: if critical evidence is missing/degraded, `allow` can never
 *     be the outcome — it is suppressed in favour of step-up or higher.
 *  4. If no rule fires, the default is step-up (never a silent allow).
 *  5. KEEP BOTH (owner decision (a), 2026-11-06): when the evidence retains more than
 *     one accusation for a family (`retainedAccusations`), the policy is evaluated
 *     on every combination and the most restrictive outcome stands. When no other
 *     combination is stricter than the evidence as built, that evaluation is returned
 *     unchanged (same reasons); otherwise the reason codes and matched rules are those
 *     of every combination that reached the stricter outcome. Evidence with no retained
 *     accusations takes the single-world path, byte-identical to before.
 */
export function evaluatePolicy(
  version: PolicyVersion,
  evidence: DecisionEvidence,
): PolicyEvaluation {
  const { worlds, truncated } = evidenceWorlds(evidence);
  if (worlds.length === 1 && !truncated) {
    return evaluateWorld(version, worlds[0] as DecisionEvidence);
  }
  if (truncated) {
    return boundAcrossWorlds(version, worlds);
  }
  const evaluations = worlds.map((world) => evaluateWorld(version, world));
  const outcome = mostRestrictive(evaluations.map((e) => e.outcome));
  // The evidence as built is the first world. When no other combination is stricter, ITS evaluation is the
  // answer, reasons and all, exactly as before: a retained accusation changes the result only when the active
  // policy treats it more harshly than the member the shipped tiers chose.
  const base = evaluations[0] as PolicyEvaluation;
  if (!truncated && outcome === base.outcome) {
    return base;
  }
  // Every code here was already emitted by a single-world evaluation, so the merge adds no code of its own.
  const reaching = evaluations.filter((e) => e.outcome === outcome);
  const reasonCodes: string[] = [...new Set(reaching.flatMap((e) => e.reasonCodes))];
  const matchedRules: MatchedRule[] = [];
  for (const e of reaching) {
    for (const rule of e.matchedRules) if (!matchedRules.some((m) => m.ruleId === rule.ruleId)) matchedRules.push(rule);
  }
  return { outcome, reasonCodes, matchedRules, explanation: explain(outcome, reasonCodes) };
}

/**
 * Too many combinations to enumerate (`evidenceWorlds` truncated): bound the strictest one instead of sampling.
 * A rule counts when EACH of its conditions holds in some world; every condition reads a single field and the
 * worlds include every value each field can take (and the failed backstop), so any rule that matches in any
 * combination counts. The answer is the most restrictive counted rule, never below step_up (the default and the
 * backstop are at most step_up in any combination). It can be stricter than the true strictest combination; it
 * is never milder (Codex P1s (b) and (f), 2026-11-07).
 */
function boundAcrossWorlds(version: PolicyVersion, worlds: DecisionEvidence[]): PolicyEvaluation {
  const matchedRules: MatchedRule[] = [];
  for (const rule of version.rules) {
    if (!Array.isArray(rule.match) || rule.match.length === 0) continue;
    if (rule.match.every((condition) => worlds.some((world) => matches(condition, world)))) {
      matchedRules.push({ ruleId: rule.id, reasonCode: rule.reasonCode, outcome: rule.outcome, severity: rule.severity });
    }
  }
  const counted = matchedRules.map((rule) => rule.outcome);
  let outcome: DecisionOutcome = counted.length === 0 ? "step_up" : mostRestrictive(counted);
  const reaching = matchedRules.filter((rule) => rule.outcome === outcome);
  const reasonCodes: string[] = [...new Set(reaching.map((rule) => rule.reasonCode))];
  if (OUTCOME_RANK[outcome] < OUTCOME_RANK.step_up) {
    outcome = "step_up";
    reasonCodes.push("ALLOW_SUPPRESSED_DEGRADED_EVIDENCE");
  }
  if (counted.length === 0) {
    reasonCodes.push("NO_RULE_MATCHED_DEFAULT_STEP_UP");
  }
  return { outcome, reasonCodes, matchedRules: matchedRules.filter((rule) => rule.outcome === outcome), explanation: explain(outcome, reasonCodes) };
}

/** One single-valued evidence world against the policy: the original evaluator, unchanged. */
function evaluateWorld(
  version: PolicyVersion,
  evidence: DecisionEvidence,
): PolicyEvaluation {
  const matchedRules: MatchedRule[] = [];
  const reasonCodes: string[] = [];

  for (const rule of version.rules) {
    // Defense-in-depth: rules are validated at authoring, but never let a
    // malformed rule (empty/absent match) crash evaluation or fire vacuously.
    // A rule with no real conditions fails closed (does not match).
    if (!Array.isArray(rule.match) || rule.match.length === 0) {
      continue;
    }
    if (rule.match.every((condition) => matches(condition, evidence))) {
      matchedRules.push({
        ruleId: rule.id,
        reasonCode: rule.reasonCode,
        outcome: rule.outcome,
        severity: rule.severity,
      });
      if (!reasonCodes.includes(rule.reasonCode)) {
        reasonCodes.push(rule.reasonCode);
      }
    }
  }

  // Row 17c (DR-075) grades the labor plane only from the policy version that introduced
  // it onward. An older version (V1, V2, V3) evaluates exactly as it did before, so
  // replaying a decision made under it gives the same answer.
  const gradesLabor = gradesLaborPlane(version);
  let outcome: DecisionOutcome;
  if (matchedRules.length === 0) {
    // No rule matched: do not trust by default.
    outcome = "step_up";
    // A labor reading that is not a member of the domain at all (hand-built or replayed
    // evidence: absent, null, a wrong type) is named for what it is, not as "no rule matched".
    reasonCodes.push(gradesLabor && !LABOR_DOMAIN.has(evidence.shiftContext as string) ? "SHIFT_CONTEXT_UNVERIFIED" : "NO_RULE_MATCHED_DEFAULT_STEP_UP");
  } else {
    outcome = mostRestrictive(matchedRules.map((rule) => rule.outcome));
  }
  if (gradesLabor && !LABOR_DOMAIN.has(evidence.shiftContext as string) && !reasonCodes.includes("SHIFT_CONTEXT_UNVERIFIED")) {
    reasonCodes.push("SHIFT_CONTEXT_UNVERIFIED");
  }

  // Fail-closed guardrail: never allow on degraded critical evidence.
  if (outcome === "allow" && !evidence.criticalSignalsPresent) {
    outcome = "step_up";
    reasonCodes.push("ALLOW_SUPPRESSED_DEGRADED_EVIDENCE");
  }

  // Composition floor (row 17c, DR-075): from the labor-plane version onward, an allow never
  // stands on a labor plane that is not positively `confirmed` or explicitly declared
  // `not_applicable`, whatever the rule set — a tenant-authored draft (always numbered after
  // it) that omits the labor rules cannot allow on absent, null, wrong-typed or unknown
  // shift-context evidence.
  if (gradesLabor && outcome === "allow" && !LABOR_ALLOWS.has(evidence.shiftContext as string)) {
    outcome = "step_up";
    reasonCodes.push("SHIFT_CONTEXT_UNVERIFIED");
  }

  return {
    outcome,
    reasonCodes,
    matchedRules,
    explanation: explain(outcome, reasonCodes),
  };
}

const LABOR_ALLOWS: ReadonlySet<string> = new Set(["confirmed", "not_applicable"]);
const LABOR_DOMAIN: ReadonlySet<string> = new Set(["confirmed", "misfit", "unverified", "not_applicable"]);

/**
 * The first shared-device policy version that grades the labor plane (row 17c, DR-075).
 * Versions are numbered per policy and a tenant-authored draft always takes the next
 * number, so every version created after this one grades it too; V1–V3 never do.
 */
export const LABOR_PLANE_POLICY_VERSION = 4;

function gradesLaborPlane(version: PolicyVersion): boolean {
  return typeof version.version === "number" && version.version >= LABOR_PLANE_POLICY_VERSION;
}

function mostRestrictive(outcomes: DecisionOutcome[]): DecisionOutcome {
  return outcomes.reduce((worst, next) =>
    OUTCOME_RANK[next] > OUTCOME_RANK[worst] ? next : worst,
  );
}

function matches(condition: RuleCondition, evidence: DecisionEvidence): boolean {
  switch (condition.field) {
    case "identityEnabled":
      return evidence.identityEnabled === condition.equals;
    case "deviceManaged":
      return evidence.deviceManaged === condition.equals;
    case "deviceEncrypted":
      return evidence.deviceEncrypted === condition.equals;
    case "osSupported":
      return evidence.osSupported === condition.equals;
    case "criticalSignalsPresent":
      return evidence.criticalSignalsPresent === condition.equals;
    case "deviceCompliance":
      return condition.in.includes(evidence.deviceCompliance);
    case "postureFreshness":
      return condition.in.includes(evidence.postureFreshness);
    case "ownerType":
      return condition.in.includes(evidence.ownerType);
    case "workflowRiskTier":
      return condition.in.includes(evidence.workflowRiskTier);
    case "custodyState":
      return condition.in.includes(evidence.custodyState);
    case "chargeState":
      return condition.in.includes(evidence.dockChargeState);
    case "batteryHealth":
      return condition.in.includes(evidence.batteryHealth);
    case "tamperState":
      return condition.in.includes(evidence.tamperState);
    case "dockState":
      return condition.in.includes(evidence.dockState);
    case "baselineState":
      return condition.in.includes(evidence.baselineCompliance);
    case "benchmarkSelectionState":
      return condition.in.includes(evidence.benchmarkSelection);
    case "shiftContextState":
      return condition.in.includes(evidence.shiftContext);
    case "badgeState":
      return condition.in.includes(evidence.badgeBinding);
    case "badgeEscalation":
      return condition.in.includes(badgeEscalationRung({ badgeBinding: evidence.badgeBinding, badgeEscalation: evidence.badgeEscalation }, condition.settings));
    case "managementHealthState":
      return condition.in.includes(evidence.managementHealthState);
    case "localAuthorityState":
      return condition.in.includes(evidence.localAuthorityState);
    case "attachState":
      return condition.in.includes(evidence.attachState);
    case "enrollmentStrength":
      return condition.in.includes(evidence.enrollmentStrength);
    case "credentialReadMethod":
      return condition.in.includes(evidence.credentialReadMethod);
    default: {
      // Exhaustiveness guard at compile time; fail-closed at runtime so an
      // unknown/malformed condition (e.g. from an authored draft) never matches.
      const _exhaustive: never = condition;
      void _exhaustive;
      return false;
    }
  }
}

function explain(outcome: DecisionOutcome, reasonCodes: string[]): string {
  const codes = reasonCodes.join(", ");
  switch (outcome) {
    case "deny":
      return `Access denied: critical trust conditions failed (${codes}).`;
    case "restrict":
      return `Access restricted: risk exceeded the allow threshold (${codes}).`;
    case "step_up":
      return `Step-up required: trust is incomplete, so additional verification is requested before access (${codes}).`;
    case "allow":
      return `Access allowed: identity, device posture, and workflow context are aligned and fresh (${codes}).`;
    default: {
      const _exhaustive: never = outcome;
      return String(_exhaustive);
    }
  }
}

/** Run a version's test fixtures against the engine; pins version behaviour. */
export function runPolicyTests(
  version: PolicyVersion,
  tests: PolicyTest[],
): PolicyTestResult[] {
  return tests.map((test) => {
    const evaluation = evaluatePolicy(version, test.evidence);
    const outcomeOk = evaluation.outcome === test.expectedOutcome;
    const reasonOk =
      test.expectedReasonCode === undefined ||
      evaluation.reasonCodes.includes(test.expectedReasonCode);
    return {
      testId: test.id,
      name: test.name,
      passed: outcomeOk && reasonOk,
      expectedOutcome: test.expectedOutcome,
      actualOutcome: evaluation.outcome,
      expectedReasonCode: test.expectedReasonCode,
      actualReasonCodes: evaluation.reasonCodes,
    };
  });
}

// ── Default rule sets used by the seed ───────────────────────────────────────

/**
 * Baseline shared-device access policy (v1). Ordered general → specific; the
 * engine combines all firing rules by precedence, so order is for readability.
 */
export const SHARED_DEVICE_RULES_V1: PolicyRuleSpec[] = [
  {
    id: "identity-disabled",
    description: "A disabled or unknown identity cannot start a session.",
    match: [{ field: "identityEnabled", equals: false }],
    outcome: "deny",
    reasonCode: "IDENTITY_DISABLED",
    severity: "critical",
  },
  {
    id: "identity-unknown",
    description: "Unknown identity state fails closed to step-up.",
    match: [{ field: "identityEnabled", equals: "unknown" }],
    outcome: "step_up",
    reasonCode: "IDENTITY_STATE_UNKNOWN",
    severity: "high",
  },
  {
    id: "device-noncompliant",
    description: "A non-compliant managed device is restricted.",
    match: [{ field: "deviceCompliance", in: ["non_compliant"] }],
    outcome: "restrict",
    reasonCode: "DEVICE_NONCOMPLIANT",
    severity: "high",
  },
  {
    id: "device-unmanaged",
    description: "An unmanaged device is restricted from shared-device sessions.",
    match: [{ field: "deviceManaged", equals: false }],
    outcome: "restrict",
    reasonCode: "DEVICE_UNMANAGED",
    severity: "high",
  },
  {
    id: "posture-stale",
    description: "Stale or expired posture requires step-up before trust.",
    match: [{ field: "postureFreshness", in: ["stale", "expired"] }],
    outcome: "step_up",
    reasonCode: "POSTURE_STALE",
    severity: "medium",
  },
  {
    id: "posture-missing",
    description: "Missing/unknown posture fails closed to restrict.",
    match: [{ field: "postureFreshness", in: ["missing", "unknown"] }],
    outcome: "restrict",
    reasonCode: "POSTURE_MISSING",
    severity: "high",
  },
  {
    id: "critical-workflow-personal-device",
    description: "Critical workflows on personal devices are denied.",
    match: [
      { field: "workflowRiskTier", in: ["critical"] },
      { field: "ownerType", in: ["personal", "unknown"] },
    ],
    outcome: "deny",
    reasonCode: "CRITICAL_WORKFLOW_UNTRUSTED_DEVICE",
    severity: "critical",
  },
  {
    id: "elevated-workflow-needs-encryption",
    description: "Elevated/critical workflows require device encryption.",
    match: [
      { field: "workflowRiskTier", in: ["elevated", "critical"] },
      { field: "deviceEncrypted", equals: false },
    ],
    outcome: "step_up",
    reasonCode: "ENCRYPTION_REQUIRED_FOR_WORKFLOW",
    severity: "medium",
  },
  {
    id: "tamper-confirmed",
    description: "Confirmed physical tamper on the device is denied.",
    match: [{ field: "tamperState", in: ["confirmed"] }],
    outcome: "deny",
    reasonCode: "TAMPER_CONFIRMED",
    severity: "critical",
  },
  {
    id: "tamper-suspected",
    description: "Suspected tamper is restricted pending inspection.",
    match: [{ field: "tamperState", in: ["suspected"] }],
    outcome: "restrict",
    reasonCode: "TAMPER_SUSPECTED",
    severity: "high",
  },
  {
    id: "tamper-sensor-unavailable",
    description:
      "A blinded tamper sensor cannot witness the device — fail closed to step-up rather than trust an unwitnessed shared device.",
    match: [{ field: "tamperState", in: ["sensor_unavailable"] }],
    outcome: "step_up",
    reasonCode: "TAMPER_SENSOR_UNAVAILABLE",
    severity: "medium",
  },
  {
    id: "custody-overdue",
    description: "A device overdue for return/check-in is restricted.",
    match: [{ field: "custodyState", in: ["overdue"] }],
    outcome: "restrict",
    reasonCode: "CUSTODY_OVERDUE",
    severity: "high",
  },
  {
    id: "custody-exception",
    description: "A custody exception (e.g. removed without a session) is restricted.",
    match: [{ field: "custodyState", in: ["exception"] }],
    outcome: "restrict",
    reasonCode: "CUSTODY_EXCEPTION",
    severity: "high",
  },
  {
    id: "custody-maintenance",
    description:
      "A device pulled for maintenance is not for general use — a shared-device session on it is restricted until it is released from maintenance.",
    match: [{ field: "custodyState", in: ["maintenance"] }],
    outcome: "restrict",
    reasonCode: "CUSTODY_MAINTENANCE",
    severity: "high",
  },
  {
    id: "battery-critical",
    description:
      "A critically low battery on a shared device requires step-up before a session (operational risk).",
    match: [{ field: "chargeState", in: ["critical"] }],
    outcome: "step_up",
    reasonCode: "BATTERY_CRITICAL",
    severity: "medium",
  },
  {
    id: "battery-failing",
    // Deliberately RESTRICT where `battery-critical` steps up, and deliberately
    // matched on health rather than charge. A critically low battery is fixed by
    // charging, so a step-up plus "go dock it" is a real path back to allow. A
    // FAILING battery is not fixed by charging, so the same treatment would route
    // a worker to a bay, return them `low` again, and loop — the device needs a
    // battery, not a bay. Restrict is the honest outcome for a device that should
    // not be handed out for a shift, and it matches `custody-maintenance`: a
    // device awaiting service is out of general rotation until it is serviced.
    //
    // `degraded` is deliberately NOT matched here. It is reduced capacity that is
    // still serviceable, and is carried as evidence only — the same treatment
    // `chargeState: "low"` gets. A rule on `degraded` would restrict a large part
    // of any real fleet for a condition nobody would pull a device for.
    description:
      "A failing battery cannot hold a shift and charging will not fix it — restrict the shared-device session until the battery is replaced.",
    match: [{ field: "batteryHealth", in: ["failing"] }],
    outcome: "restrict",
    reasonCode: "BATTERY_FAILING",
    severity: "high",
  },
  {
    id: "dock-faulted",
    description:
      "A faulted SmartDock/dock cannot vouch for the device's custody, charge, or tamper state — the shared-device session is restricted until custody is re-established on a healthy dock.",
    match: [{ field: "dockState", in: ["faulted"] }],
    outcome: "restrict",
    reasonCode: "DOCK_FAULTED",
    severity: "high",
  },
  {
    id: "dock-offline",
    description:
      "An offline SmartDock/dock has lost its live custody channel, so recent custody/charge/tamper reads may be stale — require step-up before a session.",
    match: [{ field: "dockState", in: ["offline"] }],
    outcome: "step_up",
    reasonCode: "DOCK_OFFLINE",
    severity: "medium",
  },
  {
    id: "badge-forced-removal",
    description:
      "A forcibly-removed badge or a tampered reader case is a hard deny — physical binding was broken under duress.",
    match: [{ field: "badgeState", in: ["forced"] }],
    outcome: "deny",
    reasonCode: "BADGE_FORCED_REMOVAL",
    severity: "critical",
  },
  {
    id: "badge-removed",
    description:
      "The assigned worker's badge was withdrawn from the reader case — the shared-device session is restricted until the badge is re-bound.",
    match: [{ field: "badgeState", in: ["removed"] }],
    outcome: "restrict",
    reasonCode: "BADGE_REMOVED",
    severity: "high",
  },
  // ── DR-065 (PROPOSED): an EMITTED dock-family reading that cannot be read ──
  // Owner decision 2026-11-03 (raised hand 2026-09-25-policy-ts-v1-stays-silent-
  // on-an-emitted-present-, option a). Day-one-quiet covers SILENCE: a family no
  // connector emits reads "unknown" and matches nothing here, so a tenant without
  // dock hardware is not stepped up. A reading that WAS emitted but is outside its
  // domain (or is only a good value whose clock stamp cannot be ordered) reads
  // "unreadable" and steps up — the same treatment `attach-unknown` and
  // `credential-read-unknown` give the DR-043 fields. Step-up, not restrict: the
  // reading accuses nothing, it only fails to vouch. One reason code across the
  // six families; the matched rule id names which family spoke unreadably.
  {
    id: "custody-unreadable",
    description:
      "A custody state reading was emitted but could not be read, so nothing it says can vouch for the shared device. That raises the bar and never grants.",
    match: [{ field: "custodyState", in: ["unreadable"] }],
    outcome: "step_up",
    reasonCode: "DOCK_EVIDENCE_UNREADABLE",
    severity: "medium",
  },
  {
    id: "charge-unreadable",
    description:
      "A charge state reading was emitted but could not be read, so nothing it says can vouch for the shared device. That raises the bar and never grants.",
    match: [{ field: "chargeState", in: ["unreadable"] }],
    outcome: "step_up",
    reasonCode: "DOCK_EVIDENCE_UNREADABLE",
    severity: "medium",
  },
  {
    id: "battery-health-unreadable",
    description:
      "A battery health reading was emitted but could not be read, so nothing it says can vouch for the shared device. That raises the bar and never grants.",
    match: [{ field: "batteryHealth", in: ["unreadable"] }],
    outcome: "step_up",
    reasonCode: "DOCK_EVIDENCE_UNREADABLE",
    severity: "medium",
  },
  {
    id: "tamper-unreadable",
    description:
      "A tamper state reading was emitted but could not be read, so nothing it says can vouch for the shared device. That raises the bar and never grants.",
    match: [{ field: "tamperState", in: ["unreadable"] }],
    outcome: "step_up",
    reasonCode: "DOCK_EVIDENCE_UNREADABLE",
    severity: "medium",
  },
  {
    id: "dock-unreadable",
    description:
      "A dock state reading was emitted but could not be read, so nothing it says can vouch for the shared device. That raises the bar and never grants.",
    match: [{ field: "dockState", in: ["unreadable"] }],
    outcome: "step_up",
    reasonCode: "DOCK_EVIDENCE_UNREADABLE",
    severity: "medium",
  },
  {
    id: "badge-unreadable",
    description:
      "A badge binding reading was emitted but could not be read, so nothing it says can vouch for the shared device. That raises the bar and never grants.",
    match: [{ field: "badgeState", in: ["unreadable"] }],
    outcome: "step_up",
    reasonCode: "DOCK_EVIDENCE_UNREADABLE",
    severity: "medium",
  },
  {
    id: "baseline-drifted",
    description:
      "A device that has materially drifted from its assigned security (CIS/hardening) baseline requires step-up before a session.",
    match: [{ field: "baselineState", in: ["drifted"] }],
    outcome: "step_up",
    reasonCode: "BASELINE_DRIFTED",
    severity: "medium",
  },
  // Matches ONLY the affirmative bad state. `unverified` is deliberately excluded
  // from this ACTIVE rule: nothing emits the benchmark_selection signal until a
  // connector is wired, so a rule matching the default value would step up the
  // entire fleet on day one. The unverified arm ships in the v2 STRICT draft,
  // where a tenant opts into demanding a positively-established selection.
  {
    id: "benchmark-selection-misfit",
    description:
      "The hardening result rests on the WRONG benchmark — another platform's document, an empty assessment, or one this workflow does not accept — so the baseline answer is unreliable whatever it says.",
    match: [{ field: "benchmarkSelectionState", in: ["misfit"] }],
    outcome: "step_up",
    reasonCode: "BENCHMARK_SELECTION_MISFIT",
    severity: "medium",
  },
  // Same day-one-quiet shape for the labor plane: the ACTIVE rule matches only the
  // affirmative mismatch (scheduled-but-clocked-out, off-duty operation, wrong
  // site). `unverified` — the default until a WFM connector emits the signal —
  // stays quiet in v1 and ships as the v2 STRICT arm below.
  {
    id: "shift-context-misfit",
    description:
      "The labor plane disagrees with this moment — the worker is scheduled but clocked out, operating while off duty, or at a site their shift does not place them — so step up before the action proceeds.",
    match: [{ field: "shiftContextState", in: ["misfit"] }],
    outcome: "step_up",
    reasonCode: "SHIFT_CONTEXT_MISFIT",
    severity: "medium",
  },
  // Both launch-family rules follow the benchmark-selection day-one-quiet shape:
  // the ACTIVE rule matches only the AFFIRMATIVE bad state the connector reported.
  // "unknown"/"unverified" — the default until a connector emits the signal — stays
  // quiet, so adding the category cannot change any existing decision, and the
  // grant-safety enumeration is widened only by states a source positively asserted.
  {
    id: "management-health-broken",
    description:
      "The management plane affirmatively failed for this device (enrollment failed/retired or never checked in) — its posture answers cannot be trusted, so restrict until management is restored.",
    match: [{ field: "managementHealthState", in: ["broken"] }],
    outcome: "restrict",
    reasonCode: "MANAGEMENT_HEALTH_BROKEN",
    severity: "high",
  },
  {
    id: "local-authority-withheld",
    description:
      "The control plane affirmatively withheld this device's authority to act locally (lease revoked or clock untrusted) — restrict autonomous operation until authority is re-verified.",
    match: [{ field: "localAuthorityState", in: ["withheld"] }],
    outcome: "restrict",
    reasonCode: "LOCAL_AUTHORITY_WITHHELD",
    severity: "high",
  },
  // ── DR-043: the attach matrix's live rows ─────────────────────────────────
  // Same verdicts and reason codes as `puckVerdict` in attach.ts; the core proof
  // asserts the two matrices agree on every overlapping row, because two
  // unconnected matrices is how they drift. An absent attach state
  // (`not_applicable`) matches nothing — a tenant with no pucks is not stepped up
  // on day one — but an EMITTED unknown attach state steps up, unlike badge/dock
  // unknown. Enrollment and read method both absent is quiet too; one absent while
  // the other speaks is not always (the credential-strength rows below).
  {
    id: "credential-downgrade",
    description:
      "A worker enrolled on a strong credential was read over a cloneable 125 kHz path. The strong enrollment is why that path should be unnecessary; its use is the signature of a clone. Deny, not step-up.",
    match: [
      { field: "enrollmentStrength", in: ["strong"] },
      { field: "credentialReadMethod", in: ["legacy_125khz"] },
    ],
    outcome: "deny",
    reasonCode: "CREDENTIAL_DOWNGRADE",
    severity: "critical",
  },
  // Resolution note (Puck 6): this live row has NO resolution descriptor, so every
  // `removed` it matches escalates — including a planned end-of-shift return, which the
  // live evidence cannot yet tell from a walk-away. `puckVerdict` (attach.ts) already
  // grades a holder-bound return as CUSTODY_RETURNED (closed, nothing to escalate); the
  // live gate gains the same distinction only when a release/return evidence field
  // exists for it to match on. Until then this row is deliberately the stricter reading.
  {
    id: "attach-removed",
    description:
      "The credential left the receiver it was seated in — the key is out of the ignition, so the session it authorized is restricted.",
    match: [{ field: "attachState", in: ["removed"] }],
    outcome: "restrict",
    reasonCode: "CUSTODY_REMOVED",
    severity: "high",
  },
  {
    id: "attach-unknown",
    description:
      "An attach reading was present but unreadable, so whether the credential is still seated is unknown. That raises the bar and never grants.",
    match: [{ field: "attachState", in: ["unknown"] }],
    outcome: "step_up",
    reasonCode: "CUSTODY_UNKNOWN",
    severity: "medium",
  },
  // Golden rule 2 on the downgrade row: enrollment and read method come from
  // different planes, so either can be unreadable or silent while the other speaks.
  // Where a strong→legacy downgrade cannot be RULED OUT, step up. Three rectangles
  // cover the eight cells (enrollment × read): any × unknown; {unknown, n/a} ×
  // legacy; {strong, unknown} × n/a. Allowed: any × strong, legacy × legacy,
  // legacy × n/a, n/a × n/a (a tenant with no credential-strength feed sees nothing).
  {
    id: "credential-read-unknown",
    description:
      "The read method was present but unreadable, so nothing rules out a cloneable 125 kHz read. That raises the bar and never grants.",
    match: [{ field: "credentialReadMethod", in: ["unknown"] }],
    outcome: "step_up",
    reasonCode: "CREDENTIAL_STRENGTH_UNKNOWN",
    severity: "medium",
  },
  {
    id: "credential-legacy-read-enrollment-unestablished",
    description:
      "A 125 kHz read arrived and nothing establishes that the worker was enrolled on a legacy credential, so a strong-to-legacy downgrade cannot be ruled out.",
    match: [
      { field: "enrollmentStrength", in: ["unknown", "not_applicable"] },
      { field: "credentialReadMethod", in: ["legacy_125khz"] },
    ],
    outcome: "step_up",
    reasonCode: "CREDENTIAL_STRENGTH_UNKNOWN",
    severity: "medium",
  },
  {
    id: "credential-read-silent-enrollment-may-be-strong",
    description:
      "The worker is (or may be) enrolled on a strong credential and no read method arrived, so a 125 kHz read cannot be ruled out.",
    match: [
      { field: "enrollmentStrength", in: ["strong", "unknown"] },
      { field: "credentialReadMethod", in: ["not_applicable"] },
    ],
    outcome: "step_up",
    reasonCode: "CREDENTIAL_STRENGTH_UNKNOWN",
    severity: "medium",
  },
  {
    id: "healthy-allow",
    description:
      "Enabled identity + compliant, managed, fresh, encrypted device on a corporate/shared device is an allow candidate.",
    match: [
      { field: "identityEnabled", equals: true },
      { field: "deviceManaged", equals: true },
      { field: "deviceCompliance", in: ["compliant"] },
      { field: "postureFreshness", in: ["fresh"] },
      { field: "osSupported", equals: true },
      { field: "criticalSignalsPresent", equals: true },
    ],
    outcome: "allow",
    reasonCode: "TRUST_ESTABLISHED",
    severity: "low",
  },
];

/**
 * Stricter shared-device policy (v2 draft). Tightens four rules relative to v1
 * so a decision replayed against v2 can diverge — useful for demonstrating
 * versioned-policy simulation:
 *  - stale/expired posture escalates to RESTRICT (v1: step-up)
 *  - unknown identity state escalates to DENY (v1: step-up)
 *  - security-baseline drift escalates to RESTRICT (v1: step-up)
 *  - a wrong-benchmark (misfit) hardening result WIDENS to also match
 *    `unverified` (v1: misfit only). This is the deferred arm: only a tenant
 *    that has opted into the strict draft asks every device to positively
 *    establish its benchmark selection — v1 never punishes the default.
 */
export const SHARED_DEVICE_RULES_V2: PolicyRuleSpec[] = SHARED_DEVICE_RULES_V1.map(
  (rule) => {
    if (rule.id === "posture-stale") {
      return {
        ...rule,
        outcome: "restrict",
        reasonCode: "POSTURE_STALE_STRICT",
        severity: "high",
      };
    }
    if (rule.id === "identity-unknown") {
      return {
        ...rule,
        outcome: "deny",
        reasonCode: "IDENTITY_STATE_UNKNOWN_STRICT",
        severity: "critical",
      };
    }
    if (rule.id === "baseline-drifted") {
      return {
        ...rule,
        outcome: "restrict",
        reasonCode: "BASELINE_DRIFTED_STRICT",
        severity: "high",
      };
    }
    if (rule.id === "benchmark-selection-misfit") {
      return {
        ...rule,
        match: [{ field: "benchmarkSelectionState", in: ["misfit", "unverified"] }],
        reasonCode: "BENCHMARK_SELECTION_UNESTABLISHED_STRICT",
        severity: "high",
      };
    }
    if (rule.id === "shift-context-misfit") {
      return {
        ...rule,
        match: [{ field: "shiftContextState", in: ["misfit", "unverified"] }],
        reasonCode: "SHIFT_CONTEXT_UNESTABLISHED_STRICT",
        severity: "high",
      };
    }
    return rule;
  },
);

/**
 * Badge-assured shared-device policy (#263, DR-071). V2 is already the strict
 * simulation draft above; retain both historical versions for replay. V3 changes
 * only badge absence relative to V1, without opting into the strict draft.
 */
export const SHARED_DEVICE_RULES_V3: PolicyRuleSpec[] = [
  ...SHARED_DEVICE_RULES_V1,
  {
    id: "badge-unestablished",
    description:
      "A missing or absent badge cannot establish the worker's binding to the shared device; require additional assurance.",
    match: [{ field: "badgeState", in: ["absent", "unknown"] }],
    outcome: "step_up",
    reasonCode: "BADGE_NOT_PRESENT",
    severity: "medium",
  },
];

/**
 * Row 17c (DR-075): the labor-plane successor of a shared-device rule set. Two rules, two
 * truths, two reason codes: the inherited `shift-context-misfit` keeps
 * `SHIFT_CONTEXT_MISFIT` for an AFFIRMATIVE labor mismatch (scheduled but clocked out,
 * off duty, wrong site); the added `shift-context-unverified` steps up on the absence of
 * an answer — no reading, an unreadable or out-of-domain one, a confirmed reading past its
 * freshness limit — and accuses no one. `healthy-allow` becomes total over the labor
 * plane: only a positively `confirmed` fit, or an explicit tenant declaration that there
 * is no labor source (`not_applicable`), reaches it. The source rule set is not modified,
 * so V1, V2 and V3 keep their rules and digests (DR-071).
 */
function withLaborPlane(rules: readonly PolicyRuleSpec[]): PolicyRuleSpec[] {
  return rules.flatMap((rule): PolicyRuleSpec[] => {
    if (rule.id === "healthy-allow") {
      return [{
        ...rule,
        // Absent, null, a wrong type, `unverified`, `misfit` and any future state fail this
        // condition and fall to step_up at the rule.
        match: [...rule.match, { field: "shiftContextState", in: ["confirmed", "not_applicable"] }],
      }];
    }
    if (rule.id === "shift-context-misfit") {
      return [
        rule,
        {
          id: "shift-context-unverified",
          description:
            "The labor plane could not be verified for this moment (no reading, an unreadable one, or one past its freshness limit) — step up until it is established. This accuses no one.",
          match: [{ field: "shiftContextState", in: ["unverified"] }],
          outcome: "step_up",
          reasonCode: "SHIFT_CONTEXT_UNVERIFIED",
          severity: "medium",
        },
      ];
    }
    return [rule];
  });
}

/**
 * Labor-graded shared-device policy (row 17c, DR-075): V1 plus the labor plane. Active
 * for tenants with no badge feed, where V1 was active before.
 */
export const SHARED_DEVICE_RULES_V4: PolicyRuleSpec[] = withLaborPlane(SHARED_DEVICE_RULES_V1);

/**
 * Labor-graded, badge-assured shared-device policy (row 17c, DR-075): V3 plus the labor
 * plane. Active for tenants with a configured badge feed, where V3 was active before.
 */
export const SHARED_DEVICE_RULES_V5: PolicyRuleSpec[] = withLaborPlane(SHARED_DEVICE_RULES_V3);

export const SHARED_DEVICE_BADGE_SETTINGS: BadgeEscalationSettings = {
  badgeRetryLimit: 3, // placeholder - tune in field testing (#265)
  badgeIssueLimit: 5, // placeholder - tune in field testing (#265)
  badgeIssueWindow: 15 * 60 * 1000, // milliseconds; placeholder - tune in field testing (#265)
};

/**
 * Badge escalation ladder (#265, DR-079): retry, then MFA, then credentials, on top of the
 * labor plane. Replaces V3's single badge rule; V1-V5 stay unchanged for replay.
 */
export const BADGE_LADDER_RULES_V6: PolicyRuleSpec[] = [
  ...SHARED_DEVICE_RULES_V1,
  {
    id: "badge-retry",
    description: "Tap the badge again; a missing or unreadable badge never establishes trust.",
    match: [
      { field: "badgeState", in: ["absent", "unknown", "unreadable"] },
      { field: "badgeEscalation", in: ["retry"], settings: SHARED_DEVICE_BADGE_SETTINGS },
    ],
    outcome: "step_up",
    reasonCode: "BADGE_NOT_PRESENT",
    severity: "medium",
  },
  {
    id: "badge-mfa",
    description: "The badge retry threshold is reached; require MFA before retrying access.",
    match: [
      { field: "badgeState", in: ["absent", "unknown", "unreadable"] },
      { field: "badgeEscalation", in: ["mfa"], settings: SHARED_DEVICE_BADGE_SETTINGS },
    ],
    outcome: "step_up",
    reasonCode: "BADGE_RETRY_EXHAUSTED_MFA",
    severity: "high",
  },
  {
    id: "badge-reauth",
    description: "Repeated badge issues require full credential re-authentication; restrict is the strongest non-deny outcome.",
    match: [
      { field: "badgeState", in: ["absent", "unknown", "unreadable"] },
      { field: "badgeEscalation", in: ["reauth"], settings: SHARED_DEVICE_BADGE_SETTINGS },
    ],
    outcome: "restrict",
    reasonCode: "BADGE_ISSUES_REAUTH",
    severity: "high",
  },
];

export const SHARED_DEVICE_RULES_V6: PolicyRuleSpec[] = withLaborPlane(BADGE_LADDER_RULES_V6);
