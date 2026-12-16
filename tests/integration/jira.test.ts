import { describe, expect, it, vi } from "vitest";
import type { RequestProductMethod } from "@forge/api";
import type { Queue, QueueLookup } from "../../packages/contracts";
import { JiraClient, type FixtureInput, type FixtureLedger, type FixtureRecord } from "../../packages/jira";

const asUser = vi.hoisted(() => vi.fn());
vi.mock("@forge/api", async importOriginal => ({
  ...await importOriginal<typeof import("@forge/api")>(), asUser,
}));

const response = (data: unknown, status = 200, headers?: HeadersInit) =>
  new Response(status === 204 ? null : JSON.stringify(data), { status, headers });

function scripted(...replies: unknown[]) {
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  const send: RequestProductMethod = async (route, init) => {
    calls.push({ path: route.value, method: init?.method, body: init?.body && JSON.parse(String(init.body)) });
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply instanceof Response ? reply : response(reply);
  };
  return { client: new JiraClient(send), send, calls };
}

const permissions = (allowed = true) => ({ permissions: {
  BROWSE_PROJECTS: { havePermission: true },
  ADMINISTER_PROJECTS: { havePermission: false },
  CREATE_ISSUES: { havePermission: allowed },
  DELETE_ISSUES: { havePermission: allowed },
} });
const page = (values: object[], start = 0, isLastPage = true) => ({ values, start, size: values.length, isLastPage });
const desk = { id: "8", projectId: "37", projectKey: "INC", projectName: "Incident Response" };
const queue: Queue = { id: "6", name: "Support", kind: "native", role: "observer", jql: "labels = x" };
const issue = (id: string) => ({
  id, key: "INC-" + id, fields: { project: { id: "37" }, issuetype: { id: "3" }, labels: [], priority: null },
});
const priority = { id: "4", name: "高" };
const fields = ["summary", "labels", "priority"].map(fieldId => ({
  fieldId, name: fieldId, operations: ["set"], required: fieldId !== "labels",
  allowedValues: fieldId === "priority" ? [priority] : undefined,
}));
const metadata = { fields, startAt: 0, total: fields.length };

