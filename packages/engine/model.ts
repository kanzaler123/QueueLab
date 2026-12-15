import {
  fingerprint, maxJqlLength,
  type Analysis, type Comparison, type Domain, type EngineOptions, type Evaluation, type Fields, type Policy,
  type SelectField, type StatusOption, type Truth, type Violation, type Witness,
} from "../contracts";
import { representsCase } from "./case";
import { compile, joinConditions, type CompiledQuery } from "./jql";

export { representsCase };

type CompiledQueue = Policy["queues"][number] & CompiledQuery;
type CompiledTarget = Policy["targets"][number] & CompiledQuery;

type Plan = {
  policy: Policy;
  queues: CompiledQueue[];
  queueIds: string[];
  business: string[];
  businessIdx: number[];
  fallback: string[];
  fallbackIdx: number[];
  exclusiveIdx: number[][];
  exclusivePairs: { i: number; j: number; violation: Violation }[];
  scope: CompiledQuery;
  targets: CompiledTarget[];
  targetQueueIdx: number[];
  targetViolations: Violation[];
  covFallbackViolation: Violation;
  covNoneViolation: Violation;
  fallbackViolation: Violation;
  labels: string[];
  unsupported: string[];
  queries: CompiledQuery[];
};

function buildPlan(policy: Policy, scope: CompiledQuery, queues: CompiledQueue[], targets: CompiledTarget[]): Plan {
  const { domain } = policy;
  const business: string[] = [];
  const businessIdx: number[] = [];
  const fallback: string[] = [];
  const fallbackIdx: number[] = [];
  const queueIds = new Array<string>(queues.length);
  const idToIndex = new Map<string, number>();
  for (let i = 0; i < queues.length; i++) {
    const q = queues[i];
    queueIds[i] = q.id;
    idToIndex.set(q.id, i);
    if (q.role === "business") { business.push(q.id); businessIdx.push(i); }
    else if (q.role === "fallback") { fallback.push(q.id); fallbackIdx.push(i); }
  }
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
  if (idToIndex.size !== queues.length) unsupported.push("Queue IDs must be unique.");
  if (policy.coverage && !business.length) unsupported.push("Select a business queue for coverage.");
  if (policy.requireFallback && !fallback.length) unsupported.push("Select a fallback queue.");
  if (targets.some(target => !idToIndex.has(target.queueId))) unsupported.push("A target refers to a missing queue.");
  if (policy.exclusive.some(group => group.length < 2 || group.some(id => !idToIndex.has(id)) || new Set(group).size !== group.length)) {
    unsupported.push("An exclusive group needs at least two distinct, existing queues.");
  }
  if (!policy.coverage && !policy.requireFallback && !policy.exclusive.length && !targets.length) {
    unsupported.push("Add a model assertion.");
  }

  const exclusiveIdx: number[][] = [];
  const exclusivePairs: { i: number; j: number; violation: Violation }[] = [];
  for (const group of policy.exclusive) {
    const seen = new Set<number>();
    const idxs: number[] = [];
    for (const id of group) {
      const idx = idToIndex.get(id);
      if (idx !== undefined && !seen.has(idx)) {
        seen.add(idx);
        idxs.push(idx);
      }
    }
    exclusiveIdx.push(idxs);
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        exclusivePairs.push({
          i: idxs[a],
          j: idxs[b],
          violation: { kind: "overlap", queueIds: [queueIds[idxs[a]], queueIds[idxs[b]]], message: "Mutually exclusive queues match together." },
        });
      }
    }
  }

  const targetQueueIdx = new Array<number>(targets.length);
  const targetViolations = new Array<Violation>(targets.length);
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const qIdx = idToIndex.get(target.queueId) ?? -1;
    targetQueueIdx[i] = qIdx;
    const name = qIdx >= 0 ? queues[qIdx].name : "";
    targetViolations[i] = {
      kind: "target",
      queueIds: [target.queueId],
      message: `${name} must ${target.expected ? "" : "not "}match when ${target.where}.`,
    };
  }

  const covFallbackViolation: Violation = {
    kind: "coverage", queueIds: business, message: "Only fallback coverage. No business queue matches.",
  };
  const covNoneViolation: Violation = {
    kind: "coverage", queueIds: business, message: "No business queue matches.",
  };
  const fallbackViolation: Violation = {
    kind: "fallback", queueIds: fallback, message: "No fallback queue matches.",
  };

  return {
    policy, queues, queueIds, business, businessIdx, fallback, fallbackIdx,
    exclusiveIdx, exclusivePairs, scope, targets, targetQueueIdx, targetViolations,
    covFallbackViolation, covNoneViolation, fallbackViolation, labels, unsupported, queries,
  };
}

function prepare(policy: Policy): Plan {
  const { domain } = policy;
  const scope = compile(policy.scope, domain);
  const queues = policy.queues.map(queue => ({ ...queue, ...compile(queue.jql, domain) }));
  const targets = policy.targets.map(target => ({ ...target, ...compile(target.when, domain) }));
  return buildPlan(policy, scope, queues, targets);
}

function prepareEdited(original: Plan, queueId: string, jql: string, precompiled?: CompiledQuery): Plan {
  const { policy } = original;
  const editedPolicy: Policy = { ...policy, queues: policy.queues.map(q => q.id === queueId ? { ...q, jql } : q) };
  const compiled = precompiled ?? compile(jql, policy.domain);
  const queues = original.queues.map(q => q.id === queueId ? { ...q, jql, ...compiled } : q);
  return buildPlan(editedPolicy, original.scope, queues, original.targets);
}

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

