import { fingerprint, type Domain, type Fields, type RequestType, type Truth } from "../contracts";
import { businessClock, type Calendar } from "./calendar";
import { compile, slaRepairs, type CompiledQuery } from "./jql";

export type Trigger = "Created" | "Status changed" | "Field changed";
export type Rule = {
  name: string; enabled: boolean; trigger: Trigger; when: string;
  action: "Transition" | "Priority" | "Labels" | `customfield_${string}`; value: string;
  field?: "priority" | "labels" | `customfield_${string}`; from?: string; to?: string; cascading?: boolean;
};
export type Path = { from: string; to: string; allowed: Truth; when: string };
type Update = Pick<Rule, "action" | "value"> & { at: string };
export type Flow = {
  type: RequestType; other: string; initial: string; waiting: string; normal: string; high: string;
  created: string; evaluated: string; resume: string; calendar: Calendar;
  metric: string; start: string; pause: string; restart: string; stop: string;
  applicable?: string;
  rule: Rule; extra: Rule[]; paths: Path[]; recovery: boolean;
  event?: Update; later?: Update[];
  group?: string; member?: Truth; defaults?: Record<string, string | null>;
  queueSources?: Record<string, { id: string; kind: string; original: string }>;
  shipping: string; early: string; urgent: string; queue: string;
  broad: string; exception: string; narrow: string;
  requireShipping: boolean; allowWaiting: boolean;
  checkOnboarding?: boolean;
};
export type Control = { id: string; name: string; ship?: boolean; high?: boolean; resolved?: boolean;
  other?: boolean; existing?: boolean; labels?: string[] };
export const controls: Control[] = [
  { id: "C1", name: "Ship early", ship: true },
  { id: "C2", name: "Wait without shipment" },
  { id: "C3", name: "Highest priority", ship: true, high: true },
  { id: "C4", name: "Resolved", ship: true, resolved: true },
  { id: "C5", name: "Other request type", ship: true, other: true },
  { id: "C6", name: "Existing request", ship: true, existing: true },
  { id: "C7", name: "Empty labels", labels: [] },
  { id: "C8", name: "Unrelated label", labels: ["unrelated"] },
];
export type Repair = "Original" | "Narrow exception" | "Drop SLA filter" | "Skip automation";
export const repairs: Repair[] = ["Original", "Narrow exception", "Drop SLA filter", "Skip automation"];
export const branches = [
  { name: "Baseline", a: false, b: false }, { name: "A only", a: true, b: false },
  { name: "B only", a: false, b: true }, { name: "A + B", a: true, b: true },
];
export const demoDomain: Domain = {
  project: { id: "1", name: "Example service desk", key: "DEMO" }, issueType: { id: "2", name: "Service request" },
  statuses: [{ id: "3", name: "Open" }, { id: "4", name: "Waiting for start" }],
  priorities: [{ id: "5", name: "Highest" }, { id: "6", name: "Normal" }],
  complete: true, includeEmptyPriority: false, assumptions: ["Modeled onboarding example"],
};

export function initialFlow(domain: Domain, type: RequestType = { id: "example", name: "Onboarding", issueTypeId: domain.issueType.id }): Flow {
  const initial = domain.statuses?.[0]?.id ?? "";
  const waiting = domain.statuses?.[1]?.id ?? "";
  const high = domain.priorities[0]?.id ?? "";
  const normal = domain.priorities[1]?.id ?? "";
  const allowed = domain === demoDomain ? true : "unknown";
  return {
    type, initial, waiting, normal, high, other: "Other service", early: "advance", shipping: "ship-early",
    created: "2026-12-11T16:30", evaluated: "2026-12-11T16:45", resume: "2026-12-14T09:30",
    calendar: { zone: "Asia/Singapore", open: "09:00", close: "17:00", goal: 120, days: [1, 2, 3, 4, 5], holidays: [] },
    paths: [{ from: initial, to: waiting, allowed, when: "resolution IS EMPTY" },
      { from: waiting, to: initial, allowed, when: "resolution IS EMPTY" }],
    rule: { name: "Wait for start", trigger: "Created", enabled: true, action: "Transition", value: waiting, when: "" },
    extra: [], recovery: true, metric: "Time to resolution", start: "resolution IS EMPTY", stop: "resolution IS NOT EMPTY",
    pause: "", restart: "", urgent: "", queue: "", narrow: "", broad: "", exception: "",
    requireShipping: domain === demoDomain, allowWaiting: domain === demoDomain, checkOnboarding: domain === demoDomain,
  };
}

