import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Synthetic preview")).toBeVisible();
});

test("checks a gap, compares a generated candidate and saves only the draft", async ({ page }) => {
  await expect(page.getByText("6 of 8 in-scope cases passed the model check.")).toBeVisible();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Failed 2" }).click();
  await page.getByRole("button", { name: "High priority, OTHER labels, Gap" }).click();
  await expect(page.getByText("Fallback only", { exact: true })).toBeVisible();
  await expect(page.locator(".overview .badge.neutral")).toHaveText("Not run");
  await expect(page.locator(".case-detail .badge.neutral").first()).toHaveText("Model only");
  await page.getByRole("button", { name: "Compare change" }).click();
  await page.getByLabel("Queue to change").selectOption({ label: "General support · business" });
  await page.getByRole("button", { name: "Suggest JQL" }).click();
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await expect(page.getByText("Resolved cases (2)")).toBeVisible();
  await expect(page.getByText("Changed outside scope (0)")).toBeVisible();
  await page.getByRole("button", { name: "Use in draft & check" }).click();
  await expect(page.getByText("8 of 8 in-scope cases passed the model check.")).toBeVisible();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByRole("button", { name: "Save & check" }).click();
  await expect(page.getByText("Policy saved in this browser tab.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Model checks passed" })).toBeVisible();
  await page.getByRole("button", { name: "Jira checks" }).click();
  await expect(page.getByText(/dedicated Jira Service Management test project/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run Jira checks" })).toHaveCount(0);
});

test("keeps the candidate but invalidates evidence when adding a regression issue", async ({ page }) => {
  const compare = page.getByRole("button", { name: "Compare", exact: true });
  const jql = "project = 100 AND issuetype = 101 AND (priority != 1 OR labels IS EMPTY)";
  await compare.click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  await page.getByLabel("Candidate JQL").fill(jql);
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await expect(page.getByText("Impact on the model")).toBeVisible();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByRole("button", { name: "Add issue" }).click();
  const id = page.getByLabel("Issue ID").last();
  await id.pressSequentially("9001");
  await expect(id).toHaveValue("9001");
  await page.getByLabel("Expected membership").last().selectOption("false");
  await page.getByLabel("Target queue").last().selectOption("draft-general");
  await page.getByRole("button", { name: "Save & check" }).click();
  await expect(page.getByText("Policy saved in this browser tab.")).toBeVisible();
  await compare.click();
  await expect(page.getByLabel("Queue to change")).toHaveValue("draft-general");
  await expect(page.getByLabel("Candidate JQL")).toHaveValue(jql);
  await expect(page.getByText(/The policy changed/)).toBeVisible();
  await expect(page.getByText("Impact on the model")).toHaveCount(0);
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await expect(page.getByText("Impact on the model")).toBeVisible();
});

test("explains a combined SLA gap, compares repairs and restores a regression", async ({ page }) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  const both = page.getByRole("row").filter({ has: page.getByRole("button", { name: "A + B", exact: true }) });
  await expect(both).toContainText("Gap");
  await expect(page.getByText(/First difference · Wait for start/)).toBeVisible();
  await page.getByRole("button", { name: "Narrow exception" }).click();
  await expect(both).toContainText("Covered");
  await expect(both).toContainText("Paused");
  await expect(page.getByText(/105 min left · Due 2026-12-14 11:15/).last()).toBeVisible();
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Restore draft" }).click();
  await expect(page.getByText(/Matches saved expectation/)).toBeVisible();
  await page.getByText("Queue JQL and repair drafts").click();
  await page.getByLabel("Narrow exception JQL").fill("labels = never");
  await expect(page.getByText(/Regression detected/)).toBeVisible();
  await page.getByText("Workflow and recovery").click();
  await page.getByRole("button", { name: "Remove transition 2" }).click();
  await expect(page.getByText(/Inconclusive/)).toBeVisible();
});