describe("Jira caller and scope", () => {
  it("reads only requested single-select values and rejects incomplete option contexts", async () => {
    const select = { fieldId: "customfield_50", name: "Size", required: false, operations: ["set"],
      schema: { type: "option", custom: "com.atlassian.jira.plugin.system.customfieldtypes:select", customId: 50 },
      allowedValues: [{ id: "55", value: "Small" }] };
    const bad = { ...select, fieldId: "customfield_51", schema: { ...select.schema, customId: 51 },
      allowedValues: [...select.allowedValues, { id: "57", disabled: true, value: "Obsolete" }] };
    const value = (id: string, option: string | null) => ({
      ...issue(id), fields: { ...issue(id).fields, customfield_50: option && { id: option } },
    });
    const { client, calls } = scripted(
      { startAt: 0, total: fields.length + 2, fields: [...fields, select, bad] },
      { issues: [value("1", "55"), value("2", null), value("3", "999"), issue("4")] }, value("1", "55"),
    );
    const { selects } = await client.createMeta("37", "3");
    expect(selects).toEqual([{ id: "50", name: "Size", options: [{ id: "55", name: "Small" }] }]);
    const read = await client.issues("37", ["1", "2", "3", "4"], selects);
    expect(read.map(i => i.fields.selectIds)).toEqual([{ 50: "55" }, { 50: null }, undefined, undefined]);
    expect(calls[1].body).toMatchObject({ fields: expect.arrayContaining(["customfield_50"]) });
    expect((await client.issue("37", "1")).fields.selectIds).toBeUndefined();
    expect(calls[2].path).not.toContain("customfield_50");
  });

  it("uses the invoking user, finds the correct desk and paginates its queues without Create permission", async () => {
    const second = { ...queue, id: "7", jql: "priority = 4" };
    const { calls, send } = scripted(
      permissions(false), desk, page([queue], 0, false), page([{ id: "7", name: "Support" }], 1), second,
    );
    asUser.mockReturnValue({ requestJira: send });
    const project = await new JiraClient().importProject("37");
    expect(project).toMatchObject({
      projectId: "37", serviceDeskId: "8", projectName: desk.projectName,
      permissions: { browse: true, admin: false, create: false, delete: false },
      queues: [queue, second],
    });
    expect(asUser.mock.calls).toEqual(calls.map(() => []));
    expect(calls.every(c => c.method === "GET")).toBe(true);
    expect(calls[1].path).toBe("/rest/servicedeskapi/servicedesk/projectId:37");
    expect(calls[3].path).toContain("/servicedesk/projectId:37/queue?start=1");
    expect(calls[4].path).toContain("/servicedesk/8/queue/7");
    const wrong = scripted(permissions(), { ...desk, projectId: "999" }, page([queue]));
    await expect(wrong.client.importProject("37")).rejects.toMatchObject({ code: "DENIED" });
  });

  it("stops on a queue 403 and never retries as another actor", async () => {
    const { client, calls } = scripted(permissions(), desk, response({}, 403));
    await expect(client.importProject("37")).rejects.toMatchObject({ code: "DENIED", status: 403 });
    expect(calls).toHaveLength(3);
  });

  it("rejects missing pages and duplicate IDs instead of treating them as complete", async () => {
    const partial = scripted(permissions(), desk, page([queue], 0, false), page([], 1, false));
    await expect(partial.client.importProject("37")).rejects.toMatchObject({ code: "PARTIAL" });
    const repeated = scripted(permissions(), desk, page([queue], 0, false), page([queue], 1));
    await expect(repeated.client.importProject("37")).rejects.toMatchObject({ code: "PARTIAL" });
  });

  it("checks native membership on both sides of a queue change, stops early once found, and bounds oversized queues", async () => {
    const fixed = scripted(queue, page([issue("8")], 0, false), page([issue("9")], 1), queue);
    expect(await fixed.client.queueMembership("8", queue, ["9", "4"])).toEqual(["9"]);
    const modified = scripted(queue, page([]), { ...queue, jql: "labels = y" });
    await expect(modified.client.queueMembership("8", queue, ["9"])).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
    // Early stop: target ID 8 found on page 1 -> stops without requesting page 2!
    const early = scripted(queue, page([issue("8")], 0, false), queue);
    expect(await early.client.queueMembership("8", queue, ["8"])).toEqual(["8"]);
    expect(early.calls).toHaveLength(3);
    // Max pages cap: refuses unbounded queue pagination
    const huge = scripted(queue, page([issue("1")], 0, false), page([issue("2")], 1, false), queue);
    await expect(huge.client.queueMembership("8", queue, ["1", "99"], 2)).rejects.toMatchObject({
      code: "PARTIAL", seen: new Set(["1"]),
    });
    const changed = scripted(queue, page([issue("1")], 0, false), { ...queue, jql: "labels = y" });
    await expect(changed.client.queueMembership("8", queue, ["1", "99"], 1)).rejects.toMatchObject({ code: "SOURCE_CHANGED" });
  });

  it("can skip queue pagination on lightweight project checks, preserves statusCategory, and retries transient 503 reads once", async () => {
    const lite = scripted(permissions(), desk);
    const proj = await lite.client.importProject("37", { includeQueues: false });
    expect(proj.queues).toEqual([]);
    expect(lite.calls).toHaveLength(2);
    const withCat = scripted([{
      id: "3", name: "Incident",
      statuses: [{ id: "8", name: "Open", statusCategory: { id: 2, key: "new", name: "To Do" } }],
    }]);
    expect((await withCat.client.issueTypes("37"))[0].statuses).toEqual([
      { id: "8", name: "Open", category: { id: "2", key: "new", name: "To Do" } },
    ]);
    const flaky = scripted(response({}, 503), permissions());
    expect((await flaky.client.permissions("37")).browse).toBe(true);
    expect(flaky.calls).toHaveLength(2);
  });

  it("identifies required fields, type-specific options and metadata drift", async () => {
    const required = { fieldId: "customfield_7", name: "Service", required: true, hasDefaultValue: false };
    const { client, calls } = scripted(
      [{ id: "3", name: "Incident", statuses: [] }],
      { fields: fields.slice(0, 2), startAt: 0, total: 4 },
      { results: [fields[2], required], startAt: 2, total: 4 },
    );
    expect(await client.issueTypes("37")).toEqual([{ id: "3", name: "Incident" }]);
    expect(await client.createMeta("37", "3")).toEqual({
      priorities: [priority], labelsRequired: false, labelsAvailable: true, blockers: ["Required field has no default: Service."],
    });
    expect(calls[2].path).toContain("/createmeta/37/issuetypes/3?startAt=2");
    const changed = scripted({ ...metadata, total: 5 }, { fields: [required], startAt: 3, total: 4 });
    await expect(changed.client.priorities("37", "3")).rejects.toMatchObject({ code: "PARTIAL" });
  });

  it("does not turn unread fields into empty values or expose another project", async () => {
    const partial = { ...issue("12"), fields: { project: { id: "37" } } };
    const { client } = scripted(partial, issue("12"), issue("12"));
    expect((await client.issue("37", "12")).fields).toEqual({ projectId: "37" });
    expect((await client.issue("37", "12")).fields).toMatchObject({ labels: [], priorityId: null });
    await expect(client.issue("55", "12")).rejects.toMatchObject({ code: "DENIED" });
  });

  it("keeps type-specific status IDs and distinguishes a null resolution from a missing read", async () => {
    const status = { id: "8", name: "Open" };
    const raw = issue("12");
    const { client } = scripted([{ id: "3", name: "Incident", statuses: [status] }],
      { ...raw, fields: { ...raw.fields, status, resolution: null } }, raw);
    expect((await client.issueTypes("37"))[0].statuses).toEqual([status]);
    expect((await client.issue("37", "12")).fields).toMatchObject({ statusId: "8", resolutionId: null });
    expect((await client.issue("37", "12")).fields).not.toHaveProperty("resolutionId");
  });

  it("reorders bulk reads and refuses partial issue access", async () => {
    const { client } = scripted(
      { issues: [issue("2"), issue("9")], issueErrors: [] },
      { issues: [issue("2"), issue("9")], issueErrors: [] },
      { issues: [issue("2")], issueErrors: [{ id: "9" }] },
    );
    expect((await client.issues("37", ["9", "2"])).map(i => i.id)).toEqual(["9", "2"]);
    expect((await client.issues("37", ["INC-9", "INC-2"])).map(i => i.id)).toEqual(["9", "2"]);
    await expect(client.issues("37", ["9", "2"])).rejects.toMatchObject({ code: "DENIED" });
  });

  it("preserves the scan timestamp when rechecking just the original IDs", async () => {
    const raw = { ...issue("9"), fields: { ...issue("9").fields, updated: "2026-12-14T18:00:00Z" } };
    const { client, calls } = scripted({ issues: [raw], isLast: true }, { issues: [raw] });
    const scanned = await client.search("37", "3", 7);
    expect(await client.issues("37", ["9"], [], true)).toEqual(scanned);
    expect(calls[1].body).toMatchObject({ issueIdsOrKeys: ["9"], fields: expect.arrayContaining(["updated"]) });
  });

  it("compares observed SLA cycles with independent running queries and keeps calendar hours separate", async () => {
    const { client } = scripted(page([
      { id: "8", name: "Delivery", ongoingCycle: { paused: true, withinCalendarHours: true, remainingTime: { millis: 6300000 } },
        completedCycles: [{ startTime: { epochMillis: 10 }, stopTime: { epochMillis: 40 }, goalDuration: { millis: 90 },
          elapsedTime: { millis: 30 }, remainingTime: { millis: 60 }, breached: false }] },
      { id: "9", name: "Response", ongoingCycle: { paused: false, withinCalendarHours: false } },
    ]));
    const match = vi.spyOn(client, "stableMatch").mockResolvedValue({ status: "STABLE", matches: [
      { matchedIssues: [], errors: [] }, { matchedIssues: ["12"], errors: [] },
    ] });
    expect(await client.slaMetrics("37", "12")).toMatchObject([
      { cycle: "Paused", remaining: 105, running: false, active: { remainingMs: 6300000 },
        completed: [{ start: 10, stop: 40, goalMs: 90, elapsedMs: 30, remainingMs: 60, breached: false }] },
      { cycle: "Running", inHours: false, running: true },
    ]);
    expect(match).toHaveBeenCalledWith("37", ["12"], ['"Delivery" = running()', '"Response" = running()']);
  });

  it("reads request types across pages without treating portal groups as JQL groups", async () => {
    const first = { id: "10", name: "Join", issueTypeId: "3", groupIds: ["6"] };
    const { client, calls } = scripted(page([first], 0, false), page([{ ...first, id: "11" }], 1),
      { issueId: "12", serviceDeskId: "8", requestTypeId: "10" }, { issueId: "12", serviceDeskId: "9", requestTypeId: "10" });
    expect(await client.requestTypes("8")).toEqual([{ id: "10", name: "Join", issueTypeId: "3" },
      { id: "11", name: "Join", issueTypeId: "3" }]);
    expect(calls[1].path).toContain("/servicedesk/8/requesttype?start=1");
    expect(await client.requestTypeId("8", "12")).toBe("10");
    await expect(client.requestTypeId("8", "12")).rejects.toMatchObject({ code: "PARTIAL" });
  });

  it("scopes key lookup, follows field history pages and validates the creation window", async () => {
    const { client, calls } = scripted(issue("12"), issue("12"),
      { startAt: 0, total: 2, values: [{ created: "Monday", items: [{ fieldId: "priority", field: "Priority", from: "4", to: "5" },
        { fieldId: "customfield_456", field: "Delivery", from: null, to: "8" }] }] },
      { startAt: 1, total: 2, values: [{ created: "Tuesday", items: [{ fieldId: "labels", field: "Labels",
        fromString: null, toString: "payments urgent" }] }] },
      { issues: [issue("12")], isLast: true });
    await expect(client.issue("37", "../INC-12")).rejects.toMatchObject({ code: "INVALID" });
    expect((await client.issue("37", "INC-12")).id).toBe("12");
    await expect(client.issue("42", "INC-12")).rejects.toMatchObject({ code: "DENIED" });
    const history: QueueLookup["history"] = [];
    expect(await client.lastChange("12", ["priority", "labels", "customfield_456"], history)).toEqual({ at: "Tuesday", fields: ["Labels"] });
    expect(history[0]).toMatchObject({ fieldIds: ["priority", "customfield_456"], before: { priorityId: "4", selectIds: { 456: null } },
      after: { priorityId: "5", selectIds: { 456: "8" } } });
    expect(history[1]).toMatchObject({ before: { labels: [] }, after: { labels: ["payments", "urgent"] } });
    expect(calls[3].path).toContain("startAt=1");
    await expect(client.search("37", "3", -1)).rejects.toMatchObject({ code: "INVALID" });
    await client.search("37", "3", 7);
    expect(calls[4].body).toMatchObject({ jql: 'project = 37 AND issuetype = 3 AND created >= "-7d" ORDER BY key ASC' });
  });

  it("bounds the recent issue picker across short pages without changing full scans", async () => {
    const { client, calls } = scripted({ issues: [issue("17")], isLast: false, nextPageToken: "next" },
      { issues: [issue("14")], isLast: false, nextPageToken: "older" });
    expect((await client.search("37", "3", undefined, [], 2)).map(i => i.id)).toEqual(["17", "14"]);
    expect(calls).toHaveLength(2);
    expect(calls[0].body).toMatchObject({ jql: "project = 37 AND issuetype = 3 ORDER BY created DESC, key DESC", maxResults: 2 });
    expect(calls[1].body).toMatchObject({ maxResults: 1, nextPageToken: "next" });
  });

  it("scopes enhanced search, follows every token and rejects truncation and injection", async () => {
    const first = { issues: [issue("12")], isLast: false, nextPageToken: "t2" };
    const last = { issues: [issue("13")], isLast: true };
    const { client, calls } = scripted(first, last, { ...last, warnings: [{ type: "truncated" }] },
      first, { ...last, isLast: false, nextPageToken: "t2" });
    await expect(client.search("37 OR 1", "3")).rejects.toMatchObject({ code: "INVALID" });
    expect((await client.search("37", "3")).map(i => i.id)).toEqual(["12", "13"]);
    expect(calls[1]).toMatchObject({ method: "POST", path: "/rest/api/3/search/jql",
      body: { jql: "project = 37 AND issuetype = 3 ORDER BY key ASC", nextPageToken: "t2" } });
    await expect(client.search("37", "3")).rejects.toMatchObject({ code: "PARTIAL" });
    await expect(client.search("37", "3")).rejects.toMatchObject({ code: "PARTIAL" });
  });
});

