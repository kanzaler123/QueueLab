import { expect, it } from "vitest";
import { businessClock } from "./calendar";
import { branches, compareFlow, controls, demoDomain, expressions, initialFlow, repairs, replay, simulateMatrix, variants } from "./flow";
import { evaluate } from "./jql";
import { importRule } from "./importRule";

const flow = initialFlow(demoDomain);
const run = (i: number, repair = 0, draft = flow) => replay(demoDomain, draft, controls[i], true, true, repairs[repair]);

it("keeps unsupported automation and empty negation inconclusive", () => {
  const trigger = { type: "jira.issue.event.trigger:created" };
  const components = [{ type: "jira.jql.condition", value: { jql: "labels = ship" } },
    { type: "jira.issue.transition", value: { destinationStatus: { id: "4" } } }];
  const parsed = importRule(JSON.stringify({ rules: [{ trigger, components },
    { trigger, components: [...components, { type: "send.email" }] }] }));
  expect(parsed[0]).toMatchObject({ skipped: [], rule: { enabled: false, when: "(labels = ship)", value: "4" } });
  expect(parsed[1].skipped).toContain("send.email");
  expect(importRule(JSON.stringify({ rules: [null, { trigger, components: [null] }] })).every(r => r.skipped.length > 0)).toBe(true);
  const malformed = { type: "jira.issue.event.trigger:transitioned", value: { fromStatus: { type: "ID", value: "3" } } };
  expect(importRule(JSON.stringify({ rules: [{ trigger: malformed, components }] }))[0].skipped.length).toBeGreaterThan(0);
  expect(evaluate("NOT (labels = x)", { labels: [] }, demoDomain).match).toBe("unknown");
});

it("respects imported trigger filters, external changes and rule chaining", () => {
  const components = [{ type: "jira.issue.edit", value: { operations: [{ field: { value: "priority" }, type: "SET", value: "5" }] } }];
  const triggers = [
    { type: "jira.issue.event.trigger:transitioned", value: { fromStatus: [{ type: "NAME", value: "Open" }] } },
    { type: "jira.issue.field.changed", value: { changeType: "ANY_CHANGE", fields: [{ value: "labels" }] } },
  ];
  const imported = importRule(JSON.stringify({ rules: triggers.map(trigger => ({ trigger, components })) }), demoDomain.statuses);
  const [status, labels] = imported.map(item => ({ ...item.rule, enabled: true, when: "project = 1" }));
  expect(status).toMatchObject({ from: "3", cascading: false });
  expect(run(0, 0, { ...flow, extra: [status] }).waiting.urgent).toBe(false);
  expect(run(0, 0, { ...flow, extra: [{ ...status, cascading: true }] }).waiting.urgent).toBe(true);
  const event = { at: flow.evaluated, action: "Labels" as const, value: "customer" };
  const reordered = { ...event, value: "ship-early,advance,advance" };
  expect(run(0, 0, { ...flow, extra: [labels], event: reordered })).toMatchObject({ gap: true, waiting: { urgent: false } });
  expect(run(5, 0, { ...flow, extra: [labels], event }).waiting.urgent).toBe(true);
  expect(run(5, 0, { ...flow, extra: [{ ...labels, field: "priority" }], event }).waiting.urgent).toBe(false);
  expect(run(0, 0, { ...flow, event: { ...event, at: flow.created } }).waiting.error).toContain("event time");
  const later = [{ ...event, at: flow.resume, value: "second" }];
  expect(run(5, 0, { ...flow, event, later }).steps.filter(s => s.event === "External update").map(s => s.labels))
    .toEqual([["customer"], ["second"]]);
  expect(run(5, 0, { ...flow, event: later[0], later: [event] }).waiting.error).toContain("event time");
});

it("only loses shipping coverage under both changes and compares all four branches on each repair", () => {
  const results = branches.map(({ a, b }) => replay(demoDomain, flow, controls[0], a, b, "Original"));
  expect(results.map(r => r.waiting.onboarding)).toEqual([true, true, true, false]);
  expect(results.map(r => r.waiting.cycle)).toEqual(["Running", "Running", "Running", "Paused"]);
  expect(results[3].gap).toBe(true);
  expect(run(0, 1).waiting).toMatchObject({ cycle: "Paused", onboarding: true });
  expect(run(1, 1).allowed).toBe(true);
  expect(run(2, 1).waiting.urgent).toBe(true);
  expect(run(3, 1).waiting.onboarding).toBe(false);
  expect(run(4, 1).waiting.onboarding).toBe(false);
  expect(run(5).waiting.state).toBe("Open");
  expect(controls.flatMap((_, i) => run(i, 1).problems)).toEqual([]);
  expect(run(1, 2).problems).toContain("Extra waiting request");
  expect(run(0, 3).problems).toContain("Timer not paused");
  expect(run(0, 1, { ...flow, narrow: "labels = ship-early OR resolution IS EMPTY" }).waiting.onboarding).toBe(true);
  expect(run(3, 1, { ...flow, narrow: "labels = ship-early OR resolution IS EMPTY" }).problems).toContain("Outside onboarding scope");
});