test("reports lost coverage in repair drafts without requiring onboarding assertions", async ({ page }) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByText("Request and business requirements").click();
  await page.getByLabel("Early shipments must stay").uncheck();
  await page.getByLabel("Allow waiting without").uncheck();
  await page.getByLabel("Require pause and recovery").uncheck();
  await page.getByText("Queue JQL and repair drafts").click();
  const repair = page.getByRole("row").filter({ has: page.getByRole("button", { name: "Narrow exception" }) });
  await page.getByLabel("Narrow exception JQL").fill("labels = missing");
  for (const id of ["C6", "C7", "C8"]) await expect(repair).toContainText(id + " · New gap");
  await page.getByLabel("Narrow exception JQL").fill("status = 4 AND labels = ship-early");
  await expect(repair).toContainText("C1 · New gap after recovery");
  await page.getByRole("button", { name: "Narrow exception" }).click();
  const both = page.getByRole("row").filter({ has: page.getByRole("button", { name: "A + B", exact: true }) });
  await expect(both.getByRole("cell").last()).toHaveText("Gap");
});

test("compares and restores enabled changes against the captured baseline", async ({ page }) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Baseline", exact: true }).click();
  await page.getByRole("button", { name: "Capture comparison baseline" }).click();
  await page.getByRole("button", { name: "A + B", exact: true }).click();
  const loss = page.getByRole("button", { name: "C1 · Ship early · New gap" });
  await expect(loss).toBeVisible();
  await page.getByRole("checkbox", { name: "SLA", exact: true }).uncheck();
  await expect(page.getByRole("button", { name: "C1 · Ship early · Unchanged" })).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Restore draft" }).click();
  await page.getByRole("checkbox", { name: "SLA", exact: true }).check();
  await expect(loss).toBeVisible();
  await page.getByRole("button", { name: "Narrow exception" }).click();
  await page.getByRole("button", { name: "Replace comparison baseline" }).click();
  await page.getByText("SLA conditions and business hours").click();
  await page.getByLabel("Target minutes").fill("10");
  await expect(page.getByRole("button", { name: "C1 · Ship early · SLA changed" })).toBeVisible();
  await expect(page.getByText(/^SLA after recovery .*105 min left .* → .*5 min overdue/)).toBeVisible();
  await page.getByLabel("Calendar time zone").selectOption("");
  await expect(page.getByRole("button", { name: "C1 · Ship early · Unknown" })).toBeVisible();
  await expect(page.getByText(/^SLA after recovery .*105 min left .* → .*Timing unknown/)).toBeVisible();
});

test("keeps independent expectations for two branches and replays an external priority change", async ({ page }) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await page.getByRole("button", { name: "Baseline", exact: true }).click();
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Restore draft" }).click();
  await expect(page.getByText("Matches saved expectation")).toHaveCount(2);
  await page.getByText("Automation, rule order and JSON import").click();
  await page.getByLabel("Replay an external update").check();
  await expect(page.getByText("Regression detected")).toHaveCount(2);
  await page.getByRole("button", { name: "Forget expectation" }).first().click();
  await expect(page.getByText("Regression detected")).toHaveCount(1);
});

