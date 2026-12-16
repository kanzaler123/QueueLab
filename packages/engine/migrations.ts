import type { Domain, Fields, MigrationInputs, Policy, RequestType, SelectField, Truth } from "../contracts";
import { compile, type CompiledQuery, type RequestContext } from "./jql";

type Scenario = {
  domain: Domain;
  fields: Fields;
  request?: RequestContext;
  input: string;
  blocked?: string;
  uncertain?: string;
};
type Rule = { id: string; name: string; jql: string; probe?: boolean };
type Sample = MigrationInputs["sample"];
type QueryCache = Map<Domain, Map<string, CompiledQuery>>;

function compiledFor(cache: QueryCache, jql: string, domain: Domain, request?: RequestContext): CompiledQuery {
  if (request) return compile(jql, domain, request);
  let byJql = cache.get(domain);
  if (!byJql) {
    byJql = new Map();
    cache.set(domain, byJql);
  }
  let compiled = byJql.get(jql);
  if (!compiled) {
    compiled = compile(jql, domain);
    byJql.set(jql, compiled);
  }
  return compiled;
}

function scenario(id: string, title: string, rules: Rule[], before: Scenario, after: Scenario,
  fieldId?: string, sample?: Sample, cache: QueryCache = new Map()) {
  const rows = rules.map(rule => {
    const evaluate = (state: Scenario) => {
      const compiled = compiledFor(cache, rule.jql, state.domain, state.request);
      const referenced = fieldId ? compiled.selectIds.has(fieldId) : compiled.requestRefs.size > 0;
      const result = compiled.test(state.fields);
      const problem = state.blocked ?? state.uncertain;
      const reasons = problem ? [problem] : compiled.unsupported.length ? compiled.unsupported : result.reasons;
      const match: Truth = problem || compiled.unsupported.length ? "unknown" : result.match;
      return { match, reasons, referenced, explicit: compiled.requestRefs.has("list") };
    };
    const current = evaluate(before);
    const candidate = evaluate(after);
    const observed = rule.probe ? undefined : sample?.queues.find(q => q.id === rule.id);
    const conflict = observed && observed.match !== "unknown" && current.match !== "unknown" && observed.match !== current.match;
    const status = conflict ? "Baseline differs" : after.blocked ? "Creation blocked"
      : before.blocked && candidate.match !== "unknown" ? "Creation enabled"
      : current.match === "unknown" || candidate.match === "unknown" || observed?.match === "unknown" ? "Needs review"
      : current.match !== candidate.match ? "Affected"
      : current.referenced || candidate.referenced ? "Referenced · unchanged" : "Unchanged";
    return { ...rule, current, candidate, observed, status, reviewList: false };
  });
  return { id, title, before: before.input, after: after.input, rows, existing: !!sample };
}

export type TypeDraft = { copy: boolean; name: string; group: string; before: Truth; after: Truth };

export function requestMigration(policy: Policy, types: RequestType[], source: RequestType, draft: TypeDraft, sample?: Sample) {
  const { domain } = policy;
  const { group, copy } = draft;
  const name = draft.name.trim();
  if (!name || source.issueTypeId !== domain.issueType.id || (sample && sample.requestTypeId !== source.id)
    || types.some(t => (copy || t.id !== source.id) && t.name.toLowerCase() === name.toLowerCase())) {
    throw new Error("Choose a distinct type name and a request in the selected context.");
  }
  const next = { ...source, id: copy ? `draft-${source.id}` : source.id, name };
  const updated = copy ? [...types, next] : types.map(t => t.id === source.id ? next : t);
  const rules: Rule[] = [
    { id: "direct", probe: true, name: "Explicit list", jql: `"Request Type" IN (${JSON.stringify(source.name)})` },
    { id: "group", probe: true, name: "Dynamic group",
      jql: `"Request Type" IN requestTypesInGroup(${JSON.stringify(domain.project.key)}, ${JSON.stringify(group)})` },
    { id: "work-type", probe: true, name: "Underlying work type", jql: `issuetype = ${domain.issueType.id}` },
    ...policy.queues,
  ];
  const fields: Fields = { projectId: domain.project.id, issueTypeId: domain.issueType.id };
  const state = (catalog: RequestType[], type: RequestType, member: Truth, values: Fields): Scenario => ({
    domain, fields: values, request: { types: catalog, id: type.id, group, member },
    input: `${type.name} (#${type.id}) · ${member === "unknown" ? "Membership unknown" : member ? "In group" : "Outside group"}`,
  });
  const existing = sample?.issue.fields ?? fields;
  const cases = [scenario(sample?.issue.key ?? "RT-1", sample ? "Existing request" : "Source example", rules,
    state(types, source, draft.before, existing),
    state(updated, copy ? source : next, copy ? draft.before : draft.after, existing), undefined, sample)];
  if (copy) {
    const future = scenario("RT-2", "Future copy · compare before and after group assignment", rules,
      state(updated, next, false, fields), state(updated, next, draft.after, fields));
    for (const [i, row] of future.rows.entries()) {
      row.reviewList = row.candidate.explicit && row.candidate.match === false && cases[0].rows[i].candidate.match === true;
    }
    cases.push(future);
  }
  return cases;
}