it("propagates a new request default through automation and evaluates the group filter separately", () => {
  const domain = { ...demoDomain, selects: [{ id: "70", name: "Delivery", options: [{ id: "8", name: "Courier" }] }] };
  const scenario = { ...flow, group: "Employees", member: true, defaults: { "70": "8" },
    rule: { ...flow.rule, when: "cf[70] = Courier" },
    queue: '"Request Type" IN requestTypesInGroup("DEMO", "Employees") AND "Time to resolution" = running()' };
  const run = (input: number, member: boolean) => replay(domain, { ...scenario, member }, controls[input], true, true, "Original");
  expect(run(0, true).waiting).toMatchObject({ cycle: "Paused", onboarding: false });
  expect(run(0, true).final.onboarding).toBe(true);
  expect(run(0, false).final.onboarding).toBe(false);
  expect(run(5, true).waiting.selectIds).toBeUndefined();
});

it("traces a single-select assignment into a field trigger without conflating same-name options", () => {
  const selects = [{ id: "70", name: "Delivery", options: [{ id: "8", name: "Courier" }, { id: "9", name: "Courier" }] }];
  const domain = { ...demoDomain, selects };
  const field = "customfield_70";
  const exported = JSON.stringify({ rules: [
    { trigger: { type: "jira.issue.event.trigger:created" }, components: [
      { type: "jira.issue.edit", value: { operations: [{ field: { value: field }, type: "SET", value: "9" }] } }] },
    { trigger: { type: "jira.issue.field.changed", value: { changeType: "ANY_CHANGE", fields: [{ value: field }] } },
      canOtherRuleTrigger: true, components: [{ type: "jira.jql.condition", value: { jql: "cf[70] = 9" } },
        { type: "jira.issue.edit", value: { operations: [{ field: { value: "priority" }, type: "SET", value: "5" }] } }] },
  ] });
  const parsed = importRule(exported, domain.statuses, selects);
  expect(parsed.flatMap(p => p.skipped)).toEqual([]);
  const [write, react] = parsed.map(p => ({ ...p.rule, enabled: true, when: p.rule.when || "project = 1" }));
  const result = (value: string) => replay(domain, { ...flow, defaults: { "70": "8" }, extra: [{ ...write, value }, react] },
    controls[0], true, true, "Original");
  expect(result("9").steps[0].selectIds).toEqual({ "70": "8" });
  expect(result("9").waiting).toMatchObject({ selectIds: { "70": "9" }, urgent: true });
  expect(result("8").waiting.urgent).toBe(false);
  expect(replay(domain, { ...flow, extra: [write, react] }, controls[0], true, true, "Original").waiting.urgent).toBe("unknown");
  expect(result("empty").waiting.selectIds).toEqual({ "70": null });
  expect(result("10").waiting.error).toContain("Unknown field context");
  expect(importRule(exported).every(p => p.skipped.length > 0)).toBe(true);
});

it("compares captured settings, isolated changes, omissions and a repair against the same controls", () => {
  const baseline = { flow, branch: 0, repair: repairs[0] };
  const both = { ...baseline, branch: 3 };
  const comparison = compareFlow(demoDomain, baseline, both, []);
  expect(comparison.objects.map(o => o.name)).toEqual(["Automation", "SLA"]);
  expect(comparison.objects.every(o => o.alone[0].result === "Unchanged" && o.without[0].result === "Unchanged")).toBe(true);
  expect(comparison.results[0]).toMatchObject({ result: "New gap", violations: ["Shipment missing"] });
  expect(comparison.results[1].result).toBe("Allowed absence");
  expect(compareFlow(demoDomain, baseline, both, ["SLA"]).results[0].result).toBe("Unchanged");
  expect(compareFlow(demoDomain, both, { ...both, repair: repairs[1] }, []).results[0].result).toBe("Restored");
  expect(run(0, 0, { ...flow, applicable: "labels = outside" }).waiting).toMatchObject({ cycle: "Not applicable", clock: undefined });
  const project = { ...demoDomain };
  expect(replay(project, initialFlow(project), controls[0], false, false, "Original").problems).toEqual([]);
  const invalid = { ...both, repair: repairs[1], flow: { ...flow, queue: "labels = hardware" } };
  expect(compareFlow(demoDomain, baseline, invalid, []).results[0].result).toBe("Unknown");
  const withEvent = { ...both, flow: { ...flow, event: { at: flow.evaluated, action: "Priority" as const, value: flow.high } } };
  const eventDiff = compareFlow(demoDomain, both, withEvent, []);
  expect(eventDiff.objects.map(o => o.name)).toEqual(["Automation"]);
  expect(eventDiff.results[0].result).toBe("Restored");
  const swapped = { ...both, flow: { ...flow, initial: flow.waiting, waiting: flow.initial } };
  const swapDiff = compareFlow(demoDomain, both, swapped, []);
  expect(swapDiff.objects.map(o => o.name)).toContain("Workflow");
  expect(swapDiff.baseline[0][0].waiting.error).toBe("");
});

