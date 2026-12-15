import {
  fingerprint, maxJqlLength, type ImpactRow, type ImpactScan, type NativeReview, type Policy, type QueueLookup,
} from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { compile } from "../../../packages/engine";
import { QueueLimitError } from "../../../packages/jira";
import { JiraError, mapConcurrent } from "../../../packages/jira/http";
import { type openPolicy, type projectSession, readContext, requireInput, sourceFingerprint } from "./policy";

async function scanWindow(user: ReturnType<typeof projectSession>, policy: Policy,
  { options, createdWithinDays, rows }: Partial<Pick<ImpactScan, "options" | "createdWithinDays" | "rows">>) {
  const { jira, projectId, store } = user;
  const types = [policy.domain.issueType.id, ...(options?.types ?? [])];
  requireInput(new Set(types).size === types.length && types.slice(1).every(id => policy.domain.issueTypes?.some(t => t.id === id)),
    "Choose distinct work types from this project.");
  const contexts: Record<string, string> = {};
  const failures: string[] = [];
  const batches = await mapConcurrent(types, 3, async (id, i) => {
    const domain = i ? (await readContext(jira, store, projectId, id)).policy.domain : policy.domain;
    try {
      const issues = rows
        ? await jira.issues(projectId, rows.filter(row => row.issueTypeId === id).map(row => row.id), [], true)
        : await jira.search(projectId, id, createdWithinDays);
      contexts[id] = fingerprint(domain);
      return issues;
    } catch (error) {
      if (!(error instanceof JiraError) || error.code !== "PARTIAL") throw error;
      failures.push(domain.issueType.name + " · Incomplete search. Unchecked count unknown. " + error.message);
      return [];
    }
  });
  const issues = batches.flat();
  requireInput(new Set(issues.map(i => i.id)).size === issues.length, "An issue changed work types during the scan. Run again.");
  return { issues, contexts, failures };
}