export function expressions(domain: Domain, f: Flow) {
  const quote = JSON.stringify;
  const type = `"Request Type" = ${quote(f.type.name)}`;
  const base = `project = ${domain.project.id} AND ${type} AND resolution IS EMPTY`;
  const running = `${quote(f.metric)} = running()`;
  const wait = `status = ${f.waiting}`;
  const exception = `${wait} AND labels = ${quote(f.shipping)}`;
  const generated = f.queue ? slaRepairs(f.queue, f.metric, exception) : {
    broad: base, narrow: `${base} AND (${running} OR (${exception}))`,
  };
  return {
    trigger: f.rule.when || `${type} AND resolution IS EMPTY AND labels = ${quote(f.early)}`,
    pause: f.pause || wait, restart: f.restart || `status != ${f.waiting}`,
    urgent: f.urgent || `project = ${domain.project.id} AND resolution IS EMPTY AND priority = ${f.high}`,
    queue: f.queue || `${base} AND ${running}`,
    broad: f.broad || generated?.broad || "",
    exception: f.exception || `labels = ${quote(f.shipping)}`,
    narrow: f.narrow || generated?.narrow || "",
  };
}

type Cycle = "Running" | "Paused" | "Completed" | "Not started" | "Not applicable" | "Unknown";
export type Step = {
  event: string; at: string; detail: string; state: string; cycle: Cycle; labels: string[]; priority: string;
  onboarding: Truth; urgent: Truth; overview: Truth; reasons: string[]; error?: string;
  clock?: ReturnType<typeof businessClock>;
  selectIds?: Fields["selectIds"];
  conditions: { jql: string; match: Truth }[];
};

type SlaBucket = [Map<string, CompiledQuery>, Map<string, CompiledQuery>, Map<string, CompiledQuery>];
type CompileCache = Map<string, SlaBucket>;

export function buildStatusNames(domain: Domain): Map<string, string> {
  const map = new Map<string, string>();
  const first = new Map<string, string>();
  for (const { id, name } of domain.statuses ?? []) {
    const previous = first.get(name);
    if (previous) map.set(previous, name + " (#" + previous + ")");
    else first.set(name, id);
    map.set(id, previous ? name + " (#" + id + ")" : name);
  }
  return map;
}

