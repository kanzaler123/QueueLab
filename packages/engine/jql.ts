import { JastBuilder, type Clause, type Jast } from "@atlaskit/jql-ast";
import type { Domain, Evaluation, Fields, RequestType, SelectField, StatusCategory, Truth } from "../contracts";

type Field = "labels" | "priorityId" | "projectId" | "issueTypeId" | "statusId" | "resolutionId" | "selectIds";
type Expression = {
  test: (fields: Fields) => Evaluation;
  testMatch: (fields: Fields) => Truth;
  emptyComparison?: (fields: Fields) => boolean;
  scopedPositive: string | boolean;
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

const RESERVED = new Set([
  "and", "or", "not", "in", "is", "empty", "null", "order", "by", "asc", "desc",
  "was", "changed", "on", "before", "after", "during", "from", "to", "cf",
  "true", "false", "like", "as", "select", "where", "insert", "update", "delete",
  "set", "values", "into", "having", "group", "distinct", "between", "exists",
  "case", "when", "then", "else", "end", "union", "join", "limit", "offset",
  "all", "any", "some", "with", "fetch", "first", "next", "only", "rows", "row",
  "current", "nulls", "last",
]);

function isWs(c: number) {
  return c === 32 || c === 9 || c === 10 || c === 13;
}
function isAlpha(c: number) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}
function isDigit(c: number) {
  return c >= 48 && c <= 57;
}
function isIdentChar(c: number) {
  return isAlpha(c) || isDigit(c) || c === 95;
}
function isValueChar(c: number) {
  return isIdentChar(c) || c === 45;
}

type FastClause = { clause: Clause; start: number; end: number };

