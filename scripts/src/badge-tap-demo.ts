// Badge-tap story (#249/#250, parent #244): one badge tap on a shared device, a decision
// per action, then a mid-session trust drop with its incident, notices and verified
// restore. FIXTURES ONLY: no live badge system, dock, tenant, ITSM or network is touched.
//
// "Per action" = the same identity and device evaluated across several workflow keys.
// The story is data (fixtures/badge-tap-demo/story.json); every step carries an explicit
// ISO time and the core runs on a clock this file steps by hand, so two runs print
// identical output. Nothing here reads wall time or a random source.
//
// Run: pnpm --filter @workspace/scripts run demo:badge-tap
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Detection } from "@workspace/event-contract";
import { dispatchIncident, mapDetectionToIncident } from "@workspace/incident-playbook";
import type { ITSMFullConfig } from "@workspace/integrations/itsm/store";
import {
  deriveAffectedAudience,
  restrictionHolds,
  routeAffectedNotices,
  SignalGridCore,
  verifyRemediation,
  type AffectedScope,
  type BadgeBindingState,
  type Clock,
  type DecisionOutcome,
  type DockCustodyRecord,
  type EstateSpec,
  type EstateSubject,
  type EvidenceRead,
  type RiskTier,
  type ScopeHolder,
  type VerificationState,
} from "@workspace/signalgrid-core";

/** tap: the story as written. stale/expired: the badge read is old (6-24h / over 24h).
 *  unreadable: the reader emitted a read nothing could parse. None of them may allow.
 *  Only `tap` plays the trust drop; the others stop after the per-action step. */
export type BadgeTapVariant = "tap" | "stale" | "expired" | "unreadable";

export interface BadgeTapOptions {
  /** How the badge leaves in the drop step. Default "removed"; "forced" is the hard-deny variant. */
  drop?: "removed" | "forced";
  /** Planted defect for the proof: the restore never observes anything. The restriction must hold. */
  plant?: "no-restore-observation";
}

interface StoryStepSpec {
  id: string;
  label: string;
  at: string;
  badge: BadgeBindingState;
  holder: string;
  drop?: boolean;
}

interface Story {
  schema: string;
  notice: string;
  tenant: EstateSpec["tenant"];
  principals: EstateSpec["principals"];
  workflows: Array<{ key: string; name: string; riskTier: RiskTier }>;
  holder: EstateSubject["identity"];
  nextHolder: EstateSubject["identity"];
  area: { ref: string; ownerPrincipalRef: string; leadPrincipalRef: string };
  focusWorkflow: string;
  device: EstateSubject["device"];
  posture: EstateSubject["posture"];
  dock: Omit<DockCustodyRecord, "deviceRef" | "badgeBinding" | "observedAt">;
  steps: StoryStepSpec[];
}

export interface StoryDecision {
  workflowKey: string;
  riskTier: RiskTier;
  outcome: DecisionOutcome;
  reasonCodes: string[];
  evidenceSnapshotId: string;
  decisionId: string;
}

export interface StoryStep {
  id: string;
  label: string;
  at: string;
  badge: BadgeBindingState;
  holder: string;
  decisions: StoryDecision[];
}

export interface RestoreCheck {
  stepId: string;
  /** Did a read from the restricted holder's own fresh ALLOW reach verifyRemediation? */
  observationCounted: boolean;
  state: VerificationState;
  restrictionHolds: boolean;
  note: string;
}

export interface TrustDrop {
  drop: "removed" | "forced";
  decisionId: string;
  workflowKey: string;
  reasonCodes: string[];
  plan: { steps: number; unresolvedCodes: string[] };
  incident: { priority: string; correlationId: string; open: true };
  /** The ticket request through dispatchIncident under the default env: refused, never opened. */
  ticket: { opened: boolean; reason: string };
  notices: Array<{ principalRef: string; role: string; channel: string; reason: string; backstop: boolean; delivery: string }>;
  remediation: { id: string; reasonCode: string; status: string } | null;
  restore: RestoreCheck[];
}

export interface BadgeTapRun {
  variant: BadgeTapVariant;
  notice: string;
  steps: StoryStep[];
  trustDrop: TrustDrop | null;
}

const HOUR_MS = 3_600_000;
// A variant moves only the age or readability of the badge read, never the story's own time.
const VARIANT_AGE_HOURS: Record<BadgeTapVariant, number> = { tap: 0, stale: 8, expired: 30, unreadable: 0 };
// A vendor config that exists only so the dispatch gate has something to refuse.
const ITSM_CONFIG = {
  enabled: true,
  vendor: "servicenow",
  instanceUrl: "https://vendor.invalid",
  credentials: { apiToken: "fixture-token-never-sent" },
} as unknown as ITSMFullConfig;

