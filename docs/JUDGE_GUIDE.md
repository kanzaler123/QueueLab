# QueueLab installation and test guide

## Start here · One click after installation

1. As a site administrator, open the private installation link supplied with the entry. Select your Jira Service Management Cloud test site and Jira, review the permissions and install.
2. As a licensed agent with Browse Projects, open a service project, even an empty one. In **Queues**, load **All open** or another native queue, then choose **QueueLab** below the queues or under **Apps**.
3. On **Workbench**, choose **Run billing example**. The example uses simulated requests. You can skip policy setup, issue creation, CLI and MCP. **Back to workbench** returns to your own project without changing your draft.

**Billing still shows two requests. Which one lost its team?** Read the row tagged only `billing`. It moves from Billing to **Fallback only**. The other departing request stays in Urgent. Two different requests enter Billing.

| Choose a Billing rule | What to look for |
| --- | --- |
| **Accept both labels** | The new gap closes. The unlabeled request still has no team and two requests reach both teams. |
| **Include empty labels** | All five samples pass. A request tagged only `refund` still misses both teams at all five priorities. |
| **All non-urgent** | All 40 model cases pass, but eight cases outside scope change. |
| **Limit to five priorities** | Five samples and 40 model cases pass. Zero changes outside scope. Open **Inspect Billing JQL** to see the priority guard. |

