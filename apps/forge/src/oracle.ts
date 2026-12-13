import { fingerprint, type Fields, type FixtureCase, type Issue, type OracleReport, type Policy } from "../../../packages/contracts";
import { projectScope } from "../../../packages/contracts/template";
import { engineVersion } from "../../../packages/contracts/run";
import { check, compile, referencedLabels, referencedSelects } from "../../../packages/engine";
import type { JiraClient, JiraMatch } from "../../../packages/jira";

const quoted = (s: string) => JSON.stringify(s);

export function casesFor(policy: Policy, fields?: Fields): FixtureCase[] {
  if (fields) {
    const { priorityId, labels, otherLabel } = fields;
    if (fields.statusId !== undefined || fields.resolutionId !== undefined) {
      throw new Error("Use an existing issue to check a workflow state. Creation cannot set status or resolution.");
    }
    if (fields.selectIds) throw new Error("Use an existing issue to check single-select fields.");
    if (!priorityId || !labels || !check(policy).witnesses.some(w => fingerprint(w.fields) === fingerprint(fields))) {
      throw new Error("Select a current model witness with a creatable priority.");
    }
    const excluded = new Set(referencedLabels(policy));
    let other = "queuelab-other";
    while (excluded.has(other)) other += "-x";
    return [{ priorityId, labels: otherLabel ? [...labels, other] : labels }];
  }
  const priorities = policy.domain.priorities.slice(0, 2);
  if (priorities.length !== 2) throw new Error("The oracle needs two distinct Jira priorities.");
  const cases = priorities.flatMap(({ id }) => Array.from({ length: 8 }, (_, mask) => ({
    priorityId: id,
    labels: ["a", "b", "VIP"].filter((_, bit) => mask & (1 << bit)),
  })));
  return cases.concat(["Alpha", "ALPHA", "alpha", "客户"].map(label => ({
    priorityId: priorities[0].id, labels: [label],
  })));
}

export function queriesFor(policy: Policy, issues: Issue[] = []) {
  const { project, issueType, priorities } = policy.domain;
  const [p, q] = priorities;
  const queries = [
    "labels IS EMPTY", "labels IS NOT EMPTY", "labels = a", "labels != a",
    "labels IN (a, b)", "labels NOT IN (a, b)", "labels = a AND labels = b",
    "labels != a OR labels IS EMPTY", "labels = Alpha", "labels = ALPHA", '"LaBeLs" = "alpha"',
    'labels = "客户"', "labels = a OR labels = b AND labels != a",
    "(labels = a OR labels = b) AND labels != a", "labels IN (a, b) ORDER BY created DESC, key ASC",
    projectScope(policy.domain), `project = ${quoted(project.key)}`, `project != ${project.id}`,
    `project IN (${project.id})`, `project NOT IN (${project.id})`, "project IS EMPTY", "project IS NOT EMPTY",
    `type = ${quoted(issueType.name)}`, `issuetype = ${issueType.id}`, `type != ${issueType.id}`,
    `issuetype IN (${issueType.id})`, `issuetype NOT IN (${issueType.id})`, "issuetype IS EMPTY", "issuetype IS NOT EMPTY",
  ];
  if (p) queries.push(
    `priority = ${p.id}`, `priority = ${quoted(p.name)}`, `priority != ${p.id}`,
    "priority IS EMPTY", "priority IS NOT EMPTY",
    `priority = ${p.id} AND (labels = a OR labels IS EMPTY)`,
    `priority = ${p.id} AND labels = a OR labels = b`,
  );
  if (p && q) queries.push(`priority IN (${p.id}, ${q.id})`, `priority NOT IN (${p.id}, ${q.id})`);
  if (policy.domain.statuses?.length) {
    const statuses = policy.domain.statuses;
    const current = statuses.find(s => s.id === issues[0]?.fields.statusId) ?? statuses[0];
    const other = statuses.find(s => s.id !== current.id);
    const values = other ? `${current.id}, ${other.id}` : current.id;
    queries.push("resolution = Unresolved", "resolution != Unresolved", "resolution IS EMPTY", "resolution IS NOT EMPTY",
      `status = ${current.id}`, `status = ${quoted(current.name)}`, `status != ${current.id}`,
      `status IN (${values})`, `status NOT IN (${values})`, "status IS EMPTY", "status IS NOT EMPTY");
  }
  for (const field of referencedSelects(policy)) {
    const key = `cf[${field.id}]`;
    const current = field.options.find(o => issues.some(issue => issue.fields.selectIds?.[field.id] === o.id)) ?? field.options[0];
    const other = field.options.find(o => o.id !== current.id);
    const values = other ? `${current.id}, ${other.id}` : current.id;
    queries.push(`${key} = ${current.id}`, `${key} = ${quoted(current.name)}`, `${key} != ${current.id}`,
      `${key} IN (${values})`, `${key} NOT IN (${values})`, `${key} IS EMPTY`, `${key} IS NOT EMPTY`);
  }
  return [
    ...queries.map((jql, i) => ({ name: `Probe ${i + 1}`, jql })),
    { name: "Scope", jql: policy.scope },
    ...policy.targets.map((target, i) => ({ name: `Target ${i + 1}`, jql: target.when })),
    ...policy.queues.map(({ name, jql, id, kind, role }) => ({ name, jql, queue: { id, kind, role } })),
  ];
}

