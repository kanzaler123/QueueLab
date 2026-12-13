import { describe, expect, it } from "vitest";
import type { Domain, Fields, Policy, Queue, Truth } from "../contracts";
import { check, checkAsync, compare, compareAsync, evaluate, referencedLabels, representsCase, suggest } from "./index";

const domain: Domain = {
  project: { id: "101", key: "HELP", name: "Help desk" },
  issueType: { id: "24", name: "服务请求" },
  priorities: [{ id: "7", name: "High" }, { id: "8", name: "常规" }],
  includeEmptyPriority: false,
  complete: true,
  assumptions: ["Selected project and issue type."],
};
const sample: Fields = { projectId: "101", issueTypeId: "24", priorityId: "7", labels: ["Alpha", "b"] };

function policy(a: string, b: string, overrides: Partial<Policy> = {}): Policy {
  return {
    id: "test", name: "Support", revision: 1, sourceFingerprint: "", serviceDeskId: "12",
    domain, scope: "project = HELP", coverage: true, requireFallback: false,
    queues: [
      { id: "a", role: "business", kind: "native", name: "A", jql: a },
      { id: "b", role: "business", kind: "draft", name: "B", jql: b },
    ],
    targets: [], regressions: [], exclusive: [], ...overrides,
  };
}

it("rejects generated repairs that exceed the candidate limit including ordering", () => {
  const jql = Array(239).fill("priority != 7").join(" OR ") + " ORDER BY created DESC";
  const p = policy("priority = 7 AND labels = vip", jql);
  expect(jql.length).toBeLessThanOrEqual(4096);
  expect(() => suggest(p, "b", check(p).witnesses[0])).toThrow(/4096 characters/);
});

describe("Single-select field context", () => {
  const field = { id: "42", name: "Urgency", options: [{ id: "5", name: "High" }, { id: "6", name: "Medium" }] };
  const scoped = { ...domain, selects: [field] };

  it("resolves explicit field IDs, distinguishes missing values and excludes empty from negatives", () => {
    const medium = { ...sample, selectIds: { 42: "6" } };
    const empty = { ...sample, selectIds: { 42: null } };
    expect(evaluate('cf[42] IN ("medium", 5) AND cf[42] != 5', medium, scoped).match).toBe(true);
    expect(evaluate("cf[42] NOT IN (5)", empty, scoped).match).toBe(false);
    expect(evaluate("cf[42] IS EMPTY", empty, scoped).match).toBe(true);
    expect(evaluate("cf[42] IS EMPTY", sample, scoped).match).toBe("unknown");
    expect(evaluate("cf[42] = 6", medium, domain).match).toBe("unknown");
    expect(evaluate("cf[42] = 8", medium, scoped).match).toBe("unknown");
    expect(evaluate("Urgency = Medium", medium, scoped).match).toBe(true);
    const dup = { ...scoped, selects: [field, { ...field, id: "43" }] };
    expect(evaluate("Urgency = Medium", medium, dup).match).toBe("unknown");
    expect(evaluate("cf[42] = Medium", medium, dup).match).toBe(true);
  });

  it("checks every option and empty, and protects options outside the context during repairs", () => {
    const p = policy("cf[42] = 5", "cf[42] != 5", { domain: scoped });
    const result = check(p);
    expect(result.model).toMatchObject({ status: "FAIL_MODEL", totalStates: 12 });
    expect(result.witnesses).toHaveLength(4);
    const witness = result.witnesses[0];
    expect(witness.fields.selectIds).toEqual({ 42: null });
    expect(representsCase(witness.fields, { ...witness.fields, selectIds: { 42: "6" } }, [])).toBe(false);
    const jql = suggest(p, "b", witness)!;
    expect(compare(p, "b", jql)).toMatchObject({ safe: true, outsideScope: [] });
    const risk = compare(p, "b", "cf[42] = 6 OR cf[42] IS EMPTY");
    expect(risk.after.model.status).toBe("PASS_MODEL");
    expect(risk.safe).toBe(false);
    expect(risk.outsideScope.some(f => f.selectIds?.["42"] === "OTHER")).toBe(true);
    const limited = compare(p, "b", jql, { maxStates: 5 });
    expect(limited.safe).toBe(false);
    expect(limited.after.model.status).toBe("UNKNOWN");
    expect(limited.added).toEqual([witness.fields]);
    expect(limited.resolved).toHaveLength(1);
  });
});

