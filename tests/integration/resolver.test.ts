import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateResult, FixturePlan, ImpactScan, Policy, QueueLookup, Workspace } from "../../packages/contracts";
import { compile } from "../../packages/engine";
import { template } from "../../packages/contracts/template";
import { checkCandidate, compareCandidate, getPolicy, handler } from "../../apps/forge/src/index";
import { JiraClient, JiraError, type JiraProject } from "../../packages/jira";
import { Storage } from "../../apps/forge/src/storage";

const storage = vi.hoisted(() => new Map<string, unknown>());
const staleIndex = vi.hoisted(() => new Map<string, unknown>());
const ttls = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@forge/kvs", () => ({
  WhereConditions: { beginsWith: (prefix: string) => prefix },
  kvs: {
    get: async (key: string) => storage.get(key),
    set: async (key: string, value: unknown, opts?: { keyPolicy?: string; ttl?: unknown }) => {
      if (opts?.keyPolicy === "FAIL_IF_EXISTS" && storage.has(key)) throw new Error("Conflict");
      storage.set(key, structuredClone(value));
      if (opts?.ttl) ttls.set(key, opts.ttl);
    },
    transact: () => {
      const ops: (() => void)[] = [];
      const builder = {
        set(key: string, value: unknown, _entity?: unknown, opts?: { ttl?: unknown }) {
          ops.push(() => {
            storage.set(key, structuredClone(value));
            if (opts?.ttl) ttls.set(key, opts.ttl);
          });
          return builder;
        },
        delete(key: string) {
          ops.push(() => { storage.delete(key); });
          return builder;
        },
        async execute() { ops.forEach(op => op()); },
      };
      return builder;
    },
    query: () => ({ where: (_field: string, prefix: string) => ({ limit: () => ({ getMany: async () => ({
      results: [...storage].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value: staleIndex.get(key) ?? value })),
    }) }) }) }),
  },
}));

function invoke<T>(functionKey: string, payload: unknown, accountId = "owner") {
  return handler({
    call: { functionKey, payload },
    context: { accountId: "spoof", extension: { project: { id: "74" } } },
  }, { principal: { accountId } }) as Promise<T>;
}

function project(): JiraProject {
  return {
    projectId: "74", projectKey: "HD", serviceDeskId: "12", projectName: "Help desk",
    queues: [{ id: "34", kind: "native", name: "Priority", jql: "priority = 7", role: "observer" }],
    permissions: { browse: true, create: true, delete: true, admin: true },
  };
}

async function guided() {
  return template((await invoke<Workspace>("load", {})).policy);
}