function assessWithEvals(plan: Plan, fields: Fields, queueEvals: Evaluation[], targetMatches: Truth[]): Witness {
  const { policy, queueIds, businessIdx, fallbackIdx, exclusivePairs, targets, targetQueueIdx, targetViolations } = plan;
  const matches: Record<string, Evaluation> = {};
  for (let i = 0; i < queueIds.length; i++) matches[queueIds[i]] = queueEvals[i];

  let missedBusiness = businessIdx.length > 0;
  for (let i = 0; i < businessIdx.length; i++) {
    if (queueEvals[businessIdx[i]].match !== false) { missedBusiness = false; break; }
  }
  let missedFallback = fallbackIdx.length > 0;
  let anyFallbackHit = false;
  for (let i = 0; i < fallbackIdx.length; i++) {
    const m = queueEvals[fallbackIdx[i]].match;
    if (m !== false) missedFallback = false;
    if (m === true) anyFallbackHit = true;
  }

  const violations: Violation[] = [];
  const fallbackOnly = missedBusiness && anyFallbackHit;
  if (policy.coverage && missedBusiness) {
    violations.push(fallbackOnly ? plan.covFallbackViolation : plan.covNoneViolation);
  }
  if (policy.requireFallback && missedFallback) {
    violations.push(plan.fallbackViolation);
  }
  for (let p = 0; p < exclusivePairs.length; p++) {
    const pair = exclusivePairs[p];
    if (queueEvals[pair.i].match === true && queueEvals[pair.j].match === true) {
      violations.push(pair.violation);
    }
  }
  for (let t = 0; t < targets.length; t++) {
    const qIdx = targetQueueIdx[t];
    if (qIdx >= 0 && targetMatches[t] === true && queueEvals[qIdx].match === !targets[t].expected) {
      violations.push(targetViolations[t]);
    }
  }
  return { fields, matches, violations, fallbackOnly, jiraStatus: "NOT_CHECKED" };
}

