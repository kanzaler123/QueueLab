import {
  fingerprint, maxJqlLength,
  type Analysis, type Comparison, type Domain, type EngineOptions, type Fields, type Policy,
  type SelectField, type StatusOption, type Violation, type Witness,
} from "../contracts";
import { representsCase } from "./case";
import { compile, joinConditions, type CompiledQuery } from "./jql";

export { representsCase };

function prepare(policy: Policy) {
  const { domain } = policy;
  const scope = compile(policy.scope, domain);
  const queues = policy.queues.map(queue => ({ ...queue, ...compile(queue.jql, domain) }));
  const targets = policy.targets.map(target => ({ ...target, ...compile(target.when, domain) }));
  const business = queues.filter(queue => queue.role === "business").map(queue => queue.id);
  const fallback = queues.filter(queue => queue.role === "fallback").map(queue => queue.id);
  const queries: CompiledQuery[] = [scope, ...queues, ...targets];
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

function usedSelects(domain: Domain, queries: CompiledQuery[]) {
  return domain.selects?.filter(field => queries.some(query => query.selectIds.has(field.id))) ?? [];
}

export function referencedSelects(policy: Policy, candidate?: string) {
  if (!policy.domain.selects?.length) return [];
  const { queries } = prepare(policy);
  if (candidate) queries.push(compile(candidate, policy.domain));
  return usedSelects(policy.domain, queries);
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

function compressPriorities(domain: Domain, queries: CompiledQuery[]): (string | null)[] {
  const referenced = new Set(queries.flatMap(q => [...q.priorityIds]));
  const kept: (string | null)[] = [];
  let addedUnreferenced = false;
  for (const priority of domain.priorities) {
    if (referenced.has(priority.id)) kept.push(priority.id);
    else if (!addedUnreferenced) {
      kept.push(priority.id);
      addedUnreferenced = true;
    }
  }
  if (domain.includeEmptyPriority) kept.push(null);
  return kept;
}

function compressStatuses(statuses: StatusOption[], queries: CompiledQuery[]): StatusOption[] {
  if (!statuses.length) return [];
  const referenced = new Set(queries.flatMap(q => [...q.statusIds]));
  const useCategories = queries.some(q => q.statusCategoryUsed);
  const kept: StatusOption[] = [];
  const seenBuckets = new Set<string>();
  for (const status of statuses) {
    if (referenced.has(status.id)) {
      kept.push(status);
    } else {
      const bucket = useCategories ? `cat:${status.category?.id ?? ""}` : "unreferenced";
      if (!seenBuckets.has(bucket)) {
        seenBuckets.add(bucket);
        kept.push(status);
      }
    }
  }
  return kept;
}

function compressSelects(selects: SelectField[], queries: CompiledQuery[]): SelectField[] {
  return selects.map(field => {
    const referenced = new Set<string>();
    for (const q of queries) {
      const used = q.selectOptionIds.get(field.id);
      if (used) used.forEach(id => referenced.add(id));
    }
    const kept = [];
    let addedUnreferenced = false;
    for (const option of field.options) {
      if (referenced.has(option.id)) kept.push(option);
      else if (!addedUnreferenced) {
        kept.push(option);
        addedUnreferenced = true;
      }
    }
    return { ...field, options: kept };
  });
}

type ScanConfig = {
  domain: Domain;
  labels: string[];
  priorities: (string | null)[];
  statuses: StatusOption[];
  resolutions: boolean;
  selects: SelectField[];
  baseWidth: number;
  width: number;
  size: number;
  totalStates: number;
  limit: number;
  compressed: boolean;
  concreteStates: number;
  results: Analysis[];
};

function setupScan(plans: Plan[], options: EngineOptions): ScanConfig {
  const { domain } = plans[0].policy;
  const labels = [...new Set(plans.flatMap(plan => plan.labels))].sort();
  const queries = plans.flatMap(plan => plan.queries);
  const fullPriorities: (string | null)[] = domain.priorities.map(priority => priority.id);
  if (domain.includeEmptyPriority) fullPriorities.push(null);
  const fullStatuses = queries.some(q => q.fieldsUsed.has("statusId")) ? domain.statuses ?? [] : [];
  const resolutions = queries.some(q => q.fieldsUsed.has("resolutionId"));
  const fullSelects = usedSelects(domain, queries);

  const calcSize = (pCount: number, sCount: number, sel: SelectField[]) => {
    const bw = pCount * (sCount || 1) * (resolutions ? 2 : 1);
    const w = sel.reduce((total, field) => total * (field.options.length + 1), bw);
    return { baseWidth: bw, width: w, size: w ? w * 2 ** (labels.length + 1) : 0 };
  };

  const full = calcSize(fullPriorities.length, fullStatuses.length, fullSelects);
  const maxStates = options.maxStates ?? 2048;
  const compressMode = options.compress ?? "auto";

  let priorities = fullPriorities;
  let statuses = fullStatuses;
  let selects = fullSelects;
  let { baseWidth, width, size } = full;
  let compressed = false;

  if (compressMode !== "never" && (compressMode === "always" || full.size > maxStates)) {
    const cp = compressPriorities(domain, queries);
    const cs = compressStatuses(fullStatuses, queries);
    const csel = compressSelects(fullSelects, queries);
    const reduced = calcSize(cp.length, cs.length, csel);
    if (reduced.size < full.size && (compressMode === "always" || reduced.size <= maxStates)) {
      priorities = cp;
      statuses = cs;
      selects = csel;
      baseWidth = reduced.baseWidth;
      width = reduced.width;
      size = reduced.size;
      compressed = true;
    }
  }

  const totalStates = Number.isSafeInteger(size) ? size : Number.MAX_SAFE_INTEGER;
  const concreteStates = Number.isSafeInteger(full.size) ? full.size : Number.MAX_SAFE_INTEGER;
  const limit = Number.isSafeInteger(maxStates) ? Math.min(maxStates, totalStates) : 0;
  const domainFingerprint = fingerprint({ domain, labels, statuses: fullStatuses, resolutions, selects: fullSelects });
  const results: Analysis[] = plans.map(plan => ({
    domainFingerprint, witnesses: [], states: [],
    model: {
      status: "UNKNOWN", complete: false, exploredStates: 0, totalStates,
      ...(compressed ? { compressed: true, concreteStates } : {}),
      assumptions: [
        ...domain.assumptions,
        "Label matching ignores case. OTHER means one or more unreferenced labels.",
        ...(selects.length ? ["Single-select fields use the available options plus empty. Historical options may differ."] : []),
        ...(statuses.length || resolutions ? ["Status and resolution combinations may be unreachable in the actual workflow."] : []),
        ...(compressed ? [`Observationally equivalent unreferenced values were merged (${totalStates} quotient classes covering ${concreteStates} concrete combinations).`] : []),
      ],
      unsupported: [...plan.unsupported],
    },
  }));
  return {
    domain, labels, priorities, statuses, resolutions, selects,
    baseWidth, width, size, totalStates, limit, compressed, concreteStates, results,
  };
}

type VisitFn = (
  fields: Fields,
  states: Witness[],
  probeOutside: boolean,
  anchorPriority: string | null | undefined,
  anchorStatus: string | undefined,
) => void;

function stepScan(cfg: ScanConfig, plans: Plan[], explored: number, visit?: VisitFn) {
  const { domain, labels, priorities, statuses, resolutions, selects, baseWidth, width, size, limit, results } = cfg;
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
  if (inScope !== "unknown") {
    visit?.(fields, states, !selects.length || size <= limit, priorities[0], statuses[0]?.id);
  }
}

function finishScan(cfg: ScanConfig, explored: number, options: EngineOptions) {
  const { results, size, totalStates, width, labels } = cfg;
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

function scan(plans: Plan[], options: EngineOptions, visit?: VisitFn) {
  const cfg = setupScan(plans, options);
  let explored = 0;
  while (explored < cfg.limit && !options.signal?.aborted) {
    stepScan(cfg, plans, explored, visit);
    explored++;
    options.onProgress?.(explored, cfg.totalStates);
  }
  return finishScan(cfg, explored, options);
}

const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function scanAsync(plans: Plan[], options: EngineOptions, visit?: VisitFn) {
  const cfg = setupScan(plans, options);
  let explored = 0;
  const chunk = 128;
  while (explored < cfg.limit && !options.signal?.aborted) {
    const end = Math.min(explored + chunk, cfg.limit);
    while (explored < end && !options.signal?.aborted) {
      stepScan(cfg, plans, explored, visit);
      explored++;
    }
    options.onProgress?.(explored, cfg.totalStates);
    if (explored < cfg.limit && !options.signal?.aborted) await yieldTurn();
  }
  return finishScan(cfg, explored, options);
}

export function check(policy: Policy, options: EngineOptions = {}): Analysis {
  return scan([prepare(policy)], options)[0];
}

export async function checkAsync(policy: Policy, options: EngineOptions = {}): Promise<Analysis> {
  return (await scanAsync([prepare(policy)], options))[0];
}

function difference(left: Witness, right: Witness, output: Witness[]) {
  const violations = left.violations.filter(a => !right.violations.some(b =>
    a.kind === b.kind && a.queueIds.every((id, i) => id === b.queueIds[i]) &&
    (a.kind !== "target" || a.message === b.message)));
  if (violations.length) output.push({ ...left, violations });
}

function buildComparison(policy: Policy, queueId: string, jql: string, options: EngineOptions) {
  const original = prepare(policy);
  const edited = prepare({ ...policy, queues: policy.queues.map(q => q.id === queueId ? { ...q, jql } : q) });
  const source = original.queues.find(q => q.id === queueId);
  const candidate = edited.queues.find(q => q.id === queueId);
  if (!source || !candidate) throw new Error("Select an existing queue to compare.");
  const added: Fields[] = [], removed: Fields[] = [], outsideScope: Fields[] = [];
  const newFailures: Witness[] = [], resolved: Witness[] = [];
  const maxOutsideScope = options.maxOutsideScope ?? 200;
  let outsideScopeCount = 0;

  const inspectOutside = (fields: Fields) => {
    const a = source.test(fields).match;
    const b = candidate.test(fields).match;
    if (a !== "unknown" && b !== "unknown" && a !== b) {
      outsideScopeCount++;
      if (outsideScope.length < maxOutsideScope) outsideScope.push(fields);
    }
  };
  const projectId = policy.domain.project.id === "OTHER" ? "OTHER_1" : "OTHER";
  const otherTypes = new Set([...source.issueTypes, ...candidate.issueTypes, "OTHER"]);
  otherTypes.delete(policy.domain.issueType.id);
  let otherPriority = "OTHER";
  while (policy.domain.priorities.some(p => p.id === otherPriority)) otherPriority += "_";
  const additional: (string | null)[] = [otherPriority];
  if (!policy.domain.includeEmptyPriority) additional.push(null);

  const visit: VisitFn = (fields, [a, b], probeOutside, anchorPriority, anchorStatus) => {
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
    if (fields.priorityId === anchorPriority) {
      for (const priorityId of additional) {
        const probe = { ...fields, priorityId };
        inspectOutside(probe);
        probes.push(probe);
      }
    }
    if (fields.statusId && fields.statusId === anchorStatus) {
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
  };

  const finalize = ([before, after]: Analysis[]): Comparison => {
    const safe = before.model.complete && after.model.status === "PASS_MODEL" && outsideScopeCount === 0;
    return {
      before, after, added, removed, outsideScope,
      ...(outsideScopeCount !== outsideScope.length ? { outsideScopeCount } : {}),
      newFailures, resolved, safe,
    };
  };

  return { plans: [original, edited], visit, finalize };
}

export function compare(policy: Policy, queueId: string, jql: string, options: EngineOptions = {}): Comparison {
  const { plans, visit, finalize } = buildComparison(policy, queueId, jql, options);
  return finalize(scan(plans, options, visit));
}

export async function compareAsync(policy: Policy, queueId: string, jql: string, options: EngineOptions = {}): Promise<Comparison> {
  const { plans, visit, finalize } = buildComparison(policy, queueId, jql, options);
  return finalize(await scanAsync(plans, options, visit));
}

function jqlLiteral(id: string) {
  return /^\d+$/.test(id) ? id : JSON.stringify(id);
}

function flatten(expr: string): string {
  let text = expr.trim();
  // Remove redundant outer parentheses if balanced across entire string
  while (text.startsWith("(") && text.endsWith(")")) {
    let depth = 0;
    let balanced = true;
    let quote: string | null = null;
    for (let i = 0; i < text.length - 1; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === "\\" && i + 1 < text.length) { i++; continue; }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
        if (depth === 0) { balanced = false; break; }
      }
    }
    if (!balanced) break;
    text = text.slice(1, -1).trim();
  }
  return text;
}

function splitTopLevel(expr: string, keyword: "AND" | "OR"): string[] {
  const clean = flatten(expr);
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  const token = ` ${keyword} `;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (ch === "\\" && i + 1 < clean.length) { i++; continue; }
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
    } else if (depth === 0 && clean.slice(i, i + token.length).toUpperCase() === token) {
      parts.push(clean.slice(start, i).trim());
      i += token.length - 1;
      start = i + 1;
    }
  }
  parts.push(clean.slice(start).trim());
  return parts;
}

