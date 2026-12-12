# QueueLab delivery status

2026-12-13 UTC+8. The [plan](../QueueLab_PLAN.md) defines the gates. The [validation log](VALIDATION.md) separates local checks from Cloud observations.

| Package | Status | Evidence / next action |
| --- | --- | --- |
| P0 Forge / oracle | in_progress | Forge login, registration, official lint, development deployment and installation on the new demo site succeeded. Read the dedicated JSM project's queues and compare the same real issues locally and in Jira. |
| P1 model | in_progress | Finite label sets, priority mapping, scope, targets, explicit exclusivity and incomplete results tested locally. Verify the provisional semantics on Jira. |
| P2 Jira | in_progress | Actor-scoped reads, pagination, stable matches, fixture reservation, recovery and cleanup tested with simulated responses. Exercise the live adapter and verify permissions. |
| P3 storage | in_progress | Versioned policies and source checks implemented. Exercise KVS saves and reload in the installation. |
| P4 workbench | in_progress | Browser tests pass for the synthetic model. Check the same interface in a JSM queue page. |
| P5 candidates | in_progress | Local changes are checked for scope and membership. Verify a candidate on affected real issues and protected examples. |
| P6 fields | blocked | A field needs live context and an independent oracle result before inclusion. |
| P7 MCP | blocked | Requires the core acceptance checks. |
| P8 distribution | blocked | Requires a production sharing link and an independent site administrator. |
| P9 submission | in_progress | [Test guide](JUDGE_GUIDE.md) and [demo outline](DEMO_SCRIPT.md) drafted. Public video, listing and submission remain outside development deployment. |

Only a development installation exists. No release, app sharing or Bonus has been asserted.