test("previews type and field migrations while keeping stored and future cases separate", async ({ page }) => {
  await page.getByRole("button", { name: "Migrations" }).click();
  const future = page.getByRole("table", { name: /Future copy/ });
  await expect(future.getByText("Review the explicit list for the copy.")).toBeVisible();
  await expect(future.getByText("Affected")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Copy in group after change" }).selectOption("false");
  await expect(future.getByText("Affected")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Operation" }).selectOption("edit");
  await expect(future).toHaveCount(0);
  await page.getByRole("button", { name: "Field options" }).click();
  const stored = page.getByRole("table", { name: "Stored selection" });
  await expect(stored.getByText("Affected")).toHaveCount(0);
  await expect(page.getByRole("table", { name: /field omitted/ }).getByText("Affected")).toHaveCount(3);
  await page.getByLabel("Disable this option").check();
  await expect(page.getByRole("table", { name: /option selected/ }).getByText("Creation blocked")).toHaveCount(3);
  await page.getByLabel("Draft option name").fill("Express");
  await page.getByRole("button", { name: "Save local draft" }).click();
  await page.getByLabel("Draft option name").fill("Changed");
  await page.getByRole("button", { name: "Restore local draft" }).click();
  await expect(page.getByLabel("Draft option name")).toHaveValue("Express");
  await expect(stored.getByText("Needs review")).toHaveCount(1);
  await expect(stored.getByText("Referenced · unchanged")).toHaveCount(2);
});

test("compares a loaded issue with its Jira baseline and clears evidence on a new key", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export function load() {
        const workspace = preview.load();
        workspace.policy.queues = [{ id: "7", name: "Staff", jql: '"Request Type" in requestTypesInGroup("DEMO", "Staff")', kind: "native" }];
        return { ...workspace, mode: "jira" };
      }
      export function migrationInputs(policy, requestTypes, key, days) {
        if (key === "DEMO-42") return {
          requestTypes: [{ id: "9", name: "Join", issueTypeId: "101" }, { id: "10", name: "Join copy", issueTypeId: "101" }],
          sample: { issue: { id: "42" }, requestTypeId: "10",
            queues: policy.queues.map(q => ({ id: q.id, match: q.id !== "draft-direct", errors: [] })) }
        };
        const sample = {
          issue: { key: key ?? "DEMO-23", id: "23", fields: { projectId: "100", issueTypeId: "101" } }, requestTypeId: "9",
          queues: [{ id: "7", match: true, errors: [] }],
        };
        return { requestTypes: [{ id: "9", name: "Join", issueTypeId: "101" }],
          ...(days === 7 ? { samples: [sample], total: 1 } : { sample }) };
      }
      export function lookup(key) {
        return { issue: { key, id: "42", fields: { issueTypeId: "101" } }, queues: [],
          sourceFingerprint: load().policy.sourceFingerprint };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Migrations" }).click();
  const input = page.getByLabel("Representative issue key");
  await input.fill("DEMO-23");
  await page.getByRole("button", { name: "Load Jira inputs" }).click();
  await page.getByRole("textbox", { name: "Request type group" }).fill("Staff");
  await page.getByLabel("Copy in group after change").selectOption("true");
  await page.getByLabel("Jira key for RT-2").fill("DEMO-42");
  await page.getByRole("button", { name: "Recheck membership and export" }).last().click();
  await expect(page.getByText(/Dynamic group · Match → Match · Agrees/)).toBeVisible();
  await page.getByRole("combobox", { name: "Operation" }).selectOption("edit");
  await page.getByRole("textbox", { name: "Request type group" }).fill("Staff");
  await page.getByRole("button", { name: "Check current group with DEMO-23" }).click();
  await expect(page.getByRole("combobox", { name: "Source in group now" })).toHaveValue("true");
  await page.getByRole("combobox", { name: "In group after change" }).selectOption("false");
  const row = page.getByRole("row").filter({ hasText: "Staff · Policy" });
  await expect(row.getByText("Jira · Match")).toBeVisible();
  await expect(row.getByText("Affected")).toBeVisible();
  await input.fill("DEMO-24");
  await expect(row).toHaveCount(0);
  await page.getByRole("combobox", { name: "Requests to analyze" }).selectOption("7");
  await page.getByRole("button", { name: "Load Jira inputs" }).click();
  await page.getByRole("combobox", { name: "Operation" }).selectOption("edit");
  await page.getByRole("textbox", { name: "Request type group" }).fill("Staff");
  await page.getByRole("combobox", { name: "Source in group now" }).selectOption("true");
  await page.getByRole("combobox", { name: "In group after change" }).selectOption("false");
  await page.getByRole("button", { name: "Affected 1" }).click();
  await expect(page.getByRole("combobox", { name: "Inspect request" })).toHaveValue("DEMO-23");
});

test("scans without IDs, filters gaps, opens native evidence and clears stale results", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export function load() {
        const workspace = preview.load();
        workspace.policy.queues.find(q => q.id === "draft-general").kind = "native";
        return { ...workspace, mode: "jira" };
      }
      export function scan(policy, queueId, jql, createdWithinDays) {
        const base = { unknownBefore: [], unknownAfter: [], unknownTargets: [], violations: [] };
        return { createdWithinDays, change: { queueId }, changes: [{ queueId }], diagnostics: [], rows: [
          { ...base, key: "DEMO-1", id: "1", before: [queueId], after: ["draft-all"], outcome: "New gap" },
          { ...base, key: "DEMO-2", id: "2", before: [], after: [queueId], outcome: "Restored" },
        ] };
      }
      export function reviewScan() {
        return { rows: [{ id: "1", actual: [], outcome: "Unverified", reasons: ["Queue limit reached"] }] };
      }
      export function lookup(key) {
        return { issue: { key, fields: { labels: ["billing"] } }, issueType: "Support request", diagnostics: [],
          queues: [{ id: "7", name: "Billing", listed: true, matched: true, errors: [],
            local: { match: true, reasons: ["Match · labels = billing"] } }] };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  await page.getByLabel("Candidate JQL").fill("labels = payments");
  await page.getByRole("combobox", { name: "Created" }).selectOption("30");
  await page.getByRole("button", { name: "Scan issues" }).click();
  await expect(page.getByText(/Created in the last 30 days/)).toBeVisible();
  await page.getByRole("button", { name: "Verify native lists" }).click();
  await expect(page.getByText("Native review incomplete")).toBeVisible();
  await expect(page.getByText(/No confirmed matches.*Queue limit reached/)).toBeVisible();
  await page.getByRole("button", { name: "New gaps 1" }).click();
  await expect(page.getByRole("button", { name: "DEMO-2" })).toHaveCount(0);
  await page.getByRole("button", { name: "DEMO-1" }).click();
  await page.getByText(/Billing · Listed Yes/).click();
  await expect(page.getByText("Match · labels = billing")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Candidate JQL").fill("labels IN (billing, payments)");
  await expect(page.getByText("Impact on visible issues")).toHaveCount(0);
  await page.getByText("Work types, scope and proposed business queues").click();
  await page.getByLabel("Allowed temporary absence").fill("labels = waiting");
  await page.getByText("Additional changes for this scan").click();
  await page.getByLabel("Include primary filter change").uncheck();
  await page.getByRole("button", { name: "Save local draft" }).click();
  await page.getByRole("button", { name: "Jira checks" }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Allowed temporary absence")).toHaveValue("labels = waiting");
  await expect(page.getByLabel("Include primary filter change")).not.toBeChecked();
  await expect(page.getByRole("combobox", { name: "Created" })).toHaveValue("30");
  await page.getByLabel("Candidate JQL").fill("labels = other");
  await page.getByRole("button", { name: "Restore local draft" }).click();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue("labels IN (billing, payments)");
  await page.getByRole("button", { name: "Jira checks" }).click();
  await page.getByLabel("Jira issue key").fill("DEMO-2");
  await page.getByRole("button", { name: "Find issue" }).click();
  await expect(page.getByRole("dialog", { name: /DEMO-2/ })).toBeVisible();
});

test("separates historical SLA cycles from active goals and keeps recovery bound to one request", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      let reads = 0;
      export function load() {
        const workspace = preview.load();
        workspace.policy.domain.statuses = [{ id: "3", name: "Open" }, { id: "4", name: "Waiting" }];
        workspace.policy.domain.selects = [{ id: "70", name: "Delivery", options: [{ id: "71", name: "Mail" }, { id: "72", name: "Courier" }] }];
        return { ...workspace, mode: "jira" };
      }
      export function migrationInputs() { return { requestTypes: [{ id: "9", name: "Join", issueTypeId: "101" }] }; }
      export function lookup(key) {
        return { issue: { key, id: key.split("-").pop(), fields: { issueTypeId: "101", statusId: "3", resolutionId: null,
            priorityId: key === "DEMO-4" ? "1" : "2", labels: key === "DEMO-3" ? ["advance"] : ["Ship-Early", "advance"],
            selectIds: key === "DEMO-6" ? {} : { 70: key === "DEMO-5" ? "72" : "71" } } },
          requestTypeId: "9", history: key === "DEMO-7" ? [{ fieldIds: ["labels"], before: { labels: ["advance"] } }]
            : key === "DEMO-8" ? [{ fieldIds: ["labels"], before: {} }] : [],
          queues: [{ id: "1", name: "Staff" }, { id: "2", name: "Urgent" }], diagnostics: [],
          metrics: [{ id: "5", name: "Time to resolution", active: { start: 300, goalMs: 60000 * ++reads },
            completed: [{ start: 100, stop: 200, goalMs: 60000, elapsedMs: 100, remainingMs: 59900 }] }] };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Jira checks" }).click();
  await page.getByText("Check SLA cycles before and after a change").click();
  await page.getByLabel("SLA request key").fill("DEMO-1");
  await page.getByRole("button", { name: "Capture SLA baseline" }).click();
  await page.getByRole("button", { name: "Read cycles again" }).click();
  await expect(page.getByText("Historical values preserved")).toBeVisible();
  await expect(page.getByText("Goal changed on active cycle")).toBeVisible();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Read project types" }).click();
  await page.getByRole("combobox", { name: "Request type", exact: true }).selectOption("9");
  await page.getByRole("button", { name: "Baseline", exact: true }).click();
  await page.getByText("Request and business requirements").click();
  await page.getByLabel("New request default · Delivery").selectOption("71");
  const read = page.getByRole("button", { name: "Read Jira evidence" });
  for (const [key, field] of [["3", "Labels"], ["4", "Priority"], ["5", "cf[70]"], ["6", "Unverified"],
    ["7", "Labels"], ["8", "Labels · Unverified"]]) {
    await page.getByLabel("Test issue key").fill("DEMO-" + key);
    await read.click();
    await expect(page.getByText(/Check the test input/)).toContainText(field);
    await expect(page.getByText(/Bound request/)).toHaveCount(0);
  }
  await page.getByLabel("Test issue key").fill("DEMO-1");
  await read.click();
  await expect(page.getByRole("row").filter({ hasText: "cf[70]" })).toContainText("Agrees");
  await page.getByLabel("Onboarding native queue").selectOption("1");
  await page.getByLabel("Urgent native queue").selectOption("2");
  await page.getByRole("button", { name: "Record observation for this stage" }).click();
  await page.getByRole("combobox", { name: "Observation" }).selectOption("final");
  await page.getByLabel("Test issue key").fill("DEMO-2");
  await read.click();
  await expect(page.getByText(/Use the same issue before and after recovery/)).toBeVisible();
  await expect(page.getByText(/9\/C1\/Baseline\/Original · waiting · #1/)).toBeVisible();
});

test("detects a single-select change made only by the recovery transition", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export function load() {
        const workspace = preview.load();
        workspace.policy.domain.statuses = [{ id: "3", name: "Open" }, { id: "4", name: "Waiting" }];
        workspace.policy.domain.selects = [{ id: "70", name: "Delivery", options: [{ id: "71", name: "Mail" }, { id: "72", name: "Courier" }] }];
        return { ...workspace, mode: "jira" };
      }
      export function migrationInputs() { return { requestTypes: [{ id: "9", name: "Join", issueTypeId: "101" }] }; }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Read project types" }).click();
  await page.getByRole("combobox", { name: "Request type", exact: true }).selectOption("9");
  await page.getByText("Workflow and recovery").click();
  for (const path of await page.getByLabel("Permission and validators").all()) await path.selectOption("true");
  await page.getByText("Automation, rule order and JSON import").click();
  await page.getByRole("button", { name: "Add automation" }).click();
  await page.getByLabel("Rule 2").check();
  await page.getByRole("combobox", { name: "Trigger", exact: true }).selectOption("Status changed");
  await page.getByLabel("Trigger from").selectOption("4");
  await page.getByRole("combobox", { name: "Action", exact: true }).selectOption("customfield_70");
  const destination = page.getByRole("combobox", { name: "Destination", exact: true });
  await destination.selectOption("71");
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await expect(page.getByText("Matches saved expectation")).toBeVisible();
  await destination.selectOption("72");
  await expect(page.getByText("Regression detected")).toBeVisible();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("queuelab:flow:"))!;
    const draft = JSON.parse(localStorage.getItem(key)!);
    delete draft.expected[0].finalFields;
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.getByRole("button", { name: "Restore draft" }).click();
  await expect(page.getByText(/Saved without recovery fields/)).toBeVisible();
});

test("lets Jira receive the iframe load event before the workbench starts", async ({ page }) => {
  await page.route("**/src/main.tsx*", route => route.fulfill({
    contentType: "application/javascript",
    body: 'export function mount() { document.getElementById("root").textContent = window.frameElement.dataset.loaded || "too early"; }',
  }));
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.onload = () => { frame.dataset.loaded = "ready"; };
    frame.src = "/";
    document.body.append(frame);
  });
  await expect(page.frameLocator("iframe").locator("#root")).toHaveText("ready");
});

test("gives a refreshed Jira page its own connection retries", async ({ page }) => {
  await page.route("**/host", route => route.fulfill({
    contentType: "text/html",
    body: '<body><script>const frame = document.createElement("iframe"); frame.src = "/"; document.body.append(frame);</script>',
  }));
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export { check } from "./preview.ts";
      export function load() {
        const n = Number(sessionStorage.getItem("attempts")) + 1;
        sessionStorage.setItem("attempts", String(n));
        if (n < 4) throw new Error("Failed to establish ready state with product");
        return preview.load();
      }
    `,
  }));
  await page.goto("/host");
  await page.waitForFunction(() => sessionStorage.getItem("attempts") === "2");
  await page.reload();
  await expect(page.frameLocator("iframe").getByText("Synthetic preview")).toBeVisible({ timeout: 10000 });
});

test("handles a failed Jira handshake and continues past a missing receipt in a simulated batch", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      const fixtures = [1, 2].map(i => ({ runId: "mock", index: i, issueId: String(i), issueTypeId: "101",
        key: "TEST-" + i, status: "CREATED" }));
      export function load() {
        const attempts = Number(sessionStorage.getItem("handshake"));
        if (attempts < 3) {
          sessionStorage.setItem("handshake", String(attempts + 1));
          throw new Error("Failed to establish ready state with product");
        }
        return { ...preview.load(), mode: "jira", fixtures: structuredClone(fixtures) };
      }
      export function cleanupFixture(runId, index, key) {
        const item = fixtures[index - 1];
        if (index === 1 && key !== item.key) {
          item.status = "DELETING";
          throw new Error("Receipt interrupted");
        }
        item.status = "DELETED";
        item.deletionConfirmedByAdmin = !!key;
        return { ...item };
      }
    `,
  }));
  await page.reload();
  await page.waitForFunction(() => sessionStorage.getItem("handshake") === "3");
  await expect(page.getByText(/refresh the entire Jira tab/)).toBeVisible();
  await page.getByRole("button", { name: "Reload QueueLab" }).click();
  await page.getByRole("button", { name: "Jira checks" }).click();
  await page.getByRole("button", { name: "Review cleanup" }).click();
  await page.getByRole("button", { name: "Delete 2 test issues" }).click();
  await expect(page.getByText(/Deleted 1 of 2. TEST-1: Receipt interrupted/)).toBeVisible();
  await expect(page.getByText("Deleted · TEST-2")).toBeVisible();
  await page.getByRole("button", { name: "Reconcile deletion" }).click();
  const confirm = page.getByRole("button", { name: "Record admin confirmation" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type TEST-1 to confirm deletion").fill("TEST-1");
  await confirm.click();
  await expect(page.getByText("No active test issues registered.")).toBeVisible();
  await expect(page.getByText(/TEST-1 \(admin confirmation\)/)).toBeVisible();
});

test("checks edited queues, isolates OTHER and refuses unsupported filters", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for Priority support").fill("labels IN (backup, customer)");
  await page.getByLabel("JQL for General support").fill("labels IS EMPTY");
  const remove = page.getByRole("button", { name: "Remove expectation" });
  while (await remove.count()) await remove.first().click();
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByRole("button", { name: "High priority, OTHER labels, Gap" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Normal priority, Empty labels, Pass" })).toBeVisible();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for General support").fill("assignee = currentUser()");
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByRole("heading", { name: "Model check incomplete" })).toBeVisible();
  await expect(page.getByRole("button", { name: /priority, OTHER labels, Pass/ })).toHaveCount(0);
});