function simplifyAdd(queueWhere: string, branchParts: (string | boolean)[], includeEmptyPriority: boolean): string[] {
  const candidates: string[] = [];
  const rawBranch = joinConditions(branchParts, true);
  if (typeof rawBranch !== "string") return candidates;
  const raw = `(${queueWhere}) OR ${rawBranch}`;

  // Build cleaner version: flatten nested ORs, drop contradictory priority IS EMPTY when priority is non-empty,
  // and factor out common project/issuetype prefix shared by queueWhere and branch.
  const cleanedParts = branchParts.map(part => {
    if (typeof part !== "string") return part;
    const orTerms = splitTopLevel(part, "OR").flatMap(t => splitTopLevel(t, "OR"));
    if (orTerms.length <= 1) return part;
    const filtered = includeEmptyPriority ? orTerms : orTerms.filter(t => !/^priority\s+is\s+empty$/i.test(flatten(t)));
    return joinConditions(filtered.length ? filtered : orTerms, false);
  });

  const queueAnd = splitTopLevel(queueWhere, "AND");
  const cleanBranchStr = joinConditions(cleanedParts, true);
  if (typeof cleanBranchStr === "string") {
    const branchAnd = splitTopLevel(cleanBranchStr, "AND");
    const common: string[] = [];
    const restQueue: string[] = [];
    const branchSet = new Set(branchAnd.map(t => t.toLowerCase()));
    for (const term of queueAnd) {
      if (branchSet.has(term.toLowerCase())) common.push(term);
      else restQueue.push(term);
    }
    const commonSet = new Set(common.map(t => t.toLowerCase()));
    const restBranch = branchAnd.filter(t => !commonSet.has(t.toLowerCase()));

    if (common.length && restQueue.length && restBranch.length) {
      const qTail = restQueue.length === 1 ? restQueue[0] : `(${restQueue.join(" AND ")})`;
      const bTail = restBranch.length === 1 ? restBranch[0] : `(${restBranch.join(" AND ")})`;
      const factored = `${common.join(" AND ")} AND (${qTail} OR ${bTail})`;
      candidates.push(factored);

      // Also attempt removing redundant disjuncts inside bTail already implied by qTail
      if (restQueue.length === 1 && restBranch.length === 2) {
        const lastOr = splitTopLevel(restBranch[1], "OR");
        if (lastOr.length > 1) {
          const pruned = lastOr.filter(t => flatten(t).toLowerCase() !== flatten(restQueue[0]).toLowerCase());
          if (pruned.length && pruned.length < lastOr.length) {
            const inner = pruned.length === 1 ? pruned[0] : `(${pruned.join(" OR ")})`;
            candidates.push(`${common.join(" AND ")} AND (${qTail} OR (${restBranch[0]} AND ${inner}))`);
          }
        }
      }
    }
    const cleanFull = `(${queueWhere}) OR ${cleanBranchStr}`;
    if (cleanFull !== raw) candidates.push(cleanFull);
  }

  candidates.push(raw);
  return [...new Set(candidates)].sort((a, b) => a.length - b.length);
}

