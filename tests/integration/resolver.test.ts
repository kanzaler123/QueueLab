import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CandidateResult, FixturePlan, Policy, Workspace } from "../../packages/contracts";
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
});