function assess(plan: Plan, fields: Fields): Witness {
  const queueEvals = new Array<Evaluation>(plan.queues.length);
  for (let i = 0; i < plan.queues.length; i++) queueEvals[i] = plan.queues[i].test(fields);
  const targetMatches = new Array<Truth>(plan.targets.length);
  for (let i = 0; i < plan.targets.length; i++) targetMatches[i] = plan.targets[i].testMatch(fields);
  return assessWithEvals(plan, fields, queueEvals, targetMatches);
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

type QueryRunner = {
  evalAt: (fields: Fields, explored: number, pIdx: number, sIdx: number, rIdx: number, selIdx: number[], mask: number) => Evaluation;
  matchAt: (fields: Fields, explored: number, pIdx: number, sIdx: number, rIdx: number, selIdx: number[], mask: number) => Truth;
};

function makeRunner(
  q: CompiledQuery,
  numP: number,
  numS: number,
  resolutions: boolean,
  selectSizes: number[],
  selectIdToIdx: Map<string, number>,
  labelToIdx: Map<string, number>,
  limit: number,
  sharedPlans: boolean,
): QueryRunner {
  const useP = numP > 1 && q.fieldsUsed.has("priorityId");
  const useS = numS > 1 && q.fieldsUsed.has("statusId");
  const useR = resolutions && q.fieldsUsed.has("resolutionId");
  const selDims: number[] = [];
  if (q.selectIds.size > 0) {
    for (const id of q.selectIds) {
      const idx = selectIdToIdx.get(id);
      if (idx !== undefined) selDims.push(idx);
    }
  }
  const useLabels = q.fieldsUsed.has("labels");
  const labelDims: number[] = [];
  let canTable = true;
  let tableSize = 1;
  if (useP) tableSize *= numP;
  if (useS) tableSize *= numS;
  if (useR) tableSize *= 2;
  for (let i = 0; i < selDims.length; i++) tableSize *= selectSizes[selDims[i]];
  if (useLabels) {
    if (q.labels.length > 12) {
      canTable = false;
    } else {
      for (let i = 0; i < q.labels.length; i++) {
        const idx = labelToIdx.get(q.labels[i]);
        if (idx === undefined) { canTable = false; break; }
        labelDims.push(idx);
      }
      if (canTable) tableSize *= (1 << (labelDims.length + 1));
    }
  }

  if (canTable && tableSize === 1) {
    let cachedEval: Evaluation | undefined;
    let cachedMatch: Truth | undefined;
    return {
      evalAt(fields) {
        if (cachedEval === undefined) {
          cachedEval = q.test(fields);
          cachedMatch = cachedEval.match;
        }
        return cachedEval;
      },
      matchAt(fields) {
        if (cachedMatch === undefined) cachedMatch = q.testMatch(fields);
        return cachedMatch;
      },
    };
  }

  if (canTable && tableSize <= 4096 && (tableSize < limit || (sharedPlans && tableSize <= limit))) {
    const evalTable = new Array<Evaluation | undefined>(tableSize);
    const matchTable = new Uint8Array(tableSize); // 0=empty, 1=false, 2=true, 3=unknown
    const computeKey = (pIdx: number, sIdx: number, rIdx: number, selIdx: number[], mask: number): number => {
      let key = 0;
      if (useP) key = pIdx;
      if (useS) key = key * numS + sIdx;
      if (useR) key = (key << 1) | rIdx;
      for (let i = 0; i < selDims.length; i++) {
        const d = selDims[i];
        key = key * selectSizes[d] + selIdx[d];
      }
      if (useLabels) {
        key = (key << 1) | (mask !== 0 ? 1 : 0);
        for (let i = 0; i < labelDims.length; i++) {
          const bitIdx = labelDims[i];
          const bit = bitIdx < 30 ? ((mask >>> (bitIdx + 1)) & 1) : (Math.floor(mask / 2 ** (bitIdx + 1)) % 2);
          key = (key << 1) | bit;
        }
      }
      return key;
    };
    return {
      evalAt(fields, _explored, pIdx, sIdx, rIdx, selIdx, mask) {
        const key = computeKey(pIdx, sIdx, rIdx, selIdx, mask);
        let ev = evalTable[key];
        if (ev === undefined) {
          ev = q.test(fields);
          evalTable[key] = ev;
          matchTable[key] = ev.match === true ? 2 : ev.match === false ? 1 : 3;
        }
        return ev;
      },
      matchAt(fields, _explored, pIdx, sIdx, rIdx, selIdx, mask) {
        const key = computeKey(pIdx, sIdx, rIdx, selIdx, mask);
        let code = matchTable[key];
        if (code === 0) {
          const m = q.testMatch(fields);
          code = m === true ? 2 : m === false ? 1 : 3;
          matchTable[key] = code;
        }
        return code === 2 ? true : code === 1 ? false : "unknown";
      },
    };
  }

  if (sharedPlans) {
    let lastEvalAt = -1;
    let lastEval: Evaluation | undefined;
    let lastMatchAt = -1;
    let lastMatch: Truth = "unknown";
    return {
      evalAt(fields, explored) {
        if (lastEvalAt !== explored) {
          lastEval = q.test(fields);
          lastEvalAt = explored;
          lastMatch = lastEval.match;
          lastMatchAt = explored;
        }
        return lastEval!;
      },
      matchAt(fields, explored) {
        if (lastMatchAt !== explored) {
          lastMatch = q.testMatch(fields);
          lastMatchAt = explored;
        }
        return lastMatch;
      },
    };
  }

  return {
    evalAt: fields => q.test(fields),
    matchAt: fields => q.testMatch(fields),
  };
}

type PlanRunners = {
  scope: QueryRunner;
  queues: QueryRunner[];
  targets: QueryRunner[];
};

type ScanDimensions = {
  domain: Domain;
  labels: string[];
  priorities: (string | null)[];
  statuses: StatusOption[];
  resolutions: boolean;
  selects: SelectField[];
  selectSizes: number[];
  baseWidth: number;
  width: number;
  size: number;
  totalStates: number;
  limit: number;
  compressed: boolean;
  concreteStates: number;
  fullStatuses: StatusOption[];
  fullSelects: SelectField[];
};

function computeDimensions(plans: Plan[], options: EngineOptions): ScanDimensions {
  const { domain } = plans[0].policy;
  const labelSet = new Set<string>();
  for (let p = 0; p < plans.length; p++) {
    const ls = plans[p].labels;
    for (let i = 0; i < ls.length; i++) labelSet.add(ls[i]);
  }
  const labels = [...labelSet].sort();
  const queries = plans.length === 1 ? plans[0].queries : plans.flatMap(plan => plan.queries);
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
  const selectSizes = selects.map(f => f.options.length + 1);
  return {
    domain, labels, priorities, statuses, resolutions, selects, selectSizes,
    baseWidth, width, size, totalStates, limit, compressed, concreteStates, fullStatuses, fullSelects,
  };
}

function buildPlanRunners(plans: Plan[], dims: ScanDimensions): PlanRunners[] {
  const { labels, priorities, statuses, resolutions, selects, selectSizes, limit } = dims;
  const labelToIdx = new Map<string, number>();
  for (let i = 0; i < labels.length; i++) labelToIdx.set(labels[i], i);
  const selectIdToIdx = new Map<string, number>();
  for (let i = 0; i < selects.length; i++) selectIdToIdx.set(selects[i].id, i);
  const sharedPlans = plans.length > 1;
  const runnerCache = new Map<CompiledQuery, QueryRunner>();
  const getRunner = (q: CompiledQuery) => {
    let r = runnerCache.get(q);
    if (!r) {
      r = makeRunner(q, priorities.length, statuses.length, resolutions, selectSizes, selectIdToIdx, labelToIdx, limit, sharedPlans);
      runnerCache.set(q, r);
    }
    return r;
  };
  return plans.map(plan => ({
    scope: getRunner(plan.scope),
    queues: plan.queues.map(getRunner),
    targets: plan.targets.map(getRunner),
  }));
}

type ScanConfig = ScanDimensions & {
  results: Analysis[];
  planRunners: PlanRunners[];
  uncertain: Map<string, string>[];
  scopeUncertain?: string;
  selIdxScratch: number[];
  queueEvalsScratch: Evaluation[];
  targetMatchesScratch: Truth[];
  cachedMask: number;
  cachedLabels: string[];
};

function setupScan(plans: Plan[], options: EngineOptions): ScanConfig {
  const dims = computeDimensions(plans, options);
  const { domain, labels, statuses, resolutions, selects, totalStates, compressed, concreteStates, fullStatuses, fullSelects } = dims;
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
  const planRunners = buildPlanRunners(plans, dims);
  const maxQ = plans.reduce((m, p) => Math.max(m, p.queues.length), 0);
  const maxT = plans.reduce((m, p) => Math.max(m, p.targets.length), 0);
  return {
    ...dims, results, planRunners,
    uncertain: plans.map(() => new Map<string, string>()),
    selIdxScratch: new Array<number>(selects.length),
    queueEvalsScratch: new Array<Evaluation>(maxQ),
    targetMatchesScratch: new Array<Truth>(maxT),
    cachedMask: -1,
    cachedLabels: [],
  };
}

type VisitFn = (
  fields: Fields,
  states: Witness[],
  probeOutside: boolean,
  anchorPriority: string | null | undefined,
  anchorStatus: string | undefined,
  pIdx: number,
  sIdx: number,
  rIdx: number,
  selIdx: number[],
  mask: number,
) => void;

function decodeLabels(labels: string[], mask: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < labels.length; i++) {
    const bit = i < 30 ? ((mask >>> (i + 1)) & 1) : (Math.floor(mask / 2 ** (i + 1)) % 2);
    if (bit === 1) out.push(labels[i]);
  }
  return out;
}