function fastParseAst(jql: string): Jast | null {
  const len = jql.length;
  if (len === 0 || len > 8192) return null;
  let pos = 0;

  const skipWs = () => {
    while (pos < len && isWs(jql.charCodeAt(pos))) pos++;
  };

  const matchWord = (word: string): number => {
    const wlen = word.length;
    if (pos + wlen > len) return -1;
    for (let i = 0; i < wlen; i++) {
      let c = jql.charCodeAt(pos + i);
      if (c >= 65 && c <= 90) c += 32;
      if (c !== word.charCodeAt(i)) return -1;
    }
    if (pos + wlen < len && isValueChar(jql.charCodeAt(pos + wlen))) return -1;
    return pos + wlen;
  };

  const parseQuoted = (): { text: string; value: string; start: number; end: number } | null => {
    const quote = jql.charCodeAt(pos);
    if (quote !== 34 && quote !== 39) return null;
    const start = pos++;
    while (pos < len) {
      const c = jql.charCodeAt(pos);
      if (c === 92 || c < 32) return null; // backslash escape or control char -> fallback
      if (c === quote) {
        const end = ++pos;
        if (end - start <= 2) return null; // empty quoted string -> fallback
        return { text: jql.slice(start, end), value: jql.slice(start + 1, end - 1), start, end };
      }
      pos++;
    }
    return null;
  };

  const parseField = (): { text: string; value: string; start: number; end: number } | null => {
    skipWs();
    if (pos >= len) return null;
    const c = jql.charCodeAt(pos);
    if (c === 34 || c === 39) return parseQuoted();
    if (!isAlpha(c)) return null;
    const start = pos;
    if ((c === 99 || c === 67) && pos + 3 < len) {
      const c1 = jql.charCodeAt(pos + 1);
      if ((c1 === 102 || c1 === 70) && jql.charCodeAt(pos + 2) === 91) {
        let p = pos + 3;
        const dStart = p;
        while (p < len && isDigit(jql.charCodeAt(p))) p++;
        if (p > dStart && p < len && jql.charCodeAt(p) === 93) {
          pos = p + 1;
          if (pos < len && (jql.charCodeAt(pos) === 46 || jql.charCodeAt(pos) === 91)) return null;
          const text = jql.slice(start, pos);
          return { text, value: text, start, end: pos };
        }
        return null;
      }
    }
    while (pos < len && isIdentChar(jql.charCodeAt(pos))) pos++;
    if (pos < len) {
      const next = jql.charCodeAt(pos);
      if (next === 46 || next === 91 || next === 45) return null; // property / bracket / hyphen in field
    }
    const text = jql.slice(start, pos);
    if (RESERVED.has(text.toLowerCase())) return null;
    return { text, value: text, start, end: pos };
  };

  const parseSimpleValue = (): { operandType: "value"; text: string; value: string; position: [number, number] } | null => {
    skipWs();
    if (pos >= len) return null;
    const c = jql.charCodeAt(pos);
    if (c === 34 || c === 39) {
      const q = parseQuoted();
      if (!q) return null;
      return { operandType: "value", text: q.text, value: q.value, position: [q.start, q.end] };
    }
    if (!isIdentChar(c)) return null;
    const start = pos++;
    while (pos < len && isValueChar(jql.charCodeAt(pos))) pos++;
    if (pos < len) {
      const next = jql.charCodeAt(pos);
      if (next === 40 || next === 46 || next === 91) return null; // function call or property -> handle elsewhere
    }
    const text = jql.slice(start, pos);
    if (RESERVED.has(text.toLowerCase())) return null;
    return { operandType: "value", text, value: text, position: [start, pos] };
  };

  const parseFunction = (): {
    operandType: "function";
    function: { text: string; value: string; position: [number, number] };
    arguments: { text: string; value: string; position: [number, number] }[];
    position: [number, number];
  } | null => {
    skipWs();
    if (pos >= len || !isAlpha(jql.charCodeAt(pos))) return null;
    const start = pos;
    let p = pos + 1;
    while (p < len && isIdentChar(jql.charCodeAt(p))) p++;
    if (p >= len || jql.charCodeAt(p) !== 40) return null;
    const fnName = jql.slice(start, p);
    if (RESERVED.has(fnName.toLowerCase())) return null;
    pos = p + 1;
    const args: { text: string; value: string; position: [number, number] }[] = [];
    skipWs();
    if (pos < len && jql.charCodeAt(pos) === 41) {
      const end = ++pos;
      return {
        operandType: "function",
        function: { text: fnName, value: fnName, position: [start, p] },
        arguments: args,
        position: [start, end],
      };
    }
    for (;;) {
      const arg = parseSimpleValue();
      if (!arg) return null;
      args.push({ text: arg.text, value: arg.value, position: arg.position });
      skipWs();
      if (pos >= len) return null;
      const ch = jql.charCodeAt(pos);
      if (ch === 44) { pos++; continue; }
      if (ch === 41) {
        const end = ++pos;
        return {
          operandType: "function",
          function: { text: fnName, value: fnName, position: [start, p] },
          arguments: args,
          position: [start, end],
        };
      }
      return null;
    }
  };

  const parseTerminal = (): FastClause | null => {
    const field = parseField();
    if (!field) return null;
    skipWs();
    if (pos >= len) return null;
    const opStart = pos;
    let opValue: "=" | "!=" | "in" | "not in" | "is" | "is not";
    const c = jql.charCodeAt(pos);
    if (c === 61) {
      if (pos + 1 < len && (jql.charCodeAt(pos + 1) === 61 || jql.charCodeAt(pos + 1) === 126)) return null;
      opValue = "=";
      pos++;
    } else if (c === 33 && pos + 1 < len && jql.charCodeAt(pos + 1) === 61) {
      opValue = "!=";
      pos += 2;
    } else {
      const isEnd = matchWord("is");
      if (isEnd !== -1) {
        pos = isEnd;
        skipWs();
        const notEnd = matchWord("not");
        if (notEnd !== -1) {
          pos = notEnd;
          opValue = "is not";
        } else {
          opValue = "is";
        }
      } else {
        const inEnd = matchWord("in");
        if (inEnd !== -1) {
          pos = inEnd;
          opValue = "in";
        } else {
          const notEnd = matchWord("not");
          if (notEnd === -1) return null;
          pos = notEnd;
          skipWs();
          const notInEnd = matchWord("in");
          if (notInEnd === -1) return null;
          pos = notInEnd;
          opValue = "not in";
        }
      }
    }
    const opEnd = pos;
    skipWs();
    if (pos >= len) return null;

    let operand: Record<string, unknown>;
    let end: number;
    if (opValue === "is" || opValue === "is not") {
      const kwStart = pos;
      const emptyEnd = matchWord("empty");
      const kwEnd = emptyEnd !== -1 ? emptyEnd : matchWord("null");
      if (kwEnd === -1) return null;
      pos = kwEnd;
      end = kwEnd;
      operand = { type: "operand", operandType: "keyword", value: "empty", position: [kwStart, kwEnd] };
    } else if (opValue === "in" || opValue === "not in") {
      if (jql.charCodeAt(pos) === 40) {
        const listStart = pos++;
        const values = [];
        for (;;) {
          const item = parseSimpleValue();
          if (!item) return null;
          values.push({ type: "operand", ...item });
          skipWs();
          if (pos >= len) return null;
          const ch = jql.charCodeAt(pos);
          if (ch === 44) { pos++; continue; }
          if (ch === 41) { end = ++pos; break; }
          return null;
        }
        operand = { type: "operand", operandType: "list", values, position: [listStart, end] };
      } else {
        const fn = parseFunction();
        if (!fn) return null;
        end = fn.position[1];
        operand = { type: "operand", ...fn };
      }
    } else {
      const saved = pos;
      const fn = parseFunction();
      if (fn) {
        end = fn.position[1];
        operand = { type: "operand", ...fn };
      } else {
        pos = saved;
        const val = parseSimpleValue();
        if (!val) return null;
        end = val.position[1];
        operand = { type: "operand", ...val };
      }
    }

    const clause = {
      type: "clause",
      clauseType: "terminal",
      field: { text: field.text, value: field.value, properties: [], position: [field.start, field.end] },
      operator: { text: jql.slice(opStart, opEnd), value: opValue, position: [opStart, opEnd] },
      operand,
      predicates: [],
      position: [field.start, end],
    } as unknown as Clause;
    return { clause, start: field.start, end };
  };

  const parseNot = (): FastClause | null => {
    skipWs();
    if (pos >= len) return null;
    const notEnd = matchWord("not");
    if (notEnd !== -1) {
      const notStart = pos;
      pos = notEnd;
      const inner = parseNot();
      if (!inner) return null;
      const clause = {
        type: "clause",
        clauseType: "not",
        clause: inner.clause,
        operator: { value: "not", position: [notStart, notEnd] },
        position: [notStart, inner.end],
      } as unknown as Clause;
      return { clause, start: notStart, end: inner.end };
    }
    if (jql.charCodeAt(pos) === 40) {
      const start = pos++;
      const inner = parseOr();
      if (!inner) return null;
      skipWs();
      if (pos >= len || jql.charCodeAt(pos) !== 41) return null;
      const end = ++pos;
      return { clause: inner.clause, start, end };
    }
    return parseTerminal();
  };

  const parseAnd = (): FastClause | null => {
    const first = parseNot();
    if (!first) return null;
    let clauses: Clause[] | null = null;
    let lastEnd = first.end;
    for (;;) {
      skipWs();
      const andEnd = matchWord("and");
      if (andEnd === -1) break;
      pos = andEnd;
      const next = parseNot();
      if (!next) return null;
      if (!clauses) clauses = [first.clause];
      clauses.push(next.clause);
      lastEnd = next.end;
    }
    if (!clauses) return first;
    const clause = {
      type: "clause",
      clauseType: "compound",
      operator: { value: "and", position: null },
      clauses,
      position: [first.start, lastEnd],
    } as unknown as Clause;
    return { clause, start: first.start, end: lastEnd };
  };

  const parseOr = (): FastClause | null => {
    const first = parseAnd();
    if (!first) return null;
    let clauses: Clause[] | null = null;
    let lastEnd = first.end;
    for (;;) {
      skipWs();
      const orEnd = matchWord("or");
      if (orEnd === -1) break;
      pos = orEnd;
      const next = parseAnd();
      if (!next) return null;
      if (!clauses) clauses = [first.clause];
      clauses.push(next.clause);
      lastEnd = next.end;
    }
    if (!clauses) return first;
    const clause = {
      type: "clause",
      clauseType: "compound",
      operator: { value: "or", position: null },
      clauses,
      position: [first.start, lastEnd],
    } as unknown as Clause;
    return { clause, start: first.start, end: lastEnd };
  };

  const where = parseOr();
  if (!where) return null;
  skipWs();
  let orderBy: { position: [number, number] } | undefined;
  if (pos < len) {
    const orderStart = pos;
    const orderEnd = matchWord("order");
    if (orderEnd === -1) return null;
    pos = orderEnd;
    skipWs();
    const byEnd = matchWord("by");
    if (byEnd === -1) return null;
    pos = byEnd;
    for (;;) {
      const f = parseField();
      if (!f) return null;
      skipWs();
      const ascEnd = matchWord("asc");
      if (ascEnd !== -1) {
        pos = ascEnd;
        skipWs();
      } else {
        const descEnd = matchWord("desc");
        if (descEnd !== -1) {
          pos = descEnd;
          skipWs();
        }
      }
      if (pos < len && jql.charCodeAt(pos) === 44) {
        pos++;
        continue;
      }
      break;
    }
    orderBy = { position: [orderStart, pos] };
    skipWs();
  }
  if (pos !== len) return null;
  return {
    query: { type: "query", where: where.clause, ...(orderBy ? { orderBy } : {}), position: [where.start, pos] },
    represents: jql,
    errors: [],
  } as unknown as Jast;
}

