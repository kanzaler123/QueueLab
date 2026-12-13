import { gzipSync } from "node:zlib";
import { NeedsAuthenticationError } from "@forge/api";
import { makeResolver, type Request } from "@forge/resolver";
import type { Policy, Workspace } from "../../../packages/contracts";
import type { Methods } from "../../../packages/contracts/api";
import { report } from "../../../packages/contracts/run";
import { check } from "../../../packages/engine";
import { JiraError } from "../../../packages/jira";
import { casesFor, runOracle, sameCase } from "./oracle";
import { bindPolicy, openPolicy, projectSession, readContext, regressionIds, requireInput } from "./policy";
import { observe, reviewCandidate } from "./regressions";
export { getPolicy, checkCandidate, compareCandidate } from "./actions";

function session(context: Request["context"]) {
  return projectSession(context.accountId, context.extension?.project?.id);
}

function authorized(context: Request["context"], policy: Policy) {
  return openPolicy(session(context), policy.domain.issueType.id, policy);
}

function bounded<T>(result: T) {
  const limit = 4_800_000;
  const json = JSON.stringify(result);
  if (Buffer.byteLength(json) < limit) return result;
  const compressed = { gzip: gzipSync(json).toString("base64") };
  requireInput(Buffer.byteLength(JSON.stringify(compressed)) < limit,
    "The result is too large to return. Narrow the policy scope and run again.");
  return compressed;
}

async function runCheck({ actor, jira, fresh }: ReturnType<typeof bindPolicy>, policy: Policy, start: string) {
  const queries = [policy.scope, ...policy.queues.map(q => q.jql), ...policy.targets.map(t => t.when)];
  const [parsed, analysis] = await Promise.all([jira.parse(queries), Promise.resolve().then(() => check(policy))]);
  const errors = parsed.flatMap((messages, i) => messages.map(m => `${queries[i]} · ${m}`));
  if (errors.length) {
    analysis.model.status = "UNKNOWN";
    analysis.model.complete = false;
    analysis.model.unsupported.push(...errors);
    await fresh();
    return report(policy, analysis, actor, start,
      { status: "PARTIAL", observedIssueCount: 0, expectationFailures: [] },
      ["Skipped Jira membership observation because JQL parsing failed."], "NOT_CHECKED");
  }
  const { history, diagnostics, jiraStatus } = await observe(jira, policy);
  await fresh();
  return report(policy, analysis, actor, start, history, diagnostics, jiraStatus);
}

