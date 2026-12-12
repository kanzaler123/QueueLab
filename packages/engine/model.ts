import {
  fingerprint,
  type Analysis, type Comparison, type EngineOptions, type Fields, type Policy,
  type Violation, type Witness,
} from "../contracts";
import { compile, joinConditions } from "./jql";

function prepare(policy: Policy) {
  const { domain } = policy;
  const scope = compile(policy.scope, domain);
  const queues = policy.queues.map(queue => ({ ...queue, ...compile(queue.jql, domain) }));
  const targets = policy.targets.map(target => ({ ...target, ...compile(target.when, domain) }));
  const business = queues.filter(queue => queue.role === "business").map(queue => queue.id);
  const fallback = queues.filter(queue => queue.role === "fallback").map(queue => queue.id);
  const queries = [scope, ...queues, ...targets];
  const labels = queries.flatMap(query => query.labels);
  const unsupported = [
    ...scope.unsupported.map(reason => `Scope · ${reason}`),
    ...queues.flatMap(queue => queue.unsupported.map(reason => `${queue.name} · ${reason}`)),
    ...targets.flatMap((target, i) => target.unsupported.map(reason => `Target ${i + 1} · ${reason}`)),
  ];

  if (!domain.complete) unsupported.push("The field domain is incomplete.");
  if (!domain.issueType.id || !domain.project.id) unsupported.push("Select a project and issue type.");
  if (!domain.priorities.length || new Set(domain.priorities.map(p => p.id)).size !== domain.priorities.length) {
    unsupported.push("A nonempty list of distinct priorities is required.");
  }
  const ids = new Set(queues.map(queue => queue.id));
  if (ids.size !== queues.length) unsupported.push("Queue IDs must be unique.");
  if (policy.coverage && !business.length) unsupported.push("Select a business queue for coverage.");
  if (policy.requireFallback && !fallback.length) unsupported.push("Select a fallback queue.");
  if (targets.some(target => !ids.has(target.queueId))) unsupported.push("A target refers to a missing queue.");
  if (policy.exclusive.some(group => group.length < 2 || group.some(id => !ids.has(id)) || new Set(group).size !== group.length)) {
    unsupported.push("An exclusive group needs at least two distinct, existing queues.");
  }
  if (!policy.coverage && !policy.requireFallback && !policy.exclusive.length && !targets.length) {
    unsupported.push("Add a model assertion.");
  }
  return { policy, queues, business, fallback, scope, targets, labels, unsupported, queries };
}

type Plan = ReturnType<typeof prepare>;

export function referencedLabels(policy: Policy): string[] {
  return [...new Set(prepare(policy).labels)].sort();
}

function usedSelects(domain: Policy["domain"], queries: Plan["queries"]) {
  return domain.selects?.filter(field => queries.some(query => query.selectIds.has(field.id))) ?? [];
}

export function referencedSelects(policy: Policy, candidate?: string) {
  if (!policy.domain.selects?.length) return [];
  const { queries } = prepare(policy);
  if (candidate) queries.push(compile(candidate, policy.domain));
  return usedSelects(policy.domain, queries);
}

export function representsCase(model: Fields, issue: Fields, referenced: string[]) {
  if (!model.labels || !issue.labels || !issue.priorityId || model.priorityId !== issue.priorityId ||
    model.projectId !== issue.projectId || model.issueTypeId !== issue.issueTypeId) return false;
  if (model.statusId !== undefined && model.statusId !== issue.statusId) return false;
  if (Object.entries(model.selectIds ?? {}).some(([id, value]) => issue.selectIds?.[id] !== value)) return false;
  if (model.resolutionId !== undefined && (issue.resolutionId === undefined ||
    (model.resolutionId === null) !== (issue.resolutionId === null))) return false;
  const actual = new Set(issue.labels.map(label => label.toLowerCase()));
  return referenced.every(label => model.labels!.includes(label) === actual.has(label)) &&
    !!model.otherLabel === [...actual].some(label => !referenced.includes(label));
}