export async function scan(user: Awaited<ReturnType<typeof openPolicy>>,
  policy: Policy, queueId: string, jql: string, createdWithinDays?: number, extra: Record<string, string> = {},
  options?: ImpactScan["options"]): Promise<ImpactScan> {
  const { jira, projectId, actor, fresh } = user;
  const observedFrom = new Date().toISOString();
  const { queues, targets } = policy;
  const queue = queues.find(q => q.id === queueId);
  requireInput(queue && typeof jql === "string" && jql.trim() && jql.length <= maxJqlLength,
    "Choose a queue and enter a candidate JQL.");
  const business = queues.filter(q => q.role === "business").map(q => q.id);
  requireInput(business.length, "Choose at least one business queue in Policy before scanning.");
  const proposed = options?.business ?? business;
  requireInput(proposed.length && proposed.every(id => queues.some(q => q.id === id)), "Choose the proposed business queues.");
  requireInput(!policy.requireFallback || queues.some(q => q.role === "fallback"), "Choose a fallback queue in Policy.");
  const queries = [policy.scope, jql, ...queues.map(q => q.jql), ...targets.map(t => t.when)];
  const names = ["Scope", "Candidate", ...queues.map(q => q.name), ...targets.map((_, i) => `Target ${i + 1}`)];
  const changes = [{ queueId, before: queue.jql, after: jql }];
  const replacements = new Map([[queueId, 1]]);
  for (const [id, after] of Object.entries(extra)) {
    const other = queues.find(q => q.id === id);
    requireInput(other && id !== queueId && typeof after === "string" && after.trim() && after.length <= maxJqlLength,
      "Choose distinct queues and valid draft filters.");
    changes.push({ queueId: id, before: other.jql, after });
    replacements.set(id, queries.length);
    queries.push(after);
    names.push(other.name + " draft");
  }
  const scope = options?.scope ?? policy.scope;
  requireInput(typeof scope === "string" && scope.trim() && scope.length <= maxJqlLength, "Enter a valid proposed scope.");
  const scopeIndex = scope === policy.scope ? 0 : queries.push(scope) - 1;
  if (scopeIndex) names.push("Proposed scope");
  const absence = options?.allowAbsence?.trim();
  requireInput(!absence || absence.length <= maxJqlLength, "Shorten the allowed absence filter.");
  const absenceIndex = absence ? queries.push(absence) - 1 : undefined;
  if (absence) names.push("Allowed absence");
  const search = () => scanWindow(user, policy, { options, createdWithinDays });
  const [{ issues, contexts, failures }, parsed] = await Promise.all([search(), jira.parse(queries)]);
  const rows: ImpactRow[] = [];
  const diagnostics = [...failures, ...parsed.flatMap((messages, i) => messages.map(m => names[i] + " · " + m))];
  if (!issues.length) diagnostics.push(failures.length ? "Coverage could not be assessed."
    : "No visible issues in this window. Coverage could not be assessed.");
  else {
    const { matches, status } = await jira.stableMatch(projectId, issues.map(issue => issue.id), queries);
    const pending = status !== "STABLE";
    if (pending) diagnostics.push("Jira search results have not settled. Retry after indexing.");
    const again = await search();
    requireInput(fingerprint(contexts) === fingerprint(again.contexts), "Work type metadata changed during the scan.");
    const latest = new Map(again.issues.map(issue => [issue.id, issue]));
    requireInput(latest.size === issues.length && issues.every(issue => latest.has(issue.id)),
      "The visible issue set changed during the scan. Run again.");
    const hits = matches.map((match, i) => {
      diagnostics.push(...match.errors.map(error => `${names[i]} · ${error}`));
      return pending || parsed[i].length || match.errors.length ? undefined : new Set(match.matchedIssues);
    });
    const covered = (yes: string[], unknown: string[], ids: string[]) => ids.some(q => yes.includes(q)) ? true
      : ids.some(q => unknown.includes(q)) ? undefined : false;
    for (const issue of issues) {
      const { id, key } = issue;
      const row: ImpactRow = { id, key, issueTypeId: issue.fields.issueTypeId, snapshot: fingerprint(issue), before: [], after: [], unknownBefore: [], unknownAfter: [],
        unknownTargets: [], outcome: "Unknown", violations: [] };
      rows.push(row);
      const changed = fingerprint(issue) !== fingerprint(latest.get(id));
      if (changed) diagnostics.push(`${key} changed during the scan. Run again.`);
      for (const [i, q] of queues.entries()) {
        const before = changed ? undefined : hits[i + 2];
        const after = changed ? undefined : hits[replacements.get(q.id) ?? (i + 2)];
        if (!before) row.unknownBefore.push(q.id);
        else if (before.has(id)) row.before.push(q.id);
        if (!after) row.unknownAfter.push(q.id);
        else if (after.has(id)) row.after.push(q.id);
      }
      if (changed || !hits[0] || !hits[scopeIndex]) continue;
      const wasInScope = hits[0].has(id);
      if (!hits[scopeIndex].has(id)) {
        row.outcome = wasInScope ? "Left scope" : "Outside scope";
        continue;
      }
      const before = covered(row.before, row.unknownBefore, business);
      const after = covered(row.after, row.unknownAfter, proposed);
      const absenceAllowed = absenceIndex !== undefined ? hits[absenceIndex]?.has(id) : false;
      if (!wasInScope) {
        if (after === false && absenceAllowed === undefined) row.outcome = "Unknown";
        else {
          row.outcome = "Entered scope";
          if (policy.coverage && after === false && !absenceAllowed) row.violations.push("No business queue matches.");
        }
      } else if (after === false && absenceAllowed === undefined) row.outcome = "Unknown";
      else if (after === false && absenceAllowed) row.outcome = "Allowed absence";
      else if (before !== undefined && after !== undefined) {
        row.outcome = before ? after ? "Still covered" : "New gap" : after ? "Restored" : "Existing gap";
      }
      if (changes.length > 1) row.individual = changes.map(({ queueId }) => {
        const decisions = business.map(q => hits[q === queueId ? replacements.get(q)! : 2 + queues.findIndex(item => item.id === q)]?.has(id));
        return { queueId, covered: decisions.includes(true) ? true : decisions.includes(undefined) ? "unknown" : false };
      });
      for (const [i, target] of targets.entries()) {
        const applies = hits[2 + queues.length + i]?.has(id);
        if (applies === undefined) row.unknownTargets.push(i + 1);
        else if (applies && !row.unknownAfter.includes(target.queueId) && row.after.includes(target.queueId) !== target.expected) {
          const name = queues.find(q => q.id === target.queueId)!.name;
          row.violations.push(`Target ${i + 1} · ${name} must ${target.expected ? "" : "not "}match when ${target.when}.`);
        }
      }
      for (const group of policy.exclusive) {
        const both = queues.filter(q => group.includes(q.id) && row.after.includes(q.id));
        if (both.length > 1) row.violations.push(`Exclusive queues · ${both.map(q => q.name).join(", ")}`);
      }
      if (policy.requireFallback && !queues.some(q => q.role === "fallback" && !proposed.includes(q.id)
        && (row.after.includes(q.id) || row.unknownAfter.includes(q.id)))) row.violations.push("No fallback queue");
    }
  }
  rows.sort((a, b) => Number(b.outcome === "New gap") - Number(a.outcome === "New gap"));
  await fresh();
  return {
    runId: crypto.randomUUID(), engineVersion, actorAccountId: actor, policyId: policy.id, policyRevision: policy.revision,
    policyFingerprint: fingerprint(policy), sourceFingerprint: policy.sourceFingerprint,
    observedFrom, observedUntil: new Date().toISOString(), createdWithinDays, options, contexts, failedTypes: failures.length,
    change: changes[0], changes, rows, diagnostics,
  };
}