const AST_CACHE_LIMIT = 512;
const astCache = new Map<string, Jast>();
let fallbackBuilder: JastBuilder | undefined;

function parseAst(jql: string): Jast {
  const cached = astCache.get(jql);
  if (cached) {
    astCache.delete(jql);
    astCache.set(jql, cached);
    return cached;
  }
  const built = fastParseAst(jql) ?? (fallbackBuilder ??= new JastBuilder()).build(jql);
  if (astCache.size >= AST_CACHE_LIMIT) {
    const oldest = astCache.keys().next().value;
    if (oldest !== undefined) astCache.delete(oldest);
  }
  astCache.set(jql, built);
  return built;
}

function resolve(field: Field, value: string, domain: Domain, select?: SelectField) {
  const folded = value.toLowerCase();
  if (field === "labels") return folded;
  if (field === "projectId" && domain.project.key.toLowerCase() === folded) return domain.project.id;
  const options = select ? select.options : field === "projectId" ? [domain.project]
    : field === "issueTypeId" ? domain.issueTypes ?? [domain.issueType]
    : field === "statusId" ? domain.statuses ?? [] : domain.priorities;
  let found: string | undefined;
  for (let i = 0; i < options.length; i++) {
    const opt = options[i];
    if (opt.id === value || opt.name.toLowerCase() === folded) {
      if (found !== undefined) return undefined;
      found = opt.id;
    }
  }
  return found;
}