function assess(plan: Plan, fields: Fields): Witness {
  const { policy, queues, targets, business, fallback } = plan;
  const matches = Object.fromEntries(queues.map(queue => [queue.id, queue.test(fields)]));
  const hit = (id: string) => matches[id]?.match === true;
  const missedAll = (ids: string[]) => ids.length > 0 && ids.every(id => matches[id]?.match === false);
  const violations: Violation[] = [];
  const fallbackOnly = missedAll(business) && fallback.some(hit);
  if (policy.coverage && missedAll(business)) {
    violations.push({
      kind: "coverage", queueIds: business,
      message: fallbackOnly ? "Only fallback coverage. No business queue matches." : "No business queue matches.",
    });
  }
  if (policy.requireFallback && missedAll(fallback)) {
    violations.push({ kind: "fallback", queueIds: fallback, message: "No fallback queue matches." });
  }
  for (const group of policy.exclusive) {
    const hits = [...new Set(group.filter(hit))];
    for (const [i, first] of hits.entries()) {
      for (const second of hits.slice(i + 1)) {
        violations.push({ kind: "overlap", queueIds: [first, second], message: "Mutually exclusive queues match together." });
      }
    }
  }
  for (const target of targets) {
    const match = matches[target.queueId]?.match;
    if (target.test(fields).match === true && match === !target.expected) {
      const name = queues.find(queue => queue.id === target.queueId)!.name;
      violations.push({
        kind: "target", queueIds: [target.queueId],
        message: `${name} must ${target.expected ? "" : "not "}match when ${target.where}.`,
      });
    }
  }
  return { fields, matches, violations, fallbackOnly, jiraStatus: "NOT_CHECKED" };
}

function scan(plans: Plan[], options: EngineOptions, visit?: (fields: Fields, states: Witness[], probeOutside: boolean) => void) {
  const { domain } = plans[0].policy;
  const labels = [...new Set(plans.flatMap(plan => plan.labels))].sort();
  const priorities: (string | null)[] = domain.priorities.map(priority => priority.id);
  if (domain.includeEmptyPriority) priorities.push(null);
  const queries = plans.flatMap(plan => plan.queries);
  const statuses = queries.some(q => q.fieldsUsed.has("statusId")) ? domain.statuses ?? [] : [];
  const resolutions = queries.some(q => q.fieldsUsed.has("resolutionId"));
  const selects = usedSelects(domain, queries);
  const baseWidth = priorities.length * (statuses.length || 1) * (resolutions ? 2 : 1);
  const width = selects.reduce((total, field) => total * (field.options.length + 1), baseWidth);
  const size = width ? width * 2 ** (labels.length + 1) : 0;
  const totalStates = Number.isSafeInteger(size) ? size : Number.MAX_SAFE_INTEGER;
  const maxStates = options.maxStates ?? 2048;
  const limit = Number.isSafeInteger(maxStates) ? Math.min(maxStates, totalStates) : 0;
  const domainFingerprint = fingerprint({ domain, labels, statuses, resolutions, selects });
  const results: Analysis[] = plans.map(plan => ({
    domainFingerprint, witnesses: [], states: [],
    model: {
      status: "UNKNOWN", complete: false, exploredStates: 0, totalStates,
      assumptions: [...domain.assumptions, "Label matching ignores case. OTHER means one or more unreferenced labels.",
        ...(selects.length ? ["Single-select fields use the available options plus empty. Historical options may differ."] : []),
        ...(statuses.length || resolutions ? ["Status and resolution combinations may be unreachable in the actual workflow."] : [])],
      unsupported: [...plan.unsupported],
    },
  }));

  let explored = 0;
  while (explored < limit && !options.signal?.aborted) {
    const mask = Math.floor(explored / width);
    const workflow = Math.floor(explored / priorities.length);
    let slot = Math.floor(explored / baseWidth);
    const selectIds: Record<string, string | null> = {};
    for (const field of selects) {
      const count = field.options.length + 1;
      selectIds[field.id] = field.options[slot % count]?.id ?? null;
      slot = Math.floor(slot / count);
    }
    const fields: Fields = {
      projectId: domain.project.id,
      issueTypeId: domain.issueType.id,
      ...(selects.length ? { selectIds } : {}),
      ...(statuses.length ? { statusId: statuses[workflow % statuses.length].id } : {}),
      ...(resolutions ? { resolutionId: Math.floor(workflow / (statuses.length || 1)) % 2 ? "RESOLVED" : null } : {}),
      priorityId: priorities[explored % priorities.length],
      labels: labels.filter((_, i) => Math.floor(mask / 2 ** (i + 1)) % 2 === 1),
      otherLabel: mask % 2 === 1,
    };
    const inScope = plans[0].scope.test(fields).match;
    const states = inScope === true ? plans.map((plan, i) => {
      const state = assess(plan, fields);
      results[i].states.push(state);
      if (state.violations.length) results[i].witnesses.push(state);
      return state;
    }) : [];
    if (inScope !== "unknown") visit?.(fields, states, !selects.length || size <= limit);
    explored++;
    options.onProgress?.(explored, totalStates);
  }
  for (const { model, states, witnesses } of results) {
    model.exploredStates = explored;
    if (size !== totalStates) model.unsupported.push(`State count exceeds safe integer range: ${width} × 2^${labels.length + 1}.`);
    if (options.signal?.aborted) model.unsupported.push("Check cancelled.");
    else if (explored < totalStates) model.unsupported.push("State budget reached.");
    else if (!states.length) model.unsupported.push("No confirmed states in scope.");
    model.complete = model.unsupported.length === 0;
    if (model.complete) model.status = witnesses.length ? "FAIL_MODEL" : "PASS_MODEL";
  }
  return results;
}

