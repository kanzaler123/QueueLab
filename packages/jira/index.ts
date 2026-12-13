import { randomUUID } from "node:crypto";
import { route, type Route } from "@forge/api";
import type { Fields, Fixture, Issue, Option, Queue, SelectField, StatusOption } from "../contracts";
import { complete, JiraError, JiraHttp, mapConcurrent, numeric, valid, wait } from "./http";

export { JiraError };
export type JiraIssue = Issue;
export type JiraMatch = { matchedIssues: string[]; errors: string[] };
export type JiraPermissions = { browse: boolean; admin: boolean; create: boolean; delete: boolean };
export type JiraProject = {
  projectId: string;
  projectKey: string;
  projectName: string;
  serviceDeskId: string;
  queues: Queue[];
  permissions: JiraPermissions;
};
export type FixtureInput = {
  projectId: string;
  issueTypeId: string;
  priorityId: string;
  labels: string[];
  runId: string;
  index: number;
};
export type FixtureRecord = FixtureInput & Fixture & {
  actorAccountId: string;
};
export interface FixtureLedger {
  reserve(record: FixtureRecord): Promise<boolean>;
  get(runId: string, index: number): Promise<FixtureRecord | undefined>;
  put(record: FixtureRecord): Promise<void>;
}

type ServicePage<T> = { start: number; size: number; isLastPage: boolean; values: T[] };
type ServiceDesk = { id: string; projectId: string; projectKey: string; projectName: string };
type NativeQueue = Pick<Queue, "id" | "name" | "jql">;
type MetaField = {
  fieldId: string;
  name: string;
  required: boolean;
  hasDefaultValue: boolean;
  operations: string[];
  schema?: { type: string; custom?: string; customId?: number };
  allowedValues?: (Option & { value?: string; disabled?: boolean })[];
};
type RawIssue = {
  id: string;
  key: string;
  fields: {
    project?: { id: string };
    issuetype?: { id: string };
    status?: { id: string };
    resolution?: { id: string } | null;
    labels?: string[];
    priority?: { id: string } | null;
    creator?: { accountId: string };
    summary?: string;
    [key: `customfield_${string}`]: { id: string } | null | undefined;
  };
};

const issueFields = ["project", "issuetype", "labels", "priority", "status", "resolution"];
const hasText = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;
const strings = (values: unknown): values is string[] => Array.isArray(values) && values.every(hasText);

function option(value: Option): Option {
  complete(numeric(value?.id) && hasText(value.name));
  return { id: value.id, name: value.name };
}

function readIssue(projectId: string, raw: RawIssue, selects: SelectField[] = []): Issue {
  complete(numeric(raw?.id) && hasText(raw.key) && numeric(raw.fields?.project?.id));
  if (raw.fields.project.id !== projectId) throw new JiraError("DENIED", "Issue is outside this project.");
  const { issuetype, labels, priority, status, resolution } = raw.fields;
  const fields: Fields = { projectId };
  if (numeric(issuetype?.id)) fields.issueTypeId = issuetype.id;
  if (numeric(status?.id)) fields.statusId = status.id;
  if (resolution === null) fields.resolutionId = null;
  else if (numeric(resolution?.id)) fields.resolutionId = resolution.id;
  if (strings(labels)) fields.labels = labels;
  if (priority === null) fields.priorityId = null;
  else if (numeric(priority?.id)) fields.priorityId = priority.id;
  for (const field of selects) {
    const value = raw.fields[`customfield_${field.id}`];
    if (value === null || (value && field.options.some(option => option.id === value.id))) {
      (fields.selectIds ??= {})[field.id] = value?.id ?? null;
    }
  }
  return { id: raw.id, key: raw.key, fields };
}

function fixtureKey(projectId: string, runId: string, index: number, actor: string) {
  valid(numeric(projectId) && hasText(actor) && hasText(runId) && /^[a-zA-Z0-9_-]{8,64}$/.test(runId)
    && Number.isSafeInteger(index) && index >= 0, "Invalid fixture identity.");
}