describe("JQL membership", () => {
  it.each<[string, Truth]>([
    ['"Labels" IN (other, "ALPHA")', true],
    ['labels != "alpha"', false],
    ["labels NOT IN (b, c)", false],
    ["labels NOT IN (x, y)", true],
    ["labels IS EMPTY", false],
    ["labels IS NOT EMPTY", true],
    ["priority = High AND priority = 7", true],
    ['priority IN ("常规", 7)', true],
    ["project = help AND project = 101", true],
    ['type = 24 AND IssueType = "服务请求"', true],
    ["labels = B OR labels = c AND priority = 8", true],
    ["(labels = B OR labels = c) AND priority = 8", false],
    ["labels = 'b' ORDER BY updated DESC, priority ASC", true],
    ["labels = B OR status = Open", true],
    ["labels = c AND status = Open", false],
    ["labels = c OR status = Open", "unknown"],
    ["labels = b AND status = Open", "unknown"],
    ["priority = undefinedPriority", "unknown"],
    ["priority > 7", "unknown"],
    ["labels IN (alpha, currentUser())", "unknown"],
    ["NOT (labels = alpha)", false],
    ["NOT (labels = missing)", true],
    ["NOT (labels = alpha AND priority = 8)", true],
    ["NOT (assignee = currentUser())", "unknown"],
    ["labels = EMPTY", "unknown"],
    ['labels = "not valid"', "unknown"],
    ["labels IS NULL", false],
    ["labels IS NOT NULL", true],
    ["labels WAS alpha", "unknown"],
    ["labels = alpha ORDER BY", "unknown"],
    ["labels = alpha AND", "unknown"],
    ["labels = alpha unexpected", "unknown"],
    ["", "unknown"],
  ])("%s", (jql, expected) => {
    const result = evaluate(jql, sample, domain);
    expect(result.match).toBe(expected);
    expect(result.reasons[0]).toContain(expected === "unknown" ? "Unknown" : expected ? "Match" : "No match");
  });

  it("keeps missing fields, empty sets, unreferenced labels and literal EMPTY separate", () => {
    for (const [jql, empty, other] of [
      ["labels != a", false, true],
      ["labels NOT IN (a, b)", false, true],
      ["labels IS NOT EMPTY", false, true],
      ["labels IS EMPTY", true, false],
    ] as const) {
      expect(evaluate(jql, {}, domain).match).toBe("unknown");
      expect(evaluate(jql, { labels: [] }, domain).match).toBe(empty);
      expect(evaluate(jql, { labels: [], otherLabel: true }, domain).match).toBe(other);
    }
    expect(evaluate('labels = "EMPTY"', { labels: ["empty"] }, domain).match).toBe(true);
    expect(evaluate("priority IS EMPTY", { priorityId: null }, domain).match).toBe(true);
    expect(evaluate("priority NOT IN (7, 8)", { priorityId: null }, domain).match).toBe(false);
    expect(evaluate("priority IS EMPTY", {}, domain).match).toBe("unknown");
  });

  it("does not guess between two site values with the same name", () => {
    const ambiguous = { ...domain, priorities: [...domain.priorities, { id: "9", name: "HIGH" }] };
    expect(evaluate("priority = High", sample, ambiguous).match).toBe("unknown");
  });
});