export async function reviewScan(user: ReturnType<typeof projectSession>, policy: Policy, report: ImpactScan): Promise<NativeReview> {
  const { jira, actor, projectId, store } = user;
  requireInput(actor === report.actorAccountId && report.engineVersion === engineVersion
    && fingerprint(policy) === report.policyFingerprint && policy.domain.project.id === projectId,
    "Use the original account, project, policy and engine version.");
  const ids = report.rows.map(row => row.id);
  requireInput(!report.failedTypes && ids.length && new Set(ids).size === ids.length, "A complete scan with distinct issues is required.");
  const type = policy.domain.issueType.id;
  const current = await readContext(jira, store, projectId, type);
  requireInput(policy.serviceDeskId === current.project.serviceDeskId, "Service desk changed.");
  const changes = new Map(report.changes.map(c => [c.queueId, c]));
  const native = current.project.queues.filter(q => policy.queues.some(p => p.id === q.id && p.kind === "native"));
  requireInput(native.length && report.changes.every(c => native.some(q => q.id === c.queueId && q.jql === c.after)),
    "Saved native filters differ from the proposed changes. Review the application checklist.");
  const original = current.project.queues.map(q => ({ ...q, jql: changes.get(q.id)?.before ?? q.jql }));
  requireInput(sourceFingerprint({ ...current.project, queues: original }) === report.sourceFingerprint
    && current.policy.revision === report.policyRevision && fingerprint(current.policy.domain) === fingerprint(policy.domain),
    "Other queues, the policy or the field context changed. The preview is stale.");
  const read = async () => {
    const { issues, contexts, failures } = await scanWindow(user, policy, report);
    requireInput(!failures.length && fingerprint(contexts) === fingerprint(report.contexts), "Work type metadata or visibility changed. Rerun the scan.");
    return new Map(issues.map(issue => [issue.id, fingerprint(issue)]));
  };
  const before = await read();
  requireInput(ids.every(id => before.has(id)), "The original issues are no longer all visible. Rerun the scan.");
  const [result, lists] = await Promise.all([
    jira.stableMatch(projectId, ids, native.map(q => q.jql)),
    mapConcurrent(native, 4, async q => {
      try {
        return { members: new Set(await jira.queueMembership(policy.serviceDeskId, q, ids)) };
      } catch (error) {
        if (!(error instanceof JiraError) || error.code !== "PARTIAL") throw error;
        return error instanceof QueueLimitError ? { members: error.seen, reason: error.message }
          : { members: new Set<string>(), reason: q.name + " · " + error.message };
      }
    }),
  ]);
  const after = await read();
  requireInput(ids.every(id => after.has(id)), "Issue visibility changed during review.");
  const latest = await readContext(jira, store, projectId, type);
  requireInput(fingerprint(latest.policy) === fingerprint(current.policy), "Source changed during review.");
  const rows = report.rows.map((row): NativeReview["rows"][number] => {
    const reasons: string[] = [];
    if (before.get(row.id) !== row.snapshot || after.get(row.id) !== row.snapshot) reasons.push("Issue changed since preview.");
    if (result.status !== "STABLE") reasons.push("Index pending.");
    const actual: string[] = [];
    let differs = false;
    native.forEach((q, i) => {
      const { members, reason } = lists[i];
      const listed = members.has(row.id);
      if (!listed && reason) {
        reasons.push(reason);
        return;
      }
      if (listed) actual.push(q.id);
      const match = result.matches[i];
      if (row.unknownAfter.includes(q.id) || match.errors.length || listed !== match.matchedIssues.includes(row.id)) {
        reasons.push(`${q.name} · Incomplete or inconsistent membership.`);
      } else if (listed !== row.after.includes(q.id)) differs = true;
    });
    return { id: row.id, actual, reasons, outcome: reasons.length ? "Unverified" : differs ? "Differs" : "Agrees" };
  });
  return { rows, observedAt: new Date().toISOString() };
}