export class JiraClient extends JiraHttp {
  async permissions(projectId: string): Promise<JiraPermissions> {
    valid(numeric(projectId), "Invalid project ID.");
    const names = "BROWSE_PROJECTS,ADMINISTER_PROJECTS,CREATE_ISSUES,DELETE_ISSUES";
    const { permissions } = await this.request<{ permissions: Record<string, { havePermission: boolean }> }>(
      route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=${names}`,
    );
    complete(permissions);
    return {
      browse: permissions.BROWSE_PROJECTS?.havePermission === true,
      admin: permissions.ADMINISTER_PROJECTS?.havePermission === true,
      create: permissions.CREATE_ISSUES?.havePermission === true,
      delete: permissions.DELETE_ISSUES?.havePermission === true,
    };
  }

  private async servicePages<T extends { id: string }, R>(
    path: (start: number) => Route, select: (item: T) => R,
  ): Promise<R[]> {
    const results: R[] = [];
    const seen = new Set<string>();
    for (;;) {
      const page = await this.request<ServicePage<T>>(path(results.length));
      complete(page.start === results.length && Array.isArray(page.values)
        && page.size === page.values.length && typeof page.isLastPage === "boolean"
        && (page.isLastPage || page.size > 0));
      for (const item of page.values) {
        complete(numeric(item?.id) && !seen.has(item.id));
        seen.add(item.id);
        results.push(select(item));
      }
      if (page.isLastPage) return results;
    }
  }

  async importProject(projectId: string, options: { includeQueues?: boolean } = {}): Promise<JiraProject> {
    const permissions = await this.permissions(projectId);
    if (!permissions.browse) throw new JiraError("DENIED", "Browse Projects permission required.");
    const desks = await this.servicePages(
      start => route`/rest/servicedeskapi/servicedesk?start=${start}&limit=50`,
      (d: ServiceDesk) => d,
    );
    const candidates = desks.filter(d => d.projectId === projectId);
    if (!candidates.length) throw new JiraError("DENIED", "No accessible service desk for this project.");
    complete(candidates.length === 1);
    const { id: serviceDeskId, projectKey, projectName } = candidates[0];
    complete(hasText(projectKey) && hasText(projectName));
    if (options.includeQueues === false) {
      return { projectId, serviceDeskId, projectKey, projectName, permissions, queues: [] };
    }
    const queues = await this.servicePages(
      start => route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/queue?start=${start}&limit=50`,
      (q: NativeQueue): Queue => ({ ...option(q), kind: "native", role: "observer", jql: q.jql }),
    );
    const missing = queues.filter(queue => !hasText(queue.jql));
    await mapConcurrent(missing, 4, async queue => {
      queue.jql = (await this.queue(serviceDeskId, queue.id)).jql;
    });
    return { projectId, serviceDeskId, projectKey, projectName, permissions, queues };
  }

  private async queue(deskId: string, queueId: string) {
    const queue = await this.request<NativeQueue>(route`/rest/servicedeskapi/servicedesk/${deskId}/queue/${queueId}`);
    complete(queue.id === queueId && hasText(queue.jql) && hasText(queue.name));
    return queue;
  }

