import { describe, expect, it } from "vitest";
import type { Issue, Policy } from "../../packages/contracts";
import { template } from "../../packages/contracts/template";
import { casesFor, matrix, queriesFor, runOracle, sameCase } from "../../apps/forge/src/oracle";
import { check } from "../../packages/engine";
import type { JiraClient } from "../../packages/jira";

const policy: Policy = template({
  id: "sample", revision: 0, serviceDeskId: "123", name: "Test", sourceFingerprint: "sample",
  scope: "", domain: {
    project: { id: "87", key: "OPS", name: "Operations" }, issueType: { id: "20", name: "问题" },
    priorities: [{ id: "4", name: "高" }, { id: "7", name: "正常" }],
    assumptions: [], includeEmptyPriority: false, complete: true,
  }, queues: [], targets: [], regressions: [], exclusive: [], requireFallback: true, coverage: true,
});

const issues: Issue[] = [
  { id: "843", key: "OPS-1", fields: { projectId: "87", issueTypeId: "20", priorityId: "4", labels: [] } },
  { id: "844", key: "OPS-2", fields: { projectId: "87", issueTypeId: "20", priorityId: "7", labels: ["a", "b"] } },
];

describe("Oracle contract on scripted responses (no live Jira)", () => {
  it("distinguishes a draft from a native queue with the same name and JQL in exported rows", () => {
    const draft = policy.queues[0];
    const mixed: Policy = { ...policy, queues: [draft, { ...draft, id: "34", kind: "native", role: "observer" }] };
    const rows = queriesFor(mixed).map(() => ({ matchedIssues: [], errors: [] }));
    const report = matrix(mixed, issues, rows, false);
    expect(report.rows.slice(-2).map(row => row.queue)).toEqual([
      { id: draft.id, kind: "draft", role: "business" }, { id: "34", kind: "native", role: "observer" },
    ]);
    expect(report.rows[0].queue).toBeUndefined();
  });

  it("probes only referenced single-select fields and never writes them in a fixture", () => {
    const selects = [{ id: "44", name: "Impact", options: [{ id: "101", name: "Local" }, { id: "102", name: "Wide" }] }];
    const scoped = { ...policy, domain: { ...policy.domain, selects } };
    expect(queriesFor(scoped)).toHaveLength(queriesFor(policy).length);
    const changed = { ...scoped, scope: "cf[44] IS NOT EMPTY" };
    const issue = { ...issues[0], fields: { ...issues[0].fields, selectIds: { 44: "102" } } };
    const probes = queriesFor(changed, [issue]).filter(q => q.name.startsWith("Probe") && q.jql.startsWith("cf["));
    expect(probes).toHaveLength(7);
    expect(probes.map(q => q.jql)).toContain('cf[44] = "Wide"');
    expect(() => casesFor(changed, check(changed).witnesses[0].fields)).toThrow(/single-select/);
  });

  it("builds both complete powersets and literal case probes without extra labels", () => {
    const cases = casesFor(policy);
    expect(cases).toHaveLength(20);
    for (const id of ["4", "7"]) {
      const base = cases.slice(0, 16).filter(c => c.priorityId === id);
      expect(base.map(c => c.labels)).toEqual([
        [], ["a"], ["b"], ["a", "b"], ["VIP"], ["a", "VIP"], ["b", "VIP"], ["a", "b", "VIP"],
      ]);
    }
    expect(cases.slice(16).map(c => c.labels)).toEqual([["Alpha"], ["ALPHA"], ["alpha"], ["客户"]]);
    expect(sameCase(cases[16], { ...cases[16], labels: ["alpha"] })).toBe(false);
  });

  it("uses a fresh OTHER value even when the policy names the initial representative", () => {
    const updated = { ...policy, targets: [...policy.targets, { queueId: "draft-general", when: 'labels = "QueueLab-Other"', expected: true }] };
    const state = check(updated).witnesses.find(w => w.fields.otherLabel && !w.fields.labels?.length)!;
    expect(casesFor(updated, state.fields)[0].labels).toEqual(["queuelab-other-x"]);
    expect(() => casesFor(policy, { labels: [] })).toThrow(/witness/);
  });

  it("probes a read-back status and refuses to create a case requiring a workflow transition", () => {
    const statuses = [{ id: "21", name: "In progress" }, { id: "22", name: "Waiting" }];
    const scoped = { ...policy, domain: { ...policy.domain, statuses }, scope: "resolution = Unresolved" };
    const issue = { ...issues[0], fields: { ...issues[0].fields, statusId: "22", resolutionId: null } };
    expect(queriesFor(scoped, [issue]).map(q => q.jql)).toContain('status = "Waiting"');
    expect(() => casesFor(scoped, check(scoped).witnesses[0].fields)).toThrow(/workflow state/);
  });

  it("keeps query errors, disagreements and provisional index data separate", () => {
    const rows = queriesFor(policy).map(() => ({ matchedIssues: [] as string[], errors: [] as string[] }));
    rows[0].matchedIssues = ["844"];
    rows[1].errors = ["Unknown field"];
    const report = matrix(policy, issues, rows, false);
    expect(report.status).toBe("JIRA_DISAGREES");
    expect(report.rows[0].cells.map(c => [c.local, c.jira])).toEqual([[true, false], [false, true]]);
    expect(report.rows[1].cells.map(c => c.jira)).toEqual(["unknown", "unknown"]);
    expect(report.unknown).toBe(2);
    expect(matrix(policy, issues, rows, true)).toMatchObject({ status: "PENDING_INDEX", differences: 0 });
    expect(() => matrix(policy, issues, rows.slice(1), false)).toThrow("Incomplete");
    expect(() => matrix(policy, [], rows, false)).toThrow("Incomplete");
  });

  it("invalidates the comparison if fields change between reads", async () => {
    let calls = 0;
    const client = {
      issues: async () => ++calls === 1 ? issues : [issues[0], { ...issues[1], fields: { ...issues[1].fields, labels: [] } }],
      stableMatch: async () => ({ status: "STABLE", matches: queriesFor(policy).map(() => ({ matchedIssues: [], errors: [] })) }),
    } as unknown as JiraClient;
    const result = await runOracle(client, policy, issues.map(i => i.id), new Map([["843", { priorityId: "4", labels: ["added"] }]]));
    expect(result.status).toBe("PENDING_INDEX");
    expect(result.diagnostics).toHaveLength(2);
  });
});