it("detects a new gap after recovery even when waiting was allowed or the earlier gap was fixed", () => {
  const original = { flow: { ...flow, checkOnboarding: false, requireShipping: false }, branch: 3, repair: repairs[0] };
  const repaired = { ...original, repair: repairs[1] };
  const waitingOnly = { ...repaired, flow: { ...repaired.flow, narrow: "status = 4 AND labels = ship-early" } };
  for (const before of [original, repaired]) {
    const { results } = compareFlow(demoDomain, before, waitingOnly, []);
    expect(results.slice(0, 3).map(r => r.result)).toEqual(["New gap", "New gap", "Membership changed"]);
    expect(results.slice(3, 5).map(r => r.result)).toEqual(["Unchanged", "Unchanged"]);
  }
  expect(compareFlow(demoDomain, waitingOnly, repaired, []).results[0].result).toBe("Restored");
});

it("checks urgent and excluded requests again after recovery", () => {
  const high = { ...flow, urgent: "priority = 5 AND status = 4" };
  expect(run(2, 1, high).waiting.urgent).toBe(true);
  expect(run(2, 1, high).problems).toContain("Urgent request missing");
  const outside = { ...flow, rule: { ...flow.rule, when: "resolution IS EMPTY" }, queue: "status = 3" };
  expect(run(4, 0, outside).waiting.onboarding).toBe(false);
  expect(run(4, 0, outside).problems).toContain("Outside onboarding scope");
  expect(run(4, 0, { ...outside, checkOnboarding: false }).problems).toEqual([]);
});

it("distinguishes conflicting recovery rules from independent actions in different orders", () => {
  const rule = { ...flow.rule, trigger: "Status changed" as const, from: flow.waiting, to: flow.initial,
    when: "resolution IS EMPTY", action: "Priority" as const, value: flow.high };
  const labels = { ...rule, name: "Label after recovery", action: "Labels" as const, value: "recovered" };
  const independent = variants(demoDomain, { ...flow, extra: [rule, labels] }, controls[0], true, true, "Original");
  expect(independent).toHaveLength(1);
  expect(independent[0].final).toMatchObject({ priority: flow.high, labels: ["recovered"] });
  const reordered = { ...labels, value: "SECOND,first,first" };
  expect(variants(demoDomain, { ...flow, extra: [{ ...labels, value: "first,second" }, reordered] },
    controls[0], true, true, "Original")).toHaveLength(1);
  const selects = ["5000000000", "5000000001"].map(id => ({ id, name: "Field " + id, options: [{ id: "8", name: "Mail" }] }));
  const extra = selects.map(s => ({ ...rule, action: `customfield_${s.id}` as const, value: "8" }));
  expect(variants({ ...demoDomain, selects }, { ...flow, extra }, controls[0], true, true, "Original")).toHaveLength(1);
  const conflicting = variants(demoDomain, { ...flow, extra: [rule, { ...rule, value: flow.normal }] },
    controls[0], true, true, "Original");
  expect(conflicting.map(r => r.final.priority).sort()).toEqual([flow.high, flow.normal]);
});

it("agrees with separate replays for every control, branch and repair in the simulation matrix", () => {
  const rule = { ...flow.rule, action: "Priority" as const, when: "resolution IS EMPTY" };
  const draft = { ...flow, extra: [{ ...rule, value: flow.normal }, { ...rule, value: flow.high }] };
  const matrix = simulateMatrix(demoDomain, draft);
  repairs.forEach((repair, i) => branches.forEach(({ a, b }, j) => controls.forEach((input, k) => {
    expect(matrix[i][j][k]).toEqual(variants(demoDomain, draft, input, a, b, repair));
  })));
});