  async queueMembership(serviceDeskId: string, queue: Queue, issueIds: string[], maxPages = 20): Promise<string[]> {
    valid(numeric(serviceDeskId) && queue.kind === "native" && numeric(queue.id)
      && issueIds.length > 0 && issueIds.every(numeric), "A native queue and issue IDs are required.");
    const verify = async () => {
      const source = await this.queue(serviceDeskId, queue.id);
      if (source.jql !== queue.jql || source.name !== queue.name) {
        throw new JiraError("SOURCE_CHANGED", "The queue changed. Reload it and run the check again.");
      }
    };
    await verify();
    const seen = new Set<string>();
    const remaining = new Set(issueIds);
    let start = 0;
    for (let pages = 0; ; pages++) {
      const page = await this.request<ServicePage<{ id: string }>>(
        route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/queue/${queue.id}/issue?start=${start}&limit=50`,
      );
      complete(page.start === start && Array.isArray(page.values)
        && page.size === page.values.length && typeof page.isLastPage === "boolean"
        && (page.isLastPage || page.size > 0));
      for (const item of page.values) {
        complete(numeric(item?.id) && !seen.has(item.id));
        seen.add(item.id);
        remaining.delete(item.id);
      }
      start += page.size;
      if (page.isLastPage || remaining.size === 0) break;
      if (pages + 1 >= maxPages) {
        throw new JiraError("PARTIAL", `Native queue "${queue.name}" exceeded ${maxPages * 50}-issue scan limit. Narrow the queue or verify via JQL.`);
      }
    }
    await verify();
    return issueIds.filter(id => seen.has(id));
  }

  async issueTypes(projectId: string): Promise<(Option & { statuses?: StatusOption[] })[]> {
    valid(numeric(projectId), "Invalid project ID.");
    type RawStatus = Option & { statusCategory?: { id?: number | string; key?: string; name?: string } };
    const types = await this.request<(Option & { statuses: RawStatus[] })[]>(route`/rest/api/3/project/${projectId}/statuses`);
    complete(Array.isArray(types) && types.length > 0);
    return types.map(type => {
      const statuses: StatusOption[] = Array.isArray(type.statuses) ? type.statuses.map(raw => {
        const base = option(raw);
        const cat = raw.statusCategory;
        const catId = cat?.id !== undefined ? String(cat.id) : "";
        return cat && numeric(catId) && hasText(cat.key) && hasText(cat.name)
          ? { ...base, category: { id: catId, key: cat.key, name: cat.name } }
          : base;
      }) : [];
      complete(new Set(statuses.map(s => s.id)).size === statuses.length);
      return statuses.length ? { ...option(type), statuses } : option(type);
    });
  }

  async createMeta(projectId: string, issueTypeId: string) {
    valid(numeric(projectId) && numeric(issueTypeId), "Project and issue type IDs are required.");
    const fields = new Map<string, MetaField>();
    let total: number | undefined;
    do {
      const page = await this.request<{ startAt: number; total: number; fields?: MetaField[]; results?: MetaField[] }>(
        route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${issueTypeId}?startAt=${fields.size}&maxResults=50`,
      );
      total ??= page.total;
      const items = page.fields ?? page.results;
      complete(Number.isSafeInteger(total) && total > 0 && total === page.total && page.startAt === fields.size
        && Array.isArray(items) && items.length > 0 && fields.size + items.length <= total);
      for (const field of items) {
        complete(hasText(field?.fieldId) && !fields.has(field.fieldId) && typeof field.required === "boolean");
        fields.set(field.fieldId, field);
      }
    } while (fields.size < total);

    const blockers: string[] = [];
    for (const id of ["summary", "priority", "labels"]) {
      const field = fields.get(id);
      if (!field || !strings(field.operations) || !field.operations.includes("set")) {
        blockers.push(`Cannot set ${id} on this issue type.`);
      }
    }
    for (const field of fields.values()) {
      if (field.required && field.hasDefaultValue !== true
        && !["summary", "project", "issuetype", "priority", "labels"].includes(field.fieldId)) {
        blockers.push(`Required field has no default: ${field.name || field.fieldId}.`);
      }
    }
    const values = fields.get("priority")?.allowedValues;
    const priorities = Array.isArray(values) ? values.map(option) : [];
    complete(new Set(priorities.map(p => p.id)).size === priorities.length);
    if (!priorities.length) blockers.push("No allowed priority values in Jira create metadata.");
    const selects: SelectField[] = [];
    for (const field of fields.values()) {
      const id = String(field.schema?.customId);
      if (field.schema?.type !== "option" || field.schema.custom !== "com.atlassian.jira.plugin.system.customfieldtypes:select"
        || !numeric(id) || field.fieldId !== `customfield_${id}` || !hasText(field.name)
        || !Array.isArray(field.allowedValues) || !field.allowedValues.length) continue;
      const options = field.allowedValues.flatMap(item =>
        numeric(item?.id) && hasText(item.value) && !item.disabled ? [{ id: item.id, name: item.value }] : []);
      if (options.length === field.allowedValues.length && new Set(options.map(item => item.id)).size === options.length) {
        selects.push({ id, name: field.name, options });
      }
    }
    return { priorities, ...(selects.length ? { selects } : {}), blockers, labelsRequired: fields.get("labels")?.required === true,
      labelsAvailable: fields.has("labels") };
  }

