import { fingerprint, maxJqlLength, type Domain, type Policy, type Queue } from "../../../packages/contracts";
import { projectScope } from "../../../packages/contracts/template";
import { JiraClient, JiraError, type JiraProject } from "../../../packages/jira";
import { numeric } from "../../../packages/jira/http";
import { Storage } from "./storage";

export function requireInput(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

export function projectSession(actor: unknown, projectId: unknown) {
  requireInput(typeof actor === "string" && actor && typeof projectId === "string"
    && /^[1-9]\d*$/.test(projectId), "Open QueueLab from an authenticated JSM project.");
  return { actor, projectId, jira: new JiraClient(), store: new Storage(projectId, actor) };
}

export async function openPolicy(user: ReturnType<typeof projectSession>, issueTypeId: string, draft?: Policy) {
  const { jira, store, projectId } = user;
  const current = await readContext(jira, store, projectId, issueTypeId);
  return bindPolicy(user, current, draft);
}

export function bindPolicy(user: ReturnType<typeof projectSession>, current: Awaited<ReturnType<typeof readContext>>, draft?: Policy, maxQueues = 50) {
  const policy = draft ?? current.policy;
  validatePolicy(policy, current.policy, current.project.queues, maxQueues);
  const fresh = async (saving = false) => {
    const latest = await readContext(user.jira, user.store, user.projectId, current.policy.domain.issueType.id, current);
    requireInput(latest.policy.sourceFingerprint === policy.sourceFingerprint
      && latest.policy.revision === policy.revision && fingerprint(latest.policy.domain) === fingerprint(policy.domain),
      "Source, domain or policy changed during this check. Reload before comparing.");
    requireInput(!saving || latest.project.permissions.admin, "Project administration permission changed. Reload before saving.");
  };
  return { ...user, current, fresh };
}

function text(s: string) {
  return typeof s === "string" && !!s.trim() && s.length <= maxJqlLength;
}

export function validatePolicy(p: Policy, current: Policy, nativeQueues: Queue[], maxQueues = 50) {
  requireInput(p.id === current.id && p.serviceDeskId === current.serviceDeskId &&
    p.revision === current.revision && p.sourceFingerprint === current.sourceFingerprint &&
    fingerprint(p.domain) === fingerprint(current.domain), "Source, domain or revision changed. Reload and check again.");
  requireInput(text(p.name) && text(p.scope) && Array.isArray(p.queues) && p.queues.length <= maxQueues &&
    typeof p.coverage === "boolean" && typeof p.requireFallback === "boolean" &&
    Buffer.byteLength(JSON.stringify(p)) <= 100000, `Check the policy name, scope and size (${maxQueues} queues, 100 KB maximum).`);
  const ids = new Set<string>();
  for (const q of p.queues) {
    requireInput(text(q.name) && text(q.jql) && typeof q.id === "string" && !ids.has(q.id)
      && ["business", "fallback", "observer"].includes(q.role), "Invalid queue or duplicate ID.");
    ids.add(q.id);
    if (q.kind === "native") {
      const source = nativeQueues.find(n => n.id === q.id);
      requireInput(source && q.jql === source.jql && q.name === source.name, "Native queue changed. Reload the source or use a draft.");
    } else {
      requireInput(q.kind === "draft" && /^draft-[a-zA-Z0-9_-]{1,80}$/.test(q.id), "Invalid draft ID.");
    }
  }
  requireInput(Array.isArray(p.exclusive) && p.exclusive.every(group =>
    Array.isArray(group) && group.length >= 2 && new Set(group).size === group.length && group.every(id => ids.has(id))),
    "Select distinct queues for mutual exclusion.");
  requireInput(Array.isArray(p.targets) && p.targets.every(t =>
    ids.has(t.queueId) && text(t.when) && typeof t.expected === "boolean"), "Invalid membership target.");
  requireInput(Array.isArray(p.regressions) && p.regressions.length <= 100 && p.regressions.every(r =>
    ids.has(r.queueId) && typeof r.issueId === "string" && /^[1-9]\d*$/.test(r.issueId)
    && typeof r.expected === "boolean"), "Use up to 100 expectations with numeric issue IDs.");
}

export function sourceFingerprint(project: JiraProject) {
  return fingerprint([project.projectId, project.serviceDeskId, [...project.queues].sort((a, b) => a.id.localeCompare(b.id))]);
}

export function regressionIds(p: Policy) {
  return [...new Set(p.regressions.map(r => r.issueId))];
}

export async function readContext(jira: JiraClient, store: Storage, projectId: string, issueTypeId?: string,
  previous?: { policy: Policy; project: JiraProject }, defaultPolicyId?: string) {
  const notices: string[] = [];
  const readMeta = (type: string) => jira.createMeta(projectId, type).catch(error => {
    if (!(error instanceof JiraError)) throw error;
    notices.push(`Create metadata unavailable. ${error.message}`);
    return undefined;
  });
  const access = jira.permissions(projectId);
  const selection = jira.issueTypes(projectId).then(async types => {
    const selected = issueTypeId === undefined ? types[0] : types.find(t => t.id === issueTypeId);
    if (!selected) {
      if (!(await access).browse) throw new JiraError("DENIED", "Browse Projects permission required.");
      throw new Error("Select an issue type available in this project.");
    }
    const { statuses = [], ...issueType } = selected;
    return { issueType, statuses, issueTypes: types.map(({ id, name }) => ({ id, name })) };
  });
  const typeId = numeric(issueTypeId) ? issueTypeId : selection.then(({ issueType }) => issueType.id);
  const prefetched = issueTypeId === undefined && typeof defaultPolicyId === "string" &&
    defaultPolicyId.startsWith(`${projectId}:`) && numeric(defaultPolicyId.slice(projectId.length + 1))
    ? store.latest(defaultPolicyId).then(policy => ({ policy }), () => undefined) : undefined;
  const [permissions, project, { issueType, statuses, issueTypes }, meta, saved] = await Promise.all([
    access,
    jira.importProject(projectId, { permissions: access }),
    selection,
    previous?.project.permissions.create ? readMeta(previous.policy.domain.issueType.id)
      : Promise.all([access, typeId]).then(([permissions, type]) => permissions.browse && permissions.create ? readMeta(type) : undefined),
    previous ? store.latest(previous.policy.id, previous.policy.revision)
      : Promise.resolve(typeId).then(async type => {
        const id = `${projectId}:${type}`;
        const cached = id === defaultPolicyId ? await prefetched : undefined;
        return cached ? cached.policy : store.latest(id);
      }),
  ]);
  if (!permissions.browse) throw new JiraError("DENIED", "Browse Projects permission required.");
  const id = `${projectId}:${issueType.id}`;
  const domain: Domain = {
    project: { id: projectId, name: project.projectName, key: project.projectKey },
    issueType, issueTypes, statuses, priorities: [], includeEmptyPriority: false, complete: false,
    assumptions: [
      "Only the selected project and issue type, with a non-empty priority listed in create metadata.",
      "Create metadata does not describe all historical issues or guarantee reachability.",
      "Local semantics are provisional until checked on this site.",
    ],
  };
  let canCreate = false;
  if (project.permissions.create) {
    if (meta) {
      domain.priorities = meta.priorities;
      if (meta.selects) domain.selects = meta.selects;
      domain.complete = meta.priorities.length > 0 && meta.labelsAvailable;
      notices.push(...meta.blockers);
      canCreate = project.permissions.delete && !meta.blockers.length;
    }
  } else notices.push("Create Issues permission is required to read the priority domain.");
  if (!project.permissions.delete) notices.push("Fixture creation requires Delete Issues for cleanup.");
  const source = sourceFingerprint(project);
  let policy: Policy;
  if (saved) {
    requireInput(saved.serviceDeskId === project.serviceDeskId, "The service desk mapping has changed.");
    if (saved.sourceFingerprint !== source || fingerprint(saved.domain) !== fingerprint(domain)) {
      notices.push("Jira queues or field settings have changed since this policy was saved. Checks use the current settings. Review them before saving.");
    }
    const queues = saved.queues.map(q => {
      if (q.kind === "draft") return q;
      const native = project.queues.find(n => n.id === q.id);
      if (!native) {
        notices.push("A saved queue is unavailable. Restore access or explicitly remove it and review any affected expectations.");
        return { id: q.id, kind: q.kind, role: q.role, name: "Unavailable Jira queue", jql: "" };
      }
      return { ...native, role: q.role };
    });
    policy = { ...saved, queues, domain, sourceFingerprint: source };
  } else {
    policy = {
      id, name: `${project.projectKey} · ${issueType.name}`, revision: 0, domain,
      serviceDeskId: project.serviceDeskId, scope: projectScope(domain), queues: project.queues,
      coverage: true, requireFallback: false, exclusive: [], targets: [], regressions: [], sourceFingerprint: source,
    };
  }
  return { policy, project, issueTypes, notices, canCreate };
}
