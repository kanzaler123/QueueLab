# Local model and Jira evidence

The [validation log](VALIDATION.md) records the observed Jira results on one JSM Cloud demo site. Results are limited to the selected project, issue type, actor and observation window. The [field reference](https://support.atlassian.com/jira-software-cloud/docs/jql-fields/) and [operator reference](https://support.atlassian.com/jira-software-cloud/docs/jql-operators/) informed the implementation.

| Area | Local behavior | Cloud observation or limit |
| --- | --- | --- |
| Parser | Atlaskit JQL AST 4.3.2 and parser 3.1.0. Parentheses, AND before OR, quoted values, order retained but excluded from membership | Jira accepted the guided policy and compared the same issues with and without ordering. |
| Labels | Set membership, =, !=, IN, NOT IN, IS EMPTY, IS NOT EMPTY. Exclusions require a nonempty set and no excluded member | Two empty sets, mixed sets, Unicode and three case variants were read back. The three case queries each matched all three variants. |
| Priority | Resolve by exact ID or unambiguous case-folded name. Missing metadata prevents a complete result | Seven permitted priorities. Real issues used Critical and Highest. The batch included no empty priorities. |
| Project and type | Fixed to one project and issue type. Type and issuetype resolve against project metadata. | Project key and ID, service request name and ID, and the distinct Task type were checked. |
| Workflow | Type-specific status IDs and names. Empty or nonempty resolution, including the Unresolved alias. Other resolution names remain unknown. | All 20 issues were Waiting for support with null resolution. No transition, resolved issue or other status was observed in this batch. |
| Single select | Explicit `cf[ID]` syntax for standard Jira single-select fields. Option ID or unambiguous name. Only complete create contexts with distinct active options are used. | Urgency had one observed nonempty value and Impact was empty. The four-queue run verified seven probes per field. Other options are model states. |
| Unavailable | Missing reads, unknown literals and unsupported expressions stay unknown. A known conjunct can establish false and a known disjunct can establish true | All 20 local predictions for the native Assigned to me query remained unknown. Jira evaluated the query for the signed-in user. |

The label abstraction stores the subset of all referenced labels and a separate OTHER flag. For a supported literal equality or IN, the referenced subset determines whether the intersection is empty. For an empty test or exclusion, the flag additionally distinguishes an empty set from a set containing only unreferenced labels. AND and OR preserve those distinctions. Consequently all subsets, including mixtures with OTHER, are needed. A literal named OTHER remains a normal label. Scope, targets and both versions of a candidate refine the same domain.

The default state budget is 2,048. For L distinct labels and P priority classes the initial bound is P × 2^(L+1). Referencing status multiplies the bound by the number of workflow statuses. Referencing resolution multiplies it by two. The model does not infer which transitions are possible. Unsupported clauses, missing domains, cancellation, no confirmed in-scope states and over-budget runs are UNKNOWN. A confirmed violation may still be displayed. No global minimality claim is made.

Each referenced single-select field multiplies the state count by its option count plus one for empty. Only fields named by the scope, queues, targets or candidate are read from issues. An absent or obsolete option stays unknown. The model may include an empty value even when new issues have a default. Existing issues are required to confirm these cases. Fixture creation never sets a workflow or custom field.

As of engine 0.3.1, over-budget comparisons retain changes from the states already visited. For oversized single-select combinations, additional outside-domain probes are skipped. Counts in an incomplete comparison are partial and a zero does not prove absence. A Jira parse error leaves the candidate model UNKNOWN and prevents use of the change.

The guided domain assumes a nonempty priority drawn from the selected create metadata. Changes are guarded against other projects, types, priorities and off-domain status and option values. Create metadata does not establish historical defaults, customer portal submission or assignment. Label case folding is an assumption outside the observed literals. Other custom fields, components, functions including `currentUser()`, SLA/time predicates, history operators, prefix NOT and saved-filter references remain outside the model. Real regression expectations can be observed independently.

## Oracle protocol

Starting in development 2.4.0 each queue row carries the queue ID, kind and role. The UI distinguishes Jira queues and QueueLab drafts even if their names and JQL are identical. Earlier exports predate this metadata and remain unchanged.

Select two actual priorities. For each, use all eight subsets of a, b and VIP. VIP is the third, unreferenced value in the probes for a and b. It is also an explicit predicate in the guided queue drafts. Add four single-label cases on the first priority, Alpha, ALPHA, alpha and 客户. A title marker keeps EMPTY genuinely empty. These are Jira issues created under the current agent, with no claim of submission through a JSM request type.

A single-issue result covers only its returned fields and queries. Record the number of distinct standard cases observed out of 20. Different defaults, automation, hidden fields, an unsettled index, unparsed clauses or query errors prevent confirmation. A mismatch is reported independently from a business-policy failure. A candidate comparison needs affected regression issues and a sample for each target in addition to the local in-scope and outside-scope checks. All claims remain bounded by the actor, selected issues, policy content and observation window.