export async function lookup({ jira, projectId, store }: ReturnType<typeof projectSession>, key: string, flow = false,
  selectIds: string[] = []): Promise<QueueLookup> {
  requireInput(typeof key === "string" && key.trim(), "Enter a Jira issue key.");
  const first = await jira.issue(projectId, key.trim().toUpperCase());
  requireInput(first.fields.issueTypeId, "Issue type unavailable.");
  const { project, policy } = await readContext(jira, store, projectId, first.fields.issueTypeId);
  const queries = project.queues.map(q => compile(q.jql, policy.domain));
  const selects = policy.domain.selects?.filter(field => (flow && selectIds.includes(field.id))
    || queries.some(q => q.selectIds.has(field.id))) ?? [];
  const issue = selects.length ? await jira.issue(projectId, first.id, selects) : first;
  requireInput(issue.fields.issueTypeId === first.fields.issueTypeId, "Issue type changed. Look up the issue again.");
  const diagnostics: string[] = [];
  const fields = new Set(queries.flatMap(q => [...q.fieldsUsed]).filter(f => f !== "selectIds")
    .map(field => field.replace(/Id$/, "").toLowerCase()));
  for (const field of selects) fields.add(`customfield_${field.id}`);
  let history: QueueLookup["history"] = [];
  if (flow) for (const id of ["status", "labels", "priority", "resolution"]) fields.add(id);
  const [result, lastChange, queues, metrics, requestTypeId] = await Promise.all([
    project.queues.length ? jira.stableMatch(projectId, [issue.id], project.queues.map(q => q.jql)) : undefined,
    fields.size ? jira.lastChange(issue.id, [...fields], history).catch(error => {
      if (!(error instanceof JiraError)) throw error;
      diagnostics.push(`History unavailable · ${error.message}`);
      history = undefined;
      return undefined;
    }) : undefined,
    mapConcurrent(project.queues, 4, async (queue, i): Promise<QueueLookup["queues"][number]> => {
      const { id, name, jql } = queue;
      const row: QueueLookup["queues"][number] = { id, name, jql, listed: "unknown", matched: "unknown",
        local: queries[i].test(issue.fields), errors: [] };
      try {
        row.listed = (await jira.queueMembership(project.serviceDeskId, queue, [issue.id])).includes(issue.id);
      } catch (error) {
        if (!(error instanceof JiraError) || error.code !== "PARTIAL") throw error;
        row.errors.push(error.message);
      }
      return row;
    }),
    flow ? jira.slaMetrics(projectId, issue.id).catch(error => {
      if (!(error instanceof JiraError)) throw error;
      diagnostics.push(`SLA unavailable · ${error.message}`);
      return undefined;
    }) : undefined,
    flow ? jira.requestTypeId(project.serviceDeskId, issue.id).catch(error => {
      if (!(error instanceof JiraError)) throw error;
      diagnostics.push(`Request type unavailable · ${error.message}`);
      return undefined;
    }) : undefined,
  ]);
  if (!queues.length) diagnostics.push("No native queues visible to your account.");
  for (const entry of history ?? []) {
    const before = entry.before ?? { statusId: entry.fromStatus };
    const after = entry.after ?? { statusId: entry.toStatus };
    const evaluate = (values: typeof before) => queries.map(q => q.unsupported.length ? "unknown" as const
      : q.test({ projectId, issueTypeId: issue.fields.issueTypeId, ...values }).match);
    const previous = evaluate(before);
    const next = evaluate(after);
    entry.replay = project.queues.flatMap((q, i) => [...queries[i].fieldsUsed].some(field =>
      field === "selectIds" ? [...queries[i].selectIds].some(id => id in (before.selectIds ?? {}) || id in (after.selectIds ?? {}))
        : before[field] !== undefined || after[field] !== undefined)
      ? [{ name: q.name, before: previous[i], after: next[i] }] : []);
  }
  if (result?.status === "PENDING_INDEX") diagnostics.push("Jira search results have not settled.");
  result?.matches.forEach((match, i) => {
    const row = queues[i];
    row.errors.push(...match.errors);
    if (result.status !== "STABLE" || match.errors.length) return;
    row.matched = match.matchedIssues.includes(issue.id);
    if (row.listed !== "unknown" && row.listed !== row.matched) row.errors.push("Native list and JQL disagree.");
  });
  const [latest, current] = await Promise.all([jira.issue(projectId, issue.id, selects), jira.importProject(projectId)]);
  requireInput(fingerprint(latest) === fingerprint(issue) && sourceFingerprint(current) === policy.sourceFingerprint,
    "The issue or queues changed. Look up the issue again.");
  return { issue, issueType: policy.domain.issueType.name, queues, lastChange, diagnostics, history, metrics, requestTypeId,
    observedAt: new Date().toISOString(), sourceFingerprint: policy.sourceFingerprint };
}