describe("Forge resolver with scripted Jira and in-memory KVS", () => {
  beforeEach(() => {
    storage.clear();
    staleIndex.clear();
    ttls.clear();
    vi.restoreAllMocks();
    vi.spyOn(JiraClient.prototype, "permissions").mockResolvedValue(project().permissions);
    vi.spyOn(JiraClient.prototype, "importProject").mockImplementation(async () => project());
    vi.spyOn(JiraClient.prototype, "issueTypes").mockResolvedValue([{ id: "6", name: "Incident" }]);
    vi.spyOn(JiraClient.prototype, "createMeta").mockResolvedValue({
      priorities: [{ id: "7", name: "Top" }, { id: "9", name: "Routine" }], blockers: [], labelsRequired: false, labelsAvailable: true,
    });
    vi.spyOn(JiraClient.prototype, "parse").mockImplementation(async queries => queries.map(() => []));
  });

  it("uses the runtime actor and project, rejects forged sources and does not write during checks", async () => {
    await expect(invoke("load", { actorAccountId: "admin" }, "")).rejects.toThrow(/authenticated/);
    const workspace = await invoke<Workspace>("load", { projectId: "1" });
    expect(workspace.policy.domain.project.id).toBe("74");
    const policy = template(workspace.policy);
    expect(await invoke("check", { policy })).toMatchObject({
      actorAccountId: "owner", model: { status: "FAIL_MODEL", exploredStates: 8 },
      history: { observedIssueCount: 0 },
    });
    expect(storage.size).toBe(0);
    workspace.policy.queues[0].jql = "project = 1";
    await expect(invoke("save", { policy: workspace.policy })).rejects.toThrow(/Native queue changed/);
    policy.domain.priorities.pop();
    await expect(invoke("save", { policy })).rejects.toThrow(/domain/);
  });

  it("finds the equal-count membership swap without registered IDs and reruns the repair", async () => {
    const policy = await guided();
    const [billing, urgent] = policy.queues;
    billing.jql = "labels = billing";
    urgent.jql = "labels = urgent";
    policy.exclusive = [];
    policy.targets = [];
    const issues = [["billing"], ["billing", "urgent"], ["payments"], ["payments", "urgent"], []].map((labels, i) => ({
      id: String(i + 1), key: `HD-${i + 1}`, fields: { projectId: "74", issueTypeId: "6", labels },
    }));
    const search = vi.spyOn(JiraClient.prototype, "search").mockResolvedValue(issues);
    const stable = vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => {
      expect(ids).toEqual(issues.map(issue => issue.id));
      return { status: "STABLE", matches: queries.map(jql => ({
        matchedIssues: issues.filter(issue => compile(jql, policy.domain).test(issue.fields).match === true).map(i => i.id),
        errors: [],
      })) };
    });
    const input = { policy, queueId: billing.id, jql: "labels = payments", createdWithinDays: 30 };
    const result = await invoke<ImpactScan>("scan", input);
    expect(search).toHaveBeenCalledWith("74", "6", 30);
    expect(result.rows.map(r => r.outcome)).toEqual(["New gap", "Still covered", "Restored", "Still covered", "Existing gap"]);
    expect(result.rows[0].after).toEqual(["draft-all"]);
    expect(result.rows.filter(r => r.violations.includes("No business queue matches.")).map(r => r.key)).toEqual(["HD-1", "HD-5"]);
    expect(result.rows[3]).toMatchObject({ after: [billing.id, urgent.id, "draft-all"], violations: [] });
    for (const side of ["before", "after"] as const) expect(result.rows.filter(r => r[side].includes(billing.id))).toHaveLength(2);
    policy.exclusive = [[billing.id, urgent.id]];
    const fixed = await invoke<ImpactScan>("scan", { ...input, jql: "labels IN (billing, payments)" });
    expect(fixed.rows.filter(r => r.outcome === "New gap")).toHaveLength(0);
    expect(fixed.rows.filter(r => r.outcome === "Existing gap")).toHaveLength(1);
    expect(fixed.rows[3].violations).toHaveLength(1);
    expect(storage.size).toBe(0);
    search.mockResolvedValueOnce([]);
    expect(await invoke("scan", input)).toMatchObject({ rows: [], diagnostics: [expect.stringMatching(/No visible/)] });
    expect(stable).toHaveBeenCalledTimes(2);
    vi.mocked(JiraClient.prototype.parse).mockImplementationOnce(async queries => queries.map((_, i) => i === 1 ? ["invalid"] : []));
    const partial = await invoke<ImpactScan>("scan", input);
    expect(partial.rows[0].outcome).toBe("Unknown");
    expect(partial.rows[0].unknownAfter).toEqual([billing.id]);
    const withAbsence = { ...input, options: { allowAbsence: "labels = billing" } };
    const permitted = await invoke<ImpactScan>("scan", withAbsence);
    expect(permitted.rows.map(r => r.outcome)).toEqual(["Allowed absence", "Still covered", "Restored", "Still covered", "Existing gap"]);
    expect(permitted.rows[0].violations).toEqual([]);
    const optional = await invoke<ImpactScan>("scan", { ...input, policy: { ...policy, coverage: false } });
    expect(optional.rows[0]).toMatchObject({ outcome: "New gap", violations: [] });
    vi.mocked(JiraClient.prototype.parse).mockImplementationOnce(async queries => queries.map(q => q === "labels = absent" ? ["invalid"] : []));
    const uncertain = await invoke<ImpactScan>("scan", { ...input, options: { allowAbsence: "labels = absent" } });
    expect(uncertain.rows[0].outcome).toBe("Unknown");
    search.mockResolvedValueOnce(issues).mockResolvedValueOnce(issues.slice(1));
    await expect(invoke("scan", input)).rejects.toThrow(/set changed/);
  });

  it("reports an applicable target as unverified when its queue query fails", async () => {
    const policy = await guided();
    vi.spyOn(JiraClient.prototype, "search").mockResolvedValue([
      { id: "1", key: "HD-1", fields: { projectId: "74", issueTypeId: "6" } },
    ]);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => ({
      status: "STABLE", matches: queries.map((_, i) => i === 1
        ? { matchedIssues: [], errors: ["Unavailable"] } : { matchedIssues: ids, errors: [] }),
    }));
    const report = await invoke<ImpactScan>("scan", { policy, queueId: "draft-priority", jql: "priority = 7" });
    expect(report.rows[0]).toMatchObject({ unknownAfter: ["draft-priority"], unknownTargets: [1] });
    expect(report.rows[0].violations).toHaveLength(1);
  });

  it("separates scope moves from gaps across work types and evaluates each filter on the original IDs", async () => {
    vi.mocked(JiraClient.prototype.issueTypes).mockResolvedValue([{ id: "6", name: "Incident" }, { id: "8", name: "Task" }]);
    const policy = await guided();
    const [a, b] = policy.queues;
    a.jql = "labels = billing";
    b.jql = "labels = urgent";
    policy.targets = [];
    policy.exclusive = [];
    const issues = ["6", "6", "8"].map((issueTypeId, i) => ({ id: String(i + 1), key: "HD-" + (i + 1),
      fields: { projectId: "74", issueTypeId, labels: i === 0 ? ["billing", "urgent"] : [] } }));
    vi.spyOn(JiraClient.prototype, "search").mockImplementation(async (_, type) => issues.filter(i => i.fields.issueTypeId === type));
    vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => ({
      status: "STABLE", matches: queries.map(q => ({
        matchedIssues: issues.filter(i => compile(q, policy.domain).test(i.fields).match === true).map(i => i.id), errors: [],
      })),
    }));
    const options = { scope: "issuetype = 8 OR labels = billing", types: ["8"] };
    const args = { policy, queueId: a.id, jql: "labels = payments", extra: { [b.id]: "labels = vip" }, options };
    const scan = await invoke<ImpactScan>("scan", args);
    expect(scan.rows.map(r => r.outcome)).toEqual(["New gap", "Left scope", "Entered scope"]);
    expect(scan.rows[2].violations).toContain("No business queue matches.");
    expect(scan.rows[0].individual?.map(item => item.covered)).toEqual([true, true]);
    const allowedEnter = await invoke<ImpactScan>("scan", { ...args, options: { ...options, allowAbsence: "issuetype = 8" } });
    expect(allowedEnter.rows[2].outcome).toBe("Entered scope");
    expect(allowedEnter.rows[2].violations).not.toContain("No business queue matches.");
    const reduced = await invoke<ImpactScan>("scan", { ...args, extra: {}, options: { ...options, business: [a.id] } });
    expect(reduced.rows[0].outcome).toBe("New gap");
    await expect(invoke("scan", { ...args, options: { types: ["999"] } })).rejects.toThrow(/work types/);
    vi.mocked(JiraClient.prototype.search).mockImplementation(async (_, type) => {
      if (type === "8") throw new JiraError("PARTIAL", "Missing page");
      return issues.slice(0, 2);
    });
    const partial = await invoke<ImpactScan>("scan", args);
    expect(partial.failedTypes).toBe(1);
    expect(partial.diagnostics[0]).toContain("Unchecked count unknown");
    await expect(invoke("reviewScan", { policy, scan: partial })).rejects.toThrow(/complete scan/);
  });

  it("counts coverage from the last of 53 native queues without relaxing the save limit", async () => {
    const desk = project();
    desk.queues = Array.from({ length: 53 }, (_, i) => ({ ...desk.queues[0], id: String(i + 1), name: `Queue ${i + 1}` }));
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValue(desk);
    const { policy } = await invoke<Workspace>("load", {});
    policy.queues = policy.queues.map(q => ({ ...q, role: "business" }));
    vi.spyOn(JiraClient.prototype, "search").mockResolvedValue([{ id: "5", key: "HD-5", fields: { issueTypeId: "6" } }]);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => ({
      status: "STABLE", matches: queries.map((_, i) => ({ matchedIssues: [0, 2, 54].includes(i) ? ids : [], errors: [] })),
    }));
    const result = await invoke<ImpactScan>("scan", { policy, queueId: "1", jql: "labels = x" });
    expect(result.rows[0]).toMatchObject({ before: ["1", "53"], after: ["53"], outcome: "Still covered" });
    vi.spyOn(JiraClient.prototype, "issue").mockResolvedValue({ id: "5", key: "HD-5", fields: { issueTypeId: "6" } });
    const inputs = await invoke<{ sample: { queues: unknown[] } }>("migrationInputs", { policy, key: "HD-5", requestTypes: false });
    expect(inputs.sample.queues).toHaveLength(53);
    await expect(invoke("save", { policy })).rejects.toThrow(/50 queues/);
  });

  it("rechecks multiple native drafts on the original IDs and rejects changed evidence", async () => {
    const desk = project();
    desk.queues.push({ ...desk.queues[0], name: "General", id: "35", jql: "labels = general" });
    vi.mocked(JiraClient.prototype.importProject).mockImplementation(async () => structuredClone(desk));
    const { policy } = await invoke<Workspace>("load", {});
    policy.queues.forEach(q => { q.role = "business"; });
    const issue = { id: "8", key: "HD-8", fields: { projectId: "74", issueTypeId: "6", priorityId: "7" } };
    const search = vi.spyOn(JiraClient.prototype, "search").mockResolvedValue([issue]);
    const read = vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([issue]);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => ({
      status: "STABLE", matches: queries.map(q => ({ matchedIssues: q === "labels = general" || q === "priority = 9" ? [] : ids, errors: [] })),
    }));
    const lists = vi.spyOn(JiraClient.prototype, "queueMembership").mockImplementation(async (_, q) => q.id === "35" ? ["8"] : []);
    const scan = await invoke<ImpactScan>("scan", { policy, queueId: "34", jql: "priority = 9", extra: { 35: "labels IS EMPTY" } });
    expect(scan.rows[0]).toMatchObject({ before: ["34"], after: ["35"], outcome: "Still covered" });
    await expect(invoke("reviewScan", { policy, scan }, "other")).rejects.toThrow(/original account/);
    await expect(invoke("reviewScan", { policy, scan })).rejects.toThrow(/differ/);
    desk.queues[0].jql = "priority = 9";
    desk.queues[1].jql = "labels IS EMPTY";
    expect(await invoke("reviewScan", { policy, scan })).toMatchObject({ rows: [{ outcome: "Agrees", actual: ["35"] }] });
    expect(search).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith("74", ["8"], [], true);
    lists.mockRejectedValueOnce(new JiraError("PARTIAL", "Incomplete page"));
    expect(await invoke("reviewScan", { policy, scan })).toMatchObject({
      rows: [{ outcome: "Unverified", actual: ["35"], reasons: [expect.stringContaining("Incomplete page")] }],
    });
    lists.mockRejectedValueOnce(new JiraError("DENIED", "Access lost"));
    await expect(invoke("reviewScan", { policy, scan })).rejects.toThrow(/Access lost/);
    lists.mockResolvedValueOnce(["8"]);
    expect(await invoke("reviewScan", { policy, scan })).toMatchObject({ rows: [{ outcome: "Unverified" }] });
    issue.fields.priorityId = "9";
    expect(await invoke("reviewScan", { policy, scan })).toMatchObject({ rows: [{ outcome: "Unverified" }] });
    desk.queues[1].name = "Renamed";
    await expect(invoke("reviewScan", { policy, scan })).rejects.toThrow(/stale/);
    expect(storage.size).toBe(0);
  });

  it("retains confirmed members and marks unseen IDs unverified after 1,000 native entries", async () => {
    const { policy } = await invoke<Workspace>("load", {});
    policy.queues[0].role = "business";
    const issues = ["1", "1001"].map(id => ({ id, key: "HD-" + id, fields: { projectId: "74", issueTypeId: "6" } }));
    vi.spyOn(JiraClient.prototype, "search").mockResolvedValue(issues);
    vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue(issues);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => ({
      status: "STABLE", matches: queries.map(() => ({ matchedIssues: ids, errors: [] })),
    }));
    const scan = await invoke<ImpactScan>("scan", { policy, queueId: "34", jql: "priority = 7", createdWithinDays: 7 });
    const client = new JiraClient(async route => {
      if (!route.value.includes("/issue?")) return new Response(JSON.stringify(project().queues[0]));
      const start = Number(new URL(route.value, "https://example.com").searchParams.get("start"));
      const values = Array.from({ length: 50 }, (_, i) => ({ id: String(start + i + 1) }));
      return new Response(JSON.stringify({ start, size: values.length, isLastPage: false, values }));
    });
    const membership = client.queueMembership.bind(client);
    vi.spyOn(JiraClient.prototype, "queueMembership").mockImplementation(membership);
    expect(await invoke("reviewScan", { policy, scan })).toMatchObject({ rows: [
      { id: "1", outcome: "Agrees", actual: ["34"] },
      { id: "1001", outcome: "Unverified", reasons: [expect.stringContaining("1000-issue scan limit")] },
    ] });
  });

  it("reads a real baseline only for the selected migration sample and checks for drift", async () => {
    const { policy } = await invoke<Workspace>("load", {});
    const type = { id: "9", issueTypeId: "6", name: "Onboarding" };
    vi.spyOn(JiraClient.prototype, "requestTypes").mockResolvedValue([type]);
    const read = vi.spyOn(JiraClient.prototype, "issue").mockResolvedValue({
      id: "5", key: "HD-5", fields: { issueTypeId: "6", projectId: "74", priorityId: "7" },
    });
    const linked = vi.spyOn(JiraClient.prototype, "requestTypeId").mockResolvedValue("9");
    const match = vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({
      status: "STABLE", matches: [{ matchedIssues: ["5"], errors: [] }],
    });
    const payload = { policy, requestTypes: true };
    expect(await invoke("migrationInputs", payload)).toMatchObject({ requestTypes: [type] });
    expect(read).not.toHaveBeenCalled();
    expect(match).not.toHaveBeenCalled();
    expect(await invoke("migrationInputs", { ...payload, key: "HD-5" })).toMatchObject({
      sample: { requestTypeId: "9", queues: [{ id: "34", match: true }] },
    });
    expect(match).toHaveBeenCalledWith("74", ["5"], ["priority = 7"]);
    linked.mockResolvedValueOnce("9").mockResolvedValueOnce("10");
    await expect(invoke("migrationInputs", { ...payload, key: "HD-5" })).rejects.toThrow(/changed/);
    expect(storage.size).toBe(0);
  });

  it("loads a migration window without IDs and reports requests missing type evidence", async () => {
    const { policy } = await invoke<Workspace>("load", {});
    const issues = ["1", "2"].map(id => ({ id, key: "HD-" + id, fields: { projectId: "74", issueTypeId: "6" } }));
    const search = vi.spyOn(JiraClient.prototype, "search").mockResolvedValue(issues);
    vi.spyOn(JiraClient.prototype, "requestTypes").mockResolvedValue([{ id: "11", name: "HR", issueTypeId: "6" }]);
    vi.spyOn(JiraClient.prototype, "requestTypeId").mockResolvedValueOnce("11").mockRejectedValue(new JiraError("PARTIAL", "No request"));
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({
      status: "STABLE", matches: [{ matchedIssues: ["1"], errors: [] }],
    });
    const input = { policy, requestTypes: true, windowDays: 7 };
    expect(await invoke("migrationInputs", input)).toMatchObject({ total: 2, diagnostics: ["HD-2 · Request type unavailable"],
      samples: [{ issue: { key: "HD-1" }, requestTypeId: "11", queues: [{ id: "34", match: true }] }] });
    expect(search).toHaveBeenCalledWith("74", "6", 7, policy.domain.selects);
    search.mockResolvedValueOnce(issues).mockResolvedValueOnce(issues.slice(1));
    await expect(invoke("migrationInputs", { ...input, requestTypes: false })).rejects.toThrow(/changed/);
    expect(storage.size).toBe(0);
  });

  it("suggests only visible keys representing the selected case without saving or confirming them", async () => {
    const policy = await guided();
    const base = { projectId: "74", issueTypeId: "6", priorityId: "7" };
    const fields = { ...base, labels: [], otherLabel: true };
    const search = vi.spyOn(JiraClient.prototype, "search").mockResolvedValue([
      { id: "1", key: "HD-1", fields: { ...base, labels: ["VIP"] } },
      { id: "2", key: "HD-2", fields: { ...base, labels: ["billing"] } },
      { id: "3", key: "HD-3", fields: { ...base, labels: [] } },
    ]);
    expect(await invoke("findCaseIssues", { policy, fields })).toEqual({ checked: 3, keys: ["HD-2"] });
    expect(search).toHaveBeenCalledWith("74", "6", undefined, [], 100);
    await expect(invoke("findCaseIssues", { policy, fields: { ...fields, priorityId: "99" } })).rejects.toThrow(/current case/);
    expect(search).toHaveBeenCalledTimes(1);
    expect(storage.size).toBe(0);
  });

  it("resolves visible issue keys for the current project and work type only", async () => {
    const read = vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([
      { id: "85", key: "HD-7", fields: { projectId: "74", issueTypeId: "6" } },
    ]);
    const keys = ["HD-7"];
    expect(await invoke("resolveIssueKeys", { keys, issueTypeId: "6" })).toEqual(["85"]);
    expect(read).toHaveBeenCalledWith("74", keys);
    await expect(invoke("resolveIssueKeys", { keys, issueTypeId: "7" })).rejects.toThrow(/work type/);
  });

  it("checks an issue key across native queues even when a draft omits them", async () => {
    await invoke("save", { policy: await guided() });
    const issue = { id: "85", key: "HD-85", fields: { projectId: "74", issueTypeId: "6", priorityId: "9" } };
    const read = vi.spyOn(JiraClient.prototype, "issue").mockResolvedValue(issue);
    vi.spyOn(JiraClient.prototype, "lastChange").mockResolvedValue({ at: "2026-12-01", fields: ["Priority"] });
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({ status: "STABLE", matches: [{ matchedIssues: [], errors: [] }] });
    vi.spyOn(JiraClient.prototype, "queueMembership").mockResolvedValue(["85"]);
    const result = await invoke<QueueLookup>("lookup", { key: "hd-85" });
    expect(read).toHaveBeenCalledWith("74", "HD-85");
    expect(result.queues).toMatchObject([{ id: "34", listed: true, matched: false, local: { match: false },
      errors: ["Native list and JQL disagree."] }]);
    expect(JiraClient.prototype.lastChange).toHaveBeenCalledWith("85", ["priority"], []);
    read.mockResolvedValueOnce(issue).mockResolvedValueOnce({ ...issue, fields: { ...issue.fields, priorityId: "7" } });
    await expect(invoke("lookup", { key: "HD-85" })).rejects.toThrow(/changed/);
  });

  it("uses status changes for category history and leaves other missing historical values unknown", async () => {
    const queues = ["statusCategory = Done", "statusCategory = Done AND priority = 7"]
      .map((jql, i) => ({ ...project().queues[0], id: String(i + 1), jql }));
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValue({ ...project(), queues });
    vi.mocked(JiraClient.prototype.issueTypes).mockResolvedValue([{ id: "6", name: "Incident", statuses: [
      { id: "1", name: "New", category: { id: "2", name: "To Do", key: "new" } },
      { id: "2", name: "Closed", category: { id: "3", name: "Done", key: "done" } },
    ] }]);
    vi.spyOn(JiraClient.prototype, "issue").mockResolvedValue({
      id: "5", key: "HD-5", fields: { projectId: "74", issueTypeId: "6", statusId: "2", priorityId: "7" },
    });
    vi.spyOn(JiraClient.prototype, "lastChange").mockImplementation(async (_, fields, history) => {
      expect(fields).toContain("status");
      history!.push({ at: "2026-12-16", fields: ["Status"], fieldIds: ["status"], fromStatus: "1", toStatus: "2" });
      return undefined;
    });
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({
      status: "STABLE", matches: queues.map(() => ({ matchedIssues: ["5"], errors: [] })),
    });
    vi.spyOn(JiraClient.prototype, "queueMembership").mockResolvedValue(["5"]);
    const report = await invoke<QueueLookup>("lookup", { key: "HD-5" });
    expect(report.history?.[0].replay).toMatchObject([{ before: false, after: true }, { before: false, after: "unknown" }]);
  });

  it("checks fields used by the simulation even when the native filters omit them", async () => {
    const selects = [{ id: "70", name: "Delivery", options: [{ id: "71", name: "Mail" }] }];
    vi.mocked(JiraClient.prototype.createMeta).mockResolvedValue({
      selects: [...selects, { id: "80", name: "Other", options: [] }], priorities: [], blockers: [], labelsRequired: false, labelsAvailable: true,
    });
    const read = vi.spyOn(JiraClient.prototype, "issue").mockResolvedValue({
      id: "85", key: "HD-85", fields: { projectId: "74", issueTypeId: "6" },
    });
    const history = vi.spyOn(JiraClient.prototype, "lastChange").mockRejectedValue(new JiraError("PARTIAL", "No history"));
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({ status: "STABLE", matches: [{ matchedIssues: [], errors: [] }] });
    vi.spyOn(JiraClient.prototype, "queueMembership").mockResolvedValue([]);
    vi.spyOn(JiraClient.prototype, "requestTypeId").mockResolvedValue("9");
    vi.spyOn(JiraClient.prototype, "slaMetrics").mockResolvedValue([]);
    const result = await invoke<QueueLookup>("lookup", { key: "HD-85", flow: true, selectIds: ["70"] });
    expect(read).toHaveBeenLastCalledWith("74", "85", selects);
    expect(history).toHaveBeenCalledWith("85", expect.arrayContaining(["customfield_70", "priority", "labels"]), []);
    expect(result.history).toBeUndefined();
  });

  it("checks a saved model on open using the initial context and one final recheck", async () => {
    const input = { checkSaved: true };
    expect(await invoke("load", input)).not.toHaveProperty("initialRun");
    await invoke("save", { policy: await guided() });
    expect(await invoke("load", {})).not.toHaveProperty("initialRun");
    vi.mocked(JiraClient.prototype.importProject).mockClear();
    expect(await invoke("load", input, "reader")).toMatchObject({
      policy: { revision: 1 },
      initialRun: { actorAccountId: "reader", policyRevision: 1, model: { status: "FAIL_MODEL" }, jiraStatus: "NOT_CHECKED" },
    });
    expect(JiraClient.prototype.importProject).toHaveBeenCalledTimes(2);
    expect(JiraClient.prototype.parse).toHaveBeenCalledTimes(1);

    const changed = project();
    changed.queues[0].jql = "labels IS EMPTY";
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValueOnce(project()).mockResolvedValueOnce(changed);
    const stale = await invoke("load", input);
    expect(stale).toMatchObject({ checkError: expect.stringMatching(/changed during/) });
    expect(stale).not.toHaveProperty("initialRun");
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValueOnce(project())
      .mockRejectedValueOnce(new JiraError("DENIED", "Access revoked"));
    await expect(invoke("load", input)).rejects.toThrow(/Access revoked/);
  });

  it("returns all queue traces to the client within the response budget for 1,024 states and 50 queues", async () => {
    const policy = await guided();
    policy.requireFallback = false;
    policy.targets = [];
    policy.exclusive = [];
    policy.queues = Array.from({ length: 50 }, (_, i) => ({
      id: `draft-${i}`, name: `Queue ${i}`, kind: "draft", role: "business",
      jql: "labels IN (alpha, beta, gamma, delta, epsilon, zeta, eta, theta)",
    }));
    const wire = await invoke<{ gzip: string }>("check", { policy });
    expect(wire.gzip).toBeTruthy();
    expect(Buffer.byteLength(JSON.stringify(wire))).toBeLessThan(4_800_000);
    vi.stubGlobal("window", { self: {}, top: {} });
    vi.doMock("@forge/bridge", () => ({ makeInvoke: () => async () => wire }));
    try {
      const client = await import("../../packages/client");
      const run = await client.check(policy);
      expect(Buffer.byteLength(JSON.stringify(run))).toBeGreaterThan(4_800_000);
      expect(run.states).toHaveLength(1024);
      expect(run.witnesses).toHaveLength(4);
      expect(run.states.every(state => Object.keys(state.matches).length === 50)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("@forge/bridge");
    }
  });

  it("checks administration on save, blocks concurrent revision writes and preserves the original author", async () => {
    const policy = await guided();
    const denied = project();
    denied.permissions.admin = false;
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValueOnce(denied);
    await expect(invoke("save", { policy, admin: true })).rejects.toThrow(/Administer/);
    const concurrent = await Promise.allSettled([invoke("save", { policy }), invoke("save", { policy })]);
    expect(concurrent.map(c => c.status).sort()).toEqual(["fulfilled", "rejected"]);
    const saved = (await invoke<Workspace>("load", {})).policy;
    expect(saved).toMatchObject({ createdBy: "owner", revision: 1 });
    const second = await invoke<Policy>("save", { policy: { ...saved, createdBy: "fake" } }, "other");
    expect(second).toMatchObject({ revision: 2, createdBy: "owner", modifiedBy: "other" });
    await expect(invoke("check", { policy: saved })).rejects.toThrow(/revision/);
  });

  it("reads a committed revision after an interrupted index update without writing during reads", async () => {
    const store = new Storage("74", "owner");
    const p = { ...await guided(), revision: 1 };
    storage.set(`policy:${p.id}:1`, p);
    expect(await store.latest(p.id)).toEqual(p);
    expect(storage.has(`policy:${p.id}`)).toBe(false);
    await expect(store.save(p)).rejects.toThrow(/conflict/);
    storage.set(`policy:${p.id}:2`, { ...p, revision: 2 });
    expect((await store.latest(p.id, 1))?.revision).toBe(2);
  });

  it("retains deleted fixture receipts and removes stale issue expectations", async () => {
    const store = new Storage("74", "owner");
    const record = {
      runId: "run-ttl1", index: 0, issueId: "777", status: "CREATED" as const,
      projectId: "74", issueTypeId: "6", actorAccountId: "owner", priorityId: "7", labels: ["VIP"], summary: "Test",
    };
    await store.put(record);
    expect((await store.expected(["777"])).get("777")).toEqual({ priorityId: "7", labels: ["VIP"] });
    await store.put({ ...record, status: "DELETED" });
    expect((await store.expected(["777"])).size).toBe(0);
    expect((await store.get(record.runId, 0))?.status).toBe("DELETED");
    expect(ttls.size).toBe(0);
  });

  it("preserves regression IDs on transient rate-limit errors, short-circuits parse failures, and allows no-op refactoring candidates", async () => {
    const policy = await guided();
    policy.regressions = [
      { issueId: "856", queueId: "draft-priority", expected: true },
      { issueId: "857", queueId: "draft-general", expected: true },
    ];
    const issuesSpy = vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([
      { id: "856", key: "HD-856", fields: { projectId: "74", issueTypeId: "6", priorityId: "7", labels: ["VIP"] } },
      { id: "857", key: "HD-857", fields: { projectId: "74", issueTypeId: "6", priorityId: "9", labels: [] } },
    ]);
    const saved = await invoke<Policy>("save", { policy });

    // Transient 429 during load must NOT wipe saved regression IDs
    issuesSpy.mockRejectedValueOnce(new JiraError("RATE_LIMITED", "Retry after 5 seconds", 429));
    const reloaded = await invoke<Workspace>("load", {});
    expect(reloaded.policy.regressions.map(r => r.issueId)).toEqual(["856", "857"]);
    expect(reloaded.notices.some(n => n.includes("Retry"))).toBe(true);

    // Parse error short-circuits observe() without calling stableMatch()
    const matchSpy = vi.spyOn(JiraClient.prototype, "stableMatch");
    vi.mocked(JiraClient.prototype.parse).mockResolvedValueOnce([["Bad JQL syntax"]]);
    const badCheck = await invoke("check", { policy: saved });
    expect(badCheck).toMatchObject({ model: { status: "UNKNOWN", complete: false }, jiraStatus: "NOT_CHECKED" });
    expect(matchSpy).not.toHaveBeenCalled();

    // Equivalent ORDER BY refactoring with zero model membership changes passes Jira confirmation
    const fixedPolicy = {
      ...saved,
      queues: saved.queues.map(q => q.id === "draft-general"
        ? { ...q, jql: saved.scope + " AND (priority != 7 OR (priority = 7 AND (labels != VIP OR labels IS EMPTY)))" }
        : q),
    };
    const reorderedJql = fixedPolicy.queues[1].jql + " ORDER BY created DESC";
    matchSpy.mockResolvedValueOnce({
      status: "STABLE",
      matches: [["856"], ["857"], ["856", "857"], ["856", "857"], ["856"], ["856"], ["857"]]
        .map(matchedIssues => ({ matchedIssues, errors: [] })),
    });
    const refactored = await invoke<CandidateResult>("compare", {
      policy: fixedPolicy, queueId: "draft-general", jql: reorderedJql,
    });
    expect(refactored.safe).toBe(true);
    expect(refactored.jiraStatus).toBe("JIRA_CONFIRMED");
    expect(refactored.before.states).toEqual([]);
    expect(refactored.after.states).toEqual([]);
  });

  it("does not save after administration rights change during validation", async () => {
    const policy = await guided();
    const denied = project();
    denied.permissions.admin = false;
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValueOnce(project()).mockResolvedValueOnce(denied);
    await expect(invoke("save", { policy })).rejects.toThrow(/permission changed/);
    expect(storage.size).toBe(0);
  });

  it("keeps cleanup available without exposing IDs of inaccessible regression issues", async () => {
    const policy = await guided();
    policy.regressions = [{ issueId: "856", queueId: "draft-general", expected: true }];
    const issues = vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([
      { id: "856", key: "HD-856", fields: { issueTypeId: "6" } },
    ]);
    await invoke("save", { policy: { ...policy, body: "unnecessary content" } });
    issues.mockRejectedValue(new JiraError("DENIED", "Access revoked"));
    const loaded = await invoke<Workspace>("load", { checkSaved: true });
    expect(loaded).not.toHaveProperty("initialRun");
    expect(loaded.policy.regressions[0].issueId).toBe("");
    expect(loaded.policy).not.toHaveProperty("body");
    expect(loaded.fixtures).toEqual([]);
    await expect(invoke("check", { policy: loaded.policy })).rejects.toThrow(/numeric issue IDs/);
  });

  it("returns deletion receipts on refresh only for the caller's displayed batches", async () => {
    const store = new Storage("74", "owner");
    const record = { runId: "run-active", index: 0, issueId: "501", status: "DELETED" as const,
      projectId: "74", issueTypeId: "6", actorAccountId: "owner", priorityId: "7", labels: [], summary: "Test" };
    await store.reserve(record);
    await store.reserve({ ...record, index: 1, issueId: "502", status: "CREATED" });
    await store.reserve({ ...record, runId: "run-old", issueId: "503" });
    const key = [...storage.keys()].find(key => key.endsWith("run-active:0"))!;
    staleIndex.set(key, { ...record, status: "CREATED" });
    const input = { fixtureRuns: ["run-active"] };
    expect((await invoke<Workspace>("load", {})).fixtures.map(f => f.issueId)).toEqual(["502"]);
    expect((await invoke<Workspace>("load", input)).fixtures).toMatchObject([
      { issueId: "501", status: "DELETED" }, { issueId: "502", status: "CREATED" },
    ]);
    expect((await invoke<Workspace>("load", input, "reader")).fixtures).toEqual([]);
  });

  it("rejects changes observed between the start and end of a read", async () => {
    const policy = await guided();
    const changed = project();
    changed.queues[0].jql = "labels IS EMPTY";
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValueOnce(project()).mockResolvedValueOnce(changed);
    await expect(invoke("check", { policy })).rejects.toThrow(/changed during/);
  });

  it("does not treat an invalid Jira query as a model pass", async () => {
    const policy = await guided();
    policy.queues[0].jql = policy.scope + " AND priority = 7";
    vi.mocked(JiraClient.prototype.parse).mockResolvedValueOnce([["Not supported by this site"]]);
    expect(await invoke("check", { policy })).toMatchObject({ model: { status: "UNKNOWN", complete: false } });
    const jql = policy.scope + " AND priority = 9";
    vi.mocked(JiraClient.prototype.parse).mockResolvedValueOnce([["Candidate rejected by Jira"]]);
    expect(await invoke("compare", { policy, queueId: "draft-general", jql })).toMatchObject({
      safe: false, parseErrors: ["Candidate rejected by Jira"], after: { model: { status: "UNKNOWN", complete: false } },
    });
  });

  it("requires a preview, exact project and same caller before dispatching a create", async () => {
    const policy = await guided();
    const create = vi.spyOn(JiraClient.prototype, "createFixture");
    const plan = await invoke<FixturePlan>("previewFixtures", { policy });
    expect(plan.cases.length).toBe(20);
    const request = { plan, index: 0, confirmedProjectKey: "HD" };
    await expect(invoke("createFixture", { ...request, confirmedProjectKey: "OTHER" })).rejects.toThrow(/Confirm/);
    await expect(invoke("createFixture", request, "different")).rejects.toThrow(/Preview/);
    plan.cases[0].labels = ["added"];
    await expect(invoke("createFixture", request)).rejects.toThrow(/Preview/);
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects expired previews even before KVS has purged their records", async () => {
    const policy = await guided();
    const plan = await invoke<FixturePlan>("previewFixtures", { policy });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_001);
    await expect(invoke("createFixture", { plan, index: 0, confirmedProjectKey: "HD" })).rejects.toThrow(/expired/);
  });

  it("withholds confirmation when an issue changes during the native queue read", async () => {
    const { policy } = await invoke<Workspace>("load", {});
    policy.queues[0].role = "business";
    policy.regressions = [{ issueId: "5", queueId: "34", expected: true }];
    let priorityId = "7";
    vi.spyOn(JiraClient.prototype, "issues").mockImplementation(async () => [
      { id: "5", key: "HD-5", fields: { projectId: "74", issueTypeId: "6", priorityId } },
    ]);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockImplementation(async (_, ids, queries) => ({
      status: "STABLE", matches: queries.map(() => ({ matchedIssues: ids, errors: [] })),
    }));
    vi.spyOn(JiraClient.prototype, "queueMembership").mockImplementation(async () => {
      priorityId = "9";
      return ["5"];
    });
    expect(await invoke("check", { policy })).toMatchObject({
      jiraStatus: "PENDING_INDEX", history: { status: "PARTIAL", observedIssueCount: 0 },
    });
    priorityId = "7";
    const candidate = { policy, queueId: "34", jql: "priority = 7 ORDER BY created DESC" };
    expect(await invoke("compare", candidate)).toMatchObject({ safe: false, jiraStatus: "PENDING_INDEX" });
  });

  it("leaves a candidate unverified if no observed issue exercises its change or target", async () => {
    const policy = await guided();
    policy.regressions = [{ issueId: "412", queueId: "draft-general", expected: true }];
    vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([
      { id: "412", key: "HD-12", fields: { projectId: "74", issueTypeId: "6", priorityId: "9", labels: [] } },
    ]);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({ status: "STABLE",
      matches: [false, true, true, true, false, false, true].map(hit => ({ matchedIssues: hit ? ["412"] : [], errors: [] })) });
    const jql = policy.scope + " AND (priority != 7 OR labels != VIP OR labels IS EMPTY)";
    expect(await invoke("compare", { policy, queueId: "draft-general", jql })).toMatchObject({
      safe: false, jiraStatus: "NOT_CHECKED", addedIssueIds: [], expectationFailures: [],
    });
  });

  it("shows removals and forbidden ownership even when coverage is complete", async () => {
    const policy = await guided();
    policy.regressions = [{ issueId: "411", queueId: "draft-priority", expected: true }];
    vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([
      { id: "411", key: "HD-11", fields: { projectId: "74", issueTypeId: "6", priorityId: "7", labels: ["VIP"] } },
    ]);
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({ status: "STABLE",
      matches: [true, false, true, true, true, true, false].map(hit => ({ matchedIssues: hit ? ["411"] : [], errors: [] })) });
    expect(await invoke("compare", { policy, queueId: "draft-priority", jql: "priority = 9" })).toMatchObject({
      safe: false, jiraStatus: "JIRA_CONFIRMED", removedIssueIds: ["411"], expectationFailures: [expect.stringContaining("411")],
    });
  });

  it("shares one result fingerprint across the UI and both read-only actions", async () => {
    const draft = await guided();
    draft.regressions = [
      { issueId: "411", queueId: "draft-priority", expected: true },
      { issueId: "412", queueId: "draft-general", expected: true },
    ];
    vi.spyOn(JiraClient.prototype, "issues").mockResolvedValue([
      { id: "411", key: "HD-11", fields: { projectId: "74", issueTypeId: "6", priorityId: "7", labels: ["VIP"] } },
      { id: "412", key: "HD-12", fields: { projectId: "74", issueTypeId: "6", priorityId: "7", labels: [] } },
    ]);
    const both = ["411", "412"];
    vi.spyOn(JiraClient.prototype, "stableMatch").mockResolvedValue({ status: "STABLE",
      matches: [["411"], [], both, both, ["411"], ["411"], ["412"]].map(matchedIssues => ({ matchedIssues, errors: [] })) });
    const policy = await invoke<Policy>("save", { policy: draft });
    const previous = structuredClone(storage);
    const create = vi.spyOn(JiraClient.prototype, "createFixture");
    const remove = vi.spyOn(JiraClient.prototype, "cleanupFixture");
    const context = { principal: { accountId: "reader" } };
    const info = await getPolicy({ policyId: policy.id }, context);
    expect(info).not.toHaveProperty("regressions");
    expect(info).not.toHaveProperty("createdBy");
    const queueId = "draft-general";
    const narrow = policy.scope + " AND (priority = 9 OR (priority = 7 AND (labels != VIP OR labels IS EMPTY)))";
    const jql = policy.scope + " AND (priority != 7 OR (priority = 7 AND (labels != VIP OR labels IS EMPTY)))";
    const ui = await invoke<CandidateResult>("compare", { policy, queueId, jql }, "reader");
    const input = { queueId, jql, policyId: info.policyId, expectedRevision: info.revision, policyFingerprint: info.policyFingerprint };
    expect(ui.resultFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(await compareCandidate({ ...input, jql: narrow }, context)).toMatchObject({
      safe: false, jiraStatus: "JIRA_CONFIRMED", changes: { outsideScope: 4 },
    });
    expect(await checkCandidate(input, context)).toMatchObject({
      safe: true, resultFingerprint: ui.resultFingerprint, observedIssueCount: 2, jiraStatus: "JIRA_CONFIRMED", failingCases: 0,
    });
    expect(await compareCandidate(input, context)).toMatchObject({
      safe: true, resultFingerprint: ui.resultFingerprint, changes: { addedIssueIds: ["412"], outsideScope: 0, resolved: 2 },
    });
    expect(storage).toEqual(previous);
    expect(create).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("rejects actor injection, malformed actions, unsaved policies and denied project access", async () => {
    const input = { policyId: "74:6" };
    const context = { principal: { accountId: "reader" } };
    await expect(getPolicy({ ...input, context: { accountId: "owner" } }, {})).rejects.toThrow(/authenticated/);
    await expect(getPolicy({ ...input, accountId: "owner" }, context)).rejects.toThrow(/Unexpected/);
    await expect(getPolicy({ policyId: "74:6:1" }, context)).rejects.toThrow(/policy ID/);
    await expect(checkCandidate({ ...input, jql: "X".repeat(4097) }, context)).rejects.toThrow(/complete JQL/);
    expect(JiraClient.prototype.importProject).not.toHaveBeenCalled();
    await expect(getPolicy(input, context)).rejects.toThrow(/Save a QueueLab policy/);
    await invoke("save", { policy: await guided() });
    vi.mocked(JiraClient.prototype.importProject).mockRejectedValueOnce(new JiraError("DENIED", "Access revoked"));
    await expect(getPolicy(input, context)).rejects.toThrow(/Access revoked/);
  });

  it("refuses stale comparisons and preserves unknown or unverified results", async () => {
    const policy = await invoke<Policy>("save", { policy: await guided() });
    const context = { accountId: "reader" };
    const { policyId, policyFingerprint } = await getPolicy({ policyId: policy.id }, context);
    const input = { policyId, policyFingerprint, expectedRevision: policy.revision, queueId: "draft-general", jql: "assignee = currentUser()" };
    expect(await checkCandidate(input, context)).toMatchObject({
      safe: false, jiraStatus: "NOT_CHECKED", model: { status: "UNKNOWN", complete: false },
    });
    expect(await compareCandidate({ ...input, expectedRevision: 0 }, context)).toMatchObject({ validity: "STALE", safe: false });
    const changed = project();
    changed.queues[0].jql = "priority = 9";
    vi.mocked(JiraClient.prototype.importProject).mockResolvedValue(changed);
    expect(await compareCandidate(input, context)).toMatchObject({ validity: "STALE", safe: false });
    expect(JiraClient.prototype.parse).toHaveBeenCalledTimes(1);
  });

  it("reports Browse Projects denial even when issue types resolve empty first", async () => {
    vi.mocked(JiraClient.prototype.permissions).mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 15));
      return { browse: false, create: false, delete: false, admin: false };
    });
    vi.mocked(JiraClient.prototype.issueTypes).mockResolvedValue([]);
    await expect(invoke("load", {})).rejects.toThrow(/Browse Projects permission required/);
  });
});
