# QueueLab

**Catch missing and misrouted requests before changing a Jira Service Management queue.**

**Category** · Apps for Business Teams, for support teams

**Built with** · Atlassian Forge, Jira Service Management, React Custom UI, TypeScript, Atlaskit JQL parser, Jira Cloud REST APIs, Forge KVS

## Inspiration

A service desk team [exported issues to a spreadsheet](https://community.atlassian.com/forums/discussion/2883166/jira-queues-and-issue-reporting-filter-issues) to explain why a queue showed fewer tickets than expected. Excluding one label also hid issues with no labels. Another administrator [added an empty-label condition](https://community.atlassian.com/forums/discussion/1852591/jql-for-showing-all-service-requests-in-a-single-queue) and found resolved requests appearing until the conditions were grouped correctly.

A support lead changing team responsibilities faces a related question. If one queue starts showing only VIP requests, who sees the remaining work? Looking at each filter separately can miss the gap. Even a request that appears in a catch-all queue can be absent from every team's working view.

## What it does

QueueLab gives a service project administrator a place to check a proposed rule against the other teams' rules. Import the queues you can see or start with drafts. Define which requests need a business queue, which overlaps are forbidden, who must see a particular group and whether a fallback must remain available.

The workbench generates boundary cases. Select a failure to inspect the field values, the queues that matched and the exact conditions that excluded the request. Choose the receiving queue, review a suggested filter or write your own, then compare added and removed members, newly broken expectations and changes beyond the selected scope.

You can check the same filters against real issues in a dedicated project. Save expectations for important cases and rerun them on the next edit. QueueLab saves its own drafts. A Jira administrator controls native queue edits and can reload the saved rule to compare it with the proposal. A queue match describes visibility in a filtered view. It does not assign the issue.

## How we built it on Forge

QueueLab runs in a Jira Service Management queue page using Forge Custom UI and Node.js functions. The resolver reads the current project and service desk as the signed-in user. Forge KVS stores versioned policies and a per-user record of test issues. The core workflow uses no external application server or language model.

A TypeScript engine parses JQL and checks a bounded set of field combinations. For labels, it considers each referenced value and a separate flag for other labels. That distinction catches a request labeled only “billing” even when every rule mentions only “VIP”. Before and after versions use the same set of cases.

The adapter reads back actual issue fields and queries Jira for membership by ID. It also checks the native queue list when a native queue is included. The screen keeps model results, Jira observations and incomplete checks separate. A source change during the comparison requires a reload.

## What the test showed

We created 20 test issues in one dedicated JSM Cloud project. Two business drafts initially covered 12 of them. Changing General support brought all 20 into a business queue, with zero removals and all four protected VIP cases still in Priority support. Across 55 queries on 20 issues, all 1,100 predictions agreed with Jira before the edit and all 1,100 agreed after it.

In a separate four-queue experiment, every issue still had coverage but four VIP cases entered the wrong team queue. A separate native filter used a current-user function. The engine marked 20 predictions unknown and withheld confirmation for that run.

We removed all 20 registered issues and checked that none remained. No native queue was modified. These are controlled test results on one development site. The examples do not measure customer adoption, incident frequency or time savings.

## What we learned

A valid filter can still break a team's agreement. Empty labels and unrelated labels need different tests. A successful Jira comparison tells us that the engine predicted a filter correctly, even when that filter sends work to the wrong view. Checking ownership separately made that failure visible.

## Limits and next steps

The current model supports labels, priority, selected project and issue type, limited workflow conditions and standard single-select fields with complete metadata. The default limit is 2,048 states. Unsupported functions, incomplete domains and truncated searches prevent a full model pass. Real results are limited to the issues visible to the caller during the check.

Next we plan to validate multi-select fields and components with a suitable test context, repeat installation on an independent site and observe how administrators maintain regression cases after real changes.

## Private release checklist

Remove this section before submitting. The [Codegeist rules](https://codegeist2026.devpost.com/rules) require a working installation link, testing instructions and a public YouTube demonstration. The development URL and private rehearsal files cannot serve as those links.

- Verify and supply a production [Forge Sharing link](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app) and the [English installation and test instructions](JUDGE_GUIDE.md).
- Repeat the complete flow as a non-contributor on a second site, including cleanup. Record the actual release version and any site-specific differences.
- Complete the [release recording](DEMO_SCRIPT.md), confirm rights and publication approval, and supply the public video URL.
- Leave bonus selections empty unless the corresponding live integration and video evidence are verified.
- Review the entrant details, eligibility and final permissions before submitting. The deadline is December 22, 2026 at noon Pacific Standard Time, December 23 at 04:00 UTC+8.
