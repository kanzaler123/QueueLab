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
