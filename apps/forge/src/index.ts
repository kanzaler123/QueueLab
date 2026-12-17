import { gzipSync } from "node:zlib";
import { NeedsAuthenticationError } from "@forge/api";
import { makeResolver, type Request } from "@forge/resolver";
import { fingerprint, type Issue, type MigrationInputs, type Policy, type Workspace } from "../../../packages/contracts";
import type { Methods } from "../../../packages/contracts/api";
import { report } from "../../../packages/contracts/run";
import { check, referencedLabels, referencedSelects, representsCase } from "../../../packages/engine";
import { JiraError } from "../../../packages/jira";
import { mapConcurrent } from "../../../packages/jira/http";
import { lookup, reviewScan, scan } from "./impact";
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

async function scanAccess(context: Request["context"], policy: Policy) {
  const user = session(context);
  const current = await readContext(user.jira, user.store, user.projectId, policy.domain.issueType.id);
  return bindPolicy(user, current, policy, Math.max(50, current.project.queues.length));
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

async function runCheck({ actor, jira, fresh }: ReturnType<typeof bindPolicy>, policy: Policy, start: string, issues?: Issue[]) {
  const queries = [policy.scope, ...policy.queues.map(q => q.jql), ...policy.targets.map(t => t.when)];
  const model = Promise.resolve().then(() => check(policy));
  const hasIssues = policy.regressions.length > 0;
  const [parsed, analysis] = await Promise.all([jira.parse(queries), model, !hasIssues && model.then(() => fresh())]);
  const errors = parsed.flatMap((messages, i) => messages.map(m => `${queries[i]} · ${m}`));
  if (errors.length) {
    analysis.model.status = "UNKNOWN";
    analysis.model.complete = false;
    analysis.model.unsupported.push(...errors);
    if (hasIssues) await fresh();
    return report(policy, analysis, actor, start,
      { status: "PARTIAL", observedIssueCount: 0, expectationFailures: [] },
      ["Skipped Jira membership observation because JQL parsing failed."], "NOT_CHECKED");
  }
  const { history, diagnostics, jiraStatus } = await observe(jira, policy, undefined, issues);
  if (hasIssues) await fresh();
  return report(policy, analysis, actor, start, history, diagnostics, jiraStatus);
}

export const handler = makeResolver<Methods>({
  async load({ context, payload }) {
    const start = new Date().toISOString();
    const user = session(context);
    const { jira, projectId, store } = user;
    const [current, fixtures] = await Promise.all([
      readContext(jira, store, projectId, payload.issueTypeId, undefined, payload.defaultPolicyId),
      store.fixtures(new Set(payload.fixtureRuns)),
    ]);
    const { policy, project, issueTypes, notices, canCreate } = current;
    let issues: Issue[] | undefined;
    if (policy.regressions.length) {
      try {
        issues = await jira.issues(projectId, regressionIds(policy), payload.checkSaved ? referencedSelects(policy) : []);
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
    const workspace: Workspace = { mode: "jira", draftScope: fingerprint([context.cloudId, user.actor, projectId]),
      policy, nativeQueues: project.queues, issueTypes, notices, canCreate,
      canEdit: project.permissions.admin, fixtures };
    if (!payload.checkSaved || !policy.revision || (policy.regressions.length && !issues)) return workspace;
    try {
      const initialRun = await runCheck(bindPolicy(user, current), policy, start, issues);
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

  async scan({ context, payload: { policy, queueId, jql, createdWithinDays, extra, options } }) {
    return bounded(await scan(await scanAccess(context, policy), policy, queueId, jql, createdWithinDays, extra, options));
  },

  async reviewScan({ context, payload }) {
    return bounded(await reviewScan(session(context), payload.policy, payload.scan));
  },

  async lookup({ context, payload: { key, flow, selectIds } }) {
    return bounded(await lookup(session(context), key, flow, selectIds));
  },

  async resolveIssueKeys({ context, payload: { keys, issueTypeId } }) {
    const { jira, projectId } = session(context);
    requireInput(typeof issueTypeId === "string" && /^[1-9]\d*$/.test(issueTypeId) &&
      Array.isArray(keys) && keys.length > 0 && keys.length <= 100 &&
      keys.every(key => typeof key === "string" && /^[A-Z][A-Z0-9_]*-[1-9]\d*$/.test(key)), "Enter valid Jira issue keys.");
    const issues = await jira.issues(projectId, keys);
    requireInput(issues.every(issue => issue.fields.issueTypeId === issueTypeId),
      "Choose issues of the selected work type or change the work type in Policy.");
    return issues.map(issue => issue.id);
  },

  async migrationInputs({ context, payload: { policy, key, requestTypes, windowDays } }) {
    const { jira, projectId, fresh } = await scanAccess(context, policy);
    const { serviceDeskId, domain, queues } = policy;
    const types = requestTypes ? await jira.requestTypes(serviceDeskId) : [];
    const batch = windowDays !== undefined;
    requireInput(key === undefined || (!batch && typeof key === "string" && key.trim()), "Enter a Jira issue key or select a window.");
    if (key && requestTypes) requireInput(types.some(t => t.issueTypeId === domain.issueType.id),
      `No request types are visible for ${domain.issueType.name}. Try Field options for this issue or select a different work type in Policy.`);
    const read = async () => batch ? jira.search(projectId, domain.issueType.id, windowDays || undefined, domain.selects)
      : key ? [await jira.issue(projectId, key.trim().toUpperCase(), domain.selects)] : [];
    const issues = await read();
    const diagnostics: string[] = [];
    const samples: NonNullable<MigrationInputs["samples"]> = [];
    if (issues.length) {
      requireInput(issues.every(i => i.fields.issueTypeId === domain.issueType.id), "Select the issue's work type in Policy first.");
      const queries = queues.map(q => q.jql);
      const baseline = queries.length ? await Promise.all([jira.parse(queries),
        jira.stableMatch(projectId, issues.map(i => i.id), queries)]) : undefined;
      const matches = baseline?.[1].matches.map((row, i) => {
        const errors = [...baseline[0][i], ...row.errors];
        if (baseline[1].status !== "STABLE") errors.push("Jira indexing is pending.");
        return { id: queues[i].id, members: new Set(row.matchedIssues), errors };
      }) ?? [];
      const linked = await mapConcurrent(issues, 4, async issue => {
        if (!requestTypes) return;
        try {
          const id = await jira.requestTypeId(serviceDeskId, issue.id);
          if (types.some(t => t.id === id && t.issueTypeId === domain.issueType.id)) return id;
        } catch (error) {
          if (!batch && error instanceof JiraError && error.code === "DENIED") {
            throw new Error(`No accessible request type for ${issue.key}. Try a customer request, or clear the issue key to preview with examples.`);
          }
          if (!batch || !(error instanceof JiraError) || error.code === "RATE_LIMITED") throw error;
        }
        requireInput(batch, "This request type is unavailable in the selected context.");
        diagnostics.push(issue.key + " · Request type unavailable");
      });
      const latest = await read();
      requireInput(fingerprint(issues) === fingerprint(latest)
        && (!key || !requestTypes || linked[0] === await jira.requestTypeId(serviceDeskId, issues[0].id)),
        "The request set changed during the check. Load it again.");
      issues.forEach((issue, i) => {
        if (!requestTypes || linked[i]) samples.push({ issue, requestTypeId: linked[i],
          queues: matches.map(m => ({ id: m.id, errors: m.errors, match: m.errors.length ? "unknown" : m.members.has(issue.id) })) });
      });
    }
    if (requestTypes) requireInput(fingerprint(types) === fingerprint(await jira.requestTypes(serviceDeskId)),
      "Request types changed during the check. Load them again.");
    await fresh();
    return bounded({ requestTypes: types, sample: key ? samples[0] : undefined, samples: batch ? samples : undefined,
      total: batch ? issues.length : undefined, diagnostics, observedAt: new Date().toISOString() });
  },

  async findCaseIssues({ context, payload: { policy, fields } }) {
    const { jira, projectId, fresh } = await authorized(context, policy);
    const key = fingerprint(fields);
    const selected = check(policy).states.find(item => fingerprint(item.fields) === key);
    requireInput(selected, "Run the check again and select a current case.");
    const issues = await jira.search(projectId, policy.domain.issueType.id, undefined, referencedSelects(policy), 100);
    const labels = referencedLabels(policy);
    const matches = issues.filter(issue => representsCase(selected.fields, issue.fields, labels));
    await fresh();
    return { checked: issues.length, keys: matches.map(issue => issue.key) };
  },

  async oracle({ context, payload: { policy, issueIds } }) {
    const { jira, fresh, store } = await authorized(context, policy);
    requireInput(Array.isArray(issueIds) && issueIds.length <= 50 && issueIds.every(id =>
      typeof id === "string" && /^[1-9]\d*$/.test(id)), "Choose up to 50 Jira issue IDs.");
    const result = await runOracle(jira, policy, issueIds, await store.expected(issueIds));
    await fresh();
    return bounded(result);
  },

  async previewFixtures({ context, payload: { policy, fields, swap } }) {
    const { projectId, current, store, jira } = await authorized(context, policy);
    requireInput(current.canCreate, "Create and cleanup permissions and compatible fields are required.");
    const cases = swap ? [["billing"], ["billing", "urgent"], ["payments"], ["payments", "urgent"], []]
      .map(labels => ({ labels, priorityId: policy.domain.priorities.at(-1)!.id })) : casesFor(policy, fields);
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