const row = (matchedIssues: number[] = [], errors: string[] = []) => ({ matchedIssues, errors });

describe("Jira JQL responses", () => {
  it("records errors and warnings by query and accepts parse success without an errors field", async () => {
    const { client, calls } = scripted({ queries: [
      { query: "labels = x", structure: { where: {} } }, { query: "wrong", errors: ["Syntax"] },
      { query: "ambiguous", warnings: ["Ambiguous value"] }, { query: "missing" },
    ] });
    const result = await client.parse(["labels = x", "wrong", "ambiguous", "missing"]);
    expect(result).toEqual([[], ["Syntax"], ["Jira warning: Ambiguous value"], [expect.stringContaining("structure")]]);
    expect(calls[0].path).toBe("/rest/api/3/jql/parse?validation=strict");
  });

  it("splits both match dimensions, preserves per-query failures and never adds reconcileIssues", async () => {
    const ids = Array.from({ length: 51 }, (_, i) => String(i + 1));
    const queries = ids.slice(0, 11).map(id => "priority = " + id);
    const { client, calls } = scripted(
      { matches: queries.slice(0, 10).map(() => row([4, 2])) }, { matches: [row([2])] },
      { matches: queries.slice(0, 10).map(() => row([51])) }, { matches: [row([], ["Invalid value"])] },
    );
    const results = await client.match(ids, queries);
    expect(results[0]).toEqual({ matchedIssues: ["2", "4", "51"], errors: [] });
    expect(results[10]).toEqual({ matchedIssues: [], errors: ["Invalid value"] });
    expect(calls).toHaveLength(4);
    expect(calls[3].body).toEqual({ issueIds: [51], jqls: [queries[10]] });
  });

  it("requires result count, errors and exact IDs on match", async () => {
    for (const matches of [[], [row([99])], [{ matchedIssues: [] }]]) {
      await expect(scripted({ matches }).client.match(["7"], ["labels = x"])).rejects.toMatchObject({ code: "PARTIAL" });
    }
  });

  it("waits for two visible, stable matches and leaves unindexed IDs pending", async () => {
    vi.useFakeTimers();
    try {
      const missed = { matches: [row(), row()] };
      const visible = { matches: [row([7]), row([7])] };
      const stable = scripted(missed, visible, visible).client.stableMatch("37", ["7"], ["labels = x"]);
      const pending = scripted(missed, missed, missed).client.stableMatch("37", ["7"], ["labels = x"]);
      const changing = scripted(visible, { matches: [row([7]), row()] }, visible)
        .client.stableMatch("37", ["7"], ["labels = x"]);
      await vi.runAllTimersAsync();
      expect(await stable).toMatchObject({ status: "STABLE", matches: [{ matchedIssues: ["7"] }] });
      expect((await pending).status).toBe("PENDING_INDEX");
      expect((await changing).status).toBe("PENDING_INDEX");
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries a short read limit once and stops on a long retry or exhausted scan budget", async () => {
    const { client, calls } = scripted(response({}, 429, { "Retry-After": "0" }), permissions(),
      response({}, 429, { "Retry-After": "40" }));
    expect((await client.permissions("37")).browse).toBe(true);
    await expect(client.permissions("37")).rejects.toMatchObject({ code: "RATE_LIMITED" });
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(21_000);
      await expect(client.permissions("37")).rejects.toMatchObject({ code: "PARTIAL" });
      expect(calls).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

const input: FixtureInput = {
  runId: "oracle-run1", projectId: "37", issueTypeId: "3", priorityId: "4", labels: [], index: 0,
};

function memoryLedger() {
  let current: FixtureRecord | undefined;
  const ledger: FixtureLedger = {
    async reserve(record) {
      if (current) return false;
      current = record;
      return true;
    },
    async get() { return current; },
    async put(record) { current = record; },
  };
  return ledger;
}

const identity = (summary: string) => ({
  ...issue("12"), fields: { ...issue("12").fields, creator: { accountId: "agent" }, summary },
});

describe("Jira fixture ledger", () => {
  it("requires cleanup rights, valid metadata and compatible fields before creating anything", async () => {
    const noDelete = permissions();
    noDelete.permissions.DELETE_ISSUES.havePermission = false;
    const mandatory = { ...metadata, fields: fields.map(f => ({ ...f, required: true })) };
    const { client, calls } = scripted(noDelete, permissions(), mandatory, permissions(), metadata);
    const ledger = memoryLedger();
    await expect(client.createFixture(input, "agent", ledger)).rejects.toMatchObject({ code: "DENIED" });
    await expect(client.createFixture(input, "agent", ledger)).rejects.toMatchObject({ code: "INVALID" });
    await expect(client.createFixture({ ...input, priorityId: "99" }, "agent", ledger)).rejects.toMatchObject({ code: "INVALID" });
    expect(calls.every(c => c.method === "GET")).toBe(true);
    expect(await ledger.get(input.runId, 0)).toBeUndefined();
  });

  it("persists the real ID immediately, keeps labels empty, and reuses a verified registration on retry", async () => {
    const ledger = memoryLedger();
    const { client, calls } = scripted(permissions(), metadata, response({ id: "12", key: "INC-12" }, 201));
    const saved = await client.createFixture(input, "agent", ledger);
    expect(await ledger.get(input.runId, 0)).toMatchObject({ issueId: "12", key: "INC-12", status: "CREATED" });
    expect(calls[2]).toMatchObject({ method: "POST", path: "/rest/api/3/issue", body: { fields: {
      project: { id: "37" }, issuetype: { id: "3" }, labels: [], priority: { id: "4" },
      summary: expect.stringContaining("[QueueLab oracle-run1/0]"),
    } } });
    const retry = scripted(permissions(), metadata, identity(saved.summary));
    expect(await retry.client.createFixture(input, "agent", ledger)).toEqual(saved);
    expect(retry.calls.every(c => c.method === "GET")).toBe(true);
  });

  it("preserves reservations across interrupted writes, accepts only a verified recovery, and never blindly retries", async () => {
    const ledger = memoryLedger();
    const { client, calls } = scripted(permissions(), metadata, new Error("connection lost"), permissions(), metadata);
    await expect(client.createFixture(input, "agent", ledger)).rejects.toMatchObject({ code: "PARTIAL" });
    await expect(client.createFixture(input, "agent", ledger)).rejects.toMatchObject({ code: "INVALID" });
    const record = await ledger.get(input.runId, 0);
    expect(record?.status).toBe("RESERVED");
    expect(calls.filter(c => c.method === "POST")).toHaveLength(1);
    const recovery = scripted(identity("wrong marker"), identity(record!.summary));
    await expect(recovery.client.recoverFixture("37", input.runId, 0, "12", "agent", ledger))
      .rejects.toMatchObject({ code: "DENIED" });
    expect(await recovery.client.recoverFixture("37", input.runId, 0, "12", "agent", ledger))
      .toMatchObject({ status: "CREATED", issueId: "12" });
  });

  it("requires a durable pending receipt before deleting and reconciles a lost final receipt only with admin confirmation", async () => {
    const ledger = memoryLedger();
    const record = await scripted(permissions(), metadata, response({ id: "12", key: "INC-12" }, 201))
      .client.createFixture(input, "agent", ledger);
    const admin = { browse: true, delete: true, create: true, admin: true };
    const { client, calls } = scripted(identity(record.summary), identity(record.summary), response(null, 204),
      response({}, 404), response({}, 403), identity(record.summary), response({}, 404));
    const cleanup = (key?: string, perms = admin) =>
      client.cleanupFixture("37", input.runId, 0, "agent", ledger, perms, key);
    const put = ledger.put;
    ledger.put = vi.fn().mockRejectedValueOnce(new Error("before delete"))
      .mockImplementationOnce(put).mockRejectedValueOnce(new Error("lost receipt")).mockImplementation(put);
    await expect(cleanup()).rejects.toThrow("before delete");
    expect(calls.some(c => c.method === "DELETE")).toBe(false);
    await expect(cleanup("INC-12")).rejects.toMatchObject({ code: "INVALID" });
    await expect(cleanup()).rejects.toThrow("lost receipt");
    await expect(cleanup()).rejects.toMatchObject({ status: 404 });
    await expect(cleanup("INC-11")).rejects.toMatchObject({ code: "INVALID" });
    await expect(cleanup("INC-12", { ...admin, admin: false })).rejects.toMatchObject({ code: "INVALID" });
    await expect(cleanup("INC-12")).rejects.toMatchObject({ status: 403 });
    await expect(cleanup("INC-12")).rejects.toThrow(/still exists/);
    expect((await ledger.get(input.runId, 0))?.status).toBe("DELETING");
    await expect(cleanup("INC-12")).resolves.toMatchObject({ status: "DELETED", deletionConfirmedByAdmin: true });
    await expect(cleanup()).resolves.toMatchObject({ status: "DELETED" });
    expect(calls.filter(c => c.method === "DELETE")).toHaveLength(1);
  });

  it("refuses a different actor, project, creator or marker; failed deletes keep IDs for manual cleanup", async () => {
    const ledger = memoryLedger();
    const record = await scripted(permissions(), metadata, response({ id: "12", key: "INC-12" }, 201))
      .client.createFixture(input, "agent", ledger);
    const wrong = identity(record.summary);
    wrong.fields.creator.accountId = "another";
    const { client, calls } = scripted(
      permissions(), wrong, permissions(), identity("renamed"), permissions(), identity(record.summary),
      response({}, 429, { "Retry-After": "0" }), permissions(), identity(record.summary), response(null, 204),
    );
    const cleanup = (actor = "agent", project = "37") => client.cleanupFixture(project, input.runId, 0, actor, ledger);
    await expect(cleanup("other")).rejects.toMatchObject({ code: "DENIED" });
    await expect(cleanup("agent", "38")).rejects.toMatchObject({ code: "DENIED" });
    expect(calls).toHaveLength(0);
    await expect(cleanup()).rejects.toMatchObject({ code: "DENIED" });
    await expect(cleanup()).rejects.toMatchObject({ code: "DENIED" });
    await expect(cleanup()).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(await ledger.get(input.runId, 0)).toEqual({ ...record, status: "DELETING" });
    expect(calls.filter(c => c.method === "DELETE")).toHaveLength(1);
    expect((await cleanup()).status).toBe("DELETED");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", path: "/rest/api/3/issue/12?deleteSubtasks=false" });
    expect(await ledger.get(input.runId, 0)).toMatchObject({ status: "DELETED", issueId: "12" });
  });
});
