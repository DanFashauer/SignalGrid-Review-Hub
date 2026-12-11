import { createHash } from 'node:crypto';
import { createBeforeUnit } from '../../../lib/usage-availability.mjs';
import { refName } from '../../../work-queue.mjs';
import { resolveRoute } from '../../../lib/task-route.mjs';
import { runNext } from '../route-runner.mjs';

const toDigest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const NOW = 1_790_000_000_000;
const POLICY = { policySha256: '1'.repeat(64), maxAgeMs: 100, rateLimitReachedTypes: ['usage_limit'] };
const PRODUCER = { id: 'fixture-reader', version: '1', sourceSha256: '2'.repeat(64) };

export function fixtureForge() {
  const commits = new Map();
  const refs = new Map();
  let serial = 0;
  const forge = {
    refs, commits,
    mainline: () => ({ sha: 'a'.repeat(40), tree: 'b'.repeat(40) }),
    read(name) {
      const sha = refs.get(name);
      return sha ? { sha, ...commits.get(sha) } : null;
    },
    commit(message, _tree, parent) {
      const sha = (++serial).toString(16).padStart(40, '0');
      commits.set(sha, { message, parent, date: new Date(NOW).toISOString() });
      return sha;
    },
    createRef(name, sha) {
      if (refs.has(name)) throw Object.assign(new Error('fixture create conflict'), { status: 422 });
      refs.set(name, sha);
    },
    fastForward(name, sha) {
      if (commits.get(sha).parent !== refs.get(name)) throw Object.assign(new Error('fixture fast-forward conflict'), { status: 422 });
      refs.set(name, sha);
    },
  };
  return forge;
}

export function controlledRoute(args, {
  forge = fixtureForge(), beforeUnit, observation, terminal, provider = args.fixtureProviders ?? {}, client = {}, model = {},
} = {}) {
  // `prefer` is the runner's failover selection ({ provider }): the host answers for that provider's account.
  const executorRefs = ({ binding, lane, unit }, prefer) => {
    if (lane === 'local-llm') return { issuerKind: 'local-decision', provider: 'bonsai', policySha256: POLICY.policySha256,
      sourceSha256: '3'.repeat(64), model: 'bonsai', requestClass: 'decision-only' };
    const task = args.tasks.find(row => row.id === binding.taskId);
    const route = resolveRoute(args.table, task.kind, { reviewLane: args.reviewLane, unavailableTiers: args.unavailableTiers, cloudBuildAvailable: true });
    const pass = unit === 'decision' ? null : route.passes?.[Number(unit.slice(5)) - 1];
    // Same tier on every lane: a decision fails over at the review tier; a pass keeps its own tier.
    const claudeModel = unit === 'decision' ? route.passes?.[3]?.claudeModel : args.table.tiers?.[pass?.tier]?.model;
    const upstream = prefer?.provider ?? provider[lane] ?? (lane === 'local-codex' ? 'codex' : 'claude');
    const clientId = client[lane] ?? (lane === 'local-codex' ? 'codex-cli' : lane === 'local-claude' ? 'claude-code' : 'cloud-worker');
    const modelId = model[lane] ?? (upstream === 'codex' ? 'codex-own-choice' : claudeModel);
    return { issuerKind: 'subscription', client: clientId, provider: upstream, model: modelId, accountScope: `fixture.${lane}`,
      limitId: `fixture.${lane}.ordinary`, policySha256: POLICY.policySha256 };
  };
  const accountBeforeUnit = createBeforeUnit({
    expectedForUnit: (binding, executorRef) => ({ binding, executorRef, producer: PRODUCER, normalModelSlug: null }),
    readObservation: (binding, expected) => {
      const { executorRef } = expected;
      const full = { producer: { ...PRODUCER, observationSha256: toDigest({ lane: binding.lane, observedAtMs: NOW }) }, accountScope: executorRef.accountScope,
        limitId: executorRef.limitId, normalModelSlug: null, fullReadAtMs: NOW, observedAtMs: NOW, ordinaryUsageAllowed: true,
        spendControlReached: false, rateLimitReachedType: null, primary: null, secondary: null,
        credits: { hasCredits: false, unlimited: false, balance: 0 } };
      return { binding, executorRef, observation: observation ? observation(binding, full, executorRef) : full };
    },
    nowMs: () => NOW,
    policy: POLICY,
  });
  const observed = (binding, executorRef) => binding.unit === 'decision' && binding.lane === 'local-llm'
    ? { state: 'available', reasonCode: 'local_admission_available', observationRef: { sha256: toDigest(binding), producerSha256: '3'.repeat(64) },
      wakeAtMs: null, binding, executorRef }
    : accountBeforeUnit(binding, executorRef);
  const executors = Object.fromEntries(Object.entries(args.executors).map(([lane, run]) => [lane, (request, control) => {
    const unit = request.pass.phase === 'decision' ? 'decision' : `pass:${request.pass.pass}`;
    const { attemptId, claimSha, executorRef, onTerminal } = control ?? {};
    // The old runner ignores the entire coordinator boundary. Still run its actual
    // executor path in causal controls, without manufacturing a parent receipt.
    if (!onTerminal) return run(request);
    const tip = forge.read(refName(request.task.id));
    if (tip?.sha !== claimSha || JSON.parse(tip.message).route.attempt.id !== attemptId) throw new Error('fixture expected a durable intent');
    const parentResult = { attemptId, claimSha, unit, lane, head: request.head, policySha256: executorRef.policySha256, executorRefSha256: toDigest(executorRef),
      submitted: true, resultSha256: null, parentTerminal: { status: 0, signal: null, spawnError: null, ownedChildrenJoined: true, resultRef: toDigest({ attemptId, unit }) } };
    const result = run(request);
    if (result !== undefined) parentResult.resultSha256 = toDigest(result);
    const evidence = terminal ? terminal(parentResult, result) : parentResult;
    if (evidence) onTerminal(evidence);
    return result;
  }]));
  return { ...args, executors,
    beforeUnit: (request, prefer) => {
      const result = observed(request, executorRefs(request, prefer));
      return beforeUnit ? beforeUnit(request, result, prefer) : result;
    },
    continuation: { lane: 'mac-brain', token: 'fixture-holder-token', forge } };
}

export const runFixture = (args) => runNext(controlledRoute(args));