function stepScan(cfg: ScanConfig, plans: Plan[], explored: number, visit?: VisitFn) {
  const {
    domain, labels, priorities, statuses, resolutions, selects, selectSizes,
    baseWidth, width, size, limit, results, planRunners, selIdxScratch,
    queueEvalsScratch, targetMatchesScratch,
  } = cfg;
  const pLen = priorities.length;
  const sLen = statuses.length;
  const mask = Math.floor(explored / width);
  const pIdx = explored % pLen;
  const workflow = Math.floor(explored / pLen);
  const sIdx = sLen ? workflow % sLen : 0;
  const rIdx = resolutions ? Math.floor(workflow / (sLen || 1)) % 2 : 0;

  let selectIds: Record<string, string | null> | undefined;
  if (selects.length) {
    let slot = Math.floor(explored / baseWidth);
    selectIds = {};
    for (let k = 0; k < selects.length; k++) {
      const count = selectSizes[k];
      const idx = slot % count;
      selIdxScratch[k] = idx;
      selectIds[selects[k].id] = selects[k].options[idx]?.id ?? null;
      slot = Math.floor(slot / count);
    }
  }

  if (mask !== cfg.cachedMask) {
    cfg.cachedMask = mask;
    cfg.cachedLabels = decodeLabels(labels, mask);
  }
  const stateLabels = cfg.cachedLabels.length === 0 ? [] : cfg.cachedLabels.slice();
  const otherLabel = mask % 2 === 1;

  let fields: Fields;
  if (!selectIds && !sLen && !resolutions) {
    fields = {
      projectId: domain.project.id,
      issueTypeId: domain.issueType.id,
      priorityId: priorities[pIdx],
      labels: stateLabels,
      otherLabel,
    };
  } else {
    fields = { projectId: domain.project.id, issueTypeId: domain.issueType.id };
    if (selectIds) fields.selectIds = selectIds;
    if (sLen) fields.statusId = statuses[sIdx].id;
    if (resolutions) fields.resolutionId = rIdx ? "RESOLVED" : null;
    fields.priorityId = priorities[pIdx];
    fields.labels = stateLabels;
    fields.otherLabel = otherLabel;
  }

  const inScope = planRunners[0].scope.matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
  if (inScope === true) {
    const states = visit ? new Array<Witness>(plans.length) : undefined;
    for (let i = 0; i < plans.length; i++) {
      const plan = plans[i];
      const runners = planRunners[i];
      const qLen = plan.queues.length;
      for (let q = 0; q < qLen; q++) {
        const ev = runners.queues[q].evalAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
        queueEvalsScratch[q] = ev;
        if (ev.match === "unknown" && !plan.queues[q].unsupported.length && !cfg.uncertain[i].has(plan.queues[q].id)) {
          cfg.uncertain[i].set(plan.queues[q].id, `${plan.queues[q].name} · ${ev.reasons[0] ?? "Uncertain evaluation."}`);
        }
      }
      const tLen = plan.targets.length;
      for (let t = 0; t < tLen; t++) {
        const tm = runners.targets[t].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
        targetMatchesScratch[t] = tm;
        if (tm === "unknown" && !plan.targets[t].unsupported.length && !cfg.uncertain[i].has(`target:${t}`)) {
          const reason = plan.targets[t].test(fields).reasons[0] ?? "Uncertain evaluation.";
          cfg.uncertain[i].set(`target:${t}`, `Target ${t + 1} · ${reason}`);
        }
      }
      const state = assessWithEvals(plan, fields, queueEvalsScratch, targetMatchesScratch);
      results[i].states.push(state);
      if (state.violations.length) results[i].witnesses.push(state);
      if (states) states[i] = state;
    }
    if (visit) visit(fields, states!, !selects.length || size <= limit, priorities[0], statuses[0]?.id, pIdx, sIdx, rIdx, selIdxScratch, mask);
  } else if (inScope === "unknown") {
    if (!plans[0].scope.unsupported.length && !cfg.scopeUncertain) {
      const reason = plans[0].scope.test(fields).reasons[0] ?? "Uncertain evaluation.";
      cfg.scopeUncertain = `Scope · ${reason}`;
    }
  } else if (visit) {
    visit(fields, [], !selects.length || size <= limit, priorities[0], statuses[0]?.id, pIdx, sIdx, rIdx, selIdxScratch, mask);
  }
}