function replayInternal(
  domain: Domain,
  f: Flow,
  input: Control,
  a: boolean,
  b: boolean,
  repair: Repair,
  order: number[],
  x: ReturnType<typeof expressions>,
  cache: CompileCache,
  statusNames: Map<string, string>,
) {
  const queue = repair === "Narrow exception" ? x.narrow : repair === "Drop SLA filter" ? x.broad : x.queue;
  const fields: Fields = { projectId: domain.project.id, issueTypeId: domain.issueType.id, statusId: f.initial,
    resolutionId: input.resolved ? "resolved" : null, priorityId: input.high ? f.high : f.normal,
    labels: input.labels ?? [f.early, ...(input.ship ? [f.shipping] : [])],
    selectIds: input.existing || input.other ? undefined : f.defaults };
  const other = { ...f.type, name: f.other, id: "other" };
  const types = [f.type, other];
  const reqId = input.other ? other.id : f.type.id;
  const reqGroup = f.group ?? "";
  const reqMember: Truth = input.other ? "unknown" : f.member ?? "unknown";
  const ctxKey = `${f.type.id}\0${f.type.name}\0${f.other}\0${reqId}\0${reqGroup}\0${String(reqMember)}\0${f.metric}`;
  let bucket = cache.get(ctxKey);
  if (!bucket) {
    bucket = [new Map(), new Map(), new Map()];
    cache.set(ctxKey, bucket);
  }
  const mapNone = bucket[0], mapRun = bucket[1], mapPause = bucket[2];
  const reqNone = { types, id: reqId, group: reqGroup, member: reqMember, sla: { name: f.metric, running: false as Truth, paused: false as Truth } };
  const reqRun = { types, id: reqId, group: reqGroup, member: reqMember, sla: { name: f.metric, running: true as Truth, paused: false as Truth } };
  const reqPause = { types, id: reqId, group: reqGroup, member: reqMember, sla: { name: f.metric, running: false as Truth, paused: true as Truth } };

  const status = () => (fields.statusId !== undefined ? statusNames.get(fields.statusId) : undefined) ?? "Unknown";

  const steps: Step[] = [];
  const pauses: [string, string][] = [];
  let error = "";
  let cycle: Cycle = "Not started";
  let started = "", paused = "", ended = "";
  let at = f.created;
  const rules = [{ ...f.rule, when: x.trigger, value: f.waiting }, ...f.extra];
  let conditions: Step["conditions"] = [];
  const test = (jql: string) => {
    const map = cycle === "Running" ? mapRun : cycle === "Paused" ? mapPause : mapNone;
    let query = map.get(jql);
    if (!query) {
      query = compile(jql, domain, cycle === "Running" ? reqRun : cycle === "Paused" ? reqPause : reqNone);
      map.set(jql, query);
    }
    const result = query.test(fields);
    conditions.push({ jql, match: query.unsupported.length ? "unknown" : result.match });
    if (query.unsupported.length || result.match === "unknown") {
      error ||= query.unsupported[0] ?? result.reasons.join(" ");
      return { match: "unknown" as const, reasons: query.unsupported.length ? query.unsupported : result.reasons };
    }
    return result;
  };
  const updateCycle = () => {
    const hadError = !!error;
    if (!error && (cycle === "Not started" || cycle === "Not applicable")) {
      cycle = f.applicable?.trim() && test(f.applicable).match === false ? "Not applicable" : "Not started";
    }
    if (!error && cycle === "Not started" && test(f.start).match === true) {
      cycle = "Running";
      started = at;
    }
    if (!error && (cycle === "Running" || cycle === "Paused")) {
      if (test(f.stop).match === true) {
        if (paused) pauses.push([paused, at]);
        paused = "";
        ended = at;
        cycle = "Completed";
      } else if (b && !error) {
        const pause = test(x.pause).match === true;
        const resume = (pause || cycle === "Paused") && test(x.restart).match === true;
        if (error || (pause && resume)) {
          error ||= "SLA pause and resume conditions both match.";
          cycle = "Unknown";
        } else if (pause && cycle === "Running") {
          cycle = "Paused";
          paused = at;
        } else if (resume) {
          pauses.push([paused, at]);
          paused = "";
          cycle = "Running";
        }
      }
    }
    if (!hadError && error) cycle = "Unknown";
  };
  const record = (event: string, detail: string) => {
    const clock = started && cycle !== "Unknown" ? businessClock(f.calendar, started, ended || at,
      paused ? [...pauses, [paused, at]] : pauses, cycle === "Running") : undefined;
    const onboard = test(queue), urgent = test(x.urgent);
    const reasons = new Array<string>(onboard.reasons.length + urgent.reasons.length);
    let ri = 0;
    for (let i = 0; i < onboard.reasons.length; i++) reasons[ri++] = "Onboarding · " + onboard.reasons[i];
    for (let i = 0; i < urgent.reasons.length; i++) reasons[ri++] = "Urgent · " + urgent.reasons[i];
    steps.push({ event, detail, at, state: status(), cycle, clock, conditions, labels: fields.labels!, priority: fields.priorityId!,
      selectIds: fields.selectIds, onboarding: error ? "unknown" : onboard.match, urgent: error ? "unknown" : urgent.match, overview: !input.resolved,
      reasons, error });
    conditions = [];
  };
  const move = (to: string) => {
    let matched: Path | undefined;
    let count = 0;
    for (let i = 0; i < f.paths.length; i++) {
      const p = f.paths[i];
      if (p.from === fields.statusId && p.to === to) { matched = p; count++; }
    }
    if (count !== 1) error = count ? "Ambiguous transition" : "Missing transition from " + status();
    else if (matched!.allowed !== true) error = matched!.allowed === false ? "Transition denied" : "Transition permission or validator unknown";
    else if (test(matched!.when).match !== true) error ||= "Transition precondition failed · " + matched!.when;
    else fields.statusId = to;
  };
  type Event = { trigger: Trigger; field?: Rule["field"]; from?: string; to?: string; automatic?: boolean; uncertain?: boolean };
  const apply = ({ action, value }: Pick<Rule, "action" | "value">): Event | undefined => {
    const from = fields.statusId;
    let changed = false;
    let uncertain = false;
    if (action === "Transition") {
      move(value);
      changed = fields.statusId !== from;
    } else if (action === "Priority") {
      if (!domain.priorities.some(p => p.id === value)) error = "Unknown priority";
      else if (fields.priorityId !== value) { fields.priorityId = value; changed = true; }
    } else if (action === "Labels") {
      const next = value.split(",").map(v => v.trim()).filter(Boolean);
      const before = new Set(fields.labels!.map(label => label.toLowerCase()));
      const after = new Set(next.map(label => label.toLowerCase()));
      changed = before.size !== after.size || [...after].some(label => !before.has(label));
      if (changed) fields.labels = next;
    } else {
      const id = action.slice(12);
      const selects = domain.selects;
      let matchField: NonNullable<Domain["selects"]>[number] | undefined;
      let count = 0;
      if (selects) {
        for (let i = 0; i < selects.length; i++) {
          if (selects[i].id === id) { matchField = selects[i]; count++; }
        }
      }
      if (count !== 1 || (value !== "empty" && !matchField!.options.some(o => o.id === value))) {
        error = "Unknown field context or option · " + action;
      } else {
        const nextVal = value === "empty" ? null : value;
        const prev = fields.selectIds;
        uncertain = prev?.[id] === undefined;
        changed = prev?.[id] !== nextVal;
        fields.selectIds = { ...prev, [id]: nextVal };
      }
    }
    if (!changed) return;
    updateCycle();
    return action === "Transition" ? { trigger: "Status changed", from, to: fields.statusId }
      : { trigger: "Field changed", field: action === "Priority" ? "priority" : action === "Labels" ? "labels" : action, uncertain };
  };
  const trigger = (first: Event) => {
    const events = [first];
    let count = 0;
    let head = 0;
    while (head < events.length && !error) {
      const event = events[head++];
      for (const index of order) {
        const rule = rules[index];
        if (error || !rule.enabled || rule.trigger !== event.trigger || (!index && !a)
          || (event.automatic && rule.cascading === false) || (rule.field && rule.field !== event.field)
          || (rule.from && rule.from !== event.from) || (rule.to && rule.to !== event.to)) continue;
        if (++count > 24) { error = "Automation loop or event limit"; record(event.trigger, error); break; }
        const matches = test(rule.when).match;
        if (event.uncertain && matches === true) {
          error = "Previous value unknown · Cannot confirm field change for " + event.field;
          record(rule.name, error);
          break;
        }
        const excluded = matches === true && !index && repair === "Skip automation" && test(x.exception).match === true;
        if (!error && matches === true && !excluded) {
          const change = apply(rule);
          if (change) events.push({ ...change, automatic: true });
        }
        record(rule.name, `${event.trigger} · ${rule.when} → ${matches}${excluded ? " · Exception applied" :
          matches === true ? " · " + rule.action + " → " + rule.value : ""}`);
      }
    }
  };
  if (!f.initial || !f.waiting || f.initial === f.waiting || !f.high || !f.normal || f.normal === f.high
    || !f.metric.trim() || !f.type.name.trim() || f.type.issueTypeId !== domain.issueType.id
    || !statusNames.has(f.initial) || !statusNames.has(f.waiting)
    || ![f.normal, f.high].every(id => domain.priorities.some(p => p.id === id))) error = "Check the selected statuses, priorities, SLA and request type";
  if (!f.created || !f.evaluated || !f.resume || f.created > f.evaluated || f.evaluated > f.resume) error = "Check event order";
  const events = f.event ? [f.event, ...(f.later ?? [])] : [];
  if (events.some((event, i) => !event.at || event.at < (i ? events[i - 1].at : f.evaluated) || event.at > f.resume)) {
    error = "Check external event time";
  }
  if (events.length > 24) error = "External event limit exceeded";
  if (f.extra.length > 2) error = "Rule order limit exceeded";
  if (!queue.trim()) error = "Enter a repair JQL for this filter. Its running condition cannot be isolated safely.";
  updateCycle();
  record(input.existing ? "Existing snapshot" : "Created", "External input · " + input.name);
  at = f.evaluated;
  if (!input.existing) trigger({ trigger: "Created" });
  for (const event of events) {
    if (error) break;
    at = event.at;
    const change = apply(event);
    record("External update", event.action + " → " + event.value);
    if (change) trigger(change);
  }
  record("Before start date", b ? "Pause if " + x.pause : "Pause condition off");
  const waiting = steps.at(-1)!;
  at = f.resume;
  const wasWaiting = fields.statusId === f.waiting;
  if (!error && wasWaiting) {
    if (!f.recovery) error = "Missing recovery action";
    else move(f.initial);
    updateCycle();
    record("Start date", "Recovery transition · Resume if " + x.restart);
    if (!error) trigger({ trigger: "Status changed", from: f.waiting, to: f.initial });
  } else record("Start date", "No waiting transition required");
  const final = steps.at(-1)!;
  const uncovered = (s: Step) => !input.resolved && !input.other && !s.error && s.onboarding === false && s.urgent === false;
  const gap = uncovered(waiting);
  const allowed = gap && !input.ship && f.allowWaiting && wasWaiting;
  const problems: string[] = [];
  if (error) problems.push(error);
  if (f.requireShipping && input.ship && !input.resolved && !input.other && waiting.onboarding === false) problems.push("Shipment missing");
  const check = f.checkOnboarding ?? domain === demoDomain;
  if (check && input.high && waiting.urgent === false) problems.push("Urgent request missing");
  if (check && (input.other || input.resolved) && waiting.onboarding === true) problems.push("Outside onboarding scope");
  if (check && input.resolved && waiting.urgent === true) problems.push("Resolved request returned");
  if (check && !input.existing && !input.resolved && !input.other && !input.labels) {
    if (!waiting.error && waiting.cycle !== "Paused") problems.push("Timer not paused");
    if (!input.ship && waiting.onboarding === true && wasWaiting) problems.push("Extra waiting request");
    if (final.cycle !== "Running" || final.onboarding !== true) problems.push("Recovery unconfirmed");
  }
  return { steps, waiting, final, gap, allowed, finalGap: uncovered(final), problems, queue, order };
}