function resolveStatusCategory(value: string, categories: StatusCategory[]) {
  const folded = value.toLowerCase();
  let found: string | undefined;
  for (let i = 0; i < categories.length; i++) {
    const cat = categories[i];
    if (cat.id === value || cat.key.toLowerCase() === folded || cat.name.toLowerCase() === folded) {
      if (found !== undefined) return undefined;
      found = cat.id;
    }
  }
  return found;
}

export function joinConditions(terms: (string | boolean)[], and: boolean) {
  if (terms.includes(!and)) return !and;
  const conditions = [...new Set(terms.filter((term): term is string => typeof term === "string" && term.length > 0))];
  if (!conditions.length) return and;
  return conditions.length === 1 ? conditions[0] : `(${conditions.join(and ? " AND " : " OR ")})`;
}

function combine(children: Expression[], and: boolean): Expression {
  const len = children.length;
  const emptyChecks: ((fields: Fields) => boolean)[] = [];
  for (let i = 0; i < len; i++) {
    const check = children[i].emptyComparison;
    if (check) emptyChecks.push(check);
  }
  const emptyComparison = emptyChecks.length === 0 ? undefined
    : emptyChecks.length === 1 ? emptyChecks[0]
    : (fields: Fields) => {
      for (let i = 0; i < emptyChecks.length; i++) {
        if (emptyChecks[i](fields)) return true;
      }
      return false;
    };

  const stop = !and;
  const scopedPositive = joinConditions(children.map(item => item.scopedPositive), and);
  const scopedComplement = joinConditions(children.map(item => item.scopedComplement), !and);

  if (len === 2) {
    const c0 = children[0], c1 = children[1];
    const t0 = c0.test, t1 = c1.test;
    const m0 = c0.testMatch, m1 = c1.testMatch;
    return {
      emptyComparison,
      test(fields) {
        const r0 = t0(fields);
        const r1 = t1(fields);
        const a = r0.match, b = r1.match;
        const match: Truth = a === stop || b === stop ? stop : a === "unknown" || b === "unknown" ? "unknown" : and;
        if (a === match) {
          if (b !== match) return r0;
          return { match, reasons: [...r0.reasons, ...r1.reasons] };
        }
        return r1;
      },
      testMatch(fields) {
        const a = m0(fields);
        if (a === stop) return stop;
        const b = m1(fields);
        if (b === stop) return stop;
        return a === "unknown" || b === "unknown" ? "unknown" : and;
      },
      scopedPositive,
      scopedComplement,
    };
  }

  const testFns = children.map(c => c.test);
  const matchFns = children.map(c => c.testMatch);
  return {
    emptyComparison,
    test(fields) {
      const results = new Array<Evaluation>(len);
      let hasStop = false;
      let hasUnknown = false;
      for (let i = 0; i < len; i++) {
        const r = testFns[i](fields);
        results[i] = r;
        const m = r.match;
        if (m === stop) hasStop = true;
        else if (m === "unknown") hasUnknown = true;
      }
      const match: Truth = hasStop ? stop : hasUnknown ? "unknown" : and;
      let single: Evaluation | undefined;
      let count = 0;
      for (let i = 0; i < len; i++) {
        if (results[i].match === match) {
          single = results[i];
          count++;
        }
      }
      if (count === 1) return single!;
      const reasons: string[] = [];
      for (let i = 0; i < len; i++) {
        const r = results[i];
        if (r.match === match) {
          const rr = r.reasons;
          for (let j = 0; j < rr.length; j++) reasons.push(rr[j]);
        }
      }
      return { match, reasons };
    },
    testMatch(fields) {
      let hasUnknown = false;
      for (let i = 0; i < len; i++) {
        const m = matchFns[i](fields);
        if (m === stop) return stop;
        if (m === "unknown") hasUnknown = true;
      }
      return hasUnknown ? "unknown" : and;
    },
    scopedPositive,
    scopedComplement,
  };
}