describe("finite model", () => {
  it("limits workflow dimensions to the fields used, with missing values distinct from unresolved", () => {
    const service = { ...domain, statuses: [{ id: "5", name: "Open" }, { id: "6", name: "Done" }],
      issueTypes: [domain.issueType, { id: "25", name: "Task" }] };
    const open = { ...sample, statusId: "5", resolutionId: null };
    expect(evaluate("resolution = Unresolved AND status IN (Open, 6)", open, service).match).toBe(true);
    expect(evaluate("resolution != Unresolved", open, service).match).toBe(false);
    expect(evaluate("resolution IS EMPTY", sample, service).match).toBe("unknown");
    expect(evaluate("resolution = Fixed", open, service).match).toBe("unknown");
    expect(evaluate("issuetype = Task", open, service).match).toBe(false);
    expect(evaluate("issuetype = Missing", open, service).match).toBe("unknown");
    const p = policy("resolution = Unresolved", "resolution IS NOT EMPTY", { domain: service });
    expect(check(p).model).toMatchObject({ totalStates: 8, status: "PASS_MODEL" });
    const scoped = { ...p, scope: "status = Open AND resolution IS EMPTY" };
    const result = check(scoped);
    expect(result.model).toMatchObject({ totalStates: 16, status: "PASS_MODEL" });
    expect(result.states).toHaveLength(4);
    expect(compare(scoped, "a", "resolution IS EMPTY AND status = Open").safe).toBe(false);
    expect(compare(scoped, "a", "resolution IS EMPTY OR issuetype = Task").safe).toBe(false);
  });

  it("links a Jira issue only to the same abstract case, including OTHER and workflow state", () => {
    const model = { ...sample, statusId: "5", resolutionId: null, labels: ["b"], otherLabel: true };
    const observed = { ...model, labels: ["B", "not-in-query"], otherLabel: undefined };
    expect(representsCase(model, observed, ["a", "b"])).toBe(true);
    expect(representsCase(model, { ...observed, labels: ["b"] }, ["a", "b"])).toBe(false);
    expect(representsCase(model, { ...observed, labels: ["b", "a", "c"] }, ["a", "b"])).toBe(false);
    expect(representsCase(model, { ...observed, resolutionId: undefined }, ["a", "b"])).toBe(false);
    expect(representsCase(model, { ...observed, statusId: "6" }, ["a", "b"])).toBe(false);
    expect(representsCase(model, { ...observed, projectId: "111" }, ["a", "b"])).toBe(false);
    const nullModel: Fields = { projectId: "101", issueTypeId: "24", priorityId: null, labels: [], otherLabel: false };
    expect(representsCase(nullModel, { projectId: "101", issueTypeId: "24", priorityId: null, labels: [] }, [])).toBe(true);
    expect(representsCase(nullModel, { projectId: "101", issueTypeId: "24", labels: [] }, [])).toBe(false);
  });

  it("preserves the OTHER-only counterexample and all combinations, including a label named OTHER", () => {
    for (const a of ["backup", "OTHER"]) {
      const result = check(policy(`labels IN (${a}, customer)`, "labels IS EMPTY"));
      expect(result.model).toMatchObject({ status: "FAIL_MODEL", complete: true, totalStates: 16, exploredStates: 16 });
      expect(result.states).toHaveLength(16);
      expect(result.witnesses).toHaveLength(2);
      for (const witness of result.witnesses) {
        expect(witness.fields).toMatchObject({ labels: [], otherLabel: true });
        expect(witness.jiraStatus).toBe("NOT_CHECKED");
      }
    }
  });

  it("refines the domain for labels in the scope, targets and candidate", () => {
    const base = policy("labels = apple", "labels IS EMPTY", { scope: "labels = pear" });
    const refined = { ...base, targets: [{ queueId: "b", when: "labels = BANANA", expected: true }] };
    expect(referencedLabels(refined)).toEqual(["apple", "banana", "pear"]);
    const result = check(refined);
    expect(result.domainFingerprint).not.toBe(check(base).domainFingerprint);
    expect(result.states.every(state => state.fields.labels?.includes("pear"))).toBe(true);
    const diff = compare(refined, "b", "labels = kiwi");
    expect(diff.before.model.totalStates).toBe(64);
    expect(diff.before.domainFingerprint).toBe(diff.after.domainFingerprint);
    expect(diff.before.domainFingerprint).not.toBe(result.domainFingerprint);
  });

  it("limits overlap checks to explicit groups and keeps fallback distinct from business coverage", () => {
    const p = policy("labels = a", "labels = b", { requireFallback: true });
    const fallback: Queue = { id: "f", kind: "draft", name: "All", role: "fallback", jql: "project = HELP" };
    p.queues.push(fallback, { ...fallback, id: "o", name: "Watch", role: "observer" });
    const open = check(p);
    expect(open.witnesses.every(w => w.fallbackOnly && w.violations[0].kind === "coverage")).toBe(true);
    expect(open.witnesses).toHaveLength(4);
    const exclusive = check({ ...p, exclusive: [["a", "b"]] });
    expect(exclusive.witnesses.filter(w => w.violations[0].kind === "overlap")).toHaveLength(4);
    fallback.jql = "priority = High";
    expect(check(p).witnesses.filter(w => w.violations.some(v => v.kind === "fallback"))).toHaveLength(8);
  });

  it("keeps unknowns from creating false gaps or passes", () => {
    const p = policy("labels = a", "assignee = currentUser()", { exclusive: [["a", "b"]] });
    const result = check(p);
    expect(result.model.status).toBe("UNKNOWN");
    expect(result.witnesses).toHaveLength(0);
    p.queues[1].role = "observer";
    const partial = check(p);
    expect(partial.model.status).toBe("UNKNOWN");
    expect(partial.witnesses).toHaveLength(4);
    expect(check({ ...p, scope: "status = open" }).states).toHaveLength(0);
  });

  it("does not certify missing domain data, invalid obligations, empty scope, cancellation or truncation", () => {
    const p = policy("priority = 7", "priority != 7");
    expect(check(p).model.status).toBe("PASS_MODEL");
    expect(check({ ...p, domain: { ...domain, includeEmptyPriority: true } }).model.status).toBe("FAIL_MODEL");
    expect(check({ ...p, domain: { ...domain, complete: false } }).model.status).toBe("UNKNOWN");
    expect(check({ ...p, scope: "priority = 7 AND priority = 8" }).model.status).toBe("UNKNOWN");
    expect(check({ ...p, exclusive: [["a", "missing"]] }).model.status).toBe("UNKNOWN");
    const controller = new AbortController();
    const stopped = check(p, { signal: controller.signal, onProgress: n => { if (n === 2) controller.abort(); } });
    expect(stopped.model).toMatchObject({ status: "UNKNOWN", complete: false, exploredStates: 2 });
    const huge = policy(`labels IN (${Array.from({ length: 40 }, (_, i) => "a" + i).join(",")})`, "project = HELP");
    expect(check(huge, { maxStates: 3 }).model).toMatchObject({
      status: "UNKNOWN", complete: false, exploredStates: 3, totalStates: 2 ** 42,
    });
  });
});