export function replay(domain: Domain, f: Flow, input: Control, a: boolean, b: boolean, repair: Repair,
  order = [0, ...f.extra.map((_, i) => i + 1)]) {
  return replayInternal(domain, f, input, a, b, repair, order, expressions(domain, f), new Map(), buildStatusNames(domain));
}

const ORDERS_0 = [[0]];
const ORDERS_1 = [[0, 1], [1, 0]];
const ORDERS_2 = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

function sameStringArray(a: string[], b: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameSelectIds(a?: Fields["selectIds"], b?: Fields["selectIds"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i];
    if (k !== kb[i] || a[k] !== b[k]) return false;
  }
  return true;
}

function sameStep(a: Step, b: Step): boolean {
  if (a === b) return true;
  if (a.event !== b.event || a.detail !== b.detail || a.at !== b.at || a.state !== b.state
    || a.cycle !== b.cycle || a.priority !== b.priority || a.onboarding !== b.onboarding
    || a.urgent !== b.urgent || a.overview !== b.overview || a.error !== b.error) return false;
  const ca = a.clock, cb = b.clock;
  if (ca !== cb) {
    if (!ca || !cb || ca.remaining !== cb.remaining || ca.working !== cb.working || ca.due !== cb.due) return false;
  }
  if (!sameStringArray(a.labels, b.labels)) return false;
  if (!sameStringArray(a.reasons, b.reasons)) return false;
  if (!sameSelectIds(a.selectIds, b.selectIds)) return false;
  if (a.conditions.length !== b.conditions.length) return false;
  for (let i = 0; i < a.conditions.length; i++) {
    if (a.conditions[i].jql !== b.conditions[i].jql || a.conditions[i].match !== b.conditions[i].match) return false;
  }
  return true;
}