  async priorities(projectId: string, issueTypeId?: string): Promise<Option[]> {
    const ids = issueTypeId === undefined ? (await this.issueTypes(projectId)).map(t => t.id) : [issueTypeId];
    const priorities = new Map<string, Option>();
    for (const id of ids) {
      const meta = await this.createMeta(projectId, id);
      complete(meta.priorities.length > 0);
      for (const p of meta.priorities) {
        complete(!priorities.has(p.id) || priorities.get(p.id)?.name === p.name);
        priorities.set(p.id, p);
      }
    }
    return [...priorities.values()];
  }

  async issue(projectId: string, id: string, selects: SelectField[] = []): Promise<Issue> {
    valid(numeric(projectId) && numeric(id), "Invalid project or issue ID.");
    const fields = [...issueFields, ...selects.map(field => `customfield_${field.id}`)];
    const raw = await this.request<RawIssue>(route`/rest/api/3/issue/${id}?fields=${fields.join(",")}`);
    complete(raw.id === id);
    return readIssue(projectId, raw, selects);
  }

  async issues(projectId: string, ids: string[], selects: SelectField[] = []): Promise<Issue[]> {
    valid(numeric(projectId) && ids.every(numeric) && new Set(ids).size === ids.length, "Invalid issue IDs.");
    if (ids.length === 1) return [await this.issue(projectId, ids[0], selects)];
    const fields = [...issueFields, ...selects.map(field => `customfield_${field.id}`)];
    const found: Issue[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const issueIdsOrKeys = ids.slice(i, i + 100);
      const page = await this.request<{ issueErrors?: unknown[]; issues: RawIssue[] }>(
        route`/rest/api/3/issue/bulkfetch`, { issueIdsOrKeys, fields },
      );
      if (page.issueErrors?.length) throw new JiraError("DENIED", "Some issues could not be read.");
      complete(Array.isArray(page.issues) && page.issues.length === issueIdsOrKeys.length);
      const byId = new Map(page.issues.map(row => [row.id, readIssue(projectId, row, selects)]));
      for (const id of issueIdsOrKeys) {
        const issue = byId.get(id);
        complete(issue);
        found.push(issue);
      }
    }
    return found;
  }

  async search(projectId: string, issueTypeId: string): Promise<Issue[]> {
    valid(numeric(projectId) && numeric(issueTypeId), "Project and issue type IDs are required.");
    const jql = `project = ${projectId} AND issuetype = ${issueTypeId} ORDER BY key ASC`;
    const found = new Map<string, Issue>();
    const seen = new Set<string>();
    let nextPageToken: string | undefined;
    for (;;) {
      const page = await this.request<{ issues: RawIssue[]; isLast: boolean; nextPageToken?: string; warnings?: unknown[] }>(
        route`/rest/api/3/search/jql`, { jql, fields: issueFields, maxResults: 100, nextPageToken },
      );
      complete(Array.isArray(page.issues) && typeof page.isLast === "boolean");
      complete(page.warnings === undefined || (Array.isArray(page.warnings) && page.warnings.length === 0));
      for (const raw of page.issues) {
        const issue = readIssue(projectId, raw);
        complete(issue.fields.issueTypeId === issueTypeId && !found.has(issue.id));
        found.set(issue.id, issue);
      }
      if (page.isLast) {
        complete(!page.nextPageToken);
        return [...found.values()];
      }
      nextPageToken = page.nextPageToken;
      complete(hasText(nextPageToken) && !seen.has(nextPageToken));
      seen.add(nextPageToken);
    }
  }

  async parse(jqls: string[]): Promise<string[][]> {
    valid(strings(jqls) && jqls.length > 0, "Queries are required.");
    const results: string[][] = [];
    for (let i = 0; i < jqls.length; i += 10) {
      const batch = jqls.slice(i, i + 10);
      const { queries } = await this.request<{
        queries: { query: string; errors?: string[]; warnings?: string[]; structure?: object }[];
      }>(
        route`/rest/api/3/jql/parse?validation=strict`, { queries: batch },
      );
      complete(Array.isArray(queries) && queries.length === batch.length);
      queries.forEach((q, index) => {
        complete(q?.query === batch[index] && (q.errors === undefined || strings(q.errors))
          && (q.warnings === undefined || strings(q.warnings)));
        const errors = [...(q.errors ?? []), ...(q.warnings ?? []).map(w => `Jira warning: ${w}`)];
        if (!errors.length && (!q.structure || !Object.keys(q.structure).length)) {
          errors.push("Jira did not return the parsed query structure.");
        }
        results.push(errors);
      });
    }
    return results;
  }

