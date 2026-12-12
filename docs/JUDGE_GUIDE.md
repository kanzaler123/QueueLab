# QueueLab installation and test guide

**Development draft.** A production Sharing link and independent installation evidence are pending. The instructions below distinguish the runnable local model from the Cloud acceptance procedure.

## Independent site installation

This is the planned release test. It requires an administrator who is not a QueueLab contributor and a separate JSM Cloud test site.

1. The app owner must first deploy the reviewed production build and enable [Sharing for external sites](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app). Select Jira as the installation product. Keep the app unlicensed and outside Marketplace listing while using this installation route.
2. The independent site administrator opens the resulting installation link, selects the intended test site and Jira, reviews the requested permissions and installs. The app needs read access to service desks and Jira work, write access for explicitly confirmed test issue operations, and app storage. No CLI, model key, external service or MCP setup is needed on that site.
3. Use a licensed agent with Browse Projects and Administer Projects on a dedicated service project. Create Issues is needed for create metadata. Delete Issues is also needed for managed test creation and cleanup. Review project notifications and automation before authorizing any test issue.
4. Open **Queues → Apps → QueueLab**. Confirm the displayed project, type and priorities come from this site. A fresh installation has no shared policy or test records. Follow [Jira acceptance](#jira-acceptance-run), including a custom edit, then [clean up](#recover-and-clean-up). Retain a private record of the installed version, model counts, real discrepancies, remaining test issues and any permission failures.
5. If uninstalling, the site administrator should select this installation in **Atlassian Administration → Apps → Sites → the test site → Connected apps** after cleanup. Verify the installation is gone. Keep the production link available during judging.

## Try the model locally

From the repository root with Node.js 24 and npm, run:

```sh
npm ci
npm run dev
```

Open the URL Vite prints in a browser tab. The **Synthetic preview** badge must be present. There are no Jira reads or writes. Saved edits live in this tab's session storage. A new independent browser context starts from the original example.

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

Open **Queues → Apps → QueueLab**. Use a licensed JSM agent account. If Jira asks for consent, review the requested scopes.

1. Check the project, visible native queues and issue type. Choose an issue type with two or more available priorities, optional labels, an editable summary and no other unsatisfied mandatory fields. The priority used by the guided scenario is the first returned value. Check the actual name under **Policy**.
2. For an empty project choose **Use guided drafts**. These three QueueLab drafts do not create Jira queues. Alternatively, select the native queues you maintain and give each a role. Start with a small set, as native membership is read page by page.
3. Define the scope, required business coverage, fallback visibility, exclusive groups and positive or negative membership expectations. Run the check. Unsupported predicates must be visible. A shared save requires Administer Projects.
4. On **Jira checks**, either enter known numeric issue IDs for this project and issue type, or choose **Preview test matrix**. Read all 20 planned cases, the project key and issue type. Creation can trigger site notifications or automation. Type the dedicated project key and confirm creation only when authorized. For a single model failure, open that case first and choose **Preview this case** instead.
5. Run the Jira checks against the registered IDs. Wait and rerun when indexing is pending. Compare local and Jira values in each row. For the full protocol require 20/20 distinct standard cases, zero unknowns, zero differences, no query errors and no changed fields. Save the exported evidence privately. It contains identifiers and limited issue fields. A single confirmed case verifies only the selected rows and issue.
6. Add real regression expectations for one affected issue and one issue exercising each target. In the guided example, use the first priority with empty labels and the same priority with VIP. Require the first to enter General support after the change, the second to enter Priority support and stay out of General support. Review the original failure, then compare the suggested General support rule again.
7. For a native queue, keep the old rule for a manual rollback. Copy the reviewed candidate, manually save it in Jira and choose **Reload & recheck**. QueueLab checks the exact returned JQL against the policy you reviewed, including unsaved expectations. Review the result before saving the shared policy. Draft edits never write native rules.

After **Verify in Jira**, return to **Workbench** to inspect the linked case. **Add expectation** uses that case's issue ID. To keep the evidence, use **Export** before editing the policy or starting a new run. QueueLab rechecks access, membership and the linked fields before downloading. If the issue has changed or become unavailable, review the case again. A confirmed case and saved regression results have separate statuses.

For an independent ownership check, start with the original guided drafts. In **Policy**, replace the VIP label in Priority support with `partner`. Choose **Add draft** and set the new business queue to the same project, type and first priority condition as Priority support, without its label condition. Leave the VIP expectations intact. Choose **Check without saving**. A VIP request with no partner label must reach the new queue and still fail the Priority support expectation. Review before discarding the edit.

## Optional MCP check

The workbench needs no assistant or MCP client. These steps describe a pending integration test. The development installation has external access disabled.

1. For release acceptance, install the production build through its Sharing link on a dedicated site. Open the workbench, save a policy, reload it and copy the policy ID from **Check evidence & scope**. Use the same account for the UI and the client.
2. With the site owner's approval, a site or organization administrator can open **Atlassian Administration → Apps → Sites → your site → Connected apps → QueueLab**. Check the installation and environment, then review **Expose tools to MCP-compatible apps** before enabling access. This setting applies to the installation. See the [Rovo MCP reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/).
3. In an approved remote MCP client, add `https://mcp.atlassian.com/forge/<appId>`. Replace `<appId>` with the UUID following `ari:cloud:ecosystem::app/` in the installed app's manifest. In the OAuth 2.1 prompt, select that site, review the tools and scopes and authorize the connection. Do not send a CLI token to the client. Verify that it lists all three tools.
4. Call `queuelab_get_policy` with the string `policyId`. Select a queue from the result. For both `queuelab_check_candidate` and `queuelab_compare_candidate` supply that `policyId`, the integer `revision` as `expectedRevision`, `policyFingerprint`, the selected `queueId` and the full proposed `jql` string (up to 4,096 characters). No actor input is needed.
5. Compare the identical, unmodified JQL in **Compare change** on the reloaded policy. Match **Comparison evidence** to both tools' `resultFingerprint`. Check the model, failure count, Jira evidence, affected members and scope changes. A missing regression set leaves Jira unverified. Try an older revision to check `STALE`, an unsupported function to check `UNKNOWN` and a user without project access to check denial. None of the tools saves changes or creates test issues.
6. Disconnect the test client and restore the prior exposure setting when the test is over. Record results privately. Tool inputs and results can include project rules, JQL and issue IDs.

## Recover and clean up

Before deleting test issues, remove any corresponding saved regression expectations or replace them with lasting samples. In **Jira checks**, choose **Refresh** to pick up cleanup from other tabs, then **Export cleanup list**. A RESERVED row can indicate an interrupted creation. Find the exact unique title in the test project, enter its numeric ID in **Recover ID** and choose **Verify & recover**. If no matching issue can be confirmed, retain the record for manual investigation. Avoid repeating the batch blindly.

Choose **Review cleanup** for one registered batch. Verify the displayed IDs and confirm only those issues. Deleted issues cannot be recovered by this app. Recheck failed rows before uninstalling. If permissions or identity have changed, stop and resolve the mismatch with the site administrator. Never use a broad JQL delete. Remove a development installation with `forge uninstall` and select the same site and environment. Independent judge installation and removal remain unverified.