export type FieldDraft = {
  optionId: string; name: string; disabled: boolean;
  beforeDefault: string; afterDefault: string; beforeRequired: Truth; afterRequired: Truth;
};

export function fieldMigration(policy: Policy, field: SelectField, draft: FieldDraft, sample?: Sample) {
  const { domain } = policy;
  const selected = field.options.find(o => o.id === draft.optionId);
  if (!selected || !draft.name.trim() || domain.selects?.filter(f => f.id === field.id).length !== 1) {
    throw new Error("Check the field context, option ID and name.");
  }
  const options = field.options.map(o => o.id === selected.id ? { ...o, name: draft.name.trim() } : o);
  const updated = { ...domain, selects: domain.selects.map(f => f.id === field.id ? { ...f, options } : f) };
  const ref = `cf[${field.id}]`;
  const rules: Rule[] = [
    { id: "name", probe: true, name: "Option name", jql: `${ref} = ${JSON.stringify(selected.name)}` },
    { id: "id", probe: true, name: "Option ID", jql: `${ref} = ${selected.id}` },
    { id: "empty", probe: true, name: "Empty field", jql: `${ref} IS EMPTY` },
    ...policy.queues,
  ];
  const base = { projectId: domain.project.id, issueTypeId: domain.issueType.id };
  const state = (after: boolean, fields: Fields, creating = false): Scenario => {
    const value = fields.selectIds?.[field.id];
    const option = (after ? options : field.options).find(o => o.id === value);
    const required = after ? draft.afterRequired : draft.beforeRequired;
    const input = option ? `${option.name} (#${option.id})` : value === null ? "Empty" : "Unknown";
    const blocked = !creating ? undefined : after && draft.disabled && value === selected.id ? "Option disabled"
      : value === null && required === true ? "Required field missing" : undefined;
    const uncertain = creating && value === null && required === "unknown" ? "Required setting unknown"
      : creating && value !== null && !option ? "Default unknown" : undefined;
    return { domain: after ? updated : domain, fields, input: blocked ?? uncertain ?? input, blocked, uncertain };
  };
  const values = (id: string) => id === "unknown" ? base : { ...base, selectIds: { [field.id]: id || null } };
  const cache: QueryCache = new Map();
  const cases = [];
  if (sample) cases.push(scenario(sample.issue.key, "Existing request", rules,
    state(false, sample.issue.fields), state(true, sample.issue.fields), field.id, sample, cache));
  for (const [i, id] of [selected.id, ""].entries()) {
    cases.push(scenario(`F-${i + 1}`, id ? "Stored selection" : "Stored empty value", rules,
      state(false, values(id)), state(true, values(id)), field.id, undefined, cache));
  }
  cases.push(scenario("F-3", "Future request · field omitted", rules,
    state(false, values(draft.beforeDefault), true), state(true, values(draft.afterDefault), true), field.id, undefined, cache));
  cases.push(scenario("F-4", "Future request · option selected", rules,
    state(false, values(selected.id), true), state(true, values(selected.id), true), field.id, undefined, cache));
  return cases;
}