export function sameCase(expected: FixtureCase, actual: Fields): boolean {
  return expected.priorityId === actual.priorityId && !!actual.labels &&
    fingerprint([...expected.labels].sort()) === fingerprint([...actual.labels].sort());
}

export function matrix(policy: Policy, issues: Issue[], matches: JiraMatch[], pending: boolean,
  diagnostics: string[] = [], precomputedQueries?: ReturnType<typeof queriesFor>): OracleReport {
  const queries = precomputedQueries ?? queriesFor(policy, issues);
  if (!issues.length || matches.length !== queries.length) throw new Error("Incomplete Jira matrix.");
  let differences = 0;
  let unknown = 0;
  const rows = queries.map((query, i) => {
    const { matchedIssues, errors } = matches[i];
    const compiled = compile(query.jql, policy.domain);
    const matched = new Set(matchedIssues);
    const cells = issues.map(({ id, fields }) => {
      const { match: local, reasons } = compiled.test(fields);
      const jira = pending || errors.length ? "unknown" as const : matched.has(id);
      if (local === "unknown" || jira === "unknown") unknown++;
      else if (local !== jira) differences++;
      return { issueId: id, local, jira, reasons };
    });
    return { ...query, errors, cells };
  });
  const matrixCases = policy.domain.priorities.length < 2 ? 0
    : casesFor(policy).filter(c => issues.some(issue => sameCase(c, issue.fields))).length;
  if (policy.domain.priorities.length < 2) diagnostics.push("Fewer than two priorities available. Priority probes are incomplete.");
  const status = pending ? "PENDING_INDEX" : differences ? "JIRA_DISAGREES"
    : unknown || diagnostics.length ? "NOT_CHECKED" : "JIRA_CONFIRMED";
  return {
    engineVersion, issues, rows, status, differences, unknown, diagnostics,
    policyId: policy.id, policyRevision: policy.revision, policyFingerprint: fingerprint(policy), domain: policy.domain, matrixCases,
    observedAt: new Date().toISOString(), sourceFingerprint: policy.sourceFingerprint,
  };
}

export async function runOracle(jira: JiraClient, policy: Policy, ids: string[], expected: Map<string, FixtureCase>) {
  const projectId = policy.domain.project.id;
  if (!ids.length || ids.length > 50) throw new Error("Select 1 to 50 distinct issue IDs.");
  const selects = referencedSelects(policy);
  const issues = await jira.issues(projectId, ids, selects);
  const diagnostics: string[] = [];
  for (const { fields, id } of issues) {
    if (fields.issueTypeId !== policy.domain.issueType.id) throw new Error("Select issues of the current issue type.");
    const intended = expected.get(id);
    if (intended && !sameCase(intended, fields)) diagnostics.push(`Issue ${id} differs from the requested fields. Check automation and defaults.`);
    if (fields.priorityId === undefined || !fields.labels) diagnostics.push(`Issue ${id} is missing fields.`);
  }
  const queryRows = queriesFor(policy, issues);
  const queries = queryRows.map(row => row.jql);
  const { status, matches } = await jira.stableMatch(projectId, ids, queries);
  if (status === "STABLE") {
    for (const [i, queue] of policy.queues.entries()) {
      if (queue.kind !== "native") continue;
      const row = matches[matches.length - policy.queues.length + i];
      if (row.errors.length) continue;
      const actual = await jira.queueMembership(policy.serviceDeskId, queue, ids);
      if (ids.some(id => actual.includes(id) !== row.matchedIssues.includes(id))) {
        diagnostics.push(`${queue.name}: native queue membership differs from jql/match.`);
      }
    }
  }
  const changed = fingerprint(issues) !== fingerprint(await jira.issues(projectId, ids, selects));
  if (changed) diagnostics.push("Issue fields changed during comparison. Rerun after indexing.");
  return matrix(policy, issues, matches, status !== "STABLE" || changed, diagnostics, queryRows);
}