function sameOutcome(a: ReturnType<typeof replay>, b: ReturnType<typeof replay>): boolean {
  return sameStep(a.waiting, b.waiting) && sameStep(a.final, b.final) && sameStringArray(a.problems, b.problems);
}

function effectiveOrders(flow: Flow, input: Control, a: boolean): number[][] {
  const n = flow.extra.length;
  if (n === 0 || n > 2) return ORDERS_0;
  const allOrders = n === 2 ? ORDERS_2 : ORDERS_1;
  const rules = [flow.rule, ...flow.extra];
  const canFire = (idx: number) => {
    const r = rules[idx];
    if (!r.enabled || (idx === 0 && !a)) return false;
    if (r.trigger === "Created" && input.existing) return false;
    return true;
  };
  const conflicts: [number, number][] = [];
  for (let i = 0; i < rules.length; i++) {
    if (!canFire(i)) continue;
    for (let j = i + 1; j < rules.length; j++) {
      if (!canFire(j)) continue;
      const ri = rules[i], rj = rules[j];
      if (ri.trigger !== rj.trigger) continue;
      if (ri.trigger === "Field changed" && ri.field && rj.field && ri.field !== rj.field) continue;
      if (ri.trigger === "Status changed") {
        if (ri.from && rj.from && ri.from !== rj.from) continue;
        if (ri.to && rj.to && ri.to !== rj.to) continue;
      }
      conflicts.push([i, j]);
    }
  }
  if (conflicts.length === 0) return [allOrders[0]];
  const seen = new Set<number>();
  const kept: number[][] = [];
  for (let k = 0; k < allOrders.length; k++) {
    const ord = allOrders[k];
    let sig = 0;
    for (let c = 0; c < conflicts.length; c++) {
      const [i, j] = conflicts[c];
      if (ord.indexOf(i) < ord.indexOf(j)) sig |= (1 << c);
    }
    if (!seen.has(sig)) {
      seen.add(sig);
      kept.push(ord);
    }
  }
  return kept;
}

