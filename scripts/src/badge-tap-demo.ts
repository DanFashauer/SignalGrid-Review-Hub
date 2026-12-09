// Badge-tap story (#249, parent #244): one badge tap on a shared device, then a decision
// per action. FIXTURES ONLY: no live badge system, dock, tenant or network is touched.
//
// "Per action" = the same identity and device evaluated across several workflow keys.
// The story is data (fixtures/badge-tap-demo/story.json); every step carries an explicit
// ISO time and the core runs on a clock this file steps by hand, so two runs print
// identical output. Nothing here reads wall time or a random source.
//
// Run: pnpm --filter @workspace/scripts run demo:badge-tap
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  SignalGridCore,
  type BadgeBindingState,
  type Clock,
  type DecisionOutcome,
  type DockCustodyRecord,
  type EstateSpec,
  type EstateSubject,
  type RiskTier,
} from "@workspace/signalgrid-core";

/** tap: the story as written. stale/expired: the badge read is old (6-24h / over 24h).
 *  unreadable: the reader emitted a read nothing could parse. None of them may allow. */
export type BadgeTapVariant = "tap" | "stale" | "expired" | "unreadable";

interface Story {
  schema: string;
  notice: string;
  tenant: EstateSpec["tenant"];
  principals: EstateSpec["principals"];
  workflows: Array<{ key: string; name: string; riskTier: RiskTier }>;
  holder: EstateSubject["identity"];
  device: EstateSubject["device"];
  posture: EstateSubject["posture"];
  dock: Omit<DockCustodyRecord, "deviceRef" | "badgeBinding" | "observedAt">;
  steps: Array<{ id: string; label: string; at: string; badge: BadgeBindingState }>;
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
  decisions: StoryDecision[];
}

export interface BadgeTapRun {
  variant: BadgeTapVariant;
  notice: string;
  steps: StoryStep[];
}

const HOUR_MS = 3_600_000;
// A variant moves only the age or readability of the badge read, never the story's own time.
const VARIANT_AGE_HOURS: Record<BadgeTapVariant, number> = { tap: 0, stale: 8, expired: 30, unreadable: 0 };

function loadStory(): Story {
  return JSON.parse(readFileSync(new URL("../fixtures/badge-tap-demo/story.json", import.meta.url), "utf8")) as Story;
}

export function runBadgeTapStory(variant: BadgeTapVariant = "tap"): BadgeTapRun {
  const story = loadStory();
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
    subjects: [{ identity: story.holder, device: story.device, posture: story.posture }],
  });

  const steps: StoryStep[] = [];
  for (const step of story.steps) {
    nowMs = Date.parse(step.at);
    const badge: BadgeBindingState = variant === "unreadable" ? "unreadable" : step.badge;
    const observedAt = new Date(nowMs - VARIANT_AGE_HOURS[variant] * HOUR_MS).toISOString();
    core.refreshEstateCustody([{ ...story.dock, deviceRef: story.device.externalRef, badgeBinding: badge, observedAt }]);
    const decisions = story.workflows.map((w): StoryDecision => {
      const r = core.evaluate(operator, {
        identityRef: story.holder.externalRef,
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
    steps.push({ id: step.id, label: step.label, at: step.at, badge, decisions });
  }
  return { variant, notice: story.notice, steps };
}

export function narrate(run: BadgeTapRun): string[] {
  const lines = [`Badge-tap story (${run.variant}). ${run.notice}`];
  for (const step of run.steps) {
    lines.push(`[${step.at}] ${step.label} (badge read: ${step.badge})`);
    for (const d of step.decisions) {
      lines.push(`  ${d.workflowKey} (${d.riskTier}): ${d.outcome} [${d.reasonCodes.join(", ")}] evidence ${d.evidenceSnapshotId}`);
    }
  }
  return lines;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const line of narrate(runBadgeTapStory())) console.log(line);
}