it("retains custom restrictions and sorting when isolating a single running condition", () => {
  const queue = expressions(demoDomain, flow).queue + " AND labels = hardware ORDER BY created DESC";
  const x = expressions(demoDomain, { ...flow, queue });
  expect(x.narrow).toContain("AND labels = hardware ORDER BY created DESC");
  expect(x.broad).toContain("labels = hardware");
  expect(x.broad).not.toContain("running()");
  expect(run(0, 1, { ...flow, queue }).waiting.onboarding).toBe(false);
  expect(run(0, 1, { ...flow, queue: 'labels = hardware OR "Time to resolution" = running()' }).waiting.error).toContain("repair JQL");
  const nested = '("Time to resolution" = running() OR labels = x) AND "Time to resolution" = running()';
  expect(expressions(demoDomain, { ...flow, queue: nested })).toMatchObject({ narrow: "", broad: "" });
  expect(run(0, 1, { ...flow, queue: nested }).waiting.error).toContain("repair JQL");
});

it("accounts for working minutes before the pause, holidays and missing calendars", () => {
  expect(run(0, 1).waiting.clock).toEqual({ remaining: 105, working: true, due: undefined });
  expect(run(0, 1).final.clock).toMatchObject({ remaining: 105, due: "2026-12-14 11:15" });
  expect(businessClock(flow.calendar, flow.created, flow.resume, [])).toMatchObject({ remaining: 60, due: "2026-12-14 10:30" });
  expect(businessClock({ ...flow.calendar, holidays: ["2026-12-14"] }, flow.created, flow.resume, [])?.due).toBe("2026-12-15 10:30");
  expect(businessClock({ ...flow.calendar, holidays: ["2026-02-30"] }, "2026-02-27T16:30", "2026-03-02T10:00", [])).toBeUndefined();
  expect(businessClock(flow.calendar, "2026-02-30T10:00", "2026-03-02T10:00", [])).toBeUndefined();
  expect(businessClock({ ...flow.calendar, zone: "" }, flow.created, flow.resume, [])).toBeUndefined();
  expect(businessClock(flow.calendar, flow.created, "2026-12-12T10:00", [])?.working).toBe(false);
});

it("does not advance the SLA on a no-op rule or choose a clock when pause and resume overlap", () => {
  const noMatch = { ...flow.rule, when: "priority = 5" };
  for (const extra of [[], [noMatch]]) {
    const result = replay(demoDomain, { ...flow, pause: "labels = advance", restart: "status = 3", extra },
      controls[0], false, true, "Original");
    expect(result.waiting.error).toMatch(/pause and resume/i);
    expect(result.final).toMatchObject({ cycle: "Unknown", onboarding: "unknown", clock: undefined });
    const regular = run(0, 1, { ...flow, extra });
    expect(regular.waiting.cycle).toBe("Paused");
    expect(regular.final.clock?.remaining).toBe(105);
  }
});

it("reports missing transitions, unknown guards, order differences and unsupported rules", () => {
  expect(run(0, 1, { ...flow, paths: flow.paths.slice(0, 1) }).final.error).toContain("Missing transition");
  expect(run(0, 1, { ...flow, recovery: false }).final.error).toContain("Missing recovery");
  expect(run(0, 1, { ...flow, paths: flow.paths.map(p => ({ ...p, allowed: "unknown" })) }).waiting.onboarding).toBe("unknown");
  expect(run(0, 1, { ...flow, pause: "assignee = currentUser()" }).waiting.onboarding).toBe("unknown");
  expect(run(0, 1, { ...flow, start: "assignee = currentUser()" }).waiting.cycle).toBe("Unknown");
  expect(run(0, 1, { ...flow, stop: "assignee = currentUser()" }).waiting.cycle).toBe("Unknown");
  const rule = { ...flow.rule, name: "Change priority", action: "Priority" as const, when: "resolution IS EMPTY" };
  const cases = variants(demoDomain, { ...flow, extra: [{ ...rule, value: flow.high }, { ...rule, value: flow.normal }] },
    controls[0], true, true, "Original");
  expect(cases.map(c => c.waiting.urgent).sort()).toEqual([false, true]);
  const sameNames = { ...demoDomain, statuses: demoDomain.statuses!.map(s => ({ ...s, name: "Shared" })) };
  expect(replay(sameNames, { ...flow, queue: "status = 4" }, controls[6], false, false, "Original").allowed).toBe(false);
  const domain = { ...demoDomain, statuses: [{ id: "3", name: "Open", category: { id: "1", name: "New", key: "new" } }] };
  expect(evaluate("statusCategory = New", { issueTypeId: "999", statusId: "3" }, domain).match).toBe("unknown");
});