  async match(issueIds: string[], jqls: string[]): Promise<JiraMatch[]> {
    valid(issueIds.length > 0 && issueIds.every(numeric) && new Set(issueIds).size === issueIds.length
      && strings(jqls) && jqls.length > 0, "Queries and unique issue IDs are required.");
    const results = jqls.map((): JiraMatch => ({ matchedIssues: [], errors: [] }));
    const tasks: { ids: number[]; j: number; batch: string[] }[] = [];
    for (let i = 0; i < issueIds.length; i += 50) {
      const ids = issueIds.slice(i, i + 50).map(Number);
      for (let j = 0; j < jqls.length; j += 10) {
        tasks.push({ ids, j, batch: jqls.slice(j, j + 10) });
      }
    }
    const responses = await mapConcurrent(tasks, 4, async ({ ids, batch }) => {
      const { matches } = await this.request<{ matches: { matchedIssues: number[]; errors: string[] }[] }>(
        route`/rest/api/3/jql/match`, { issueIds: ids, jqls: batch },
      );
      complete(Array.isArray(matches) && matches.length === batch.length);
      return matches;
    });
    responses.forEach((matches, taskIdx) => {
      const { ids, j } = tasks[taskIdx];
      matches.forEach((row, index) => {
        complete(strings(row?.errors) && Array.isArray(row.matchedIssues)
          && row.matchedIssues.every(id => ids.includes(id))
          && new Set(row.matchedIssues).size === row.matchedIssues.length);
        const target = results[j + index];
        target.errors.push(...row.errors);
        target.matchedIssues.push(...ids.filter(id => row.matchedIssues.includes(id)).map(String));
      });
    });
    for (const result of results) {
      if (result.errors.length) {
        result.errors = [...new Set(result.errors)];
        result.matchedIssues = [];
      }
    }
    return results;
  }

  async stableMatch(projectId: string, issueIds: string[], jqls: string[]): Promise<{
    status: "STABLE" | "PENDING_INDEX"; matches: JiraMatch[];
  }> {
    valid(numeric(projectId) && jqls.length > 0, "A project and queries are required.");
    let previous: string | undefined;
    let matches: JiraMatch[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await wait(400 * attempt);
      const [visibility, ...rows] = await this.match(issueIds, [`project = ${projectId}`, ...jqls]);
      complete(!visibility.errors.length);
      matches = rows;
      const current = visibility.matchedIssues.length === issueIds.length ? JSON.stringify(rows) : undefined;
      if (current && current === previous) return { status: "STABLE", matches };
      previous = current;
    }
    return { status: "PENDING_INDEX", matches };
  }

  private async registration(
    projectId: string, runId: string, index: number, actorAccountId: string, ledger: FixtureLedger,
  ) {
    fixtureKey(projectId, runId, index, actorAccountId);
    const record = await ledger.get(runId, index);
    if (!record || record.runId !== runId || record.index !== index || record.projectId !== projectId
      || record.actorAccountId !== actorAccountId || !hasText(record.summary)) {
      throw new JiraError("DENIED", "No matching fixture registration.");
    }
    return record;
  }

  private async verifyFixture(record: FixtureRecord, id: string) {
    valid(numeric(id), "Invalid fixture issue ID.");
    const issue = await this.request<RawIssue>(
      route`/rest/api/3/issue/${id}?fields=project,issuetype,creator,summary`,
    );
    if (issue.id !== id || !hasText(issue.key) || (record.key && issue.key !== record.key)
      || issue.fields?.project?.id !== record.projectId || issue.fields.issuetype?.id !== record.issueTypeId
      || issue.fields.creator?.accountId !== record.actorAccountId || issue.fields.summary !== record.summary) {
      throw new JiraError("DENIED", "Fixture identity or marker has changed. Check the issue manually.");
    }
    return issue.key;
  }

