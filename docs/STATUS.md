# QueueLab delivery status

2026-12-13 UTC+8. The [plan](../QueueLab_PLAN.md) defines the gates. The [validation log](VALIDATION.md) separates local checks from Cloud observations.

| Package | Status | Evidence / next action |
| --- | --- | --- |
| P0 Forge / oracle | done | Development 2.1.0, three native queues, 20 real cases. Both 1,100-cell guided runs agreed. The mixed run explicitly withheld confirmation for an unsupported observer. |
| P1 model | done | Finite label sets, metadata, workflow scope, targets and explicit exclusivity. See [language and observed limits](SEMANTICS.md). |
| P2 Jira | done | All 20 registered test issues deleted after verification. The reloaded ledger, exact-ID search and batch read were empty. Permission failures, recovery and delayed cleanup across tabs were simulated. |
| P3 storage | done | Four saved revisions, including a failing regression and a corrected policy. Revision 4 removes the temporary ID expectations. Version conflicts and lost permissions tested locally. |
| P4 workbench | done | Actual JSM import, confirmed witness, four-queue edit, save, reload and cleanup in the embedded workbench. |
| P5 candidates | done | Eight real additions, zero removals, four protected VIP issues, all 28 model cases passing for the revised draft. Native editing remains manual. |
| P6 fields | blocked | Single-select and four-queue cases verified in development 2.2.0. Enumeration benchmark recorded. A positive multi-select or component example would require data outside the approved batch. |
| P7 MCP | live tools verified | A temporary OAuth client discovered and called all three read-only tools on production 2.1.0. Check and compare agreed on two new failures. External access was switched off after the test. |
| P8 distribution | partially verified | Two production Sharing installs. A non-contributor administrator tested an empty site. A separate site covered 20 real test issues and cleanup. Both accounts belong to one operator. |
| P9 submission | in_progress | [English entry](DEVPOST.md), [test guide](JUDGE_GUIDE.md), [video outline](DEMO_SCRIPT.md) and a private 4:25.88 video prepared. Public YouTube upload and Devpost submission are pending. |

Development 2.8.0 and production 2.2.0 use engine 0.4.0 at `9cdd5ae`. The last change adds one retry for a failed initial Jira connection. Direct navigation can still stall before the app appears. Open a native queue, then select QueueLab in the sidebar. The installation link is shared privately. No current Jira regression is claimed after cleanup.
