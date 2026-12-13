import * as engine from "../engine";
import { fingerprint, type CandidateResult, type EngineOptions, type Fields, type Policy, type Workspace } from "../contracts";
import { template } from "../contracts/template";
import { report } from "../contracts/run";

const issueType = { id: "101", name: "Support request" };
const key = "queuelab:synthetic:1";
const samples: Record<string, Fields> = {
  "9001": { projectId: "100", issueTypeId: issueType.id, priorityId: "1", labels: ["VIP"] },
  "9002": { projectId: "100", issueTypeId: issueType.id, priorityId: "2", labels: [] },
};

function history(policy: Policy) {
  const failures: string[] = [];
  const observed = new Set<string>();
  let partial = false;
  const compiled = new Map<string, engine.CompiledQuery>();
  for (const test of policy.regressions) {
    const queue = policy.queues.find(q => q.id === test.queueId);
    const fields = samples[test.issueId];
    if (!queue || !fields) {
      partial = true;
      continue;
    }
    observed.add(test.issueId);
    let query = compiled.get(queue.id);
    if (!query) {
      query = engine.compile(queue.jql, policy.domain);
      compiled.set(queue.id, query);
    }
    const { match } = query.test(fields);
    if (match === "unknown") partial = true;
    else if (match !== test.expected) failures.push(`Sample ${test.issueId} · ${queue.name}`);
  }
  return { status: partial ? "PARTIAL" as const : "COMPLETE_FOR_SCOPE" as const,
    observedIssueCount: observed.size, expectationFailures: failures };
}

export function load(): Workspace {
  const stored = sessionStorage.getItem(key);
  const policy: Policy = stored ? JSON.parse(stored) : template({
    id: "synthetic", name: "", serviceDeskId: "demo", revision: 0,
    domain: {
      project: { id: "100", name: "Service desk", key: "DEMO" }, issueType,
      priorities: [{ id: "1", name: "High" }, { id: "2", name: "Normal" }],
      includeEmptyPriority: false, complete: true,
      assumptions: ["Synthetic project with two non-empty priorities.", "Labels compare case-insensitively. Jira verification pending."],
    },
    sourceFingerprint: fingerprint([]), scope: "", queues: [], targets: [], exclusive: [],
    coverage: true, requireFallback: true, regressions: [],
  });
  if (!stored) policy.regressions = [
    { issueId: "9001", queueId: "draft-priority", expected: true },
    { issueId: "9002", queueId: "draft-general", expected: true },
  ];
  return { mode: "synthetic", policy, nativeQueues: [], issueTypes: [issueType],
    canEdit: true, canCreate: false, notices: [], fixtures: [] };
}

export function save(policy: Policy): Policy {
  if (policy.revision !== load().policy.revision) throw new Error("Revision changed. Reload this tab.");
  const updated = { ...policy, revision: policy.revision + 1, modifiedBy: "preview", createdBy: "preview" };
  sessionStorage.setItem(key, JSON.stringify(updated));
  return updated;
}

export async function check(policy: Policy, options?: EngineOptions) {
  const start = new Date().toISOString();
  const analysis = await engine.checkAsync(policy, options);
  return report(policy, analysis, "preview", start, history(policy),
    ["Synthetic samples only. No Jira issues were read."]);
}

export async function compare(policy: Policy, queueId: string, jql: string, options?: EngineOptions): Promise<CandidateResult> {
  const diff = await engine.compareAsync(policy, queueId, jql, options);
  const updated = { ...policy, queues: policy.queues.map(q => q.id === queueId ? { ...q, jql } : q) };
  const result = history(updated);
  const addedIssueIds: string[] = [], removedIssueIds: string[] = [];
  const original = policy.queues.find(q => q.id === queueId)!;
  const compiledOriginal = engine.compile(original.jql, policy.domain);
  const compiledCandidate = engine.compile(jql, policy.domain);
  for (const id of new Set(policy.regressions.map(r => r.issueId))) {
    if (!samples[id]) continue;
    const a = compiledOriginal.test(samples[id]).match;
    const b = compiledCandidate.test(samples[id]).match;
    if (a === false && b === true) addedIssueIds.push(id);
    if (a === true && b === false) removedIssueIds.push(id);
  }
  const safe = diff.safe && result.status === "COMPLETE_FOR_SCOPE" && !result.expectationFailures.length;
  return { ...diff, safe, parseErrors: [], jiraStatus: "NOT_CHECKED", addedIssueIds, removedIssueIds,
    expectationFailures: result.expectationFailures, diagnostics: ["Synthetic comparison. Jira parsing and membership have not been checked."] };
}