  async createFixture(
    input: FixtureInput, actorAccountId: string, ledger: FixtureLedger, knownPermissions?: JiraPermissions,
  ): Promise<FixtureRecord> {
    const { projectId, issueTypeId, priorityId, labels, runId, index } = input;
    fixtureKey(projectId, runId, index, actorAccountId);
    valid(numeric(issueTypeId) && numeric(priorityId) && strings(labels)
      && labels.every(label => !/\s/.test(label)) && new Set(labels).size === labels.length,
      "Invalid issue type, priority or labels.");
    const perms = knownPermissions ?? await this.permissions(projectId);
    if (!perms.browse || !perms.create || !perms.delete) {
      throw new JiraError("DENIED", "Browse Projects, Create Issues and Delete Issues permissions required.");
    }
    const meta = await this.createMeta(projectId, issueTypeId);
    valid(!meta.blockers.length, meta.blockers.join(" "));
    valid(meta.priorities.some(p => p.id === priorityId), "Priority is unavailable for this issue type.");
    valid(!meta.labelsRequired || labels.length > 0, "This issue type requires labels.");
    const summary = `[QueueLab ${runId}/${index}] Fixture ${randomUUID()}`;
    const record: FixtureRecord = {
      projectId, issueTypeId, priorityId, labels, runId, index, actorAccountId, summary, status: "RESERVED",
    };
    if (!await ledger.reserve(record)) {
      const existing = await this.registration(projectId, runId, index, actorAccountId, ledger);
      valid(existing.status === "CREATED" && existing.issueId && existing.issueTypeId === issueTypeId
        && existing.priorityId === priorityId && existing.labels.length === labels.length
        && existing.labels.every(label => labels.includes(label)),
        "This case is already registered. Review the ledger before retrying.");
      await this.verifyFixture(existing, existing.issueId);
      return existing;
    }
    const issue = await this.request<{ id: string; key: string }>(route`/rest/api/3/issue`, {
      fields: { project: { id: projectId }, issuetype: { id: issueTypeId }, summary, priority: { id: priorityId }, labels },
    }, "create");
    complete(numeric(issue.id));
    const saved: FixtureRecord = { ...record, status: "CREATED", issueId: issue.id };
    if (hasText(issue.key)) saved.key = issue.key;
    await ledger.put(saved);
    return saved;
  }

  async recoverFixture(
    projectId: string, runId: string, index: number, issueId: string, actorAccountId: string, ledger: FixtureLedger,
  ): Promise<FixtureRecord> {
    const record = await this.registration(projectId, runId, index, actorAccountId, ledger);
    valid(record.status === "RESERVED" && !record.issueId, "Only an unresolved reservation can be recovered.");
    const key = await this.verifyFixture(record, issueId);
    const saved: FixtureRecord = { ...record, status: "CREATED", issueId, key };
    await ledger.put(saved);
    return saved;
  }

  async cleanupFixture(
    projectId: string, runId: string, index: number, actorAccountId: string, ledger: FixtureLedger,
    knownPermissions?: JiraPermissions, confirmDeletedKey?: string,
  ): Promise<FixtureRecord> {
    const record = await this.registration(projectId, runId, index, actorAccountId, ledger);
    if (record.status === "DELETED") return record;
    valid((record.status === "CREATED" || record.status === "DELETING") && record.issueId,
      "Resolve this reservation before cleanup.");
    const perms = knownPermissions ?? await this.permissions(projectId);
    if (!perms.browse || !perms.delete) {
      throw new JiraError("DENIED", "Browse Projects and Delete Issues permissions required.");
    }
    if (confirmDeletedKey !== undefined) {
      valid(record.status === "DELETING" && perms.admin && record.key && record.key === confirmDeletedKey,
        "A project administrator must confirm the exact pending issue key.");
      try {
        await this.verifyFixture(record, record.issueId);
        throw new JiraError("INVALID", "The issue still exists. Review cleanup to retry deletion.");
      } catch (error) {
        if (!(error instanceof JiraError && error.status === 404)) throw error;
      }
      const receipt: FixtureRecord = { ...record, status: "DELETED", deletionConfirmedByAdmin: true };
      await ledger.put(receipt);
      return receipt;
    }
    const key = await this.verifyFixture(record, record.issueId);
    if (record.status === "CREATED") await ledger.put({ ...record, key, status: "DELETING" });
    await this.request(route`/rest/api/3/issue/${record.issueId}?deleteSubtasks=false`, undefined, "delete");
    const saved: FixtureRecord = { ...record, key, status: "DELETED" };
    await ledger.put(saved);
    return saved;
  }
}
