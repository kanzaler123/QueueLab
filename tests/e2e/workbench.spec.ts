import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Synthetic preview")).toBeVisible();
});

test("checks a gap, compares a generated candidate and saves only the draft", async ({ page }) => {
  await expect(page.getByText("6 of 8 in-scope cases passed the model check.")).toBeVisible();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Failed 2" }).click();
  await page.getByRole("button", { name: "Next failure" }).click();
  await expect(page.getByRole("button", { name: "High priority, Unlisted labels, Gap" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Backup only", { exact: true })).toBeVisible();
  await expect(page.locator(".overview .badge.neutral")).toHaveText("Not run");
  await expect(page.locator(".case-detail .badge.neutral").first()).toHaveText("Model only");
  await page.getByRole("button", { name: "Compare change" }).click();
  await page.getByRole("button", { name: "Suggest a fix for General support" }).click();
  await expect(page.getByLabel("Queue to change")).toHaveValue("draft-general");
  await expect(page.getByRole("button", { name: "Compare candidate" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Suggest JQL" })).toBeEnabled();
  await expect(page.getByText("Resolved cases (2)")).toBeVisible();
  await expect(page.getByText("Changed outside scope (0)")).toBeVisible();
  await page.getByRole("button", { name: "Workbench" }).click();
  await expect(page.getByRole("button", { name: "Failed 2" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Failure 2 of 2" })).toBeVisible();
  await page.getByRole("button", { name: "Resume comparison" }).click();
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

test("keeps the acknowledged revision if the project read after a save fails", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export const check = preview.check;
      export const save = preview.save;
      let loads = 0;
      export async function load() {
        if (++loads === 2) throw new Error("Disconnected");
        return preview.load();
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("Policy name").fill("Saved once");
  const save = page.getByRole("button", { name: "Save & check" });
  await save.click();
  await expect(page.getByRole("alert")).toContainText(/Policy saved.*Disconnected/);
  await expect(page.getByText("v1", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard edits" })).toHaveCount(0);
  await page.getByLabel("Policy name").fill("Next revision");
  await save.click();
  await expect(page.getByText("v2", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Next revision" })).toBeVisible();
});

test("checks team coverage from first use and accepts a visible Jira key in a policy", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export const check = preview.check;
      export function load() {
        const data = preview.load();
        const queues = data.policy.queues.map(q => ({ ...q, kind: "native", role: "observer" }));
        queues.push({ id: "4", name: "Assigned to me", kind: "native", role: "observer", jql: "assignee = currentUser()" });
        queues.push({ id: "5", name: "Open requests", kind: "native", role: "observer", jql: "resolution IS EMPTY" });
        return { ...data, mode: "jira", nativeQueues: queues, policy: { ...data.policy, queues,
          requireFallback: false, targets: [], exclusive: [], regressions: [] } };
      }
      export function resolveIssueKeys(keys, type) {
        if (keys.join() !== "DEMO-7" || type !== "101") throw new Error("Wrong issue");
        return ["9001"];
      }
    `,
  }));
  await page.setViewportSize({ width: 390, height: 820 });
  await page.reload();
  const run = page.getByRole("button", { name: "Run check" });
  await expect(run).toBeDisabled();
  await expect(page.getByText(/1 included filter needs review/)).toBeVisible();
  await page.getByRole("button", { name: "Show flagged queues" }).click();
  await expect(page.getByLabel("Use of Open requests")).toHaveCount(0);
  await page.getByLabel("Use of Assigned to me").selectOption("");
  await expect(page.getByText(/1 included filter needs review/)).toHaveCount(0);
  await page.getByLabel("Use of Open requests").selectOption("business");
  await page.getByLabel("Use of Assigned to me").selectOption("observer");
  await run.click();
  await page.getByRole("button", { name: "Check unresolved only" }).click();
  await expect(page.getByText(/in-scope cases are still unknown/)).toBeVisible();
  await page.getByRole("button", { name: "Exclude Assigned to me & recheck" }).click();
  await expect(page.getByText("Model checks passed")).toBeVisible();
  await page.getByRole("button", { name: "Adjust queues & scope" }).click();
  await expect(page.getByLabel("Use of Assigned to me")).toHaveValue("");
  await expect(page.getByLabel("Requests to check")).toHaveValue(/resolution IS EMPTY$/);
  await page.getByLabel("Requests to check").selectOption({ label: "All, including resolved" });
  await page.getByLabel("Use of Open requests").selectOption("");
  await page.setViewportSize({ width: 1280, height: 750 });
  await page.getByRole("group", { name: "Role for General support" }).getByRole("button", { name: "Team queue" }).click();
  await run.click();
  await expect(page.getByText("4 of 8 in-scope cases passed the model check.")).toBeVisible();
  await expect(page.getByText("Unsaved edits")).toBeVisible();
  const policy = page.getByRole("button", { name: "Policy", exact: true });
  await policy.click();
  await page.getByRole("button", { name: "Add issue" }).click();
  await expect(page.getByLabel("Issue ID or key")).toBeFocused();
  await page.getByLabel("Issue ID or key").fill("DEMO-7");
  await page.getByLabel("Target queue").selectOption("draft-priority");
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByText("4 of 8 in-scope cases passed the model check.")).toBeVisible();
  await policy.click();
  await expect(page.getByLabel("Issue ID or key")).toHaveValue("9001");
});

test("guides an empty service desk through the missed request and fixes without Jira writes", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export async function load() {
        const data = preview.load();
        return { ...data, mode: "jira", policy: { ...data.policy, queues: [], targets: [], exclusive: [], regressions: [],
          domain: { ...data.policy.domain, priorities: [] } }, notices: ["Project metadata unavailable"] };
      }
    `,
  }));
  await page.setViewportSize({ width: 390, height: 820 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Which requests could your team miss?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run check" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Use guided drafts" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Run billing example" })).toBeInViewport();
  await page.getByRole("button", { name: "Run billing example" }).click();
  const previous = page.getByRole("button", { name: "Previous", exact: true });
  const next = page.getByRole("button", { name: "Try next fix" });
  await expect(previous).toBeDisabled();
  await expect(next).toBeInViewport();
  const request = page.getByRole("row", { name: /Charged twice/ });
  await expect(request.locator("td")).toHaveText(["Billing", "All requests only", "New gap"]);
  await next.click();
  await expect(request.locator("td")).toHaveText(["Billing", "Billing", "Covered"]);
  await next.click();
  await expect(page.getByRole("status")).toContainText(/refund.*5 of 5 priorities/);
  await next.click();
  await expect(page.getByRole("status")).toContainText("8 other cases change.");
  await next.click();
  await expect(page.getByRole("status")).toContainText("40 of 40 generated cases pass. No other cases change.");
  await expect(next).toHaveCount(0);
  await previous.click();
  await expect(page.getByRole("status")).toContainText("8 other cases change.");
  await next.click();
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(previous).toBeDisabled();
  await expect(request).toContainText("New gap");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Back to workbench" }).click();
  await expect(page.getByText("Project metadata unavailable")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run check" })).toHaveCount(0);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Queue to change")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit Billing example" }).click();
  await page.getByLabel("Starting rule").selectOption({ label: "Include empty labels" });
  const compare = page.getByRole("button", { name: "Compare candidate" });
  const result = page.getByRole("status");
  await compare.click();
  await expect(result).toContainText("5/5 samples passed · 75/80 generated cases passed");
  await expect(result).toContainText("an unlisted label");
  const filter = page.getByLabel("Candidate JQL");
  const edited = "project = 100 AND issuetype = 101 AND resolution IS EMPTY AND labels = payments";
  await filter.fill(edited);
  await expect(result).toHaveCount(0);
  await compare.click();
  await expect(result).toContainText("Neither team sees Charged twice");
  await expect(result).toContainText("New gap · Charged twice (billing) · No match · labels = payments");
  await expect(result).toContainText("Both teams see Checkout down");
  await expect(request).toContainText("New gap");
  await page.getByRole("button", { name: "Try suggested fix" }).click();
  await expect(result).toContainText("40/40 generated cases passed · 0 other cases changed");
  await expect(request).toContainText("Covered");
  await page.getByRole("button", { name: "Restore my filter" }).click();
  await expect(filter).toHaveValue(edited);
  await expect(request).toContainText("New gap");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await filter.fill("assignee = currentUser()");
  await compare.click();
  await expect(result).toContainText("Could not check this filter");
  await expect(request).toHaveCount(0);
  await page.getByRole("button", { name: "Compare my queues" }).click();
  await page.getByRole("button", { name: "Set up my queues" }).click();
  await expect(page.getByRole("button", { name: "Add draft" })).toBeInViewport();
});

test("walks through all billing rules without replacing a working policy or candidate", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("Policy name").fill("My unsaved policy");
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  await page.getByLabel("Candidate JQL").fill("labels = keep");
  await page.getByRole("button", { name: "Workbench" }).click();
  await page.getByRole("button", { name: "Run billing example" }).click();
  await expect(page.getByText("Simulated · No live Jira checks")).toBeVisible();
  await expect(page.getByText("2 left · 2 entered")).toBeVisible();
  await expect(page.getByText("New gap", { exact: true })).toBeVisible();
  await page.getByText("Inspect Billing JQL").click();
  for (const [rule, count, samples, model, outside] of [
    ["Switch to payments", "2", "2/5", "40/80", "16"],
    ["Accept both labels", "4", "2/5", "40/80", "8"],
    ["Include empty labels", "3", "5/5", "75/80", "14"],
    ["All non-urgent", "3", "5/5", "40/40", "8"],
    ["Limit to five priorities", "3", "5/5", "40/40", "0"],
  ]) {
    const button = page.getByRole("button", { name: rule, exact: true });
    await button.click();
    await expect(page.getByRole("row").filter({ has: button }).locator("td")).toHaveText([samples, model, outside]);
    await expect(page.getByRole("heading", { name: "Billing · 2 → " + count + " requests" })).toBeVisible();
    await expect(page.getByText(/tagged only .*refund/)).toHaveCount(rule === "Include empty labels" ? 1 : 0);
  }
  await expect(page.locator("details code").last()).toContainText("priority IN (1, 2, 3, 4, 5)");
  await page.getByRole("button", { name: "Edit & compare" }).click();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue(/priority IN \(1, 2, 3, 4, 5\)/);
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await expect(page.getByRole("status")).toContainText("40/40 generated cases passed · 0 other cases changed");
  await page.getByLabel("Candidate JQL").fill("labels = billing");
  await page.getByRole("button", { name: "Back to example" }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue("labels = billing");
  await page.getByRole("button", { name: "Back to example" }).click();
  await page.getByRole("button", { name: "Back to workbench" }).click();
  await expect(page.getByRole("heading", { name: "My unsaved policy" })).toBeVisible();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue("labels = keep");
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
  await compare.click();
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
  await expect(page.getByText(/Only the combined change/)).toBeVisible();
  await expect(page.getByText(/First difference · Wait for start/)).toBeVisible();
  await page.getByRole("button", { name: "Narrow exception" }).click();
  await expect(page.getByText(/Only the combined change/)).toHaveCount(0);
  await expect(both).toContainText("Covered");
  await expect(both).toContainText("Paused");
  await expect(page.getByText(/105 min left · Due 2026-12-14 11:15/).last()).toBeVisible();
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("queuelab:flow:"))!;
    const data = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...data, version: "0.7.0" }));
  });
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

test("rejects invalid saved simulation selections without losing the current scenario", async ({ page }) => {
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await page.getByRole("button", { name: "Narrow exception" }).click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("queuelab:flow:"))!;
    const data = JSON.parse(localStorage.getItem(key)!);
    data.selection.branch = 99;
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.getByRole("button", { name: "Restore draft" }).click();
  await expect(page.getByText("Could not read the saved draft.")).toBeVisible();
  await expect(page.getByText(/105 min left · Due 2026-12-14 11:15/).last()).toBeVisible();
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
  await page.getByLabel("External action").selectOption("Labels");
  await page.getByLabel("External labels").fill("second,first");
  await page.getByRole("button", { name: "Remember outcome" }).click();
  await page.getByLabel("External labels").fill("FIRST,second,first");
  await expect(page.getByText("Matches saved expectation")).toHaveCount(1);
  await page.getByLabel("External labels").fill("first");
  await expect(page.getByText("Regression detected")).toHaveCount(1);
});

test("previews type and field migrations while keeping stored and future cases separate", async ({ page }) => {
  await page.getByRole("button", { name: "Migrations" }).click();
  const future = page.getByRole("table", { name: /Future copy/ });
  await expect(future.getByText("Review the explicit list for the copy.")).toBeVisible();
  await expect(future.getByText("Affected")).toHaveCount(1);
  await page.getByLabel("Changes & warnings only").check();
  await expect(future.getByText("Affected")).toBeVisible();
  await expect(future.getByText("Review the explicit list for the copy.")).toBeVisible();
  await expect(page.getByRole("table", { name: "Source example" })).toContainText("No changes or warnings.");
  await page.getByLabel("Changes & warnings only").uncheck();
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
  await page.getByRole("button", { name: "Workbench" }).click();
  await page.getByRole("button", { name: "Migrations" }).click();
  await expect(page.getByLabel("Draft option name")).toHaveValue("Express");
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
          ...(days === 7 ? { samples: [sample], total: 2, diagnostics: ["DEMO-24 · Request type unavailable"] } : { sample }) };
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
  const row = page.getByRole("row").filter({ hasText: "Staff · Your queue" });
  await expect(row.getByText("Jira · Match")).toBeVisible();
  await expect(row.getByText("Affected")).toBeVisible();
  await input.fill("DEMO-24");
  await expect(row).toHaveCount(0);
  await page.getByRole("combobox", { name: "Requests to analyze" }).selectOption("7");
  await page.getByRole("button", { name: "Load Jira inputs" }).click();
  await expect(page.getByText("Request type available for 1 of 2 issues.")).toBeVisible();
  await page.getByText("Show 1 skipped issue").click();
  await expect(page.getByText("DEMO-24", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Operation" }).selectOption("edit");
  await page.getByRole("textbox", { name: "Request type group" }).fill("Staff");
  await page.getByRole("combobox", { name: "Source in group now" }).selectOption("true");
  await page.getByRole("combobox", { name: "In group after change" }).selectOption("false");
  await page.getByRole("button", { name: "Affected 1" }).click();
  await expect(page.getByRole("combobox", { name: "Inspect request" })).toHaveValue("DEMO-23");
});

test("keeps primary comparison through scans, failures and cancellation but clears it for combined changes", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export const compare = preview.compare;
      export function load() {
        const workspace = preview.load();
        workspace.policy.domain.issueTypes = [workspace.policy.domain.issueType, { id: "102", name: "Other work" }];
        return { ...workspace, mode: "jira" };
      }
      let runs = 0;
      export async function scan(policy, queueId, jql, days, extra) {
        if (++runs === 2) throw new Error("Search interrupted");
        if (runs === 3) await new Promise(r => window.addEventListener("finishScan", r, { once: true }));
        return { runId: String(runs), change: { queueId }, rows: [], diagnostics: [],
          changes: [queueId, ...Object.keys(extra)].map(queueId => ({ queueId })) };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  const jql = "project = 100 AND issuetype = 101 AND (priority != 1 OR (priority = 1 AND (labels IS EMPTY OR labels NOT IN (VIP))))";
  await page.getByLabel("Candidate JQL").fill(jql);
  const compare = page.getByRole("button", { name: "Compare candidate" });
  const scan = page.getByRole("button", { name: "Scan issues" });
  const review = page.getByRole("heading", { name: /Review & recheck/ });
  const apply = page.getByRole("button", { name: "Use in draft & check" });
  const impact = page.getByRole("heading", { name: "Impact on visible issues" });
  await compare.click();
  await expect(apply).toBeEnabled();
  await scan.click();
  await expect(impact).toBeVisible();
  await expect(apply).toBeEnabled();
  await page.getByRole("button", { name: "Adjust scan" }).click();
  const scope = page.getByText("Work types, scope and proposed team queues");
  await expect(page.getByLabel("Proposed scope JQL")).toBeVisible();
  await scope.click();
  await compare.click();
  await expect(impact).toBeVisible();
  await scan.click();
  await expect(page.getByText("Search interrupted")).toBeVisible();
  await expect(impact).toHaveCount(0);
  await expect(review).toBeVisible();
  await scan.click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("finishScan")));
  await expect(page.getByText("Scanning visible Jira issues")).toHaveCount(0);
  await expect(impact).toHaveCount(0);
  await expect(review).toBeVisible();
  await scope.click();
  for (const option of ["Other work", "All requests · Backup"]) {
    const checkbox = page.getByRole("checkbox", { name: option });
    await checkbox.check();
    await expect(review).toHaveCount(0);
    await compare.click();
    await scan.click();
    await expect(review).toHaveCount(0);
    await checkbox.uncheck();
    await compare.click();
  }
  for (const label of ["Proposed scope JQL", "Allowed temporary absence"]) {
    const input = page.getByLabel(label);
    const original = await input.inputValue();
    await input.fill("labels = waiting");
    await expect(review).toHaveCount(0);
    await compare.click();
    await scan.click();
    await expect(review).toHaveCount(0);
    await input.fill(original);
    await compare.click();
  }
  await page.getByText("Additional changes for this scan").click();
  await page.getByRole("checkbox", { name: "Priority support", exact: true }).check();
  await expect(review).toHaveCount(0);
  await compare.click();
  await expect(review).toContainText("General support change only");
  await page.getByLabel("Draft for Priority support").fill("labels = vip");
  await expect(apply).toHaveCount(0);
  await compare.click();
  await scan.click();
  await expect(page.getByText(/Combined scan of 2 filters/)).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(page.getByLabel("Candidate JQL")).toHaveValue(jql);
  await page.getByLabel("Include primary filter change").uncheck();
  await page.getByLabel("Candidate JQL").clear();
  await expect(scan).toBeEnabled();
  await scan.click();
  await expect(impact).toBeVisible();
});

test("keeps a failed draft change separate from the working policy and permits a fresh retry", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export const compare = preview.compare;
      export function load() { return { ...preview.load(), mode: "jira" }; }
      let failed = false;
      export function check(policy, options) {
        if (!failed) { failed = true; throw new Error("Check interrupted"); }
        return preview.check(policy, options);
      }
    `,
  }));
  await page.reload();
  const compare = page.getByRole("button", { name: "Compare", exact: true });
  await compare.click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  const jql = "project = 100 AND issuetype = 101 AND (priority != 1 OR (priority = 1 AND (labels IS EMPTY OR labels != VIP)))";
  await page.getByLabel("Candidate JQL").fill(jql);
  const apply = page.getByRole("button", { name: "Use in draft & check" });
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await apply.click();
  await expect(page.getByText("Check interrupted")).toBeVisible();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue(jql);
  await expect(apply).toHaveCount(0);
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await expect(page.getByLabel("JQL for General support")).toHaveValue("project = 100 AND issuetype = 101 AND priority != 1");
  await compare.click();
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await apply.click();
  await expect(page.getByText("8 of 8 in-scope cases passed the model check.")).toBeVisible();
});

test("withdraws an outdated workbench result when the saved native filter differs, then retries", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      import { fingerprint } from "../contracts/index.ts";
      export const check = preview.check;
      export const compare = preview.compare;
      let reads = 0;
      export function load() {
        const workspace = preview.load();
        const queue = workspace.policy.queues.find(q => q.id === "draft-general");
        queue.kind = "native";
        if (++reads === 2) queue.jql = "priority = 2";
        if (reads === 3) queue.jql = "priority = 1";
        workspace.policy.sourceFingerprint = fingerprint([queue]);
        return { ...workspace, nativeQueues: [queue], mode: "jira" };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Run check" }).click();
  const compare = page.getByRole("button", { name: "Compare", exact: true });
  await compare.click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  await page.getByLabel("Candidate JQL").fill("priority = 1");
  const check = page.getByRole("button", { name: "Compare candidate" });
  const reload = page.getByRole("button", { name: "Reload & recheck" });
  await check.click();
  await reload.click();
  await expect(page.getByText(/does not exactly match the candidate/)).toBeVisible();
  await expect(reload).toHaveCount(0);
  await page.getByRole("button", { name: "Workbench" }).click();
  await expect(page.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
  await compare.click();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue("priority = 1");
  await check.click();
  await reload.click();
  await expect(page.getByText(/The saved Jira JQL matches your candidate/)).toBeVisible();
});

test("previews Billing with project priorities and adds only reviewed, unambiguous assignments", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export function load() { return { ...preview.load(), mode: "jira" }; }
      export function scan(policy, queueId, jql) {
        const overlap = jql.endsWith("labels = payments");
        const base = { issueTypeId: "101", unknownBefore: [], unknownAfter: [], unknownTargets: [], violations: [] };
        return { change: { queueId }, changes: [{ queueId }], diagnostics: [], rows: [
          { ...base, key: "DEMO-1", id: "1", before: [queueId], after: overlap ? [queueId, "draft-urgent"] : ["draft-urgent"], outcome: "Still covered" },
          { ...base, key: "DEMO-2", id: "2", before: [], after: [queueId], outcome: "Restored" },
        ] };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Run billing example" }).click();
  const preview = page.getByRole("button", { name: "Try in DEMO" });
  await preview.click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await preview.click();
  await page.getByRole("button", { name: "Continue" }).click();
  const scan = page.getByRole("button", { name: "Scan issues" });
  await scan.click();
  await page.getByRole("button", { name: "Team overlaps 1" }).click();
  await expect(page.getByRole("button", { name: "DEMO-2" })).toHaveCount(0);
  const review = page.getByText("Review 2 proposed team assignments");
  await expect(review).toHaveCount(0);
  await page.getByRole("button", { name: "Workbench" }).click();
  await page.getByRole("button", { name: "Run billing example" }).click();
  await page.getByRole("button", { name: "Limit to five priorities" }).click();
  await preview.click();
  await page.getByRole("button", { name: "Continue" }).click();
  const jql = page.getByLabel("Candidate JQL");
  await expect(jql).toHaveValue(/priority IN \(1, 2\)/);
  await scan.click();
  await review.click();
  await expect(page.getByText("Urgent · DEMO-1")).toBeVisible();
  await page.getByRole("button", { name: "Add 2 expectations to draft" }).click();
  await expect(review).toHaveCount(0);
  await expect(jql).toHaveValue(/priority IN \(1, 2\)/);
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await expect(page.getByLabel("Target queue").first()).toHaveValue("draft-urgent");
  await expect(page.getByLabel("Target queue").last()).toHaveValue("draft-billing");
});

test("scans without IDs, filters gaps, opens native evidence and clears stale results", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      import { fingerprint } from "../contracts/index.ts";
      export function load() {
        const workspace = preview.load();
        workspace.policy.queues.find(q => q.id === "draft-general").kind = "native";
        window.legacySource = fingerprint(["0.7.0", workspace.policy]);
        return { ...workspace, mode: "jira" };
      }
      export function scan(policy, queueId, jql, createdWithinDays, extra, options) {
        if ([...Object.keys(extra), ...(options.business ?? [])].some(id => !policy.queues.some(q => q.id === id))) {
          throw new Error("Scan references a removed queue");
        }
        const base = { issueTypeId: "101", unknownBefore: [], unknownAfter: [], unknownTargets: [], violations: [] };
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
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByText(/No confirmed matches.*Queue limit reached/)).toBeVisible();
  await page.getByRole("button", { name: "New gaps 1" }).click();
  await expect(page.getByRole("button", { name: "DEMO-2" })).toHaveCount(0);
  await page.getByRole("button", { name: "DEMO-1" }).click();
  await page.getByText(/Billing · Listed Yes/).click();
  await expect(page.getByText("Match · labels = billing")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Candidate JQL").fill("labels IN (billing, payments)");
  await expect(page.getByText("Impact on visible issues")).toHaveCount(0);
  await page.getByText("Work types, scope and proposed team queues").click();
  await page.getByLabel("Allowed temporary absence").fill("labels = waiting");
  await page.getByText("Additional changes for this scan").click();
  await page.getByLabel("Include primary filter change").uncheck();
  await page.getByRole("button", { name: "Save local draft" }).click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("queuelab:draft:"))!;
    const data = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify({ ...data, source: Reflect.get(window, "legacySource") }));
  });
  await page.getByRole("button", { name: "Jira checks" }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByLabel("Allowed temporary absence")).toHaveValue("labels = waiting");
  await expect(page.getByLabel("Include primary filter change")).not.toBeChecked();
  await expect(page.getByRole("combobox", { name: "Created" })).toHaveValue("30");
  await page.getByLabel("Candidate JQL").fill("labels = other");
  await page.getByRole("button", { name: "Restore local draft" }).click();
  await expect(page.getByLabel("Candidate JQL")).toHaveValue("labels IN (billing, payments)");
  await page.getByText("Work types, scope and proposed team queues").click();
  await page.getByText("Additional changes for this scan").click();
  await page.getByRole("checkbox", { name: "All requests", exact: true }).check();
  await page.getByRole("checkbox", { name: "All requests · Backup" }).check();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("Each request must also reach a backup queue").uncheck();
  await page.getByRole("button", { name: "Remove All requests from policy" }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByRole("button", { name: "Scan issues" }).click();
  await expect(page.getByText(/Created in the last 30 days/)).toBeVisible();
  await page.getByRole("button", { name: "Keep current membership" }).first().click();
  await expect(page.getByText(/DEMO-1 .*must enter General support/)).toBeVisible();
  await expect(page.getByLabel("Expected membership").last()).toHaveValue("true");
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
        const completed = [{ start: 100, stop: 200, goalMs: 60000, elapsedMs: 100, remainingMs: 59900 }];
        const metrics = [{ id: "5", name: "Time to resolution", cycle: "Running", active: { start: 300, goalMs: 60000 * ++reads }, completed }];
        if (reads >= 3) {
          completed.push({ start: 300, stop: 550, goalMs: 120000, elapsedMs: 250, remainingMs: 119750 });
          metrics[0].active = { start: 690, goalMs: 120000 };
          metrics[0].cycle = reads === 3 ? "Paused" : "Running";
          metrics.push({ id: "6", name: "Time to close", cycle: "Running", active: { start: 690, goalMs: 60000 },
            completed: [{ start: 550, stop: 650, goalMs: 60000, elapsedMs: 100, remainingMs: 59900 }] });
        }
        return { issue: { key, id: key.split("-").pop(), fields: { issueTypeId: "101", statusId: "3", resolutionId: null,
            priorityId: key === "DEMO-4" ? "1" : "2", labels: key === "DEMO-3" ? ["advance"] : ["Ship-Early", "advance"],
            selectIds: key === "DEMO-6" ? {} : { 70: key === "DEMO-5" ? "72" : "71" } } },
          requestTypeId: "9", history: key === "DEMO-7" ? [{ fieldIds: ["labels"], before: { labels: ["advance"] } }]
            : key === "DEMO-8" ? [{ fieldIds: ["labels"], before: {} }] : [],
          queues: [{ id: "1", name: "Staff" }, { id: "2", name: "Urgent" }], diagnostics: [],
          metrics, observedAt: new Date(200 * reads + 100).toISOString() };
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
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Recheck and export cycles" }).click();
  const { readFile } = await import("node:fs/promises");
  const file = await download;
  const checks: { name: string; after: { start: number } }[] = JSON.parse(await readFile(await file.path(), "utf8")).checks;
  expect(checks.map(c => [c.name.split(" · ")[0], c.after.start]).sort()).toEqual([
    ["Time to close", 550], ["Time to close", 690], ["Time to resolution", 100], ["Time to resolution", 300], ["Time to resolution", 690],
  ]);
  await expect(page.getByText("Cycle completed", { exact: true })).toBeVisible();
  await expect(page.getByText("First seen on recheck")).toHaveCount(3);
  const reopened = page.getByRole("row").filter({ hasText: /Time to resolution.*1970-01-01T00:00:00\.690Z/ });
  await expect(reopened.locator("td")).toHaveText(["No baseline", /Paused/, "First seen on recheck"]);
  await page.getByRole("button", { name: "Use latest as baseline" }).click();
  await page.getByRole("button", { name: "Workbench" }).click();
  await page.getByRole("button", { name: "Jira checks" }).click();
  await expect(page.getByLabel("SLA request key")).toHaveValue("DEMO-1");
  await page.getByRole("button", { name: "Read cycles again" }).click();
  await expect(reopened.locator("td")).toHaveText([/Paused/, /Running/, "Same goal on active cycle"]);
  await expect(page.getByText("First seen on recheck")).toHaveCount(0);
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "Read project types" }).click();
  await page.getByRole("combobox", { name: "Request type", exact: true }).selectOption("9");
  await page.getByRole("button", { name: "Review transitions" }).click();
  await expect(page.getByLabel("Permission and validators").first()).toHaveValue("unknown");
  await expect(page.locator(".flow-strip")).toContainText("Unverified");
  await page.getByRole("button", { name: "Baseline", exact: true }).click();
  await page.getByText("Request and business requirements").click();
  await page.getByLabel("New request default · Delivery").selectOption("71");
  const read = page.getByRole("button", { name: "Read Jira evidence" });
  for (const [key, field] of [["3", "Labels"], ["4", "Priority"], ["5", "cf[70]"], ["6", "Unverified"],
    ["7", "Labels"], ["8", "Labels · Unverified"]]) {
    await page.getByLabel("Test issue key").fill("DEMO-" + key);
    await read.click();
    await expect(page.getByText(/Check the test input/)).toContainText(field);
    if (key === "4") await expect(page.getByText(/Check the test input/)).toContainText("Model Normal / Jira High");
    await expect(page.getByText(/Bound request/)).toHaveCount(0);
  }
  await page.getByLabel("Test issue key").fill("DEMO-1");
  await expect(page.getByText(/Check the test input/)).toHaveCount(0);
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

test("respects cancellation before a delayed comparison and a project reload", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export const load = preview.load;
      let checks = 0;
      export async function check(policy) {
        if (++checks > 1) await new Promise(resolve => window.addEventListener("finishLoad", resolve, { once: true }));
        return preview.check(policy);
      }
      let comparisons = 0;
      export async function compare(...args) {
        await new Promise(resolve => window.addEventListener("finishCompare", resolve, { once: true }));
        if (++comparisons > 1) throw new Error("Late failure");
        return preview.compare(...args);
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("Policy name").fill("Keep my edits");
  await page.getByRole("button", { name: "Reload project" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Policy name")).toHaveValue("Keep my edits");
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByLabel("Queue to change").selectOption("draft-general");
  await page.getByLabel("Candidate JQL").fill("priority = 1");
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("finishCompare")));
  await expect(page.getByText("Comparing queue membership")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Impact on the model/ })).toHaveCount(0);
  await expect(page.getByLabel("Candidate JQL")).toHaveValue("priority = 1");
  await page.getByRole("button", { name: "Compare candidate" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("finishCompare")));
  await expect(page.getByText("Comparing queue membership")).toHaveCount(0);
  await expect(page.getByText("Late failure")).toHaveCount(0);
  await page.getByRole("button", { name: "Reload project" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("finishLoad")));
  await expect(page.getByText("Loading the project")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export", exact: true })).toHaveCount(0);
});

test("retires a previous fixture preview when a different preview fails", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export function load() { return { ...preview.load(), mode: "jira", canCreate: true }; }
      export function previewFixtures(policy, fields, swap) {
        if (!swap) throw new Error("Matrix unavailable");
        return { projectKey: "DEMO", cases: Array(5).fill({ priorityId: "1", labels: [] }) };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Jira checks" }).click();
  await expect(page.getByRole("button", { name: "Preview five billing cases" })).toHaveCount(0);
  await page.getByText("Test issue setup").click();
  await page.getByRole("button", { name: "Preview five billing cases" }).click();
  await page.getByLabel("Type DEMO to confirm").fill("DEMO");
  await expect(page.getByRole("button", { name: "Create 5 test issues" })).toBeEnabled();
  await page.getByRole("button", { name: "Preview test matrix" }).click();
  await expect(page.getByText("Matrix unavailable")).toBeVisible();
  await expect(page.getByRole("table", { name: "Planned test issues" })).toHaveCount(0);
  await page.getByRole("button", { name: "Preview five billing cases" }).click();
  await expect(page.getByRole("button", { name: "Create 5 test issues" })).toBeDisabled();
});

test("retires unverified evidence when export fails and permits a fresh check and export", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export const load = preview.load;
      let checks = 0;
      export async function check(policy) {
        if (++checks === 2) await new Promise(resolve => window.addEventListener("finishExport", resolve, { once: true }));
        if (checks === 3) throw new Error("Access changed");
        return preview.check(policy);
      }
    `,
  }));
  const downloads: string[] = [];
  page.on("download", file => downloads.push(file.suggestedFilename()));
  await page.reload();
  const button = page.getByRole("button", { name: "Export", exact: true });
  await button.click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("finishExport")));
  await expect(page.getByText("Rechecking and preparing export")).toHaveCount(0);
  await expect(page.getByText("6 of 8 in-scope cases passed the model check.")).toBeVisible();
  expect(downloads).toEqual([]);
  await button.click();
  await expect(page.getByText("Access changed")).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(page.getByText("6 of 8 in-scope cases passed the model check.")).toHaveCount(0);
  expect(downloads).toEqual([]);
  await page.getByRole("button", { name: "Run check" }).click();
  await button.click();
  await expect.poll(() => downloads).toEqual(["queuelab-check.json"]);
});

test("finds visible case matches without verifying them until requested and highlights query differences", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      export function load() { return { ...preview.load(), mode: "jira" }; }
      export const check = preview.check;
      export function findCaseIssues(policy, fields) {
        return { checked: 3, keys: fields.otherLabel ? [] : ["DEMO-10"] };
      }
      export function resolveIssueKeys(refs) { return refs.map(ref => ref === "DEMO-10" ? "10" : ref); }
      export function oracle(policy, ids) {
        if (ids.join() !== "9,10") throw new Error("Expected both issues");
        const common = { jql: "labels IS EMPTY", errors: [] };
        const first = { issueId: "9", local: false, jira: false, reasons: [] };
        const cell = { issueId: "10", local: true, reasons: [] };
        return { issues: ids.map(id => ({ id, key: "DEMO-" + id, fields: { priorityId: "1", labels: [] } })),
          rows: [{ ...common, name: "Probe 1", cells: [first, { ...cell, jira: false }] },
            { ...common, name: "Team", queue: policy.queues[0], cells: [first, { ...cell, jira: true }] }],
          status: "JIRA_DISAGREES", diagnostics: [], differences: 1, unknown: 0 };
      }
    `,
  }));
  await page.setViewportSize({ width: 390, height: 820 });
  await page.reload();
  await page.getByRole("button", { name: "Run check" }).click();
  const verify = page.getByRole("button", { name: "Verify in Jira" });
  const find = page.getByRole("button", { name: "Find matching issues" });
  await verify.click();
  await find.click();
  await expect(page.getByRole("button", { name: "Run Jira checks" })).toBeDisabled();
  await page.getByLabel("Jira issue IDs").fill("9");
  await page.getByRole("button", { name: "Add DEMO-10" }).click();
  await page.getByRole("button", { name: "Remove DEMO-10" }).click();
  await expect(page.getByLabel("Jira issue IDs")).toHaveValue("9");
  await page.getByRole("button", { name: "Add DEMO-10" }).click();
  await expect(page.getByLabel("Jira issue IDs")).toHaveValue("9, DEMO-10");
  await expect(page.getByText("Local vs. Jira")).toHaveCount(0);
  await page.getByRole("button", { name: "Run Jira checks" }).click();
  await expect(page.getByRole("button", { name: "Needs review 1" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Probe 1, DEMO-10, Diff" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".oracle")).not.toContainText("DEMO-9");
  await page.getByRole("button", { name: "Queues 1" }).click();
  await expect(page.getByRole("button", { name: "Team, draft, DEMO-10, Both yes" })).toBeVisible();
  await page.getByRole("button", { name: "All queries 2" }).click();
  await expect(page.locator(".oracle")).toContainText("DEMO-9");
  await expect(page.locator(".oracle tbody tr")).toHaveCount(2);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.getByRole("button", { name: "Back to case", exact: true }).click();
  await page.getByRole("button", { name: "Next failure" }).click();
  await verify.click();
  await expect(page.getByLabel("Jira issue IDs")).toHaveValue("");
  await find.click();
  await expect(page.getByText(/No match among 3 recent visible issues/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add DEMO-10" })).toHaveCount(0);
});

test("removes stale Jira confirmation when the linked issue no longer represents the case", async ({ page }) => {
  await page.route("**/packages/client/index.ts*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      import * as preview from "./preview.ts";
      import { fingerprint } from "../contracts/index.ts";
      import { engineVersion } from "../contracts/run.ts";
      export function load() { return { ...preview.load(), mode: "jira", canCreate: true }; }
      export const check = preview.check;
      let reads = 0;
      export function resolveIssueKeys(refs) { return refs.map(ref => ref === "DEMO-10" ? "10" : ref); }
      export function oracle(policy, ids) {
        if (ids.join() !== "10") throw new Error("Expected one issue");
        const fields = { projectId: "100", issueTypeId: "101", priorityId: "1", labels: reads++ % 2 ? ["VIP"] : [] };
        return { engineVersion, sourceFingerprint: policy.sourceFingerprint, policyFingerprint: fingerprint(policy),
          issues: [{ id: "10", key: "DEMO-10", fields }], status: "JIRA_CONFIRMED", diagnostics: [],
          rows: [{ name: "Scope", jql: policy.scope }, ...policy.queues.map(queue => ({ ...queue, queue }))].map(row => {
            const match = !row.queue || row.role === "fallback" || (row.id === "draft-priority" && fields.labels.length > 0);
            return { ...row, errors: [], cells: [{ issueId: "10", local: match, jira: match, reasons: [] }] };
          }) };
      }
    `,
  }));
  await page.reload();
  await page.getByRole("button", { name: "Run check" }).click();
  await page.getByRole("button", { name: "High priority, Empty labels, Gap" }).click();
  const verify = page.getByRole("button", { name: "Verify in Jira" });
  await verify.click();
  await page.getByLabel("Jira issue IDs").fill("demo-10, 10");
  const run = page.getByRole("button", { name: "Run Jira checks" });
  await run.click();
  await expect(page.getByText("DEMO-10 confirms the failure in this case.")).toBeVisible();
  await expect(page.getByText("Model and Jira agree")).toBeVisible();
  await expect(page.getByText("No team queue · DEMO-10")).toBeVisible();
  const workbench = page.getByRole("button", { name: "Workbench" });
  await workbench.click();
  await expect(page.getByText("Linked issue ID · 10")).toBeVisible();
  await expect(page.getByText("Failure confirmed")).toBeVisible();
  await expect(page.getByText("1 of 8 cases verified")).toBeVisible();
  await verify.click();
  await page.getByRole("button", { name: "Use linked issue 10" }).click();
  await expect(page.getByLabel("Jira issue IDs")).toHaveValue("10");
  await run.click();
  await expect(page.getByText(/was not confirmed/)).toBeVisible();
  await workbench.click();
  await expect(page.getByText("Linked issue ID · 10")).toHaveCount(0);
  await expect(page.getByText("1 of 8 cases verified")).toHaveCount(0);
  await expect(page.locator(".case-detail")).toContainText("Model only");
  await verify.click();
  await page.getByLabel("Jira issue IDs").fill("10");
  await run.click();
  await expect(page.getByText(/DEMO-10 confirms/)).toBeVisible();
  await workbench.click();
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByText(/no longer represents its model case/)).toBeVisible();
  await expect(page.getByText("Linked issue ID · 10")).toHaveCount(0);
  await page.getByRole("button", { name: "Run check" }).click();
  await page.getByRole("button", { name: "Normal priority, Empty labels, Pass" }).click();
  await verify.click();
  await expect(page.locator("#verify-case")).toContainText("Normal priority");
  await expect(page.getByText(/DEMO-10 confirms/)).toHaveCount(0);
  await page.getByText("Test issue setup").click();
  await expect(page.getByRole("button", { name: "Preview this case" })).toHaveCount(0);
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
  await expect(page.getByRole("button", { name: "High priority, Unlisted labels, Gap" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Normal priority, Empty labels, Pass" })).toBeVisible();
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for General support").fill("assignee = currentUser()");
  await page.getByRole("button", { name: "Check without saving" }).click();
  await expect(page.getByRole("heading", { name: "Model check incomplete" })).toBeVisible();
  await expect(page.getByRole("button", { name: /priority, Unlisted labels, Pass/ })).toHaveCount(0);
});

test("moves focus to new policy fields and the incomplete group blocking a check", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByRole("button", { name: "Add group" }).click();
  const boxes = page.locator("#exclusive-1 input");
  await expect(boxes.first()).toBeFocused();
  await expect(page.getByRole("button", { name: "Check without saving" })).toBeDisabled();
  await page.getByRole("button", { name: "Add expectation" }).click();
  await expect(page.getByLabel("When JQL").last()).toBeFocused();
  await page.getByRole("button", { name: "Show me where" }).click();
  await expect(boxes.first()).toBeFocused();
  await boxes.first().check();
  await boxes.last().check();
  await expect(page.getByRole("button", { name: "Show me where" })).toHaveCount(0);
});

test("reports lost target membership despite coverage by a new queue", async ({ page }) => {
  await page.getByRole("button", { name: "Policy", exact: true }).click();
  await page.getByLabel("JQL for Priority support").fill('priority = "High" AND labels = "partner"');
  await page.getByRole("button", { name: "Add draft" }).click();
  await expect(page.getByLabel("Queue 4 name")).toBeFocused();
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
  await page.getByRole("button", { name: "High priority, Unlisted labels, Gap" }).click();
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
  await page.getByLabel("Queue to change").selectOption({ label: "General support · Team queue" });
  const textarea = page.getByLabel("Candidate JQL");
  await textarea.fill((await textarea.inputValue()) + " ORDER BY created DESC");
  await expect(page.getByLabel("JQL token differences")).toBeVisible();
});