function variantsInternal(
  domain: Domain, flow: Flow, input: Control, a: boolean, b: boolean, repair: Repair,
  exprs: ReturnType<typeof expressions>, cache: CompileCache, statusNames: Map<string, string>,
) {
  const orders = effectiveOrders(flow, input, a);
  if (orders.length === 1) {
    return [replayInternal(domain, flow, input, a, b, repair, orders[0], exprs, cache, statusNames)];
  }
  const outcomes: ReturnType<typeof replay>[] = [];
  for (let i = 0; i < orders.length; i++) {
    const result = replayInternal(domain, flow, input, a, b, repair, orders[i], exprs, cache, statusNames);
    let duplicate = false;
    for (let j = 0; j < outcomes.length; j++) {
      if (sameOutcome(outcomes[j], result)) { duplicate = true; break; }
    }
    if (!duplicate) outcomes.push(result);
  }
  return outcomes;
}

export function variants(domain: Domain, flow: Flow, input: Control, a: boolean, b: boolean, repair: Repair) {
  return variantsInternal(domain, flow, input, a, b, repair, expressions(domain, flow), new Map(), buildStatusNames(domain));
}

export function simulateMatrix(domain: Domain, flow: Flow) {
  const exprs = expressions(domain, flow);
  const cache: CompileCache = new Map();
  const statusNames = buildStatusNames(domain);
  return repairs.map(r => branches.map(b => controls.map(c =>
    variantsInternal(domain, flow, c, b.a, b.b, r, exprs, cache, statusNames))));
}

export type FlowSnapshot = { flow: Flow; branch: number; repair: Repair };

