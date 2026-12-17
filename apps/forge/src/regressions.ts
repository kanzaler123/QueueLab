import { fingerprint, maxJqlLength, type History, type Issue, type JiraStatus, type Policy } from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { compare, compile, referencedSelects } from "../../../packages/engine";
import type { JiraClient } from "../../../packages/jira";
import { mapConcurrent } from "../../../packages/jira/http";
import { type openPolicy, regressionIds, requireInput } from "./policy";

export async function reviewCandidate({ jira, fresh }: Awaited<ReturnType<typeof openPolicy>>,
  policy: Policy, queueId: string, jql: string) {
  requireInput(typeof jql === "string" && jql.trim() && jql.length <= maxJqlLength,
    `Enter a candidate up to ${maxJqlLength} characters.`);
  requireInput(policy.queues.some(q => q.id === queueId), "Choose a queue in this policy.");
  const model = Promise.resolve().then(() => compare(policy, queueId, jql));
  const hasIssues = policy.regressions.length > 0;
  const [parsed, raw] = await Promise.all([
    jira.parse([jql, policy.scope, ...policy.queues.map(q => q.jql), ...policy.targets.map(t => t.when)]),
    model, !hasIssues && model.then(() => fresh()),
  ]);
  // Candidate UI and MCP tools only use witness fields and violations.
  const compactWitness = <T extends { matches: Record<string, unknown> }>(w: T): T => ({ ...w, matches: {} });
  const result = {
    ...raw,
    before: { ...raw.before, states: [], witnesses: raw.before.witnesses.map(compactWitness) },
    after: { ...raw.after, states: [], witnesses: raw.after.witnesses.map(compactWitness) },
    newFailures: raw.newFailures.map(compactWitness),
    resolved: raw.resolved.map(compactWitness),
  };
  const parseErrors = parsed.flat();
  if (parseErrors.length) {
    result.after.model.status = "UNKNOWN";
    result.after.model.complete = false;
    if (parsed.slice(1).some(errors => errors.length)) {
      result.before.model.status = "UNKNOWN";
      result.before.model.complete = false;
    }
    if (hasIssues) await fresh();
    const evidence = {
      ...result,
      safe: false,
      parseErrors,
      jiraStatus: "NOT_CHECKED" as JiraStatus,
      addedIssueIds: [] as string[],
      removedIssueIds: [] as string[],
      expectationFailures: [] as string[],
      diagnostics: ["Skipped Jira membership observation because JQL parsing failed."],
      observedIssueCount: 0,
    };
    return { ...evidence, resultFingerprint: fingerprint({ engineVersion, policy, queueId, jql, evidence }) };
  }
  const expectChange = !result.after.model.complete || result.added.length > 0 || result.removed.length > 0;
  const { history, ...observation } = await observe(jira, policy, { queueId, jql, expectChange });
  if (hasIssues) await fresh();
  const safe = result.safe && !parseErrors.length && !history.expectationFailures.length
    && history.status === "COMPLETE_FOR_SCOPE" && observation.jiraStatus === "JIRA_CONFIRMED";
  const evidence = { ...result, ...observation, safe, parseErrors, expectationFailures: history.expectationFailures,
    observedIssueCount: history.observedIssueCount };
  return { ...evidence, resultFingerprint: fingerprint({ engineVersion, policy, queueId, jql, evidence }) };
}

