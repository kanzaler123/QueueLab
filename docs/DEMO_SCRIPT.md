# QueueLab English demonstration

## Billing · Same count, different requests

Planned English recording for service desk leads. Allow 2:20 for the main story and 25 seconds for the optional MCP demonstration. Record the [billing example](JUDGE_GUIDE.md) in the installed app once this build is available. Keep its **Simulated** badge visible. Use the [December 15 test record](VALIDATION.md#live-queue-checks) for the separate Jira results.

For the editable comparison, prepare the [Billing, Urgent and fallback drafts](JUDGE_GUIDE.md#optional-controlled-checks-in-an-authorized-test-project) on a dedicated project with five priorities. Stop before issue creation. Leave the drafts unsaved and the regression list empty.

### Opening 30 seconds

| Time | Screen | Narration |
| --- | --- | --- |
| 0:00–0:06 | Open on **Switch to payments**. Zoom to **Billing · 2 → 2 requests** and **2 left · 2 entered**. | Two requests in Billing before the edit. Two after. Both are different. |
| 0:06–0:14 | Follow the first two rows. Hold on **New gap** and **Fallback only**. | One original request stays in Urgent. The other disappears from both teams’ queues. Who will see it? |
| 0:14–0:22 | Select **Include empty labels**. Highlight **5/5**, **75/80** and the refund example. | This repair covers all five samples. QueueLab still catches a refund request that both teams would miss. |
| 0:22–0:30 | Select **Limit to five priorities**. Cut to the dated test record. Label the two sources **Jira 5/5** and **Model 40/40 · 0 changes outside scope**. | Our final draft passed five Jira checks and forty model cases. The model found zero changes outside scope. |

### Show the decision

| Time | Screen | Narration |
| --- | --- | --- |
| 0:30–0:44 | Show Jira Service Management → **Queues → QueueLab → Workbench → Run billing example**. Keep site and account details out of frame. | Imagine you lead a support team. You’re changing the tag for billing requests. Before you edit Jira, you need to know which requests each team will still see. |
| 0:44–0:58 | Open **Inspect Billing JQL**. Highlight the change from billing to payments. Trace the payments and urgent row to **Overlap**. | Billing follows the new tag. Urgent keeps its old filter. Now both teams see this payment request. Our rule is simple. Each request should appear in exactly one team queue. |
| 0:58–1:12 | Select **Accept both labels**. Point to both overlaps and the empty row. Then select **Include empty labels**. | Accepting either tag brings the lost request back. Now two requests overlap, and the unlabeled request is still missing. Let’s give Urgent priority and send empty labels to Billing. |
| 1:12–1:27 | Hold on **75/80**. Point to the refund warning. Select **All non-urgent** and highlight **40/40** beside **8**. | A refund tag never appeared in our samples. The model finds that gap at all five priorities. Sending every non-urgent request to Billing fixes it but changes eight cases beyond our scope. |
| 1:27–1:40 | Choose **Limit to five priorities**. Show the last two rows together, then the original billing condition retained in the last clause. | We only want to change these five priorities. If the priority is missing or unfamiliar, keep the old rule. Now those eight side effects disappear. |
| 1:40–1:55 | **Back to workbench → Compare → Billing**. Keep the project, type and unresolved conditions. Enter the **Include empty labels** condition. Click **Compare candidate**. Show the OTHER failures and **Jira unverified**. | Let’s try the earlier repair in the editor. We changed one filter. QueueLab checks both team queues. There’s that unrelated label again. We haven’t selected any Jira issues for this comparison. |
| 1:55–2:10 | Show the dated Jira test record. Highlight the final row with five Jira expectations and 40 model cases, then the cleanup paragraph. | We separately tested five temporary Jira issues on a dedicated project. The final filter met all five expectations. We deleted the test issues and left the native queues unchanged. |
| 2:10–2:20 | Return to the lost request and its repaired row. Close on **Workbench → Run billing example**. | Before you save a filter, check who could miss a request. Try the example in an empty service project. |

### Optional MCP scene for the bonus entry

Insert this scene before the closing shot after a [fresh check on the submission build](JUDGE_GUIDE.md#optional-mcp-check). Use a separate saved policy. The five-issue Billing test used unsaved drafts and those issues were deleted.

| Duration | Screen | Narration |
| --- | --- | --- |
| 10 seconds | Show the approved client calling `queuelab_get_policy` and `queuelab_check_candidate` with the saved revision. Show the actual verdict. | A teammate can review a proposed filter from an MCP client. QueueLab reads the saved policy and checks the proposal against that revision. |
| 15 seconds | Call `queuelab_compare_candidate`. Show the returned changes and compare both result fingerprints with **Comparison evidence** in QueueLab for the identical proposal. | Here are the cases that changed. The fingerprints let us check that the client and workbench reviewed the same result. The Jira status tells us whether real issues were verified. |

Use the observed results, including any unverified status. Keep the previous engine 0.4.0 recording separate. Before publishing, check the [video requirements](https://codegeist2026.devpost.com/rules), remove private identifiers and the installation URL, and verify playback signed out.

## Earlier recording · Plan 2.1 · The missing laptop request

The 3:06 private cut uses a local browser session, English narration and on-screen text. Each row gives the start of a scene. The examples use modeled requests and supplied rules. The live development project was empty when this cut was made. The five-issue billing check took place later.

| Start | Screen | Narration |
| --- | --- | --- |
| 00:00 | The missing laptop request | A new employee needs a computer shipped early. The equipment team has not edited its queue. So why would a request disappear? Queue Lab lets us replay the proposed changes before anyone saves them. |
| 00:14 | Change A moves the request | Change A moves an advance request into a waiting status. On its own, that works. The service timer keeps running and the onboarding team still sees the request. |
| 00:26 | Two changes, one gap | Change B pauses the timer in that status. By itself it has no effect. Together the two changes leave the request in the overview, outside both working queues. The urgent queue only accepts the highest priority. |
| 00:42 | Follow the trigger | Expand the first difference. The creation rule changes the status, the timer pauses, and the running condition fails. These are modeled events. Native Jira evidence stays separate. |
| 00:57 | Preserve both goals | Removing the timer filter also brings back an ordinary waiting request. Skipping automation keeps the timer running. A narrower exception lets the equipment team see early shipments while the timer stays paused. |
| 01:12 | Keep the guard conditions | The project, request type, and unresolved conditions stay outside the parentheses. The exception only applies to waiting requests with the shipping label. Both changes remain on. |
| 01:25 | Check working time | The example uses a Monday through Friday calendar in Singapore. Fifteen minutes pass on Friday before the pause. When the timer resumes on Monday at nine thirty, one hundred and five working minutes remain. |
| 01:40 | Catch a missing return path | Now remove the return transition and replay. The simulator identifies the interrupted step. It cannot confirm the expected recovery. We can restore the saved draft and check it again. |
| 01:54 | Keep the expectation | A saved expectation checks the same input, branch, and repair after the next edit. This example is stored in this browser. The handoff includes the original filter for rollback. |
| 02:07 | Duplicate a request type | What about a new request type? A copy shares its underlying work type. A group filter starts matching when the copy joins the group. The explicit list still needs review. |
| 02:21 | Protect stored values | Disabling an option does not erase its stored identifier. The model separates existing selections from future requests and flags blocked creation. Unknown names require verification. |
| 02:34 | Test before saving | The original workbench also checks queue filters against generated combinations. Here, both registered examples pass, but two unregistered cases reveal a gap. Select one to investigate. |
| 02:49 | Verify with your own service desk | Open Queue Lab under Queues in a dedicated Jira Service Management project. Use Simulate for this example, Jira checks for a visible request, or Compare to scan a candidate. Only an administrator applies the native changes. |

## Earlier recording · engine 0.4.0

The private release cut runs 4:25.88 with English narration and captions. It combines the local example, archived Jira evidence and development screens from the earlier rehearsal with production 2.1.0 workbench captures and recorded MCP results. The separate 30-second rehearsal covers the original model and Jira example.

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
| 3:30 | Production workbench | Revision 3 on a second service desk passes 20 model cases. Compare the original General support rule with this revision. |
| 3:39 | Production comparison | The two missing cases return. No Jira regression issues remain after cleanup. |
| 3:48 | Recorded MCP response summary | The client read the policy, checked the old rule and compared it. The two candidate tools flagged the same two missing cases. |
| 3:58 | Comparison evidence | The full 64-character fingerprints matched in the workbench and both MCP results. The screen abbreviates them for readability. |
| 4:07 | Installation instructions | Use the private installation link. Open Queues → Apps → QueueLab → Policy on the dedicated site. Start with guided drafts. |

The local example uses High and Normal. The Cloud batch used Critical and Highest. The Jira comparison screens replay the original exported rows in the app's table component. The evidence covers those test issues at the recorded times. See the [validation log](VALIDATION.md) for the versions, exact scope and cleanup.

The production comparison uses the same rule as the two live MCP calls. The tools were invoked before recording the UI comparison. The video shows their recorded results. Before public release, confirm permission to share the visible material and narration. Verify the public YouTube link while signed out. Keep the installation URL private.