export function check(policy: Policy, options: EngineOptions = {}): Analysis {
  return scan([prepare(policy)], options)[0];
}

function difference(left: Witness, right: Witness, output: Witness[]) {
  const violations = left.violations.filter(a => !right.violations.some(b =>
    a.kind === b.kind && a.queueIds.every((id, i) => id === b.queueIds[i]) &&
    (a.kind !== "target" || a.message === b.message)));
  if (violations.length) output.push({ ...left, violations });
}

export function compare(policy: Policy, queueId: string, jql: string, options: EngineOptions = {}): Comparison {
  const original = prepare(policy);
  const edited = prepare({ ...policy, queues: policy.queues.map(q => q.id === queueId ? { ...q, jql } : q) });
  const source = original.queues.find(q => q.id === queueId);
  const candidate = edited.queues.find(q => q.id === queueId);
  if (!source || !candidate) throw new Error("Select an existing queue to compare.");
  const added: Fields[] = [], removed: Fields[] = [], outsideScope: Fields[] = [];
  const newFailures: Witness[] = [], resolved: Witness[] = [];

  const inspectOutside = (fields: Fields) => {
    const a = source.test(fields).match;
    const b = candidate.test(fields).match;
    if (a !== "unknown" && b !== "unknown" && a !== b) outsideScope.push(fields);
  };
  const projectId = policy.domain.project.id === "OTHER" ? "OTHER_1" : "OTHER";
  const otherTypes = new Set([...source.issueTypes, ...candidate.issueTypes, "OTHER"]);
  otherTypes.delete(policy.domain.issueType.id);
  let otherPriority = "OTHER";
  while (policy.domain.priorities.some(p => p.id === otherPriority)) otherPriority += "_";
  const additional: (string | null)[] = [otherPriority];
  if (!policy.domain.includeEmptyPriority) additional.push(null);
  const [before, after] = scan([original, edited], options, (fields, [a, b], probeOutside) => {
    if (a && b) {
      const was = a.matches[queueId].match;
      const now = b.matches[queueId].match;
      if (was !== "unknown" && now !== "unknown" && was !== now) {
        (now ? added : removed).push(fields);
        difference(b, a, newFailures);
        difference(a, b, resolved);
      }
    } else {
      inspectOutside(fields);
    }
    if (!probeOutside) return;
    const probes = [fields];
    if (fields.priorityId === policy.domain.priorities[0]?.id) {
      for (const priorityId of additional) {
        const probe = { ...fields, priorityId };
        inspectOutside(probe);
        probes.push(probe);
      }
    }
    if (fields.statusId && fields.statusId === policy.domain.statuses?.[0].id) {
      for (const probe of [...probes]) {
        const outside = { ...probe, statusId: "OTHER" };
        inspectOutside(outside);
        probes.push(outside);
      }
    }
    for (const [id, value] of Object.entries(fields.selectIds ?? {})) {
      if (value !== null) continue;
      for (const probe of [...probes]) {
        const outside = { ...probe, selectIds: { ...probe.selectIds, [id]: "OTHER" } };
        inspectOutside(outside);
        probes.push(outside);
      }
    }
    for (const probe of probes) {
      inspectOutside({ ...probe, projectId });
      for (const issueTypeId of otherTypes) {
        inspectOutside({ ...probe, issueTypeId });
        inspectOutside({ ...probe, projectId, issueTypeId });
      }
    }
  });
  const safe = before.model.complete && after.model.status === "PASS_MODEL" && !outsideScope.length;
  return { before, after, added, removed, outsideScope, newFailures, resolved, safe };
}