test("reports lost target membership despite coverage by a new queue", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for Priority support").fill('priority = "High" AND labels = "partner"');
  await page.getByRole("button", { name: "Add draft" }).click();
  await page.getByLabel("Queue 4 name").fill("Escalations");
  await page.getByLabel("JQL for Escalations").fill('priority = "High"');
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByRole("button", { name: /High priority, vip labels, Wrong queue/i })).toBeVisible();
  await expect(page.getByText(/Priority support must match/)).toBeVisible();
  await expect(page.getByText("Failed", { exact: true })).toBeVisible();
});

test("keeps failed sample expectations visible when every model case passes", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for Priority support").fill('priority = "High" OR labels IS EMPTY');
  await page.getByLabel("JQL for General support").fill('priority != "High" AND labels IS NOT EMPTY');
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByText("8 of 8 in-scope cases passed the model check.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Regression expectations failed" })).toBeVisible();
});

test("an OTHER expectation excludes labels referenced only outside the scope", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  const scope = page.getByLabel("In-scope requests (JQL)");
  await scope.fill((await scope.inputValue()) + ' AND (labels != "outside" OR labels IS EMPTY)');
  await page.getByRole("button", { name: "Check without saving" }).click();
  await page.getByRole("button", { name: "High priority, OTHER labels, Gap" }).click();
  await page.getByRole("button", { name: "Add expectation" }).click();
  const when = page.getByLabel("When JQL").last();
  await expect(when).toHaveValue(/labels NOT IN \("outside", "vip"\)/i);
  await when.locator("..").getByLabel("Target queue").selectOption({ label: "General support" });
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByRole("button", { name: /High priority, vip labels, Pass/i })).toBeVisible();
});

test("shows inline JQL hints, token diffs, copyable evidence, and supports NOT / IS NULL", async ({ page }) => {
  await page.getByText("Check evidence & scope").click();
  await expect(page.getByRole("button", { name: "Copy policy ID" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy policy fingerprint" })).toBeVisible();

  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for General support").fill("assignee = currentUser()");
  await expect(page.getByText("assignee is outside the model.")).toBeVisible();

  await page.getByLabel("JQL for General support").fill('project = 100 AND issuetype = 101 AND (priority != 1 OR NOT (labels = "VIP") OR labels IS NULL)');
  await expect(page.getByText("assignee is outside the model.")).toHaveCount(0);
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByText("8 of 8 in-scope cases passed the model check.")).toBeVisible();

  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByLabel("Queue to change").selectOption({ label: "General support · business" });
  const textarea = page.getByLabel("Candidate JQL");
  await textarea.fill((await textarea.inputValue()) + " ORDER BY created DESC");
  await expect(page.getByLabel("JQL token differences")).toBeVisible();
});