The model groups unreferenced labels together. The last two comparisons group `payments` with other labels, reducing the combinations from 80 to 40. See the [separate Jira test](VALIDATION.md#live-queue-checks) for the five temporary issues. The rest of this guide is optional.

## Installation details and recovery

- The [Forge Sharing](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app) installation requests read access to service desks and Jira work, write access for confirmed test issue operations, and app storage. Administer Projects is required for shared policy saves. Create Issues enables priority metadata. Managed test batches also require Delete Issues for cleanup. Review notifications and automation before creating test issues.
- Allow about a minute on first open. If loading bars persist, return to a native queue and reselect QueueLab. If a connection message appears, use its retry or reload button. Check the project name, type and priorities before testing project rules.
- If uninstalling, [clean up](#recover-and-clean-up) first. A site administrator can remove QueueLab in **Atlassian Administration → Apps → Sites → the test site → Connected apps** and verify it is gone.

## Optional simulation · A missing laptop request

An employee needs a laptop shipped before their first day. The equipment team watches Onboarding and Urgent. A request that only appears in All open can go unnoticed.

1. In the QueueLab navigation, choose **Simulate**. Keep **Built-in example**, **C1 · Ship early** and **Original**. These events are modeled. The project name at the top identifies the host project.
2. Read **Coverage before start**. Baseline, A only and B only show **Covered**. **A + B** shows **Gap**. Under **What changed?**, expand **Wait for start**. Automation moves the request into waiting. The SLA pauses there, so the running filter fails. The priority is too low for Urgent.
3. Under **Compare repairs**, choose **Narrow exception**. Scroll back to **A + B**. The SLA stays **Paused** and the request is **Covered**. Try **C2** to check that an ordinary waiting request can still stay out. Compare **Drop SLA filter** and **Skip automation** to see the trade-offs.
4. Return to **C1 · Ship early**, **A + B**, **Narrow exception**. Under **What changed?**, recovery shows 105 working minutes left and a Monday deadline of 11:15. The Singapore example used 15 minutes on Friday, then paused until Monday at 09:30.

## Try to break the repair

1. With **C1 · Ship early**, **A + B** and **Narrow exception**, choose **Capture comparison baseline**. In **Scenario settings → SLA conditions and business hours**, change **Target minutes** from 120 to 10. Scroll back to **Configuration impact**. C1 shows **SLA changed** and goes from 105 minutes left to 5 minutes overdue, even though coverage holds.
2. Set **Calendar time zone** to **Missing calendar**. C1 shows **Unknown**. Restore **Asia/Singapore** and **120**. Expect **Unchanged**. The switches in **Configuration impact** affect only that comparison.
3. In a fresh browser profile, choose **Remember outcome** under **Regression and handoff**. Reopen **Simulate** and choose **Restore draft**. Under **Queue JQL and repair drafts**, set the narrow exception to `labels = never`. Expect **Regression detected**. Restore the draft, then remove transition 2 under **Workflow and recovery**. Check the missing return path and **Inconclusive**. Restore again. These drafts and expectations are local to the browser.
4. In **Migrations**, turn on **Use example data**. Change **Copy in group after change** from Yes to No and inspect the future copy, the explicit list and the work type filter. In **Field options**, disable the option and change its name. Check the stored selection, the omitted field and the future selection separately.

## Read-only Jira checks

- In **Jira checks**, enter a visible issue key and choose **Find issue**. Compare listed membership with Jira JQL. Expand the queue for its rule and **Draft a change for this issue**. Historical status replay uses current rules. The original automation and historical configuration can remain unknown.
- In **Compare**, select a queue and enter candidate JQL. **Compare candidate** tests only that change against the current policy. Use **Additional changes for this scan** and **Scan issues** to preview all enabled filters together on visible issues. Editing scan settings clears the earlier result. A combined scan provides no combined model or regression verdict. Counts can overlap. An empty window gives no coverage verdict.
- In **Migrations**, switch off example data and **Load Jira inputs**. An optional issue key supplies a current sample. Confirm group membership with the administrator. A portal group alone cannot establish it. Check stored option IDs in the selected work type.
- In **Simulate**, choose **Read project types** and select a request type. Confirm priorities, statuses, transition permissions, prerequisites, automation, SLA, calendar, queue filters and business requirements. Only use sanitized rule exports. Supported imports start disabled. Inspect skipped components before relying on a prediction.

## Optional controlled checks in an authorized test project

Record the original settings and consider notifications before writing anything. Use fresh requests with identical inputs and distinct IDs for each creation branch. Select the corresponding case and observation stage in **Simulate**, enter the issue key, then choose **Read Jira evidence** and map both native queues. Check status, SLA, `running()` and membership before and after recovery. **Recheck and export evidence** reads current values again. Align the observation time with the model when comparing remaining minutes.

For the billing check, use an empty dedicated test project. Start with **Policy → Use guided drafts** in a fresh tab. Keep the project and issue type from **In-scope requests** and append `AND resolution IS EMPTY`. Copy that full scope into the All requests fallback draft and use it as the prefix for both business drafts. Name them Billing and Urgent and append `AND labels = billing` and `AND labels = urgent` respectively. Keep the exclusive group and remove the two VIP expectations from the working draft. Leave the shared policy untouched.

Use **Preview five billing cases** in **Jira checks**. Create the batch only with authorization. In **Compare**, choose Billing and replace only `billing` with `payments` in the candidate. Choose **Scan issues** without supplying IDs. These directly created issues exercise filters. They may have no portal request type or visible SLA.

| Labels | Expected result |
| --- | --- |
| billing | New gap |
| billing, urgent | Still covered by Urgent |
| payments | Restored |
| payments, urgent | Overlap |
| Empty | Existing gap |

Billing keeps two members but exchanges both. Retry with `labels IN (billing, payments)`. Expect zero new gaps, one existing gap and two overlaps in this batch. Keep the same prefix and try `AND (labels IS EMPTY OR (labels IN (billing, payments) AND labels NOT IN (urgent)))`. The five issues now have one business queue each. Choose **Compare candidate** and inspect **All candidate failures**. An unrelated label still has no business queue. The sample cannot prove full coverage.

To reproduce the final draft, give Urgent all urgent issues and Billing the rest within the configured priorities. Keep the same scope prefix and append the following condition. Replace both lists with the priority IDs in your project.

```jql
AND ((priority IN (1, 2, 3, 4, 5) AND (labels IS EMPTY OR labels NOT IN (urgent)))
  OR ((priority NOT IN (1, 2, 3, 4, 5) OR priority IS EMPTY) AND labels = billing))
```

Scan again. Under **Policy**, add **Must enter** expectations by numeric issue ID for the two urgent issues in Urgent and the other three in Billing. Return to **Compare** and choose **Compare candidate**. Check for zero changes outside scope and **Jira confirmed**. Choose **Use in draft & check** to rerun the model without saving.

For a read-only native check, look up the first issue under **Jira checks**, expand **All open** and choose **Draft a change for this issue**. Leave the native JQL unchanged, choose **Scan issues**, then **Verify native lists**. This tests the current filter only. Return to **Policy** and discard temporary edits, then [clean up the registered batch](#recover-and-clean-up).

## Try it in Jira without creating issues

1. Pick a type with at least two priorities. Choose **Use guided drafts**, confirm, then **Check without saving**. For five priorities, 18 of 20 cases pass. The two gaps have the first priority and either no labels or only unreferenced labels.
2. Select a gap, choose **Compare change**, pick **General support**, choose **Suggest JQL** and **Compare candidate**. Expect two resolved cases and no changes outside the scope. With no regression issues, Jira remains unverified and applying the change stays disabled.
3. Try a different failure. In **Policy**, leave the VIP expectations in place, change the Priority support label from VIP to partner and add a business draft for the first priority. Use the current project and type scope followed by `AND priority =` and the first priority ID. Check without saving. Inspect a **Wrong queue** case where a VIP request has coverage but misses Priority support.
4. Discard edits to return to the saved policy. For confirmation on real Jira issues, follow the [Jira acceptance run](#jira-acceptance-run).

## Try the model locally

From the repository root with Node.js 24 and npm, run:

```sh
npm ci
npm run dev
```

Open the URL Vite prints in a browser tab. The **Synthetic preview** badge must be present. There are no Jira reads or writes. Saved policy edits live in this tab's session storage. A new independent browser context starts from the original example.

1. Check the two synthetic samples. Both meet their expectations. The model checks eight combinations. Two requests with High priority and no VIP label reach only the fallback queue.
2. Select the High × OTHER cell. Expand both business queue rows to see why each rule excludes the request.
3. Choose **Compare change**, select **General support**, then **Suggest JQL** and **Compare candidate**. Check the two additions, no out-of-scope changes, and both protected VIP expectations.
4. Choose **Use in draft & check**. All eight cases should now satisfy the model. This action only changes the draft.
5. For an independent check, edit the business rules to `labels IN (backup, customer)` and `labels IS EMPTY`, remove example targets and sample expectations, then run without saving. OTHER alone must be a gap. Replacing either business rule with `assignee = currentUser()` must keep the model incomplete.

## Developer installation on a dedicated site

Use the [Forge setup instructions](https://developer.atlassian.com/platform/forge/getting-started/) and a compatible CLI. This workspace was prepared with Forge CLI 16.1.0 and Node 24.24.0. Create a scoped Forge token at [Atlassian account security](https://id.atlassian.com/manage-profile/security/api-tokens). Enter it only at the CLI's prompt. Keep it out of source, shell commands, captures and support tickets.

```sh
forge login
forge site provision
npm ci
npm run build
cd apps/forge
```

The [demo site command](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) can reuse a developer's active site. Verify the URL before proceeding. Select or create a dedicated JSM service project on that site. Do not run fixture setup on a production service desk. Verify your account can use JSM queues, browse the project, administer it and create and delete issues.

This repository already contains the registered QueueLab app ID. Contributors should use that registration. Only for a separate development copy, run [forge register QueueLab](https://developer.atlassian.com/platform/forge/cli-reference/register/) once in the Forge app directory and review the developer terms and pricing. Registration replaces the assigned ID in the manifest and creates separate app storage. In the Forge app directory, run:

```sh
forge lint
forge deploy --environment development
forge install --environment development --product jira --demo-site
```

For a specific authorized development site, replace `--demo-site` with `--site your-site.atlassian.net`. Confirm the exact site and access scopes in the prompt. See the [validation log](VALIDATION.md) for the tested environment.

## Jira acceptance run

Open **QueueLab** from the **Queues** sidebar as described above. Use a licensed JSM agent account. If Jira asks for consent, review the requested scopes.

1. Check the project, visible native queues and issue type. Choose an issue type with two or more available priorities, optional labels, an editable summary and no other unsatisfied mandatory fields. The priority used by the guided scenario is the first returned value. Check the actual name under **Policy**.
2. For an empty project choose **Use guided drafts**. These three QueueLab drafts do not create Jira queues. Alternatively, select the native queues you maintain and give each a role. Start with a small set, as native membership is read page by page.
3. Define the scope, required business coverage, fallback visibility, exclusive groups and positive or negative membership expectations. Run the check. Unsupported predicates must be visible. A shared save requires Administer Projects.
4. On **Jira checks**, either enter known numeric issue IDs for this project and issue type, or choose **Preview test matrix**. Read all 20 planned cases, the project key and issue type. Creation can trigger site notifications or automation. Type the dedicated project key and confirm creation only when authorized. For a single model failure, open that case first and choose **Preview this case** instead.
5. Run the Jira checks against the registered IDs. Wait and rerun when indexing is pending. Compare local and Jira values in each row. For the full protocol require 20/20 distinct standard cases, zero unknowns, zero differences, no query errors and no changed fields. Save the exported evidence privately. It contains identifiers and limited issue fields. A single confirmed case verifies only the selected rows and issue.
6. Add real regression expectations for one affected issue and one issue exercising each target. In the guided example, use the first priority with empty labels and the same priority with VIP. Require the first to enter General support after the change, the second to enter Priority support and stay out of General support. Save and review the original failure. Return to **Compare**. The candidate stays in this tab while editing the policy. Compare it again for fresh evidence.
7. For a native queue, keep the old rule for a manual rollback. Copy the reviewed candidate, manually save it in Jira and choose **Reload & recheck**. QueueLab checks the exact returned JQL against the policy you reviewed, including unsaved expectations. Review the result before saving the shared policy. Draft edits never write native rules.

After **Verify in Jira**, return to **Workbench** to inspect the linked case. **Add expectation** uses that case's issue ID. To keep the evidence, use **Export** before editing the policy or starting a new run. QueueLab rechecks access, membership and the linked fields before downloading. If the issue has changed or become unavailable, review the case again. A confirmed case and saved regression results have separate statuses.

For an independent ownership check, start with the original guided drafts. In **Policy**, replace the VIP label in Priority support with `partner`. Choose **Add draft** and set the new business queue to the same project, type and first priority condition as Priority support, without its label condition. Leave the VIP expectations intact. Choose **Check without saving**. A VIP request with no partner label must reach the new queue and still fail the Priority support expectation. Review before discarding the edit.

## Optional MCP check

The workbench needs no assistant or MCP client. External access is optional and can be switched off after testing.

1. For release acceptance, install the production build through its Sharing link on a dedicated site. Open the workbench, save a policy, reload it and copy the policy ID from **Check evidence & scope**. Use the same account for the UI and the client.
2. With the site owner's approval, a site or organization administrator can open **Atlassian Administration → Apps → Sites → your site → Connected apps → QueueLab**. Check the installation and environment, then review **Expose tools to MCP-compatible apps** before enabling access. This setting applies to the installation. See the [Rovo MCP reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/).
3. In an approved remote MCP client, add `https://mcp.atlassian.com/forge/46484fa4-3adf-4019-8ca4-fd7ae1acfe7d` for the shared app. In the OAuth prompt, select that site, review the tools and scopes and authorize the connection. For a custom client, see [Atlassian's required OAuth scopes](https://support.atlassian.com/rovo/kb/mcp-v2-oauth-required-base-scopes-for-custom-clients/). Do not send a CLI token to the client. Verify that it lists all three tools.
4. Call `queuelab_get_policy` with the string `policyId`. Select a queue from the result. For both `queuelab_check_candidate` and `queuelab_compare_candidate` supply that `policyId`, the integer `revision` as `expectedRevision`, `policyFingerprint`, the selected `queueId` and the full proposed `jql` string (up to 4,096 characters). No actor input is needed.
5. Compare the identical, unmodified JQL in **Compare change** on the reloaded policy. Match **Comparison evidence** to both tools' `resultFingerprint`. Check the model, failure count, Jira evidence, affected members and scope changes. A missing regression set leaves Jira unverified. Try an older revision to check `STALE`, an unsupported function to check `UNKNOWN` and a user without project access to check denial. None of the tools saves changes or creates test issues.
6. Disconnect the test client and restore the prior exposure setting when the test is over. Record results privately. Tool inputs and results can include project rules, JQL and issue IDs.

## Recover and clean up

Before deleting test issues, remove any corresponding saved regression expectations or replace them with lasting samples. In **Jira checks**, choose **Refresh** to pick up cleanup from other tabs, then **Export cleanup list**. A RESERVED row can indicate an interrupted creation. Find the exact unique title in the test project, enter its numeric ID in **Recover ID** and choose **Verify & recover**. If no matching issue can be confirmed, retain the record for manual investigation. Avoid repeating the batch blindly.

Choose **Review cleanup** for one registered batch. Verify the displayed IDs and confirm only those issues. Deleted issues cannot be recovered by this app. One failed deletion leaves the other confirmed rows eligible for cleanup. Review any errors and refresh the list before uninstalling.

For **Deletion unconfirmed**, check the issue in Jira. If it still exists, retry **Review cleanup**. A missing issue can mean that you lost access. Only after independently confirming deletion may the original user with project administrator rights choose **Reconcile deletion** and type the exact key. This records an administrator confirmation without issuing another delete. Resolve permission or identity changes with the site administrator. Never use a broad JQL delete. For a development installation, use `forge uninstall` and select the same site and environment.