export async function observe(
  jira: JiraClient,
  policy: Policy,
  candidate?: { queueId: string; jql: string; expectChange?: boolean },
  initialIssues?: Issue[],
) {
  const projectId = policy.domain.project.id;
  const ids = regressionIds(policy);
  const queries = [...policy.queues.map(q => q.jql), policy.scope, ...policy.targets.map(t => t.when)];
  const names = [...policy.queues.map(q => q.name), "the scope", ...policy.targets.map((_, i) => `target ${i + 1}`), "the candidate"];
  if (candidate) queries.push(candidate.jql);
  const history: History = { status: "COMPLETE_FOR_SCOPE", observedIssueCount: 0, expectationFailures: [] };
  const diagnostics: string[] = [];
  const result = {
    history, diagnostics, jiraStatus: "NOT_CHECKED" as JiraStatus,
    addedIssueIds: [] as string[], removedIssueIds: [] as string[],
  };
  if (!ids.length) {
    diagnostics.push("No real regression issues selected. Membership has not been verified.");
    return result;
  }
  const selects = referencedSelects(policy, candidate?.jql);
  const issues = initialIssues ?? await jira.issues(projectId, ids, selects);
  requireInput(issues.every(i => i.fields.issueTypeId === policy.domain.issueType.id),
    "A regression issue is outside the selected issue type.");
  const { matches, status } = await jira.stableMatch(projectId, ids, queries);
  const pending = () => {
    history.status = "PARTIAL";
    diagnostics.push("Issue fields or search results have not settled. Check again.");
    result.jiraStatus = "PENDING_INDEX";
    return result;
  };
  if (status === "PENDING_INDEX") return pending();
  const memberships = await mapConcurrent(policy.queues, 4, async (queue, index) =>
    queue.kind === "native" && !matches[index].errors.length ? jira.queueMembership(policy.serviceDeskId, queue, ids) : undefined);
  let unknown = false, disagree = false;
  for (const [index, row] of matches.entries()) {
    if (row.errors.length) {
      history.status = "PARTIAL";
      diagnostics.push(...row.errors);
      unknown = true;
      continue;
    }
    const actual = memberships[index];
    if (actual && ids.some(id => actual.includes(id) !== row.matchedIssues.includes(id))) {
      disagree = true;
      diagnostics.push(`${policy.queues[index].name}: native queue membership differs from jql/match.`);
    }
    const compiled = compile(queries[index], policy.domain);
    const matched = new Set(row.matchedIssues);
    for (const issue of issues) {
      const local = compiled.test(issue.fields).match;
      if (local === "unknown") unknown = true;
      else if (matched.has(issue.id) !== local) {
        disagree = true;
        diagnostics.push(`${issue.key}: Jira disagrees with ${names[index]}.`);
      }
    }
  }
  if (fingerprint(issues) !== fingerprint(await jira.issues(projectId, ids, selects))) return pending();
  history.observedIssueCount = issues.length;
  for (const test of policy.regressions) {
    const which = policy.queues.findIndex(q => q.id === test.queueId);
    const row = candidate?.queueId === test.queueId ? matches[matches.length - 1] : matches[which];
    if (!row.errors.length && row.matchedIssues.includes(test.issueId) !== test.expected) {
      const issue = issues.find(i => i.id === test.issueId)!;
      history.expectationFailures.push(`${issue.key} (ID ${issue.id}) must ${test.expected ? "enter" : "stay out of"} ${policy.queues[which].name}.`);
    }
  }
  if (candidate) {
    const before = matches[policy.queues.findIndex(q => q.id === candidate.queueId)];
    const after = matches[matches.length - 1];
    if (!before.errors.length && !after.errors.length) {
      result.addedIssueIds = after.matchedIssues.filter(id => !before.matchedIssues.includes(id));
      result.removedIssueIds = before.matchedIssues.filter(id => !after.matchedIssues.includes(id));
    }
    const scope = matches[policy.queues.length].matchedIssues;
    if (candidate.expectChange !== false && ![...result.addedIssueIds, ...result.removedIssueIds].some(id => scope.includes(id))) {
      diagnostics.push("Select a real regression issue affected by this candidate.");
      unknown = true;
    }
    for (const [i, target] of policy.targets.entries()) {
      if (!matches[policy.queues.length + 1 + i].matchedIssues.some(id => scope.includes(id))) {
        unknown = true;
        diagnostics.push(`No selected issue exercises target ${i + 1} (${target.when}).`);
      }
    }
  }
  result.jiraStatus = disagree ? "JIRA_DISAGREES" : unknown ? "NOT_CHECKED" : "JIRA_CONFIRMED";
  return result;
}