function loadStory(): Story {
  return JSON.parse(readFileSync(new URL("../fixtures/badge-tap-demo/story.json", import.meta.url), "utf8")) as Story;
}

export async function runBadgeTapStory(
  variant: BadgeTapVariant = "tap",
  options: BadgeTapOptions = {},
): Promise<BadgeTapRun> {
  const story = loadStory();
  const drop = options.drop ?? "removed";
  const owner = story.principals.find((p) => p.role === "owner")!.token;
  const operator = story.principals.find((p) => p.role === "operator")!.token;
  let nowMs = Date.parse(story.steps[0]!.at);
  const clock: Clock = { now: () => new Date(nowMs) };

  const core = SignalGridCore.fromEstate(clock, {
    tenant: story.tenant,
    principals: story.principals,
    workflows: story.workflows,
    connector: {
      mode: "fixture",
      sourceDescription: "the badge-tap story's synthetic posture read",
      permissionScope: "Read-only (fixture)",
      credentialRef: "fixture:no-credential",
    },
    custody: {
      mode: "fixture",
      sourceDescription: "the badge-tap story's synthetic badge reader",
      permissionScope: "Read-only dock/custody events (fixture; no dock action performed)",
      credentialRef: "fixture:no-credential",
    },
    subjects: [
      { identity: story.holder, device: story.device, posture: story.posture },
      { identity: story.nextHolder, device: story.device, posture: story.posture },
    ],
  });

  // Other variants play the per-action step only: the trust drop is the `tap` story.
  const specs = variant === "tap" ? story.steps : story.steps.slice(0, 1);
  const steps: StoryStep[] = [];
  let trustDrop: TrustDrop | null = null;
  let dropHolder = "";
  let remediation: ReturnType<SignalGridCore["approveRemediation"]> | null = null;
  let priorMisses = 0;

  for (const spec of specs) {
    nowMs = Date.parse(spec.at);
    const badge: BadgeBindingState = variant === "unreadable" ? "unreadable" : spec.drop ? drop : spec.badge;
    const observedAt = new Date(nowMs - VARIANT_AGE_HOURS[variant] * HOUR_MS).toISOString();
    core.refreshEstateCustody([{ ...story.dock, deviceRef: story.device.externalRef, badgeBinding: badge, observedAt }]);
    const decisions = story.workflows.map((w): StoryDecision => {
      const r = core.evaluate(operator, {
        identityRef: spec.holder,
        deviceRef: story.device.externalRef,
        workflowKey: w.key,
      });
      return {
        workflowKey: w.key,
        riskTier: w.riskTier,
        outcome: r.outcome,
        reasonCodes: r.reasonCodes,
        evidenceSnapshotId: r.evidenceSnapshotId,
        decisionId: r.decisionId,
      };
    });
    steps.push({ id: spec.id, label: spec.label, at: spec.at, badge, holder: spec.holder, decisions });

    if (spec.drop) {
      dropHolder = spec.holder;
      const focus = decisions.find((d) => d.workflowKey === story.focusWorkflow)!;
      const plan = core.getResolution(operator, focus.decisionId);
      const detection: Detection = {
        code: "REMOVED_WITHOUT_BADGE_ACCESS",
        severity: drop === "forced" ? "critical" : "high",
        reason: `the badge left the reader mid-session (${drop})`,
        correlationId: focus.decisionId,
        evidenceEventIds: [focus.evidenceSnapshotId],
      };
      const incident = mapDetectionToIncident(detection, {
        impact: "high",
        correlationId: focus.decisionId,
        subjectLabel: story.device.externalRef,
      });
      // Fail-closed: an actionable detection that opens no incident is a gap, never a quiet pass.
      if (incident === null) throw new Error("the trust-drop detection opened no incident");
      // Default env: no tier, no live flag. The gate refuses, nothing is sent, the incident stays open.
      const dispatch = await dispatchIncident(incident, "servicenow", ITSM_CONFIG, {} as NodeJS.ProcessEnv);

      const scope: AffectedScope = {
        decisionId: focus.decisionId,
        tenantId: story.tenant.id,
        deviceId: story.device.externalRef,
        workflowId: story.focusWorkflow,
        areaRef: story.area.ref,
        subjectRef: story.holder.externalRef,
      };
      const holders: ScopeHolder[] = [
        { principalRef: story.nextHolder.externalRef, role: "worker", scope: "device", scopeRef: story.device.externalRef, channel: "device_prompt" },
        { principalRef: story.area.leadPrincipalRef, role: "operator", scope: "area", scopeRef: story.area.ref, channel: "operator_console" },
      ];
      // The router excludes the subject by design; the restricted holder is told explicitly.
      const holderEntry: ScopeHolder = {
        principalRef: story.holder.externalRef,
        role: "worker",
        scope: "device",
        scopeRef: story.device.externalRef,
        channel: "device_prompt",
      };
      const notices = routeAffectedNotices(scope, [holderEntry, ...deriveAffectedAudience(scope, holders)], story.area.ownerPrincipalRef);

      const dropCode = drop === "forced" ? "BADGE_FORCED_REMOVAL" : "BADGE_REMOVED";
      const proposed = core.listRemediations(operator).find((r) => r.decisionId === focus.decisionId && r.reasonCode === dropCode);
      // Approval is simulated and the owner's; nothing executes. An unapproved request can never clear.
      remediation = proposed ? core.approveRemediation(owner, proposed.id) : null;

      trustDrop = {
        drop,
        decisionId: focus.decisionId,
        workflowKey: story.focusWorkflow,
        reasonCodes: focus.reasonCodes,
        plan: { steps: plan.steps.length, unresolvedCodes: plan.unresolvedCodes },
        incident: { priority: incident.priority, correlationId: incident.correlationId, open: true },
        ticket: dispatch.opened
          ? { opened: true, reason: "opened" }
          : { opened: false, reason: dispatch.reason },
        notices: notices.map((n) => ({
          principalRef: n.principalRef,
          role: n.role,
          channel: n.channel,
          reason: n.reason,
          backstop: n.backstop,
          delivery: n.delivery.state,
        })),
        remediation: remediation ? { id: remediation.id, reasonCode: remediation.reasonCode, status: remediation.status } : null,
        restore: [],
      };
    } else if (trustDrop !== null) {
      // A later tap. Only the RESTRICTED holder's own fresh ALLOW on the dropped workflow is an observation.
      const fresh = decisions.find((d) => d.workflowKey === story.focusWorkflow)!;
      const counted = options.plant !== "no-restore-observation" && spec.holder === dropHolder && fresh.outcome === "allow";
      if (remediation === null) {
        trustDrop.restore.push({
          stepId: spec.id,
          observationCounted: false,
          state: "unobserved",
          restrictionHolds: true,
          note: "no remediation was requested for the drop, so nothing can be shown to have landed; the restriction holds",
        });
        continue;
      }
      const reads: EvidenceRead[] = counted ? [{ targetRef: remediation.targetRef, reasonCodes: fresh.reasonCodes, observedAt: spec.at }] : [];
      const verdict = verifyRemediation(remediation, reads, spec.at, priorMisses);
      priorMisses = verdict.state === "unobserved" ? verdict.misses : 0;
      trustDrop.restore.push({
        stepId: spec.id,
        observationCounted: counted,
        state: verdict.state,
        restrictionHolds: restrictionHolds(verdict),
        note: verdict.note,
      });
    }
  }
  return { variant, notice: story.notice, steps, trustDrop };
}

