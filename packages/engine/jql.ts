import { JastBuilder, type Clause } from "@atlaskit/jql-ast";
import type { Domain, Evaluation, Fields, SelectField, Truth } from "../contracts";

type Field = "labels" | "priorityId" | "projectId" | "issueTypeId" | "statusId" | "resolutionId" | "selectIds";
type Expression = {
  test: (fields: Fields) => Evaluation;
  scopedComplement: string | boolean;
};

const aliases = new Map<string, Field>([
  ["labels", "labels"],
  ["priority", "priorityId"],
  ["status", "statusId"],
  ["resolution", "resolutionId"],
  ["project", "projectId"],
  ["issuetype", "issueTypeId"],
  ["type", "issueTypeId"],
]);

function resolve(field: Field, value: string, domain: Domain, select?: SelectField) {
  const folded = value.toLowerCase();
  if (field === "labels") return folded;
  if (field === "projectId" && domain.project.key.toLowerCase() === folded) return domain.project.id;
  const options = select ? select.options : field === "projectId" ? [domain.project]
    : field === "issueTypeId" ? domain.issueTypes ?? [domain.issueType]
    : field === "statusId" ? domain.statuses ?? [] : domain.priorities;
  const matches = options.filter(option => option.id === value || option.name.toLowerCase() === folded);
  return matches.length === 1 ? matches[0].id : undefined;
}

export function joinConditions(terms: (string | boolean)[], and: boolean) {
  if (terms.includes(!and)) return !and;
  const conditions = [...new Set(terms.filter(term => typeof term === "string"))];
  if (!conditions.length) return and;
  return conditions.length === 1 ? conditions[0] : `(${conditions.join(and ? " AND " : " OR ")})`;
}

function combine(children: Expression[], and: boolean): Expression {
  return {
    test(fields) {
      const results = children.map(child => child.test(fields));
      const match = results.some(item => item.match === !and) ? !and
        : results.some(item => item.match === "unknown") ? "unknown" : and;
      return { match, reasons: results.filter(item => item.match === match).flatMap(item => item.reasons) };
    },
    scopedComplement: joinConditions(children.map(item => item.scopedComplement), !and),
  };
}

export function compile(jql: string, domain: Domain) {
  const labels = new Set<string>();
  const fieldsUsed = new Set<Field>();
  const selectIds = new Set<string>();
  const issueTypes = new Set<string>();
  const unsupported: string[] = [];
  let where = "";
  let order = "";

  function unknown(reason: string): Expression {
    unsupported.push(reason);
    return { test: () => ({ match: "unknown", reasons: [`Unknown · ${reason}`] }), scopedComplement: "" };
  }

  function lower(clause: Clause): Expression {
    if (clause.clauseType === "not") return unknown("Prefix NOT is outside the model.");
    if (clause.clauseType === "compound") {
      return combine(clause.clauses.map(lower), clause.operator.value === "and");
    }

    const { field, operator, operand } = clause;
    const source = clause.position ? jql.slice(...clause.position) : jql;
    const name = field.value.toLowerCase();
    const select = domain.selects?.find(item => `cf[${item.id}]` === name && name === field.text.toLowerCase());
    const key = select ? "selectIds" : aliases.get(name);
    if (!key || field.properties?.length) return unknown(`${field.text} is outside the model.`);
    if (!operator || !operand || clause.predicates.length) return unknown(`Unsupported clause · ${source}`);
    if (key === "statusId" && !domain.statuses?.length) return unknown("Status metadata is unavailable.");
    fieldsUsed.add(key);
    if (select) selectIds.add(select.id);
    const op = operator.value;
    const unresolved = key === "resolutionId" && (op === "=" || op === "!=") &&
      operand.operandType === "value" && operand.value.toLowerCase() === "unresolved";
    const emptyTest = operand.operandType === "keyword" || unresolved;
    const negate = op === "!=" || op === "not in" || op === "is not";
    const values = new Set<string>();
    let complement: string;
    if (unresolved || (emptyTest && (op === "is" || op === "is not") && operand.position &&
        jql.slice(...operand.position).toLowerCase() === "empty")) {
      complement = `${field.text} IS ${negate ? "" : "NOT "}EMPTY`;
    } else {
      if (key === "resolutionId") return unknown("Only empty and unresolved resolution checks are supported.");
      const list = op === "in" || op === "not in";
      if ((!list && op !== "=" && op !== "!=") || list !== (operand.operandType === "list")) {
        return unknown(`Unsupported operator or operand · ${source}`);
      }
      const entries = operand.operandType === "list" ? operand.values : [operand];
      const text: string[] = [];
      for (const entry of entries) {
        if (entry.operandType !== "value" || !entry.value || /\\[^"'\\]/.test(entry.text)) {
          return unknown(`Expected literal values · ${source}`);
        }
        if (key === "labels" && /\s/.test(entry.value)) return unknown(`A label cannot contain spaces · ${entry.text}`);
        const id = resolve(key, entry.value, domain, select);
        if (!id) return unknown(`Unresolved or ambiguous ${field.text} value · ${entry.text}`);
        if (key === "labels") labels.add(id);
        if (key === "issueTypeId") issueTypes.add(id);
        values.add(id);
        text.push(entry.text);
      }
      const flipped = list ? `${negate ? "" : "NOT "}IN (${text.join(", ")})` : `${negate ? "=" : "!="} ${text[0]}`;
      complement = `(${field.text} ${flipped} OR ${field.text} IS EMPTY)`;
    }

    return {
      test(fields) {
        const actual = key === "selectIds" ? fields.selectIds?.[select!.id] : fields[key];
        if (actual === undefined) return { match: "unknown", reasons: [`Unknown · ${field.text} was not read.`] };
        const isList = Array.isArray(actual);
        const empty = isList ? actual.length === 0 && !fields.otherLabel : actual === null;
        const found = isList ? actual.some(label => values.has(label.toLowerCase()))
          : actual !== null && values.has(actual);
        const match: Truth = emptyTest ? empty !== negate : !empty && found !== negate;
        return { match, reasons: [`${match ? "Match" : "No match"} · ${source}`] };
      },
      scopedComplement: key === "projectId" || key === "issueTypeId"
        ? !values.has(key === "projectId" ? domain.project.id : domain.issueType.id) !== negate
        : complement,
    };
  }

  let expression: Expression;
  try {
    const { query, errors } = new JastBuilder().build(jql);
    if (errors.length || !query?.where) {
      expression = unknown(errors.length ? `Invalid JQL · ${errors[0].message}` : "A JQL condition is required.");
    } else {
      const orderStart = query.orderBy?.position?.[0] ?? jql.length;
      where = jql.slice(0, orderStart).trim();
      order = jql.slice(orderStart).trim();
      expression = lower(query.where);
    }
  } catch {
    expression = unknown("The JQL expression could not be parsed.");
  }
  return { ...expression, where, order, labels: [...labels], fieldsUsed, selectIds, issueTypes, unsupported };
}

export function evaluate(jql: string, fields: Fields, domain: Domain): Evaluation {
  return compile(jql, domain).test(fields);
}
