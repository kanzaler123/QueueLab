# QueueLab decisions

## 2026-12-13 · Workbench and trust boundary

The [JSM queue page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-service-management-queue-page/) renders a React Custom UI. A typed resolver binds the project to the extension and the account to the Forge principal. The backend rediscovers the service desk by project ID, checks project rights and fetches native queue JQL with `asUser()`. A separate desk ID is required even if two IDs happen to be equal.

The developer preview is enabled only for the standalone Vite development page. It imports the same evaluator. The production build uses the Forge bridge. Authentication failures never open synthetic results. Configuration changes require Administer Projects when the server reads the policy and again immediately before writing it.

## Evidence and scope

The model is deterministic. Actor, time and run IDs belong to the application layer. Each report identifies the policy content as well as its saved revision, the source queues and the finite domain. The UI distinguishes native queues from drafts. A native queue is changed only by an administrator in Jira. Reload verifies the source again.

Use the [service desk API](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-servicedesk/) for queues, [JQL parse](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-jql/) for syntax in site context and [JQL match](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/) for existing issue IDs. Match runs in batches of 10 queries and 50 IDs. A project guard and two consecutive equal responses are required. This is a stability observation, with no claim of snapshot isolation. Native membership is also compared against the paginated JSM issue list. Limit the number of selected native queues in large projects.

| Scope | Use |
| --- | --- |
| read:servicedesk-request | Discover visible service desks |
| read:jira-work | Read queues and scoped issue fields, access permissions, metadata, parse and match |
| write:jira-work | Only explicit test issue creation and cleanup |
| storage:app | Store project policies, preview digests and per-user fixture records |

## Storage and recovery

[Forge KVS](https://developer.atlassian.com/platform/forge/storage-reference/kvs-api/) isolates installations. A project and issue type share a single versioned policy. Each revision is inserted with `FAIL_IF_EXISTS`. The latest-version pointer is a hint. Reads check for committed successors to recover from a failed pointer update.

A one-hour preview digest binds the cases to the actor, project and run. Its deadline is checked even if an expired key still exists. Before sending a create request, the resolver reserves a unique title. The test label set is left unchanged. The returned ID is registered before field readback. A connection loss leaves a reservation that can be reconciled by exact identity. The ledger holds requested fields, IDs, titles and statuses for these test issues. It contains no arbitrary issue descriptions. Guards check the ID, creator, exact title, project, issue type and returned key before deletion. Never delete by searching a title prefix.

No application egress, model credentials, Marketplace account or MCP connection is needed for these paths. The production Sharing link, second-site installation and MCP exposure depend on separate real acceptance runs.