export function suggest(policy: Policy, queueId: string, witness: Witness): string | undefined {
  const plan = prepare(policy);
  const { domain } = policy;
  const queue = plan.queues.find(q => q.id === queueId);
  if (!queue || plan.unsupported.length || plan.scope.test(witness.fields).match !== true) return;
  const current = assess(plan, witness.fields);
  const violation = current.violations.find(item => item.queueIds.includes(queueId));
  if (!violation) return;

  const project = /^\d+$/.test(domain.project.id) ? domain.project.id : JSON.stringify(domain.project.id);
  const type = /^\d+$/.test(domain.issueType.id) ? domain.issueType.id : JSON.stringify(domain.issueType.id);
  const suffix = queue.order ? ` ${queue.order}` : "";
  const target = plan.targets.find(t => t.queueId === queueId && t.test(witness.fields).match === true &&
    current.matches[queueId].match === !t.expected);
  const add = current.matches[queueId].match === false;
  const priorities = domain.priorities.map(p => p.id).join(", ");
  const priorityGuard = joinConditions([
    `priority ${add ? "" : "NOT "}IN (${priorities})`,
    domain.includeEmptyPriority === add ? "priority IS EMPTY" : false,
  ], false);
  const statusGuard = domain.statuses?.length && plan.queries.some(q => q.fieldsUsed.has("statusId"))
    ? `status ${add ? "" : "NOT "}IN (${domain.statuses.map(s => s.id).join(", ")})` : add;
  const selectGuards = usedSelects(domain, plan.queries).map(field => {
    const key = `cf[${field.id}]`;
    const ids = field.options.map(option => option.id).join(", ");
    return add ? `(${key} IN (${ids}) OR ${key} IS EMPTY)` : `${key} NOT IN (${ids})`;
  });
  let body: string;
  if (add) {
    const block = new Set(policy.exclusive.filter(group => group.includes(queueId)).flat());
    if (violation.kind !== "target") violation.queueIds.forEach(id => block.add(id));
    block.delete(queueId);
    const branch = joinConditions([
      `project = ${project}`, `issuetype = ${type}`, priorityGuard, statusGuard, ...selectGuards,
      plan.scope.scopedComplement === false || `(${plan.scope.where})`,
      ...plan.queues.filter(q => block.has(q.id)).map(q => q.scopedComplement),
      ...plan.targets.filter(t => t.queueId === queueId && !t.expected).map(t => t.scopedComplement),
      violation.kind === "target" && target ? `(${target.where})` : true,
    ], true);
    if (typeof branch !== "string") return;
    body = `(${queue.where}) OR ${branch}`;
  } else {
    const other = plan.queues.find(q => q.id !== queueId && violation.queueIds.includes(q.id));
    const keep = other?.scopedComplement ?? target?.scopedComplement;
    if (keep === undefined) return;
    const branch = joinConditions([
      `project != ${project}`, `issuetype != ${type}`, priorityGuard, statusGuard, ...selectGuards, plan.scope.scopedComplement, keep,
      ...plan.targets.filter(t => t.queueId === queueId && t.expected).map(t => `(${t.where})`),
    ], false);
    if (typeof branch !== "string") return;
    body = `(${queue.where}) AND ${branch}`;
  }
  const jql = body + suffix;
  if (compile(jql, domain).test(witness.fields).match !== add) return;
  const result = compare(policy, queueId, jql);
  if (result.after.model.complete && !result.newFailures.length && !result.outsideScope.length) return jql;
}