export type RequestContext = { types: RequestType[]; id: string; group: string; member: Truth;
  sla?: { name: string; running: Truth; paused: Truth } };

export function compile(jql: string, domain: Domain, request?: RequestContext) {
  const labels = new Set<string>();
  const fieldsUsed = new Set<Field>();
  const selectIds = new Set<string>();
  const priorityIds = new Set<string>();
  const statusIds = new Set<string>();
  let statusCategoryUsed = false;
  const selectOptionIds = new Map<string, Set<string>>();
  const issueTypes = new Set<string>();
  const requestRefs = new Set<"list" | "group">();
  const unsupported: string[] = [];
  let where = "";
  let order = "";
  let cachedCategories: StatusCategory[] | null | undefined;

  function unknown(reason: string): Expression {
    unsupported.push(reason);
    const ev: Evaluation = { match: "unknown", reasons: [`Unknown · ${reason}`] };
    return {
      test: () => ev,
      testMatch: () => "unknown",
      scopedPositive: "",
      scopedComplement: "",
    };
  }

  function lower(clause: Clause): Expression {
    if (clause.clauseType === "not") {
      const source = clause.position ? jql.slice(...clause.position) : jql;
      const inner = lower(clause.clause);
      const innerTest = inner.test;
      const innerMatch = inner.testMatch;
      const innerEmpty = inner.emptyComparison;
      const emptyEval: Evaluation = { match: "unknown", reasons: [`Unknown · Verify NOT on empty values · ${source}`] };
      const matchPrefix = `Match · ${source}`;
      const noMatchPrefix = `No match · ${source}`;
      return {
        emptyComparison: innerEmpty,
        test(fields) {
          const result = innerTest(fields);
          if (result.match === "unknown") return result;
          if (innerEmpty?.(fields)) return emptyEval;
          const match = !result.match;
          return { match, reasons: [match ? matchPrefix : noMatchPrefix, ...result.reasons] };
        },
        testMatch(fields) {
          const m = innerMatch(fields);
          if (m === "unknown") return "unknown";
          if (innerEmpty?.(fields)) return "unknown";
          return !m;
        },
        scopedPositive: inner.scopedComplement,
        scopedComplement: inner.scopedPositive,
      };
    }
    if (clause.clauseType === "compound") {
      return combine(clause.clauses.map(lower), clause.operator.value === "and");
    }

    const { field, operator, operand } = clause;
    const source = clause.position ? jql.slice(...clause.position) : jql;
    const name = field.value.toLowerCase();
    if (request?.sla && name === request.sla.name.toLowerCase() && !field.properties?.length && !clause.predicates.length
      && operand?.operandType === "function" && !operand.arguments.length && operator?.value === "=") {
      const fn = operand.function.value.toLowerCase();
      if (fn !== "running" && fn !== "paused") return unknown(`Unsupported SLA function · ${source}`);
      const match = request.sla[fn];
      const ev: Evaluation = { match, reasons: [`${match === "unknown" ? "Unknown" : match ? "Match" : "No match"} · ${source}`] };
      return {
        test: () => ev,
        testMatch: () => match,
        scopedPositive: source, scopedComplement: `NOT (${source})`,
      };
    }
    if (request && (name === "request type" || name === "customer request type")) {
      requestRefs.add(operand?.operandType === "function" ? "group" : "list");
      if (field.properties?.length || clause.predicates.length || !operand || !operator
        || domain.selects?.some(s => s.name.toLowerCase() === name)) return unknown(`Ambiguous or unsupported · ${source}`);
      const op = operator.value;
      const list = op === "in" || op === "not in";
      let found: boolean;
      if (list && operand.operandType === "function" && operand.function.value.toLowerCase() === "requesttypesingroup") {
        const [project, group] = operand.arguments;
        if (operand.arguments.length !== 2 || project.value.toLowerCase() !== domain.project.key.toLowerCase()
          || group.value !== request.group || !request.group || request.member === "unknown") {
          return unknown(`Confirm request type group membership · ${source}`);
        }
        found = request.member;
      } else {
        if ((!list && op !== "=" && op !== "!=") || list !== (operand.operandType === "list")) {
          return unknown(`Unsupported request type condition · ${source}`);
        }
        found = false;
        for (const item of operand.operandType === "list" ? operand.values : [operand]) {
          if (item.operandType !== "value") return unknown(`Unsupported request type · ${source}`);
          const folded = item.value.toLowerCase();
          let matched: RequestType | undefined;
          let count = 0;
          for (let i = 0; i < request.types.length; i++) {
            const t = request.types[i];
            if (t.name.toLowerCase() === folded) { matched = t; count++; }
          }
          if (count !== 1) return unknown(`Unresolved or ambiguous request type · ${item.text}`);
          if (matched!.id === request.id) found = true;
        }
      }
      const match = found !== (op === "!=" || op === "not in");
      const ev: Evaluation = { match, reasons: [`${match ? "Match" : "No match"} · ${source}`] };
      return {
        test: () => ev,
        testMatch: () => match,
        scopedPositive: source, scopedComplement: `NOT (${source})`,
      };
    }
    const isStatusCategory = name === "statuscategory";
    let select: SelectField | undefined;
    const domainSelects = domain.selects;
    if (domainSelects?.length) {
      const fieldTextLower = field.text.toLowerCase();
      if (name === fieldTextLower && name.startsWith("cf[") && name.endsWith("]")) {
        const cid = name.slice(3, -1);
        for (let i = 0; i < domainSelects.length; i++) {
          if (domainSelects[i].id === cid) { select = domainSelects[i]; break; }
        }
      }
      if (!select && !isStatusCategory && !aliases.has(name)) {
        let count = 0;
        for (let i = 0; i < domainSelects.length; i++) {
          if (domainSelects[i].name.toLowerCase() === name) { select = domainSelects[i]; count++; }
        }
        if (count > 1) return unknown(`Ambiguous custom field name · ${field.text}. Use cf[ID].`);
      }
    }
    const key = isStatusCategory ? "statusId" : select ? "selectIds" : aliases.get(name);
    if (!key || field.properties?.length) return unknown(`${field.text} is outside the model.`);
    if (!operator || !operand || clause.predicates.length) return unknown(`Unsupported clause · ${source}`);
    if (key === "statusId" && !domain.statuses?.length) return unknown("Status metadata is unavailable.");
    let categories: StatusCategory[] = [];
    if (isStatusCategory) {
      if (cachedCategories === undefined) {
        const seen = new Map<string, StatusCategory>();
        let ok = true;
        for (const status of domain.statuses ?? []) {
          if (!status.category?.id || !status.category.key || !status.category.name) {
            ok = false;
            break;
          }
          seen.set(status.category.id, status.category);
        }
        cachedCategories = ok ? [...seen.values()] : null;
      }
      if (!cachedCategories) return unknown("Status category metadata is unavailable.");
      categories = cachedCategories;
    }
    fieldsUsed.add(key);
    if (select) selectIds.add(select.id);
    if (isStatusCategory) statusCategoryUsed = true;
    const op = operator.value;
    const unresolved = key === "resolutionId" && (op === "=" || op === "!=") &&
      operand.operandType === "value" && operand.value.toLowerCase() === "unresolved";
    const emptyTest = operand.operandType === "keyword" || unresolved;
    const negate = op === "!=" || op === "not in" || op === "is not";
    const values = new Set<string>();
    let complement: string;
    const keywordText = operand.position ? jql.slice(...operand.position).toLowerCase() : "";
    if (unresolved || (emptyTest && (op === "is" || op === "is not") && (keywordText === "empty" || keywordText === "null"))) {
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
        if (isStatusCategory) {
          const catId = resolveStatusCategory(entry.value, categories);
          if (!catId) return unknown(`Unresolved or ambiguous ${field.text} value · ${entry.text}`);
          for (const status of domain.statuses ?? []) {
            if (status.category?.id === catId) values.add(status.id);
          }
        } else {
          const id = resolve(key, entry.value, domain, select);
          if (!id) return unknown(`Unresolved or ambiguous ${field.text} value · ${entry.text}`);
          if (key === "labels") labels.add(id);
          if (key === "issueTypeId") issueTypes.add(id);
          if (key === "priorityId") priorityIds.add(id);
          if (key === "statusId") statusIds.add(id);
          if (select) {
            let bucket = selectOptionIds.get(select.id);
            if (!bucket) {
              bucket = new Set<string>();
              selectOptionIds.set(select.id, bucket);
            }
            bucket.add(id);
          }
          values.add(id);
        }
        text.push(entry.text);
      }
      const flipped = list ? `${negate ? "" : "NOT "}IN (${text.join(", ")})` : `${negate ? "=" : "!="} ${text[0]}`;
      complement = `(${field.text} ${flipped} OR ${field.text} IS EMPTY)`;
    }

    const fixedScoped = key === "projectId" || key === "issueTypeId";
    const fixedHolds = fixedScoped
      ? (emptyTest ? false : values.has(key === "projectId" ? domain.project.id : domain.issueType.id)) !== negate
      : undefined;

    const trueEval: Evaluation = { match: true, reasons: [`Match · ${source}`] };
    const falseEval: Evaluation = { match: false, reasons: [`No match · ${source}`] };
    const unreadEval: Evaluation = { match: "unknown", reasons: [`Unknown · ${field.text} was not read.`] };
    const scopedPositive = fixedScoped ? fixedHolds! : source;
    const scopedComplement = fixedScoped ? !fixedHolds! : complement;

    if (key === "labels") {
      const emptyComparison = emptyTest ? undefined
        : (fields: Fields) => {
          const v = fields.labels;
          return Array.isArray(v) && v.length === 0 && !fields.otherLabel;
        };
      let testMatch: (fields: Fields) => Truth;
      if (emptyTest) {
        testMatch = fields => {
          const actual = fields.labels;
          if (actual === undefined) return "unknown";
          const empty = actual.length === 0 && !fields.otherLabel;
          return empty !== negate;
        };
      } else if (values.size === 1) {
        const target = values.values().next().value!;
        testMatch = fields => {
          const actual = fields.labels;
          if (actual === undefined) return "unknown";
          const len = actual.length;
          if (len === 0) return fields.otherLabel ? negate : false;
          for (let i = 0; i < len; i++) {
            const label = actual[i];
            if (label === target || label.toLowerCase() === target) return !negate;
          }
          return negate;
        };
      } else {
        testMatch = fields => {
          const actual = fields.labels;
          if (actual === undefined) return "unknown";
          const len = actual.length;
          if (len === 0) return fields.otherLabel ? negate : false;
          for (let i = 0; i < len; i++) {
            const label = actual[i];
            if (values.has(label) || values.has(label.toLowerCase())) return !negate;
          }
          return negate;
        };
      }
      return {
        emptyComparison,
        testMatch,
        test(fields) {
          const m = testMatch(fields);
          return m === "unknown" ? unreadEval : m ? trueEval : falseEval;
        },
        scopedPositive,
        scopedComplement,
      };
    }

    if (key === "selectIds") {
      const sid = select!.id;
      const emptyComparison = emptyTest ? undefined : (fields: Fields) => fields.selectIds?.[sid] === null;
      let testMatch: (fields: Fields) => Truth;
      if (emptyTest) {
        testMatch = fields => {
          const actual = fields.selectIds?.[sid];
          return actual === undefined ? "unknown" : (actual === null) !== negate;
        };
      } else if (values.size === 1) {
        const target = values.values().next().value!;
        testMatch = fields => {
          const actual = fields.selectIds?.[sid];
          if (actual === undefined) return "unknown";
          if (actual === null) return false;
          return (actual === target) !== negate;
        };
      } else {
        testMatch = fields => {
          const actual = fields.selectIds?.[sid];
          if (actual === undefined) return "unknown";
          if (actual === null) return false;
          return values.has(actual) !== negate;
        };
      }
      return {
        emptyComparison,
        testMatch,
        test(fields) {
          const m = testMatch(fields);
          return m === "unknown" ? unreadEval : m ? trueEval : falseEval;
        },
        scopedPositive,
        scopedComplement,
      };
    }

    if (isStatusCategory) {
      const domainIssueTypeId = domain.issueType.id;
      const knownStatuses = new Set(domain.statuses!.map(status => status.id));
      const otherTypeEval: Evaluation = { match: "unknown", reasons: ["Unknown · Status category belongs to another work type."] };
      const unknownStatusEval: Evaluation = { match: "unknown", reasons: ["Unknown · Status is outside the selected workflow."] };
      const emptyComparison = emptyTest ? undefined : (fields: Fields) => (fields.statusId as unknown) === null;
      const singleTarget = values.size === 1 ? values.values().next().value! : undefined;
      return {
        emptyComparison,
        testMatch(fields) {
          if (fields.issueTypeId !== undefined && fields.issueTypeId !== domainIssueTypeId) return "unknown";
          const actual = fields.statusId;
          if (actual === undefined || (actual !== null && !knownStatuses.has(actual))) return "unknown";
          const empty = (actual as unknown) === null;
          if (emptyTest) return empty !== negate;
          if (empty) return false;
          const found = singleTarget !== undefined ? actual === singleTarget : values.has(actual);
          return found !== negate;
        },
        test(fields) {
          if (fields.issueTypeId !== undefined && fields.issueTypeId !== domainIssueTypeId) return otherTypeEval;
          const actual = fields.statusId;
          if (actual === undefined) return unreadEval;
          if (actual !== null && !knownStatuses.has(actual)) return unknownStatusEval;
          const empty = (actual as unknown) === null;
          if (emptyTest) return (empty !== negate) ? trueEval : falseEval;
          if (empty) return falseEval;
          const found = singleTarget !== undefined ? actual === singleTarget : values.has(actual);
          return (found !== negate) ? trueEval : falseEval;
        },
        scopedPositive,
        scopedComplement,
      };
    }

    const readScalar: (fields: Fields) => string | null | undefined =
      key === "priorityId" ? fields => fields.priorityId
      : key === "projectId" ? fields => fields.projectId
      : key === "issueTypeId" ? fields => fields.issueTypeId
      : key === "statusId" ? fields => fields.statusId
      : fields => fields.resolutionId;

    const emptyComparison = emptyTest ? undefined : (fields: Fields) => readScalar(fields) === null;
    let testMatch: (fields: Fields) => Truth;
    if (emptyTest) {
      testMatch = fields => {
        const actual = readScalar(fields);
        return actual === undefined ? "unknown" : (actual === null) !== negate;
      };
    } else if (values.size === 1) {
      const target = values.values().next().value!;
      testMatch = fields => {
        const actual = readScalar(fields);
        if (actual === undefined) return "unknown";
        if (actual === null) return false;
        return (actual === target) !== negate;
      };
    } else {
      testMatch = fields => {
        const actual = readScalar(fields);
        if (actual === undefined) return "unknown";
        if (actual === null) return false;
        return values.has(actual) !== negate;
      };
    }
    return {
      emptyComparison,
      testMatch,
      test(fields) {
        const m = testMatch(fields);
        return m === "unknown" ? unreadEval : m ? trueEval : falseEval;
      },
      scopedPositive,
      scopedComplement,
    };
  }

  let expression: Expression;
  try {
    const { query, errors } = parseAst(jql);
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
  return {
    ...expression, where, order, labels: [...labels], fieldsUsed, selectIds,
    priorityIds, statusIds, statusCategoryUsed, selectOptionIds, issueTypes, requestRefs, unsupported,
  };
}

