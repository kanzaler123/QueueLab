# QueueLab English rehearsal

Two private cuts use a local example, archived Jira evidence and installed screens from development 2.4.0. The short version is 30 seconds. The walkthrough runs 3:48.52. Both use English narration and captions. The demos use edited screen captures with pointer highlights. Timings refer to the edited recordings.

## Thirty-second cut

| Time | Shot |
| --- | --- |
| 0:00–0:08 | Two passing samples. Show the two filters in the local example. |
| 0:08–0:13 | Select High × OTHER. Open the fallback-only case. |
| 0:13–0:17 | Show the recorded Jira matches for the second test issue. Both business filters miss it. |
| 0:17–0:24 | Select General support. Compare the suggestion, two additions and zero removals in the local example. |
| 0:24–0:30 | Join the two Jira exports by issue ID. Twelve of twenty become twenty of twenty. All four protected cases stay with Priority support. |

## Full walkthrough

| Start | Evidence | Screen and message |
| --- | --- | --- |
| 0:00 | Illustration | One request appears in the fallback queue. Neither support team sees it in its own queue. |
| 0:07 | [Community report](https://community.atlassian.com/forums/discussion/2883166/jira-queues-and-issue-reporting-filter-issues) | A team comparing a queue with CSV results found a discrepancy. Show the effect of excluding a label when no label is present. |
| 0:16 | Local example | Both samples pass. Priority support takes high-priority VIPs. General support excludes all high-priority requests. |
| 0:34 | Local example | Run the check. Explain the empty and OTHER cases, then open each queue's reason. |
| 0:51 | Installed development app | Show the three imported queue choices above the separate editable drafts. |
| 1:00 | Archived Jira export | Highlight issue two, Critical with only label a. The two business drafts miss it. The fallback matches. |
| 1:26 | Local example | Pick General support. Read and compare the generated JQL. Check additions, removals, out-of-scope changes and new failures. Apply it to the draft. |
| 2:01 | Archived Jira exports | The same issue matches General support. Issue five remains with Priority support. Compare membership across all 20 IDs and 55 queries per run. |
| 2:33 | Independent local edit | Change the priority label to partner and add Escalations for all high-priority cases. Show a covered VIP case with a failed ownership requirement. |
| 2:51 | Archived Jira exports | A different fourth draft using Urgency and Impact takes four protected cases. The separate native Assigned to me query yields 20 unknown predictions. |
| 3:11 | Installed development app | Revision 4 passes 28 model cases. With test issues removed, current Jira regressions remain unverified. |
| 3:22 | Cleanup receipt | Twenty registered, twenty deleted, zero returned by two independent reads. No native queue changed. |
| 3:30 | Installation instructions | Open Queues → Apps → QueueLab → Policy on the dedicated site. Start with guided drafts. |

The local example uses High and Normal. The Cloud batch used Critical and Highest. The Jira comparison screens replay the original exported rows in the app's table component. The evidence covers those test issues at the recorded times. See the [validation log](VALIDATION.md) for the versions, exact scope and cleanup.

Before public release, verify the [independent installation](JUDGE_GUIDE.md#independent-site-installation), record it against the release build and replace the development-only closing instructions. Check that all visible data can be shared and that rights to footage and narration are cleared. Include MCP only after live acceptance. Keep the final public video under five minutes and verify its link when signed out.
