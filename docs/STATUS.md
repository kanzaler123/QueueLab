# QueueLab delivery status

2026-12-13 UTC+8. The [plan](../QueueLab_PLAN.md) defines the gates. The [validation log](VALIDATION.md) separates local checks from Cloud observations.

| Package | Status | Evidence / next action |
| --- | --- | --- |
| P0 Forge / oracle | done | Development 2.1.0, three native queues, 20 real cases. Both 1,100-cell guided runs agreed. The mixed run explicitly withheld confirmation for an unsupported observer. |
| P1 model | done | Finite label sets, metadata, workflow scope, targets and explicit exclusivity. See [language and observed limits](SEMANTICS.md). |
| P2 Jira | in_progress | One real batch, readback and stable matches verified. Negative permission and recovery cases use simulated responses. Verify final deletion and ledger. |
| P3 storage | done | Three revisions saved in the test project, including a reload with a failing regression. Version conflicts and lost permissions tested locally. |
| P4 workbench | in_progress | Actual JSM import, confirmed witness and editor exercised. Retest save controls in the embedded page. |
| P5 candidates | done | Eight real additions, zero removals, four protected VIP issues, all 28 model cases passing for the revised draft. Native editing remains manual. |
| P6 fields | in_progress | Test single-select context, additional queue rules and the measured enumeration limit. |
| P7 MCP | in_progress | Read-only tools require the same checks and an authenticated client for acceptance. |
| P8 distribution | blocked | Requires a production sharing link and an independent site administrator. |
| P9 submission | in_progress | [Test guide](JUDGE_GUIDE.md) and [demo outline](DEMO_SCRIPT.md) drafted. Public video, listing and submission remain outside development deployment. |

Only a development installation exists. No release, app sharing or Bonus has been asserted.
