import { fingerprint, maxJqlLength } from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { check } from "../../../packages/engine";
import { openPolicy, projectSession, requireInput } from "./policy";
import { reviewCandidate } from "./regressions";

type Input = Record<string, unknown>;
type Invocation = { principal?: { accountId?: string }; accountId?: string };

async function savedPolicy(input: Input, context: Invocation, candidate: boolean) {
  const allowed = ["policyId", "context", "contextToken", "orgId"];
  if (candidate) allowed.push("queueId", "jql", "expectedRevision", "policyFingerprint");
  requireInput(input && typeof input === "object" && !Array.isArray(input)
    && Object.keys(input).every(key => allowed.includes(key)), "Unexpected QueueLab input.");
  const ids = typeof input.policyId === "string" && /^([1-9]\d{0,18}):([1-9]\d{0,18})$/.exec(input.policyId);
  requireInput(ids, "Use the policy ID shown in Check evidence & scope.");
  const user = projectSession(context?.principal?.accountId ?? context?.accountId, ids[1]);
  const access = await openPolicy(user, ids[2]);
  const { policy } = access.current;
  requireInput(policy.revision > 0 && policy.id === input.policyId, "Save a QueueLab policy for this issue type first.");
  return { access, policy, version: { policyId: policy.id, revision: policy.revision, engineVersion,
    policyFingerprint: fingerprint(policy), sourceFingerprint: policy.sourceFingerprint } };
}

export async function getPolicy(input: Input, context: Invocation) {
  const { access, policy, version } = await savedPolicy(input, context, false);
  const { name, scope, queues, coverage, requireFallback, exclusive, targets } = policy;
  const { model } = check(policy);
  await access.fresh();
  return { ...version, name, scope, queues: queues.map(q => ({ ...q, fingerprint: fingerprint(q) })),
    coverage, requireFallback, exclusive, targets, modelComplete: model.complete,
    unsupported: model.unsupported, notices: access.current.notices };
}

async function candidate(input: Input, context: Invocation, differences: boolean) {
  const { queueId, jql, expectedRevision, policyFingerprint } = input ?? {};
  requireInput(typeof queueId === "string" && queueId.length > 0 && queueId.length <= 86
    && typeof jql === "string" && jql.trim() && jql.length <= maxJqlLength
    && Number.isSafeInteger(expectedRevision) && typeof policyFingerprint === "string"
    && /^[a-f0-9]{64}$/.test(policyFingerprint), "Provide a queue, a complete JQL and the current revision and fingerprint.");
  const { access, policy, version } = await savedPolicy(input, context, true);
  if (expectedRevision !== version.revision || policyFingerprint !== version.policyFingerprint) {
    return { ...version, validity: "STALE", safe: false };
  }
  const result = await reviewCandidate(access, policy, queueId, jql);
  const { after, before, safe, resultFingerprint, jiraStatus, observedIssueCount,
    parseErrors, diagnostics, expectationFailures } = result;
  const verdict = {
    ...version, queueId, resultFingerprint, validity: "CURRENT", safe, jiraStatus, observedIssueCount,
    parseErrors, diagnostics, expectationFailures, domainFingerprint: after.domainFingerprint,
    model: after.model, failingCases: after.witnesses.length,
    examples: after.witnesses.slice(0, 3).map(({ fields, violations }) => ({ fields, violations })),
  };
  if (!differences) return verdict;
  return { ...verdict, changes: {
    previousModel: before.model.status, previousFailures: before.witnesses.length,
    resolved: result.resolved.length, newFailures: result.newFailures.length,
    added: result.added.length, removed: result.removed.length, outsideScope: result.outsideScopeCount ?? result.outsideScope.length,
    addedIssueIds: result.addedIssueIds, removedIssueIds: result.removedIssueIds,
  } };
}

export const checkCandidate = (input: Input, context: Invocation) => candidate(input, context, false);
export const compareCandidate = (input: Input, context: Invocation) => candidate(input, context, true);
