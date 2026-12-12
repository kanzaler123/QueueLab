# Local model and Jira evidence

All Jira observations are **pending**. Local tests cover the provisional rules below. The [field reference](https://support.atlassian.com/jira-software-cloud/docs/jql-fields/) and [operator reference](https://support.atlassian.com/jira-software-cloud/docs/jql-operators/) informed the implementation. No Jira result is inferred from those documents.

| Area | Local behavior | Remaining site check |
| --- | --- | --- |
| Parser | Atlaskit JQL AST 4.3.2 and parser 3.1.0. Parentheses, AND before OR, quoted values, order retained but excluded from membership | Parse each selected policy and candidate |
| Labels | Set membership, =, !=, IN, NOT IN, IS EMPTY, IS NOT EMPTY. Exclusions require a nonempty set and no excluded member | Read back case variants, Unicode, empty and mixed sets |
| Priority | Resolve by exact ID or unambiguous case-folded name. Missing metadata prevents a complete result | Two site priorities and the chosen issue type |
| Project and type | Fixed to the selected project and issue type. Aliases type and issuetype. Project key, name and ID can resolve | Check site-specific names, IDs and implicit queue scope |
| Unavailable | Missing reads, unknown literals and unsupported expressions stay unknown. A known conjunct can establish false and a known disjunct can establish true | Check visibility, access errors and per-query errors |

The label abstraction stores the subset of all referenced labels and a separate OTHER flag. For a supported literal equality or IN, the referenced subset determines whether the intersection is empty. For an empty test or exclusion, the flag additionally distinguishes an empty set from a set containing only unreferenced labels. AND and OR preserve those distinctions. Consequently all subsets, including mixtures with OTHER, are needed. A literal named OTHER remains a normal label. Scope, targets and both versions of a candidate refine the same domain.

The default state budget is 2,048. For L distinct referenced labels and P priority classes the upper bound is P × 2^(L+1). Unsupported clauses, missing domains, cancellation, no confirmed in-scope states and over-budget runs are UNKNOWN. A confirmed violation may still be displayed. In-scope membership and ordering are separate. No global minimality claim is made.

The guided domain assumes a nonempty priority drawn from the selected create metadata. It makes no claim about unreachable combinations, historical defaults, customer portal submissions or assignment. Labels compare case-insensitively as a **test hypothesis**. No case equivalence is considered proven until the oracle sees the read-back values. Status, resolution, custom fields, components, functions, SLA/time predicates, history operators, prefix NOT and saved-filter references remain outside the model. Real regression expectations can be observed independently.

## Oracle protocol

Select two actual priorities. For each, use all eight subsets of a, b and VIP. VIP is the third, unreferenced value in the probes for a and b. It is also an explicit predicate in the guided queue drafts. Add four single-label cases on the first priority, Alpha, ALPHA, alpha and 客户. A title marker keeps EMPTY genuinely empty. These are Jira issues created under the current agent, with no claim of submission through a JSM request type.

A single-issue result covers only its returned fields and queries. Record the number of distinct standard cases observed out of 20. Different defaults, automation, hidden fields, an unsettled index, unparsed clauses or query errors prevent confirmation. A mismatch is reported independently from a business-policy failure. A candidate comparison needs affected regression issues and a sample for each target in addition to the local in-scope and outside-scope checks. All claims remain bounded by the actor, selected issues, policy content and observation window.
