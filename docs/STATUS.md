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
| P7 MCP | blocked | Three read-only tools deployed to development 2.3.0. Local parity and authorization tests passed. External access is disabled. Production discovery and OAuth calls remain unverified. |
| P8 distribution | blocked | Requires a production sharing link and an independent site administrator. |
| P9 submission | in_progress | [English entry](DEVPOST.md), [test guide](JUDGE_GUIDE.md) and [private walkthrough](DEMO_SCRIPT.md) drafted. The release recording, public video and submission are pending. |

Development 2.5.0 is installed on the single demo site. The reloaded policy uses engine 0.3.1 and passes 28/28 model cases. No current Jira regression is claimed after cleanup. No production release, app sharing or bonus has been asserted.