function finishScan(cfg: ScanConfig, explored: number, options: EngineOptions) {
  const { results, size, totalStates, width, labels, uncertain, scopeUncertain } = cfg;
  for (let i = 0; i < results.length; i++) {
    const { model, states, witnesses } = results[i];
    model.exploredStates = explored;
    if (scopeUncertain) model.unsupported.push(scopeUncertain);
    for (const reason of uncertain[i].values()) model.unsupported.push(reason);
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
  const { limit } = cfg;
  const signal = options.signal;
  const onProgress = options.onProgress;
  let explored = 0;
  if (!signal && !onProgress) {
    while (explored < limit) {
      stepScan(cfg, plans, explored, visit);
      explored++;
    }
  } else {
    while (explored < limit && !signal?.aborted) {
      stepScan(cfg, plans, explored, visit);
      explored++;
      onProgress?.(explored, cfg.totalStates);
    }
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

type OutsideProber = {
  checkSimple: (
    fields: Fields,
    pIdx: number,
    sIdx: number,
    rIdx: number,
    selIdx: number[],
    mask: number,
    onDiff: (variant: number) => boolean, // returns true to abort early
    onUnknown: (sourceUnknown: boolean, candidateUnknown: boolean) => boolean,
  ) => boolean; // returns true if aborted
  checkAnchorSimple: (
    fields: Fields,
    sIdx: number,
    rIdx: number,
    selIdx: number[],
    mask: number,
    onDiff: (variant: number) => boolean,
    onUnknown: (sourceUnknown: boolean, candidateUnknown: boolean) => boolean,
  ) => boolean;
};

const SOURCE_UNKNOWN_BIT = 1 << 30;
const CANDIDATE_UNKNOWN_BIT = 1 << 31;
const DIFF_BITS_MASK = 0x1fffffff;

function makeOutsideProber(
  source: CompiledQuery,
  candidate: CompiledQuery,
  dims: ScanDimensions,
  otherProjectId: string,
  otherTypes: string[],
  additional: (string | null)[],
): OutsideProber | null {
  const { labels, priorities, statuses, resolutions, selects, selectSizes, limit } = dims;
  const simpleCount = 1 + 2 * otherTypes.length;
  const anchorCount = additional.length + (1 + additional.length) * simpleCount;
  if (simpleCount > 29) return null;

  const labelToIdx = new Map<string, number>();
  for (let i = 0; i < labels.length; i++) labelToIdx.set(labels[i], i);
  const selectIdToIdx = new Map<string, number>();
  for (let i = 0; i < selects.length; i++) selectIdToIdx.set(selects[i].id, i);

  const useP = priorities.length > 1 && (source.fieldsUsed.has("priorityId") || candidate.fieldsUsed.has("priorityId"));
  const useS = statuses.length > 1 && (source.fieldsUsed.has("statusId") || candidate.fieldsUsed.has("statusId"));
  const useR = resolutions && (source.fieldsUsed.has("resolutionId") || candidate.fieldsUsed.has("resolutionId"));
  const selSet = new Set<number>();
  for (const id of source.selectIds) { const idx = selectIdToIdx.get(id); if (idx !== undefined) selSet.add(idx); }
  for (const id of candidate.selectIds) { const idx = selectIdToIdx.get(id); if (idx !== undefined) selSet.add(idx); }
  const selDims = [...selSet];
  const useLabels = source.fieldsUsed.has("labels") || candidate.fieldsUsed.has("labels");
  const labelSet = new Set<number>();
  if (useLabels) {
    for (let i = 0; i < source.labels.length; i++) {
      const idx = labelToIdx.get(source.labels[i]);
      if (idx === undefined) return null;
      labelSet.add(idx);
    }
    for (let i = 0; i < candidate.labels.length; i++) {
      const idx = labelToIdx.get(candidate.labels[i]);
      if (idx === undefined) return null;
      labelSet.add(idx);
    }
  }
  const labelDims = [...labelSet];
  if (labelDims.length > 12) return null;

  let baseSize = 1;
  if (useS) baseSize *= statuses.length;
  if (useR) baseSize *= 2;
  for (let i = 0; i < selDims.length; i++) baseSize *= selectSizes[selDims[i]];
  if (useLabels) baseSize *= (1 << (labelDims.length + 1));
  const fullSize = useP ? baseSize * priorities.length : baseSize;
  if (fullSize >= limit || fullSize > 4096) return null;

  const computeBaseKey = (sIdx: number, rIdx: number, selIdx: number[], mask: number): number => {
    let key = 0;
    if (useS) key = sIdx;
    if (useR) key = (key << 1) | rIdx;
    for (let i = 0; i < selDims.length; i++) {
      const d = selDims[i];
      key = key * selectSizes[d] + selIdx[d];
    }
    if (useLabels) {
      key = (key << 1) | (mask !== 0 ? 1 : 0);
      for (let i = 0; i < labelDims.length; i++) {
        const bitIdx = labelDims[i];
        const bit = bitIdx < 30 ? ((mask >>> (bitIdx + 1)) & 1) : (Math.floor(mask / 2 ** (bitIdx + 1)) % 2);
        key = (key << 1) | bit;
      }
    }
    return key;
  };

  const simpleCache = new Int32Array(fullSize);
  const canAnchorCache = anchorCount <= 29 && baseSize <= 4096;
  const anchorCache = canAnchorCache ? new Int32Array(baseSize) : null;
  const sourceMatch = source.testMatch;
  const candidateMatch = candidate.testMatch;
  const origProject = dims.domain.project.id;
  const origType = dims.domain.issueType.id;

  let batchUnknownFlags = 0;
  const differs = (probe: Fields): boolean => {
    const a = sourceMatch(probe);
    const b = candidateMatch(probe);
    if (a === "unknown") batchUnknownFlags |= SOURCE_UNKNOWN_BIT;
    if (b === "unknown") batchUnknownFlags |= CANDIDATE_UNKNOWN_BIT;
    return a !== "unknown" && b !== "unknown" && a !== b;
  };

  const computeSimpleBits = (probe: Fields): number => {
    let bits = 0;
    const savedP = probe.projectId;
    const savedT = probe.issueTypeId;
    probe.projectId = otherProjectId;
    if (differs(probe)) bits |= 1;
    let bitPos = 1;
    for (let t = 0; t < otherTypes.length; t++) {
      probe.projectId = savedP;
      probe.issueTypeId = otherTypes[t];
      if (differs(probe)) bits |= (1 << bitPos);
      bitPos++;
      probe.projectId = otherProjectId;
      if (differs(probe)) bits |= (1 << bitPos);
      bitPos++;
    }
    probe.projectId = savedP;
    probe.issueTypeId = savedT;
    return bits;
  };

  const emitEntry = (
    entry: number,
    count: number,
    onDiff: (variant: number) => boolean,
    onUnknown: (sourceUnknown: boolean, candidateUnknown: boolean) => boolean,
  ): boolean => {
    const su = (entry & SOURCE_UNKNOWN_BIT) !== 0;
    const cu = (entry & CANDIDATE_UNKNOWN_BIT) !== 0;
    if ((su || cu) && onUnknown(su, cu)) return true;
    const bits = (entry >>> 1) & DIFF_BITS_MASK;
    if (bits === 0) return false;
    for (let v = 0; v < count; v++) {
      if ((bits & (1 << v)) !== 0) {
        if (onDiff(v)) return true;
      }
    }
    return false;
  };

  return {
    checkSimple(fields, pIdx, sIdx, rIdx, selIdx, mask, onDiff, onUnknown) {
      const baseKey = computeBaseKey(sIdx, rIdx, selIdx, mask);
      const key = useP ? baseKey * priorities.length + pIdx : baseKey;
      let entry = simpleCache[key];
      if (entry === 0) {
        batchUnknownFlags = 0;
        const bits = computeSimpleBits(fields);
        entry = 1 | (bits << 1) | batchUnknownFlags;
        simpleCache[key] = entry;
      }
      if (entry === 1) return false;
      return emitEntry(entry, simpleCount, onDiff, onUnknown);
    },
    checkAnchorSimple(fields, sIdx, rIdx, selIdx, mask, onDiff, onUnknown) {
      if (!anchorCache) return false;
      const key = computeBaseKey(sIdx, rIdx, selIdx, mask);
      let entry = anchorCache[key];
      if (entry === 0) {
        batchUnknownFlags = 0;
        let bits = 0;
        const savedPrio = fields.priorityId;
        let bitPos = 0;
        for (let i = 0; i < additional.length; i++) {
          fields.priorityId = additional[i];
          if (differs(fields)) bits |= (1 << bitPos);
          bitPos++;
        }
        fields.priorityId = savedPrio;
        bits |= (computeSimpleBits(fields) << bitPos);
        bitPos += simpleCount;
        for (let i = 0; i < additional.length; i++) {
          fields.priorityId = additional[i];
          bits |= (computeSimpleBits(fields) << bitPos);
          bitPos += simpleCount;
        }
        fields.priorityId = savedPrio;
        fields.projectId = origProject;
        fields.issueTypeId = origType;
        entry = 1 | (bits << 1) | batchUnknownFlags;
        anchorCache[key] = entry;
      }
      if (entry === 1) return false;
      return emitEntry(entry, anchorCount, onDiff, onUnknown);
    },
  };
}

function buildComparison(policy: Policy, queueId: string, jql: string, options: EngineOptions) {
  const original = prepare(policy);
  const edited = prepareEdited(original, queueId, jql);
  const source = original.queues.find(q => q.id === queueId);
  const candidate = edited.queues.find(q => q.id === queueId);
  if (!source || !candidate) throw new Error("Select an existing queue to compare.");
  const added: Fields[] = [], removed: Fields[] = [], outsideScope: Fields[] = [];
  const newFailures: Witness[] = [], resolved: Witness[] = [];
  const maxOutsideScope = options.maxOutsideScope ?? 200;
  let outsideScopeCount = 0;
  let outsideSourceUnknown = false;
  let outsideCandidateUnknown = false;

  const sourceMatch = source.testMatch;
  const candidateMatch = candidate.testMatch;
  const inspectOutside = (fields: Fields, cloneIfRecorded = false) => {
    const a = sourceMatch(fields);
    const b = candidateMatch(fields);
    if (a === "unknown") outsideSourceUnknown = true;
    if (b === "unknown") outsideCandidateUnknown = true;
    if (a !== "unknown" && b !== "unknown" && a !== b) {
      outsideScopeCount++;
      if (outsideScope.length < maxOutsideScope) {
        outsideScope.push(cloneIfRecorded
          ? { ...fields, ...(fields.selectIds ? { selectIds: { ...fields.selectIds } } : {}) }
          : fields);
      }
    }
  };
  const projectId = policy.domain.project.id === "OTHER" ? "OTHER_1" : "OTHER";
  const otherTypesSet = new Set([...source.issueTypes, ...candidate.issueTypes, "OTHER"]);
  otherTypesSet.delete(policy.domain.issueType.id);
  const otherTypes = [...otherTypesSet];
  let otherPriority = "OTHER";
  while (policy.domain.priorities.some(p => p.id === otherPriority)) otherPriority += "_";
  const additional: (string | null)[] = [otherPriority];
  if (!policy.domain.includeEmptyPriority) additional.push(null);

  const dims = computeDimensions([original, edited], options);
  const prober = makeOutsideProber(source, candidate, dims, projectId, otherTypes, additional);
  const simpleCount = 1 + 2 * otherTypes.length;
  const canAnchorFast = !!prober && (additional.length + (1 + additional.length) * simpleCount) <= 29;
  const recordOutsideUnknown = (su: boolean, cu: boolean) => {
    if (su) outsideSourceUnknown = true;
    if (cu) outsideCandidateUnknown = true;
    return false;
  };

  const recordSimpleVariant = (base: Fields, variant: number) => {
    outsideScopeCount++;
    if (outsideScope.length >= maxOutsideScope) return false;
    if (variant === 0) {
      outsideScope.push({ ...base, projectId });
    } else {
      const t = (variant - 1) >> 1;
      const issueTypeId = otherTypes[t];
      if (((variant - 1) & 1) === 0) outsideScope.push({ ...base, issueTypeId });
      else outsideScope.push({ ...base, projectId, issueTypeId });
    }
    return false;
  };

  const visit: VisitFn = (fields, states, probeOutside, anchorPriority, anchorStatus, pIdx, sIdx, rIdx, selIdx, mask) => {
    if (states.length === 2) {
      const a = states[0], b = states[1];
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

    const isAnchorP = fields.priorityId === anchorPriority;
    const isAnchorS = !!(fields.statusId && fields.statusId === anchorStatus);
    let hasNullSel = false;
    if (fields.selectIds) {
      for (const id of Object.keys(fields.selectIds)) {
        if (fields.selectIds[id] === null) { hasNullSel = true; break; }
      }
    }

    if (prober && !isAnchorS && !hasNullSel) {
      if (!isAnchorP) {
        prober.checkSimple(fields, pIdx, sIdx, rIdx, selIdx, mask, v => recordSimpleVariant(fields, v), recordOutsideUnknown);
        return;
      }
      if (canAnchorFast) {
        prober.checkAnchorSimple(fields, sIdx, rIdx, selIdx, mask, v => {
          if (v < additional.length) {
            outsideScopeCount++;
            if (outsideScope.length < maxOutsideScope) outsideScope.push({ ...fields, priorityId: additional[v] });
            return false;
          }
          const offset = v - additional.length;
          const probeIdx = Math.floor(offset / simpleCount);
          const sub = offset - probeIdx * simpleCount;
          if (outsideScope.length >= maxOutsideScope) { outsideScopeCount++; return false; }
          const base = probeIdx === 0 ? fields : { ...fields, priorityId: additional[probeIdx - 1] };
          return recordSimpleVariant(base, sub);
        }, recordOutsideUnknown);
        return;
      }
    }

    const probes: Fields[] = [fields];
    if (isAnchorP) {
      for (let i = 0; i < additional.length; i++) {
        const probe = { ...fields, priorityId: additional[i] };
        inspectOutside(probe);
        probes.push(probe);
      }
    }
    if (isAnchorS) {
      const len = probes.length;
      for (let i = 0; i < len; i++) {
        const outside = { ...probes[i], statusId: "OTHER" };
        inspectOutside(outside);
        probes.push(outside);
      }
    }
    if (hasNullSel && fields.selectIds) {
      for (const id of Object.keys(fields.selectIds)) {
        if (fields.selectIds[id] !== null) continue;
        const len = probes.length;
        for (let i = 0; i < len; i++) {
          const probe = probes[i];
          const outside = { ...probe, selectIds: { ...probe.selectIds, [id]: "OTHER" } };
          inspectOutside(outside);
          probes.push(outside);
        }
      }
    }
    for (let p = 0; p < probes.length; p++) {
      const probe = probes[p];
      const origProject = probe.projectId;
      const origType = probe.issueTypeId;
      probe.projectId = projectId;
      inspectOutside(probe, true);
      for (let t = 0; t < otherTypes.length; t++) {
        const issueTypeId = otherTypes[t];
        probe.projectId = origProject;
        probe.issueTypeId = issueTypeId;
        inspectOutside(probe, true);
        probe.projectId = projectId;
        inspectOutside(probe, true);
      }
      probe.projectId = origProject;
      probe.issueTypeId = origType;
    }
  };

  const finalize = ([before, after]: Analysis[]): Comparison => {
    if (outsideSourceUnknown && !source.unsupported.length) {
      before.model.unsupported.push(`${source.name} · Uncertain evaluation outside scope.`);
      before.model.complete = false;
      before.model.status = "UNKNOWN";
    }
    if (outsideCandidateUnknown && !candidate.unsupported.length) {
      after.model.unsupported.push(`${candidate.name} · Uncertain evaluation outside scope.`);
      after.model.complete = false;
      after.model.status = "UNKNOWN";
    }
    const safe = before.model.complete && after.model.status === "PASS_MODEL"
      && outsideScopeCount === 0 && !outsideSourceUnknown && !outsideCandidateUnknown;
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

function verifyCandidateFast(original: Plan, queueId: string, jql: string, compiledCandidate: CompiledQuery): boolean {
  const { policy } = original;
  const edited = prepareEdited(original, queueId, jql, compiledCandidate);
  if (edited.unsupported.length > 0) return false;
  const qIdx = original.queues.findIndex(q => q.id === queueId);
  if (qIdx < 0) return false;
  const source = original.queues[qIdx];
  const candidate = edited.queues[qIdx];

  const dims = computeDimensions([original, edited], {});
  if (dims.size !== dims.totalStates || dims.limit < dims.totalStates) return false;

  const {
    domain, labels, priorities, statuses, resolutions, selects, selectSizes,
    baseWidth, width, size, limit,
  } = dims;
  const pLen = priorities.length;
  const sLen = statuses.length;
  const probeOutside = !selects.length || size <= limit;
  const anchorPriority = priorities[0];
  const anchorStatus = statuses[0]?.id;

  const planRunners = buildPlanRunners([original, edited], dims);
  const scopeRunner = planRunners[0].scope;
  const origQueueRunners = planRunners[0].queues;
  const candQueueRunner = planRunners[1].queues[qIdx];
  const targetRunners = planRunners[0].targets;

  const isBusiness = original.businessIdx.includes(qIdx);
  const otherBusinessIdx = original.businessIdx.filter(i => i !== qIdx);
  const isFallback = original.fallbackIdx.includes(qIdx);
  const otherFallbackIdx = original.fallbackIdx.filter(i => i !== qIdx);
  const exclusivePartners: number[] = [];
  for (let p = 0; p < original.exclusivePairs.length; p++) {
    const pair = original.exclusivePairs[p];
    if (pair.i === qIdx) exclusivePartners.push(pair.j);
    else if (pair.j === qIdx) exclusivePartners.push(pair.i);
  }
  const relevantTargets: { tIdx: number; expected: boolean }[] = [];
  for (let t = 0; t < original.targets.length; t++) {
    if (original.targetQueueIdx[t] === qIdx) {
      relevantTargets.push({ tIdx: t, expected: original.targets[t].expected });
    }
  }

  const sourceMatch = source.testMatch;
  const candidateMatch = candidate.testMatch;
  const differsOutside = (fields: Fields): boolean => {
    const a = sourceMatch(fields);
    const b = candidateMatch(fields);
    return a === "unknown" || b === "unknown" || a !== b;
  };
  const maybeUncertainQueues = original.queues
    .map((q, idx) => (idx !== qIdx && (q.emptyComparison || q.statusCategoryUsed) ? idx : -1))
    .filter(idx => idx >= 0);
  const maybeUncertainTargets = original.targets
    .map((t, idx) => (t.emptyComparison || t.statusCategoryUsed ? idx : -1))
    .filter(idx => idx >= 0);

  const otherProjectId = domain.project.id === "OTHER" ? "OTHER_1" : "OTHER";
  const otherTypesSet = new Set([...source.issueTypes, ...candidate.issueTypes, "OTHER"]);
  otherTypesSet.delete(domain.issueType.id);
  const otherTypes = [...otherTypesSet];
  let otherPriority = "OTHER";
  while (domain.priorities.some(p => p.id === otherPriority)) otherPriority += "_";
  const additional: (string | null)[] = [otherPriority];
  if (!domain.includeEmptyPriority) additional.push(null);

  const prober = makeOutsideProber(source, candidate, dims, otherProjectId, otherTypes, additional);
  const simpleCount = 1 + 2 * otherTypes.length;
  const canAnchorFast = !!prober && (additional.length + (1 + additional.length) * simpleCount) <= 29;
  const abortOnDiff = () => true;
  const abortOnUnknown = () => true;

  const selIdxScratch = new Array<number>(selects.length);
  const selectIdsObj: Record<string, string | null> | undefined = selects.length ? {} : undefined;
  let cachedMask = -1;
  let cachedLabels: string[] = [];
  let inScopeCount = 0;

  const fields: Fields = {
    projectId: domain.project.id,
    issueTypeId: domain.issueType.id,
    ...(selectIdsObj ? { selectIds: selectIdsObj } : {}),
    ...(sLen ? { statusId: statuses[0].id } : {}),
    ...(resolutions ? { resolutionId: null } : {}),
    priorityId: priorities[0],
    labels: cachedLabels,
    otherLabel: false,
  };

  for (let explored = 0; explored < limit; explored++) {
    const mask = Math.floor(explored / width);
    const pIdx = explored % pLen;
    const workflow = Math.floor(explored / pLen);
    const sIdx = sLen ? workflow % sLen : 0;
    const rIdx = resolutions ? Math.floor(workflow / (sLen || 1)) % 2 : 0;

    if (selects.length) {
      let slot = Math.floor(explored / baseWidth);
      for (let k = 0; k < selects.length; k++) {
        const count = selectSizes[k];
        const idx = slot % count;
        selIdxScratch[k] = idx;
        selectIdsObj![selects[k].id] = selects[k].options[idx]?.id ?? null;
        slot = Math.floor(slot / count);
      }
    }
    if (mask !== cachedMask) {
      cachedMask = mask;
      cachedLabels = decodeLabels(labels, mask);
      fields.labels = cachedLabels;
    }
    fields.priorityId = priorities[pIdx];
    fields.otherLabel = mask % 2 === 1;
    if (sLen) fields.statusId = statuses[sIdx].id;
    if (resolutions) fields.resolutionId = rIdx ? "RESOLVED" : null;

    const inScope = scopeRunner.matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
    if (inScope === "unknown") return false;
    if (inScope === true) {
      inScopeCount++;
      const was = origQueueRunners[qIdx].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
      const now = candQueueRunner.matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
      if (was === "unknown" || now === "unknown") return false;
      for (let i = 0; i < maybeUncertainQueues.length; i++) {
        if (origQueueRunners[maybeUncertainQueues[i]].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask) === "unknown") {
          return false;
        }
      }
      for (let i = 0; i < maybeUncertainTargets.length; i++) {
        if (targetRunners[maybeUncertainTargets[i]].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask) === "unknown") {
          return false;
        }
      }
      if (was !== now) {
        if (now === false) {
          if (policy.coverage && isBusiness) {
            let allOtherFalse = true;
            for (let i = 0; i < otherBusinessIdx.length; i++) {
              if (origQueueRunners[otherBusinessIdx[i]].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask) !== false) {
                allOtherFalse = false;
                break;
              }
            }
            if (allOtherFalse) return false;
          }
          if (policy.requireFallback && isFallback) {
            let allOtherFalse = true;
            for (let i = 0; i < otherFallbackIdx.length; i++) {
              if (origQueueRunners[otherFallbackIdx[i]].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask) !== false) {
                allOtherFalse = false;
                break;
              }
            }
            if (allOtherFalse) return false;
          }
        } else {
          for (let i = 0; i < exclusivePartners.length; i++) {
            if (origQueueRunners[exclusivePartners[i]].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask) === true) {
              return false;
            }
          }
        }
        for (let i = 0; i < relevantTargets.length; i++) {
          const rt = relevantTargets[i];
          if (now === !rt.expected && targetRunners[rt.tIdx].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask) === true) {
            return false;
          }
        }
      }
    } else {
      const was = origQueueRunners[qIdx].matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
      const now = candQueueRunner.matchAt(fields, explored, pIdx, sIdx, rIdx, selIdxScratch, mask);
      if (was === "unknown" || now === "unknown" || was !== now) return false;
    }

    if (!probeOutside) continue;
    const isAnchorP = fields.priorityId === anchorPriority;
    const isAnchorS = !!(fields.statusId && fields.statusId === anchorStatus);
    let hasNullSel = false;
    if (selectIdsObj) {
      for (let k = 0; k < selects.length; k++) {
        if (selectIdsObj[selects[k].id] === null) { hasNullSel = true; break; }
      }
    }
    if (prober && !isAnchorS && !hasNullSel) {
      if (!isAnchorP) {
        if (prober.checkSimple(fields, pIdx, sIdx, rIdx, selIdxScratch, mask, abortOnDiff, abortOnUnknown)) return false;
        continue;
      }
      if (canAnchorFast) {
        if (prober.checkAnchorSimple(fields, sIdx, rIdx, selIdxScratch, mask, abortOnDiff, abortOnUnknown)) return false;
        continue;
      }
    }

    const origProject = domain.project.id;
    const origType = domain.issueType.id;
    const probes: Fields[] = [fields];
    if (isAnchorP) {
      for (let i = 0; i < additional.length; i++) {
        const probe = { ...fields, priorityId: additional[i] };
        if (differsOutside(probe)) return false;
        probes.push(probe);
      }
    }
    if (isAnchorS) {
      const len = probes.length;
      for (let i = 0; i < len; i++) {
        const outside = { ...probes[i], statusId: "OTHER" };
        if (differsOutside(outside)) return false;
        probes.push(outside);
      }
    }
    if (hasNullSel && selectIdsObj) {
      for (let k = 0; k < selects.length; k++) {
        const id = selects[k].id;
        if (selectIdsObj[id] !== null) continue;
        const len = probes.length;
        for (let i = 0; i < len; i++) {
          const probe = probes[i];
          const outside = { ...probe, selectIds: { ...probe.selectIds, [id]: "OTHER" } };
          if (differsOutside(outside)) return false;
          probes.push(outside);
        }
      }
    }
    for (let p = 0; p < probes.length; p++) {
      const probe = probes[p];
      probe.projectId = otherProjectId;
      if (differsOutside(probe)) { probe.projectId = origProject; return false; }
      for (let t = 0; t < otherTypes.length; t++) {
        const issueTypeId = otherTypes[t];
        probe.projectId = origProject;
        probe.issueTypeId = issueTypeId;
        if (differsOutside(probe)) { probe.issueTypeId = origType; return false; }
        probe.projectId = otherProjectId;
        if (differsOutside(probe)) { probe.projectId = origProject; probe.issueTypeId = origType; return false; }
      }
      probe.projectId = origProject;
      probe.issueTypeId = origType;
    }
  }
  return inScopeCount > 0;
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
    const compiled = compile(jql, domain);
    if (compiled.testMatch(witness.fields) !== add) continue;
    if (verifyCandidateFast(plan, queueId, jql, compiled)) {
      return jql;
    }
  }
  if (candidates.length && candidates.every(body => body.length + suffix.length > maxJqlLength)) {
    throw new Error(`The suggested JQL exceeds ${maxJqlLength} characters. Shorten the filter or edit the candidate manually.`);
  }
}
