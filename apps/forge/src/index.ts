import { makeResolver, type Request } from "@forge/resolver";
import { fingerprint, type Policy } from "../../../packages/contracts";
import type { Methods } from "../../../packages/contracts/api";
import { report } from "../../../packages/contracts/run";
import { check, compare } from "../../../packages/engine";
import { JiraClient, JiraError } from "../../../packages/jira";
import { casesFor, runOracle, sameCase } from "./oracle";
import { readContext, regressionIds, requireInput, validatePolicy } from "./policy";
import { observe } from "./regressions";
import { Storage } from "./storage";

function session(context: Request["context"]) {
  const actor = context.accountId;
  const projectId = context.extension?.project?.id;
  requireInput(typeof actor === "string" && actor && typeof projectId === "string"
    && /^[1-9]\d*$/.test(projectId), "Open QueueLab from an authenticated JSM project.");
  return { actor, projectId, jira: new JiraClient(), store: new Storage(projectId, actor) };
}

async function authorized(context: Request["context"], policy: Policy) {
  const user = session(context);
  const { jira, store, projectId } = user;
  const current = await readContext(jira, store, projectId, policy.domain.issueType.id);
  validatePolicy(policy, current.policy, current.project.queues);
  const fresh = async (saving = false) => {
    const latest = await readContext(jira, store, projectId, policy.domain.issueType.id);
    requireInput(latest.policy.sourceFingerprint === policy.sourceFingerprint
      && latest.policy.revision === policy.revision && fingerprint(latest.policy.domain) === fingerprint(policy.domain),
      "Source, domain or policy changed during this check. Reload before comparing.");
    requireInput(!saving || latest.project.permissions.admin, "Project administration permission changed. Reload before saving.");
  };
  return { ...user, current, fresh };
}

function bounded<T>(result: T) {
  requireInput(Buffer.byteLength(JSON.stringify(result)) < 4_800_000,
    "The result is too large to return. Narrow the policy scope and run again.");
  return result;
}

export const handler = makeResolver<Methods>({
  async load({ context, payload }) {
    const { jira, projectId, store } = session(context);
    const { policy, project, issueTypes, notices, canCreate } = await readContext(jira, store, projectId, payload.issueTypeId);
    if (policy.regressions.length) {
      try {
        await jira.issues(projectId, regressionIds(policy));
      } catch (error) {
        if (!(error instanceof JiraError)) throw error;
        policy.regressions = policy.regressions.map(r => ({ ...r, issueId: "" }));
        notices.push("Regression issues could not all be verified. IDs are hidden. Restore access and reload, or explicitly replace or remove the expectations.");
      }
    }
    return { mode: "jira", policy, nativeQueues: project.queues, issueTypes, notices, canCreate,
      canEdit: project.permissions.admin, fixtures: await store.fixtures() };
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
    const { actor, jira, fresh } = await authorized(context, policy);
    const analysis = check(policy);
    const { history, diagnostics, jiraStatus } = await observe(jira, policy);
    const queries = [policy.scope, ...policy.queues.map(q => q.jql), ...policy.targets.map(t => t.when)];
    const errors = (await jira.parse(queries)).flatMap((messages, i) => messages.map(m => `${queries[i]} · ${m}`));
    if (errors.length) {
      analysis.model.status = "UNKNOWN";
      analysis.model.complete = false;
      analysis.model.unsupported.push(...errors);
    }
    await fresh();
    return bounded(report(policy, analysis, actor, start, history, diagnostics, jiraStatus));
  },

  async compare({ context, payload: { policy, queueId, jql } }) {
    const { jira, fresh } = await authorized(context, policy);
    requireInput(typeof jql === "string" && jql.trim() && jql.length <= 4096, "Enter a candidate up to 4096 characters.");
    requireInput(policy.queues.some(q => q.id === queueId), "Choose a queue in this policy.");
    const result = compare(policy, queueId, jql);
    const parseErrors = (await jira.parse([jql, policy.scope, ...policy.queues.map(q => q.jql),
      ...policy.targets.map(t => t.when)])).flat();
    const { history, ...observation } = await observe(jira, policy, { queueId, jql });
    await fresh();
    const safe = result.safe && !parseErrors.length && !history.expectationFailures.length
      && history.status === "COMPLETE_FOR_SCOPE" && observation.jiraStatus === "JIRA_CONFIRMED";
    return bounded({ ...result, ...observation, safe, parseErrors, expectationFailures: history.expectationFailures });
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
    const project = await jira.importProject(projectId);
    requireInput(confirmedProjectKey === project.projectKey && plan.projectKey === project.projectKey &&
      Number.isSafeInteger(index) && index >= 0 && index < plan.cases.length, "Confirm the previewed test project and case.");
    await store.verify(plan);
    const input = { ...plan.cases[index], projectId, issueTypeId: plan.issueTypeId, runId: plan.runId, index };
    const record = await jira.createFixture(input, actor, store);
    requireInput(record.issueId, "Missing ID. Check the fixture ledger.");
    const issue = await jira.issue(projectId, record.issueId);
    requireInput(issue.fields.issueTypeId === plan.issueTypeId && sameCase(input, issue.fields),
      `Issue ${record.issueId} was created but its fields changed. Reload the ledger before continuing.`);
    return record;
  },

  async cleanupFixture({ context, payload: { runId, index } }) {
    const { actor, projectId, jira, store } = session(context);
    await jira.importProject(projectId);
    return jira.cleanupFixture(projectId, runId, index, actor, store);
  },

  async recoverFixture({ context, payload: { runId, index, issueId } }) {
    const { actor, projectId, jira, store } = session(context);
    await jira.importProject(projectId);
    return jira.recoverFixture(projectId, runId, index, issueId, actor, store);
  },
});
