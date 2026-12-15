# QueueLab

**A queue can keep the same count and lose every request in it. QueueLab shows support teams which requests would move and why.**

**Category** · Apps for Business Teams, for support teams

**Built with** · Atlassian Forge, Jira Service Management, React Custom UI, TypeScript, Atlaskit JQL parser, Jira Cloud REST APIs, Forge KVS

## Inspiration

A service desk team [exported issues to a spreadsheet](https://community.atlassian.com/forums/discussion/2883166/jira-queues-and-issue-reporting-filter-issues) to explain why a queue showed fewer tickets than expected. Excluding one label also hid issues with no labels. Another administrator [added an empty-label condition](https://community.atlassian.com/forums/discussion/1852591/jql-for-showing-all-service-requests-in-a-single-queue) and found resolved requests appearing until the conditions were grouped correctly.

An [onboarding incident](https://community.atlassian.com/forums/discussion/1750581/unable-to-find-new-user-requests-in-unassigned-queue) inspired our example. An employee needs a laptop before their first day. The equipment team checks a queue that requires a running SLA. What happens when one rule moves the request into a waiting status and another pauses the timer there?

## What it does

In Simulate, run the same new request with neither change, each change alone and both together. Only the combination hides it from both working queues. Compare three repairs across eight cases. A narrow exception keeps early shipments visible while the clock stays paused. Capture that result and shorten the service target. QueueLab shows when a request is overdue even if it stays in the same queues.

Migrations compares a request type copy against direct, group and work type filters. It also separates stored field choices from defaults for future requests. In Jira, look up a visible issue or scan the selected work type without supplying issue IDs. A queue can lose two requests and gain two others without its count changing. Inspect the individual arrivals and departures.

QueueLab gives a service project administrator a place to check a proposed rule against the other teams' rules. Import the queues you can see or start with drafts. Define which requests need a business queue, which overlaps are forbidden, who must see a particular group and whether a fallback must remain available.

The workbench generates boundary cases. Select a failure to inspect the field values, the queues that matched and the exact conditions that excluded the request. Choose the receiving queue, review a suggested filter or write your own, then compare added and removed members, newly broken expectations and changes beyond the selected scope.

You can check the same filters against real issues in a dedicated project. Save expectations for important cases and rerun them on the next edit. QueueLab saves its own drafts. A Jira administrator controls native queue edits and can reload the saved rule to compare it with the proposal. A queue match describes visibility in a filtered view. It does not assign the issue.

## How we built it on Forge

QueueLab runs in a Jira Service Management queue page using Forge Custom UI and Node.js functions. The resolver reads the current project and service desk as the signed-in user. Forge KVS stores versioned policies and a per-user record of test issues. The core workflow uses no external application server or language model.

A TypeScript engine parses JQL and checks a bounded set of field combinations. For labels, it considers each referenced value and a separate flag for other labels. That distinction catches a request labeled only “billing” even when every rule mentions only “VIP”. Before and after versions use the same set of cases.

The adapter reads back actual issue fields and queries Jira for membership by ID. It also checks the native queue list when a native queue is included. The screen keeps model results, Jira observations and incomplete checks separate. A source change during the comparison requires a reload.

The simulator uses administrator-supplied transitions, rules and calendars. Its examples are predictions. A separate read checks a bound request against current Jira observations. The app can compare saved native queue edits against the IDs from a scan.

## What we tested in Jira Cloud

We created five test issues in a dedicated service project and changed a draft Billing filter from `billing` to `payments`. Urgent kept its own filter. Jira returned two Billing matches before and two after. Both original issues left Billing. One stayed in Urgent and the other lost business coverage. Two different issues entered Billing, including one that was already in Urgent.

Accepting both labels fixed the new gap but left an unlabeled issue uncovered and two requests in both teams' queues. A second draft passed all five examples. The model still found a gap at every priority for requests carrying an unrelated label.

For this test we chose a clear ownership rule. Urgent takes urgent requests and Billing takes the rest within the five configured priorities. We preserved the old filter for other priority values. The revised draft passed all 40 modeled cases in scope and all five Jira membership expectations. We made no native queue edits. This small test demonstrates how to check a proposed change. It does not measure how often support teams miss requests.

## Earlier queue tests on engine 0.4.0 and prior versions

We created 20 test issues in one dedicated JSM Cloud project. Two business drafts initially covered 12 of them. Changing General support brought all 20 into a business queue, with zero removals and all four protected VIP cases still in Priority support. Across 55 queries on 20 issues, all 1,100 predictions agreed with Jira before the edit and all 1,100 agreed after it.

In a separate four-queue experiment, every issue still had coverage but four VIP cases entered the wrong team queue. A separate native filter used a current-user function. The engine marked 20 predictions unknown and withheld confirmation for that run.

We repeated the guided test on a fresh production installation with five priorities instead of seven. The second batch also went from 12 to 20 covered issues, with all four protected cases preserved. We removed all 20 test issues from each project and verified cleanup. No native queue was modified.

On a third site, a separate administrator account outside the Forge contributor list installed QueueLab through the same link. The guided example and an edited four-queue case worked without creating issues. The same person controlled both accounts. These tests measure behavior under controlled conditions. They provide no estimate of customer adoption, incident frequency or time savings.

## What we learned

A valid filter can still break a team's agreement. Empty labels and unrelated labels need different tests. A successful Jira comparison tells us that the engine predicted a filter correctly, even when that filter sends work to the wrong view. Checking ownership separately made that failure visible.

## Limits and next steps

The current model supports labels, priority, selected project and issue type, limited workflow conditions and standard single-select fields with complete metadata. The default limit is 2,048 states. Unsupported functions, incomplete domains and truncated searches prevent a full model pass. Real results are limited to the issues visible to the caller during the check.

The onboarding walkthrough uses modeled events. In a separate development check, the modeled SLA paused while the project's actual timer kept running. QueueLab reported the difference. We did not reconfigure the site's automation or SLA to reproduce the example. The simulator covers a single SLA cycle and a limited set of rule actions. We plan to validate multi-select fields and components with a suitable test context and observe how independent administrators maintain regression cases after real changes.
