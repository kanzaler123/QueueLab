# QueueLab Judge & Evaluation Guide

Welcome! You can evaluate QueueLab's core value in **under 2 minutes** with zero configuration—either directly inside Jira Service Management Cloud or offline on your local machine.

- [2-Minute Judge Fast-Track (One Click in Jira)](#start-here--one-click-after-installation)
- [Explore Cross-Configuration Impact (Simulate & Migrations)](#explore-cross-configuration-impact--simulate--migrations)
- [Try Locally Without a Jira Site (60 Seconds)](#try-the-model-locally)
- [Read-Only Exploration in Any JSM Project](#read-only-jira-checks)
- [Live Controlled Jira Verification (Optional)](#optional-controlled-checks-in-an-authorized-test-project)
- [Optional Rovo MCP Verification](#optional-mcp-check)
- [Developer CLI Installation](#developer-installation-on-a-dedicated-site)
- [Cleanup & Uninstall](#recover-and-clean-up)

---

## Start here · One click after installation

1. As a site administrator, open the Forge installation link in the private Devpost judging fields. Choose **Get app**, select a test site with Jira Service Management Cloud, review the requested permissions and choose **Install**. Use a site with a service project. If an installation already exists, open the existing app or choose a different test site.
2. As a licensed JSM agent with **Browse Projects**, open any service project—even a brand-new empty one. In **Queues**, open **All open** (or any native queue), then select **QueueLab** in the sidebar or under **Apps**.
   - *Tip: First-time Forge initialization in Jira Cloud can take up to a minute. If loading bars linger on initial open, click any native queue and select **QueueLab** again.*
3. On **Workbench**, click **Run billing example**. Follow the five rules below. To test editing, choose **Edit & compare**, set **Starting rule** to **Switch to payments**, append ` AND priority != 1` to **Candidate JQL** and click **Compare candidate**. Choose **Try suggested fix**, then **Restore my filter**. Use **Back to example** and **Back to workbench** to return without saving changes.

### What to look for: "Same count, different requests"

Start on **Switch to payments**. Notice **Billing · 2 → 2 requests** (`2 left · 2 entered`): the queue count looks identical, yet **Charged twice** has vanished from every working team queue and appears only in **All requests**. **Account blocked** stays in Urgent while two other requests enter Billing.

Now click **Try next fix** four times (or click any rule row directly; use **Previous** and **Start over** to compare):

| Billing rule | What QueueLab proves |
| --- | --- |
| **Accept both labels** | **Charged twice** returns to Billing—but two urgent requests now overlap across both teams, and **Receipt missing** (no label) still has no team. |
| **Include empty labels** | All **5/5** sample requests pass—yet the exhaustive model still catches a hidden gap for any request tagged only `refund` across all five priorities. |
| **All non-urgent** | All **40/40** in-scope model cases pass, but QueueLab flags **8** unintended changes outside the selected priority scope. |
| **Limit to five priorities** | All **5/5** samples and **40/40** model cases pass with **0** changes outside scope. Expand **Inspect Billing JQL** to see the generated priority guard. |

Expand **Why do the totals change?** to see how QueueLab's bounded model adapts its label domain across rules. To inspect the matching live Jira Cloud verification results, see [Validation & Benchmarks](VALIDATION.md#live-billing-verification).

---

## Explore cross-configuration impact · Simulate & Migrations

### 1. Simulate · The missing early-shipment laptop

An employee needs a laptop shipped before their start date. The equipment team monitors **Onboarding** (which filters on a running SLA) and **Urgent**.

1. Open **Simulate** in the QueueLab navigation. Keep **Built-in example**, **C1 · Ship early**, and **Original**.
2. Inspect **Coverage before start**: **Baseline**, **A only**, and **B only** all show **Covered**—only **A + B** together drops into **Gap**. Expand **Wait for start** under **What changed?** to trace the exact chain: Automation moves the request to Waiting, the SLA pauses there, `running()` turns false, and priority is below Urgent.
3. Under **Compare repairs**, select **Narrow exception** and scroll back to **A + B**: the SLA remains **Paused** while the request is **Covered**. Switch to **C2** to verify ordinary waiting requests stay out of the queue, and compare **Drop SLA filter** and **Skip automation** to see each trade-off.
4. Return to **C1 · Ship early**, **A + B**, **Narrow exception**. Under **What changed?**, inspect the business-hours calendar math (`Asia/Singapore`): 15 working minutes elapsed on Friday, paused over the weekend, resuming Monday at `09:30` with **105 working minutes** remaining and a **Monday 11:15** deadline.

### 2. Stress-test the repair & detect regressions

1. With **C1 · Ship early**, **A + B**, and **Narrow exception** selected, click **Capture comparison baseline**. Under **Scenario settings → SLA conditions and business hours**, change **Target minutes** from `120` to `10`. Scroll to **Configuration impact**: C1 immediately surfaces **SLA changed**, flipping from `105 minutes left` to `5 minutes overdue` even while queue coverage holds.
2. Change **Calendar time zone** to **Missing calendar**: QueueLab fails closed and reports **Unknown** instead of guessing a deadline. Restore **Asia/Singapore** and `120` to confirm **Unchanged**.
3. Under **Regression and handoff**, click **Remember outcome**, reopen **Simulate**, and click **Restore draft**. Under **Queue JQL and repair drafts**, change the narrow exception to `labels = never` → **Regression detected**. Restore the draft, then remove transition 2 under **Workflow and recovery** → QueueLab catches the broken return path and reports **Inconclusive**.

### 3. Migrations · Request types and single-select options

1. Open **Migrations** and enable **Use example data**.
2. Toggle **Copy in group after change** from **Yes** to **No** to compare how a duplicated request type behaves across direct filters, `requestTypesInGroup()`, and underlying work-type filters.
3. Under **Field options**, disable an option and rename it: QueueLab separates **stored historical option IDs**, **omitted fields**, and **future default selections** so admins see exact historical vs. creation impact before editing Jira.

---

## Try the model locally

No Jira site required. From the repository root with **Node.js 24** and `npm`:

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. The **Synthetic preview** badge confirms completely offline local execution (policy drafts use tab session storage; simulations use local browser storage):

1. Both sample requests pass, while the exhaustive model catches **2 of 8** failing combinations (High priority without `VIP` lands only in the fallback queue).
2. Select the **High × Unlisted** cell and expand both business queue rows to inspect the exact clauses that excluded the request.
3. Choose **Compare change → Suggest a fix for General support**. In the automatic comparison, verify **2** resolved cases, **0** out-of-scope changes, and both protected VIP expectations preserved.
4. Click **Use in draft & check**: all **8 of 8** model cases now pass.
5. Optionally, edit the business rules to `labels IN (backup, customer)` and `labels IS EMPTY`, remove sample targets and expectations, and run without saving. The **Unlisted** row shows a gap. Replace either rule with `assignee = currentUser()` to see an **Unknown** verdict.

---

## Read-only Jira checks

You can test QueueLab safely on any JSM project without creating tickets or editing native queues:

### Guided drafts without creating issues
1. On **Policy**, pick a work type with at least two priorities, click **Use guided drafts**, confirm, and choose **Check without saving**. On a five-priority project, **18 of 20** model cases pass. The first priority has gaps for **Empty** and **Unlisted** labels.
2. Select a gap and choose **Compare change → Suggest a fix for General support**. Check that both gaps close and no cases change outside the selected scope.
3. Test ownership protection: keep the VIP expectations, change Priority support's label from `VIP` to `partner`, add a new business draft matching the first priority, and click **Check without saving**. Inspect the **Wrong queue** counterexample where a VIP request still has coverage yet misses its designated team. Discard edits to return to the saved policy.

### Inspecting real project data (read-only)
- **Jira checks**: Enter any visible issue key and click **Find issue** to compare native JSM queue lists against Jira JQL evaluation, inspect each queue's filter, and click **Draft a change for this issue** to jump straight into a candidate comparison.
- **Compare → Scan issues**: Select a queue, enter candidate JQL, and click **Compare candidate** to verify against policy—or enable **Additional changes for this scan** and run **Scan issues** to preview multiple proposed filter edits together across visible project tickets without supplying issue IDs.
- **Migrations**: Switch off example data and click **Load Jira inputs** (with an optional live issue key) to inspect your project's actual request types and single-select option IDs.
- **Simulate**: Click **Read project types** to load live project request types, priorities, statuses, and queues into the simulator, or import sanitized rule JSON to preview changes safely.

---

## Optional controlled checks in an authorized test project

> Creating test issues may trigger project notifications or automation. Use a dedicated empty test project and review the planned batch before confirming creation.

### Live 5-issue Billing verification

1. In an empty dedicated test project, open **Policy → Use guided drafts** in a fresh tab. Keep the project and work type from **In-scope requests** and append `AND resolution IS EMPTY`. Copy that scope into **All requests** and use it as the prefix for two exclusive business drafts: **Billing** (`AND labels = billing`) and **Urgent** (`AND labels = urgent`). Remove the VIP expectations from the working draft (leave shared policy untouched).
2. Open **Jira checks → Test issue setup → Preview five billing cases** and confirm creation when authorized.
3. Open **Compare**, select **Billing**, replace `billing` with `payments`, and click **Scan issues** (no IDs needed):

| Issue labels | Expected live result |
| --- | --- |
| `billing` | **New gap** (dropped from all working queues) |
| `billing`, `urgent` | **Still covered** by Urgent |
| `payments` | **Restored** |
| `payments`, `urgent` | **Overlap** (appears in both teams) |
| *(empty)* | **Existing gap** |

4. Step through the repairs:
   - `labels IN (billing, payments)` closes the new gap while leaving 1 existing gap and 2 overlaps.
   - `AND (labels IS EMPTY OR (labels IN (billing, payments) AND labels NOT IN (urgent)))` covers all 5 live issues. Click **Compare candidate** and open **All candidate failures** to see the gaps for **Unlisted** labels.
   - Apply the priority-guarded final rule (substituting your project's priority IDs):

```jql
AND ((priority IN (1, 2, 3, 4, 5) AND (labels IS EMPTY OR labels NOT IN (urgent)))
  OR ((priority NOT IN (1, 2, 3, 4, 5) OR priority IS EMPTY) AND labels = billing))
```

5. Add **Must enter** expectations under **Policy** for the 5 issue IDs (2 urgent → Urgent, 3 others → Billing), return to **Compare → Compare candidate**, and confirm **0 changes outside scope** and **Jira confirmed**.
6. For a read-only native check, look up an issue in **Jira checks**, expand **All open**, choose **Draft a change for this issue**, leave the JQL unchanged, and run **Scan issues → Verify native lists**. Discard temporary edits and [clean up the batch](#recover-and-clean-up).

### Jira acceptance run (20-issue matrix)

1. Open **QueueLab** as a licensed JSM agent. Pick a work type with 2+ priorities, optional labels, editable summary, and no extra required fields.
2. Start from **Use guided drafts** or assign **Team queue** and **Backup** roles to native queues. Saving a shared policy requires **Administer Projects**.
3. Under **Jira checks**, enter existing issue keys or IDs, or open **Test issue setup → Preview test matrix** to review all 20 generated combinations before confirming creation in your dedicated test project.
4. Run Jira checks against the registered IDs (rerun if Jira indexing is still settling) and inspect local vs. live Jira agreement row by row. Export evidence privately if desired.
5. Add regression expectations for an affected issue (first priority, empty labels → must enter General support) and a protected VIP issue (must stay in Priority support and stay out of General support). Return to **Compare** to confirm the candidate resolves all gaps with live Jira confirmation.
6. When editing a native queue in Jira, keep the original JQL for rollback, save the verified candidate natively in Jira, and click **Reload & recheck** in QueueLab to confirm the exact saved JQL matches your reviewed policy.

### Portal & SLA observation check

Submit a test request through the project's customer portal, look up its key in **Jira checks → Find issue** to verify native queue agreement, and use **Check SLA cycles before and after a change → Capture SLA baseline** (or **Simulate → Read Jira evidence**) to compare live status and SLA state against your model. Remove portal test tickets directly in Jira when finished.

---

## Optional MCP check

The workbench runs without an MCP client. To test the **Best app with Atlassian MCP** entry, use the three read-only tools exposed through `rovo:mcp`. No separate agent skill is required.

1. In a dedicated test project with at least two priorities, have a project administrator choose **Policy → Use guided drafts**. This replaces the working draft. Confirm the change, choose **Save & check**, then reload and copy the **Policy ID** from **Workbench → Check evidence & scope**.
2. As a site or organization administrator, open **Atlassian Administration → Apps → Sites → your site → Connected apps → QueueLab** and enable **Expose tools to MCP-compatible apps** (see [Rovo MCP docs](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)).
3. In an approved remote MCP client, connect to `https://mcp.atlassian.com/forge/46484fa4-3adf-4019-8ca4-fd7ae1acfe7d`, select your site in the OAuth prompt, review the read-only scopes, and authorize. Verify all three tools are discovered: `queuelab_get_policy`, `queuelab_check_candidate`, and `queuelab_compare_candidate`.
4. Call `queuelab_get_policy` with your `policyId`. Using the returned `revision`, `policyFingerprint`, and a `queueId`, call `queuelab_check_candidate` and `queuelab_compare_candidate` with a proposed replacement `jql` string (up to 4,096 characters).
5. Run the identical JQL in **Compare → Compare candidate → Comparison evidence** inside the QueueLab UI and confirm the 64-character `resultFingerprint` matches bit-for-bit across the UI and both MCP tools. You can also verify stale-revision (`STALE`), unsupported-predicate (`UNKNOWN`), and permission-denial guardrails. None of the tools modify policies or issues.
6. Disconnect the test client and restore the exposure setting when done.

---

## Developer installation on a dedicated site

Follow Atlassian's [Forge setup guide](https://developer.atlassian.com/platform/forge/getting-started/) using **Node.js 24** and **Forge CLI 16.1.0+**. Generate a scoped API token in [Atlassian account security](https://id.atlassian.com/manage-profile/security/api-tokens) and enter it only at the CLI prompt:

```sh
forge login
forge site provision
npm ci
npm run build
cd apps/forge
```

The repository includes the registered QueueLab app ID. To run an independent copy under your own registration, run `forge register QueueLab` once inside `apps/forge`. Then lint, deploy, and install onto your dedicated development site:

```sh
forge lint
forge deploy --environment development
forge install --environment development --product jira --demo-site
```

Replace `--demo-site` with `--site your-site.atlassian.net` to target a specific test site.

---

## Recover and clean up

QueueLab tracks every test batch with strict identity guards (issue ID, creator, exact unique title, project, work type, and key) so cleanup never touches unrelated tickets:

1. Before deleting test issues, remove any saved regression expectations referencing them.
2. In **Jira checks**, click **Refresh** to sync status across tabs and optionally export the cleanup list. If a creation was interrupted (`RESERVED`), enter the issue's numeric ID in **Recover ID** and click **Verify & recover**.
3. Click **Review cleanup** for the registered batch, verify the displayed IDs, and confirm deletion. Refresh to verify the active ledger is empty.
4. To uninstall QueueLab from a test site, remove it in **Atlassian Administration → Apps → Sites → your test site → Connected apps** (or run `forge uninstall` for CLI development installs).