export const handler = makeResolver<Methods>({
  async load({ context, payload }) {
    const start = new Date().toISOString();
    const user = session(context);
    const { jira, projectId, store } = user;
    const [current, fixtures] = await Promise.all([
      readContext(jira, store, projectId, payload.issueTypeId),
      store.fixtures(new Set(payload.fixtureRuns)),
    ]);
    const { policy, project, issueTypes, notices, canCreate } = current;
    if (policy.regressions.length) {
      try {
        await jira.issues(projectId, regressionIds(policy));
      } catch (error) {
        if (!(error instanceof JiraError)) throw error;
        if (error.code === "DENIED") {
          policy.regressions = policy.regressions.map(r => ({ ...r, issueId: "" }));
          notices.push("Regression issues could not all be verified. IDs are hidden. Restore access and reload, or explicitly replace or remove the expectations.");
        } else {
          notices.push(`Regression issues could not be verified right now (${error.message}). Reload and retry before comparing.`);
        }
      }
    }
    const workspace: Workspace = { mode: "jira", policy, nativeQueues: project.queues, issueTypes, notices, canCreate,
      canEdit: project.permissions.admin, fixtures };
    if (!payload.checkSaved || !policy.revision || policy.regressions.length) return workspace;
    try {
      const initialRun = await runCheck(bindPolicy(user, current), policy, start);
      return bounded({ ...workspace, initialRun });
    } catch (error) {
      if (error instanceof NeedsAuthenticationError || (error instanceof JiraError && error.code === "DENIED")) throw error;
      return { ...workspace, checkError: error instanceof Error ? error.message : "The saved policy could not be checked." };
    }
  },

  async save({ context, payload: { policy } }) {
    const { actor, projectId, current, store, jira, fresh } = await authorized(context, policy);
    requireInput(current.project.permissions.admin, "Administer Projects is required to save a shared policy.");
    if (policy.regressions.length) {
      const issues = await jira.issues(projectId, regressionIds(policy));
      requireInput(issues.every(i => i.fields.issueTypeId === policy.domain.issueType.id),
        "Choose regression issues of the selected issue type.");
    }
    const saved: Policy = { ...current.policy, name: policy.name, scope: policy.scope,
      coverage: policy.coverage, requireFallback: policy.requireFallback, exclusive: policy.exclusive,
      queues: policy.queues.map(({ id, kind, name, role, jql }) => ({ id, kind, name, role, jql })),
      targets: policy.targets.map(({ queueId, expected, when }) => ({ queueId, expected, when })),
      regressions: policy.regressions.map(({ queueId, expected, issueId }) => ({ queueId, expected, issueId })),
      revision: policy.revision + 1,
      createdBy: current.policy.createdBy ?? actor, modifiedBy: actor };
    await fresh(true);
    await store.save(saved);
    return saved;
  },

  async check({ context, payload: { policy } }) {
    const start = new Date().toISOString();
    return bounded(await runCheck(await authorized(context, policy), policy, start));
  },

  async compare({ context, payload: { policy, queueId, jql } }) {
    return bounded(await reviewCandidate(await authorized(context, policy), policy, queueId, jql));
  },

  async oracle({ context, payload: { policy, issueIds } }) {
    const { jira, fresh, store } = await authorized(context, policy);
    requireInput(Array.isArray(issueIds) && issueIds.length <= 50 && issueIds.every(id =>
      typeof id === "string" && /^[1-9]\d*$/.test(id)), "Choose up to 50 Jira issue IDs.");
    const result = await runOracle(jira, policy, issueIds, await store.expected(issueIds));
    await fresh();
    return bounded(result);
  },

  async previewFixtures({ context, payload: { policy, fields } }) {
    const { projectId, current, store, jira } = await authorized(context, policy);
    requireInput(current.canCreate, "Create and cleanup permissions and compatible fields are required.");
    const cases = casesFor(policy, fields);
    const issueTypeId = policy.domain.issueType.id;
    const meta = await jira.createMeta(projectId, issueTypeId);
    requireInput(!meta.labelsRequired || cases.every(c => c.labels.length > 0),
      "Labels are required here. An empty-label case cannot be created.");
    requireInput(cases.every(c => c.labels.every(label => !/\s/.test(label))), "Jira labels cannot contain whitespace.");
    const plan = { runId: crypto.randomUUID(), projectKey: current.project.projectKey, issueTypeId, cases };
    await store.preview(plan);
    return plan;
  },

  async createFixture({ context, payload: { plan, index, confirmedProjectKey } }) {
    const { actor, projectId, jira, store } = session(context);
    const project = await jira.importProject(projectId, { includeQueues: false });
    requireInput(confirmedProjectKey === project.projectKey && plan.projectKey === project.projectKey &&
      Number.isSafeInteger(index) && index >= 0 && index < plan.cases.length, "Confirm the previewed test project and case.");
    await store.verify(plan);
    const input = { ...plan.cases[index], projectId, issueTypeId: plan.issueTypeId, runId: plan.runId, index };
    const record = await jira.createFixture(input, actor, store, project.permissions);
    requireInput(record.issueId, "Missing ID. Check the fixture ledger.");
    const issue = await jira.issue(projectId, record.issueId);
    requireInput(issue.fields.issueTypeId === plan.issueTypeId && sameCase(input, issue.fields),
      `Issue ${record.issueId} was created but its fields changed. Reload the ledger before continuing.`);
    return record;
  },

  async cleanupFixture({ context, payload: { runId, index, confirmDeletedKey } }) {
    const { actor, projectId, jira, store } = session(context);
    const project = await jira.importProject(projectId, { includeQueues: false });
    return jira.cleanupFixture(projectId, runId, index, actor, store, project.permissions, confirmDeletedKey);
  },

  async recoverFixture({ context, payload: { runId, index, issueId } }) {
    const { actor, projectId, jira, store } = session(context);
    await jira.importProject(projectId, { includeQueues: false });
    return jira.recoverFixture(projectId, runId, index, issueId, actor, store);
  },
});