export function slaRepairs(jql: string, metric: string, exception: string) {
  try {
    const { query, errors } = parseAst(jql);
    const where = query?.where;
    if (errors.length || !query || where?.clauseType !== "compound" || where.operator.value !== "and") return;
    const metricLower = metric.toLowerCase();
    const isMetric = (c: Clause) => c.clauseType !== "compound" && c.clauseType !== "not"
      && c.field.value.toLowerCase() === metricLower;
    const countMetric = (c: Clause): number => c.clauseType === "compound"
      ? c.clauses.reduce((n, child) => n + countMetric(child), 0)
      : c.clauseType === "not" ? countMetric(c.clause)
      : isMetric(c) ? 1 : 0;
    const matches = where.clauses.filter(c => isMetric(c)
      && c.clauseType !== "compound" && c.clauseType !== "not"
      && !c.field.properties?.length && !c.predicates.length
      && c.operator?.value === "=" && c.operand?.operandType === "function" && !c.operand.arguments.length
      && c.operand.function.value.toLowerCase() === "running");
    if (matches.length !== 1 || countMetric(where) !== 1 || !matches[0].position || where.clauses.some(c => !c.position)) return;
    const [from, to] = matches[0].position;
    const order = query.orderBy?.position ? " " + jql.slice(query.orderBy.position[0]) : "";
    return {
      narrow: jql.slice(0, from) + "(" + jql.slice(from, to) + " OR (" + exception + "))" + jql.slice(to),
      broad: where.clauses.filter(c => c !== matches[0]).map(c => "(" + jql.slice(...c.position!) + ")").join(" AND ") + order,
    };
  } catch { return; }
}

export type CompiledQuery = ReturnType<typeof compile>;

export function evaluate(jql: string, fields: Fields, domain: Domain): Evaluation {
  return compile(jql, domain).test(fields);
}