export function compareFlow(domain: Domain, original: FlowSnapshot, draft: FlowSnapshot, disabled: string[]) {
  const settings = ({ flow, branch, repair }: FlowSnapshot) => {
    const x = expressions(domain, flow);
    return {
      "Request group": { group: flow.group, member: flow.member },
      "Field defaults": { defaults: flow.defaults },
      Workflow: { initial: flow.initial, waiting: flow.waiting, paths: flow.paths, recovery: flow.recovery },
      Automation: { rule: { ...flow.rule, when: x.trigger, enabled: branches[branch].a && flow.rule.enabled }, extra: flow.extra,
        event: flow.event, later: flow.later, exception: x.exception, skip: repair === "Skip automation" },
      SLA: { metric: flow.metric, applicable: flow.applicable, start: flow.start, stop: flow.stop,
        pause: x.pause, restart: x.restart, calendar: flow.calendar, pauseEnabled: branches[branch].b },
      Queues: { queue: repair === "Narrow exception" ? x.narrow : repair === "Drop SLA filter" ? x.broad : x.queue,
        urgent: x.urgent, queueSources: flow.queueSources },
    };
  };
  const before = settings(original), after = settings(draft);
  const changes = (Object.keys(before) as (keyof typeof before)[]).filter(k => fingerprint(before[k]) !== fingerprint(after[k]));
  const enabled = changes.filter(k => !disabled.includes(k));
  const compileCache: CompileCache = new Map();
  const statusNames = buildStatusNames(domain);
  const runCache = new Map<string, ReturnType<typeof variants>[]>();
  const run = (keys: typeof changes) => {
    const cacheKey = keys.join("\0");
    const cached = runCache.get(cacheKey);
    if (cached) return cached;
    const config = { ...before, ...Object.fromEntries(keys.map(k => [k, after[k]])) };
    const f = { ...draft.flow, ...config["Request group"], ...config["Field defaults"], ...config.Workflow,
      ...config.Automation, ...config.SLA, ...config.Queues, queue: config.Queues.queue || " " };
    const repair = config.Automation.skip ? "Skip automation" : "Original";
    const exprs = expressions(domain, f);
    const out = controls.map(c => variantsInternal(domain, f, c, f.rule.enabled, config.SLA.pauseEnabled, repair, exprs, compileCache, statusNames));
    runCache.set(cacheKey, out);
    return out;
  };
  const baseline = run([]);
  const combined = run(enabled);
  const compare = (left: typeof baseline, right: typeof baseline) => controls.map((control, i) => {
    const a = left[i][0], b = right[i][0];
    const unknown = left[i].length !== 1 || right[i].length !== 1 || a.final.error || b.final.error;
    const stages = [[a.waiting, b.waiting], [a.final, b.final]];
    const changed = stages.some(([s, next]) => s.onboarding !== next.onboarding || s.urgent !== next.urgent);
    const timingUnknown = stages.some(pair => pair.some(s => !s.clock && !s.cycle.startsWith("Not ")));
    const slaChanged = stages.some(([s, next]) => s.cycle !== next.cycle || s.clock?.remaining !== next.clock?.remaining
      || s.clock?.due !== next.clock?.due || s.clock?.working !== next.clock?.working);
    const sla = unknown || timingUnknown ? "Unknown" : slaChanged ? "SLA changed" : "Unchanged";
    const before = a.gap && !a.allowed, after = b.gap && !b.allowed;
    const result = unknown ? "Unknown" : (!before && after) || (!a.finalGap && b.finalGap) ? "New gap"
      : after || b.finalGap ? "Existing gap" : b.allowed ? "Allowed absence"
      : before || a.finalGap ? "Restored" : changed ? "Membership changed" : sla;
    return { id: control.id, result, sla, violations: unknown ? [] : b.problems.filter(p => !a.problems.includes(p)) };
  });
  const objects = changes.map((name, i) => ({
    name, id: "draft-" + domain.issueType.id + "-" + name, order: i + 1, enabled: enabled.includes(name),
    before: before[name], after: after[name], alone: compare(baseline, run([name])),
    without: compare(baseline, run(enabled.filter(k => k !== name))),
  }));
  return { objects, baseline, combined, results: compare(baseline, combined) };
}