export function narrate(run: BadgeTapRun): string[] {
  const lines = [`Badge-tap story (${run.variant}). ${run.notice}`];
  for (const step of run.steps) {
    lines.push(`[${step.at}] ${step.label} (badge read: ${step.badge})`);
    for (const d of step.decisions) {
      lines.push(`  ${d.workflowKey} (${d.riskTier}): ${d.outcome} [${d.reasonCodes.join(", ")}] evidence ${d.evidenceSnapshotId}`);
    }
  }
  const t = run.trustDrop;
  if (t !== null) {
    lines.push(`Trust drop (badge ${t.drop}): decision ${t.decisionId} on ${t.workflowKey}; no workflow is allow at that step.`);
    lines.push(`  resolution plan: ${t.plan.steps} step(s), ${t.plan.unresolvedCodes.length} unresolved code(s)`);
    lines.push(`  incident ${t.incident.priority} OPEN, correlation ${t.incident.correlationId}`);
    lines.push(`  ticket request: ${t.ticket.opened ? "opened" : "NOT opened (no ticket exists)"} - ${t.ticket.reason}`);
    for (const n of t.notices) {
      lines.push(`  notice to ${n.principalRef} (${n.role}, ${n.channel}, ${n.reason}${n.backstop ? ", owner backstop" : ""}): ${n.delivery}`);
    }
    lines.push(`  remediation: ${t.remediation ? `${t.remediation.reasonCode} ${t.remediation.status}` : "none requested"}`);
    for (const r of t.restore) {
      lines.push(`Restore check after ${r.stepId}: ${r.state}, restriction ${r.restrictionHolds ? "HOLDS" : "lifted"} - ${r.note}`);
    }
  }
  return lines;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = await runBadgeTapStory();
  for (const line of narrate(run)) console.log(line);
}