describe("candidate comparison", () => {
  it("fills scoped gaps while retaining VIP ownership, order and the original queue", () => {
    const p = policy("priority = 7 AND labels = vip", "priority != 7 ORDER BY created DESC", {
      scope: "project = HELP AND (labels IS EMPTY OR labels NOT IN (skip))",
      exclusive: [["a", "b"]],
      targets: [
        { queueId: "a", when: "priority = 7 AND labels = vip", expected: true },
        { queueId: "b", when: "priority = 7 AND labels = vip", expected: false },
      ],
    });
    const source = check(p);
    const jql = suggest(p, "b", source.witnesses[0])!;
    expect(jql).toMatch(/ ORDER BY created DESC$/);
    const diff = compare(p, "b", jql);
    expect(diff.safe).toBe(true);
    expect(diff.after.model.status).toBe("PASS_MODEL");
    expect(diff.added).toEqual(source.witnesses.map(w => w.fields));
    expect(diff.removed).toHaveLength(0);
    expect(diff.resolved).toEqual(source.witnesses);
    expect(diff.outsideScope).toHaveLength(0);
    expect(check(p)).toEqual(source);
  });

  it("rejects scope leaks, including leaks outside the fixed project and issue type", () => {
    const p = policy("priority = 7", "priority != 7", { scope: "labels IS EMPTY" });
    const diff = compare(p, "b", "priority != 7 OR labels IS EMPTY");
    expect(diff.after.model.status).toBe("PASS_MODEL");
    expect(diff.outsideScope.some(f => f.issueTypeId === "OTHER")).toBe(true);
    expect(diff.outsideScope.some(f => f.projectId === "OTHER")).toBe(true);
    expect(diff.safe).toBe(false);
    const inProject = compare(p, "b", "priority != 7 OR (project = HELP AND type = 24 AND labels IS NOT EMPTY)");
    expect(inProject.outsideScope.every(f => f.projectId === "101" && f.issueTypeId === "24")).toBe(true);
    expect(inProject.safe).toBe(false);
  });

  it("rejects leaking to projects with additional priorities or an empty priority", () => {
    const p = policy("priority = 7", "priority != 7");
    for (const branch of ["priority NOT IN (7, 8)", "priority IS EMPTY"]) {
      const diff = compare(p, "a", `priority = 7 OR (${branch})`);
      expect(diff.outsideScope.length).toBeGreaterThan(0);
      expect(diff.safe).toBe(false);
    }
  });

  it("keeps unmodeled values unchanged even inside the selected project and type", () => {
    const scope = "project = HELP AND type = 24";
    const p = policy("priority = 7 AND labels = vip", "priority != 7", { scope });
    const broad = `priority != 7 OR (${scope} AND (labels != vip OR labels IS EMPTY))`;
    expect(compare(p, "b", broad).outsideScope).toContainEqual(expect.objectContaining({
      projectId: "101", issueTypeId: "24", priorityId: null,
    }));
    const candidate = suggest(p, "b", check(p).witnesses[0])!;
    expect(compare(p, "b", candidate).safe).toBe(true);
    expect(evaluate(candidate, { ...sample, priorityId: null }, domain).match).toBe(false);
    const status = { ...p, domain: { ...domain, statuses: [{ id: "5", name: "Open" }] } };
    expect(compare(status, "b", `priority != 7 OR (${scope} AND status != 5)`).outsideScope)
      .toContainEqual(expect.objectContaining({ statusId: "OTHER" }));
  });

  it("never counts an unknown membership as a resolved or newly introduced failure", () => {
    const p = policy("priority = 7", "priority = 7");
    const uncertain = "assignee = currentUser()";
    expect(compare(p, "a", uncertain).resolved).toHaveLength(0);
    p.queues[0].jql = uncertain;
    expect(compare(p, "a", "priority = 7").newFailures).toHaveLength(0);
  });

  it("reports newly broken and resolved assertions even when both versions fail on the same state", () => {
    const p = policy("priority = 7", "priority = 7", {
      targets: [{ queueId: "b", when: "priority = 8", expected: false }],
    });
    const diff = compare(p, "b", "priority = 8");
    expect(diff.resolved.map(w => w.violations[0].kind)).toEqual(["coverage", "coverage"]);
    expect(diff.newFailures.map(w => w.violations[0].kind)).toEqual(["target", "target"]);
    expect(diff.removed).toHaveLength(2);
    expect(diff.safe).toBe(false);
    expect(suggest(p, "b", diff.before.witnesses[0])).toBeUndefined();
  });

  it("removes explicit overlaps only inside U and refuses to remove protected members", () => {
    const p = policy("labels = vip", "project = HELP", {
      scope: "priority = 7", exclusive: [["a", "b"]],
    });
    const first = check(p).witnesses[0];
    const candidate = suggest(p, "b", first)!;
    expect(candidate).toBeTruthy();
    const diff = compare(p, "b", candidate);
    expect(diff.safe).toBe(true);
    expect(diff.removed.every(f => f.priorityId === "7")).toBe(true);
    p.targets = [{ queueId: "b", when: "labels = vip", expected: true }];
    expect(suggest(p, "b", first)).toBeUndefined();
  });

  it("adds only the unassigned branch across three business queues and retains the project boundary", () => {
    const scope = "project = 101 AND issuetype = 24";
    const p = policy(`${scope} AND labels = a`, `${scope} AND labels = b`, { scope });
    p.queues.push({ id: "c", name: "C", role: "business", kind: "draft", jql: `${scope} AND labels = c` });
    const initial = check(p);
    const jql = suggest(p, "c", initial.witnesses[0])!;
    expect(jql).not.toMatch(/project IS EMPTY|issuetype IS EMPTY/);
    const diff = compare(p, "c", jql);
    expect(diff.safe).toBe(true);
    expect(diff.added).toEqual(initial.witnesses.map(w => w.fields));
  });

  it("fills fallback and positive targets, removes negative targets, and declines incomplete evidence", () => {
    const p = policy("priority = 7", "priority != 7");
    p.queues.push({ id: "f", name: "Fallback", kind: "draft", role: "fallback", jql: "priority = 7" });
    p.requireFallback = true;
    const fill = suggest(p, "f", check(p).witnesses[0])!;
    expect(compare(p, "f", fill).safe).toBe(true);
    p.requireFallback = false;
    for (const expected of [true, false]) {
      p.targets = [{ queueId: "f", expected, when: expected ? "priority = 8" : "priority = 7" }];
      const jql = suggest(p, "f", check(p).witnesses[0])!;
      expect(compare(p, "f", jql).safe).toBe(true);
    }
    expect(compare(p, "f", "status = Open").safe).toBe(false);
    expect(compare(p, "f", "priority = 7", { maxStates: 1 }).safe).toBe(false);
  });

  it.each([
    "labels IN (x, y)", "labels NOT IN (x, y)", "labels = x", "labels != y",
    "labels IS EMPTY", "labels IS NOT EMPTY", "(priority = 7 OR labels = x) AND labels != y",
  ])("preserves the truth table of %s across every generated state", jql => {
    const p = policy(jql, jql);
    const original = check(p);
    for (const state of original.states) {
      expect(state.matches.a).toEqual(evaluate(jql, state.fields, domain));
      const concrete = {
        ...state.fields, otherLabel: false,
        labels: [...state.fields.labels!, ...(state.fields.otherLabel ? ["extra", "未引用"] : [])],
      };
      expect(evaluate(jql, concrete, domain)).toEqual(state.matches.a);
      expect(state.violations.length > 0).toBe(state.matches.a.match === false);
    }
    const candidate = suggest(p, "b", original.witnesses[0])!;
    const diff = compare(p, "b", candidate);
    expect(diff.safe).toBe(true);
    expect(diff.added).toEqual(original.witnesses.map(w => w.fields));
    expect(diff.removed).toHaveLength(0);
  });

  it("supports statusCategory, lossless quotient compression, capped outsideScope, multi-overlap repair, and async checks", async () => {
    const richDomain: Domain = {
      ...domain,
      priorities: [1, 2, 3, 4, 5, 6, 7].map(i => ({ id: String(i), name: `P${i}` })),
      statuses: [
        { id: "10", name: "Waiting", category: { id: "2", key: "new", name: "To Do" } },
        { id: "11", name: "Triaged", category: { id: "2", key: "new", name: "To Do" } },
        { id: "12", name: "Working", category: { id: "4", key: "indeterminate", name: "In Progress" } },
        { id: "13", name: "Escalated", category: { id: "4", key: "indeterminate", name: "In Progress" } },
        { id: "14", name: "Resolved", category: { id: "3", key: "done", name: "Done" } },
        { id: "15", name: "Closed", category: { id: "3", key: "done", name: "Done" } },
      ],
    };
    const issueOpen: Fields = { projectId: "101", issueTypeId: "24", priorityId: "1", statusId: "10", labels: ["vip"] };
    const issueDone: Fields = { ...issueOpen, statusId: "14" };
    expect(evaluate('statusCategory != "Done"', issueOpen, richDomain).match).toBe(true);
    expect(evaluate('statusCategory != "Done"', issueDone, richDomain).match).toBe(false);
    expect(evaluate("statusCategory IN (new, indeterminate)", issueOpen, richDomain).match).toBe(true);

    // 7 priorities * 6 statuses * 2 resolutions * 2^(4+1) = 2,688 > 2,048 -> compresses losslessly within budget!
    const largePolicy = policy(
      'project = 101 AND issuetype = 24 AND statusCategory != Done AND resolution IS NULL AND priority = 1 AND labels IN (a, b, c, d)',
      'project = 101 AND issuetype = 24 AND statusCategory != Done AND resolution IS NULL AND NOT (priority = 1 AND labels IN (a, b, c, d))',
      { domain: richDomain, scope: "project = 101 AND issuetype = 24 AND statusCategory != Done AND resolution IS NULL" },
    );
    const compressed = check(largePolicy);
    expect(compressed.model.complete).toBe(true);
    expect(compressed.model.status).toBe("PASS_MODEL");
    expect(compressed.model.compressed).toBe(true);
    expect(compressed.model.concreteStates).toBe(2688);
    expect(compressed.model.exploredStates).toBeLessThan(2048);

    // Bounded outsideScope retains exact count while capping array length
    const leaked = compare(largePolicy, "b", "priority != 1", { maxOutsideScope: 5 });
    expect(leaked.safe).toBe(false);
    expect(leaked.outsideScope).toHaveLength(5);
    expect(leaked.outsideScopeCount).toBeGreaterThan(5);

    // Multi-overlap removal handles two exclusive queues in one suggestion
    const multiOverlap = policy("labels = a", "labels = b", {
      scope: "project = 101 AND issuetype = 24",
      exclusive: [["a", "c"], ["b", "c"]],
    });
    multiOverlap.queues.push({ id: "c", name: "C", kind: "draft", role: "business", jql: "project = 101 AND issuetype = 24" });
    const overlapWitness = check(multiOverlap).witnesses.find(w => w.violations.filter(v => v.kind === "overlap").length === 2)!;
    const repaired = suggest(multiOverlap, "c", overlapWitness)!;
    expect(repaired).toBeTruthy();
    expect(compare(multiOverlap, "c", repaired).safe).toBe(true);

    // Simplified suggestion factors shared project/issuetype and omits impossible priority IS EMPTY
    const cleanPolicy = policy(
      'project = 101 AND issuetype = 24 AND priority = 7 AND labels = "VIP"',
      "project = 101 AND issuetype = 24 AND priority != 7",
      { scope: "project = 101 AND issuetype = 24", exclusive: [["a", "b"]] },
    );
    const cleanJql = suggest(cleanPolicy, "b", check(cleanPolicy).witnesses[0])!;
    expect(cleanJql).not.toMatch(/priority IS EMPTY/i);
    expect(cleanJql.startsWith("project = 101 AND issuetype = 24 AND (")).toBe(true);
    expect(compare(cleanPolicy, "b", cleanJql).safe).toBe(true);

    // Async variants match sync results and respect AbortSignal
    let ticks = 0;
    const asyncCheck = await checkAsync(cleanPolicy, { onProgress: () => { ticks++; } });
    expect(asyncCheck.model).toEqual(check(cleanPolicy).model);
    expect(ticks).toBeGreaterThan(0);
    const asyncCmp = await compareAsync(cleanPolicy, "b", cleanJql);
    expect(asyncCmp.safe).toBe(true);
    const abort = new AbortController();
    abort.abort();
    expect((await checkAsync(cleanPolicy, { signal: abort.signal })).model.status).toBe("UNKNOWN");
  });
});