export function suggest(policy: Policy, queueId: string, witness: Witness): string | undefined {
  const plan = prepare(policy);
  const { domain } = policy;
  const queue = plan.queues.find(q => q.id === queueId);
  if (!queue || plan.unsupported.length || plan.scope.test(witness.fields).match !== true) return;
  const current = assess(plan, witness.fields);
  const violation = current.violations.find(item => item.queueIds.includes(queueId));
  if (!violation) return;

  const project = jqlLiteral(domain.project.id);
  const type = jqlLiteral(domain.issueType.id);
  const suffix = queue.order ? ` ${queue.order}` : "";
  const target = plan.targets.find(t => t.queueId === queueId && t.test(witness.fields).match === true &&
    current.matches[queueId].match === !t.expected);
  const add = current.matches[queueId].match === false;
  const priorities = domain.priorities.map(p => jqlLiteral(p.id)).join(", ");
  const priorityGuard = joinConditions([
    `priority ${add ? "" : "NOT "}IN (${priorities})`,
    domain.includeEmptyPriority === add ? "priority IS EMPTY" : false,
  ], false);
  const statusGuard = domain.statuses?.length && plan.queries.some(q => q.fieldsUsed.has("statusId"))
    ? `status ${add ? "" : "NOT "}IN (${domain.statuses.map(s => jqlLiteral(s.id)).join(", ")})` : add;
  const selectGuards = usedSelects(domain, plan.queries).map(field => {
    const key = `cf[${field.id}]`;
    const ids = field.options.map(option => jqlLiteral(option.id)).join(", ");
    return add ? `(${key} IN (${ids}) OR ${key} IS EMPTY)` : `${key} NOT IN (${ids})`;
  });

  let candidates: string[] = [];
  if (add) {
    const block = new Set(policy.exclusive.filter(group => group.includes(queueId)).flat());
    if (violation.kind !== "target") violation.queueIds.forEach(id => block.add(id));
    block.delete(queueId);
    const branchParts: (string | boolean)[] = [
      `project = ${project}`, `issuetype = ${type}`, priorityGuard, statusGuard, ...selectGuards,
      plan.scope.scopedComplement === false || `(${plan.scope.where})`,
      ...plan.queues.filter(q => block.has(q.id)).map(q => q.scopedComplement),
      ...plan.targets.filter(t => t.queueId === queueId && !t.expected).map(t => t.scopedComplement),
      violation.kind === "target" && target ? `(${target.where})` : true,
    ];
    candidates = simplifyAdd(queue.where, branchParts, domain.includeEmptyPriority);
  } else {
    const overlapQueueIds = new Set(
      current.violations
        .filter(v => v.kind === "overlap" && v.queueIds.includes(queueId))
        .flatMap(v => v.queueIds.filter(id => id !== queueId)),
    );
    const others = plan.queues.filter(q => overlapQueueIds.has(q.id));
    const keepTerms: (string | boolean)[] = others.length
      ? others.map(q => q.scopedComplement)
      : target ? [target.scopedComplement] : [];
    if (!keepTerms.length) return;
    const keep = joinConditions(keepTerms, true);
    const branch = joinConditions([
      `project != ${project}`, `issuetype != ${type}`, priorityGuard, statusGuard, ...selectGuards, plan.scope.scopedComplement, keep,
      ...plan.targets.filter(t => t.queueId === queueId && t.expected).map(t => `(${t.where})`),
    ], false);
    if (typeof branch !== "string") return;
    candidates = [`(${queue.where}) AND ${branch}`];
  }

  for (const body of candidates) {
    const jql = body + suffix;
    if (jql.length > maxJqlLength) continue;
    if (compile(jql, domain).test(witness.fields).match !== add) continue;
    const result = compare(policy, queueId, jql);
    if (result.after.model.complete && !result.newFailures.length && (result.outsideScopeCount ?? result.outsideScope.length) === 0) {
      return jql;
    }
  }
  if (candidates.length && candidates.every(body => body.length + suffix.length > maxJqlLength)) {
    throw new Error(`The suggested JQL exceeds ${maxJqlLength} characters. Shorten the filter or edit the candidate manually.`);
  }
}
