# QueueLab delivery status

## 2026-12-15 · Production 2.11.0

Both existing production installations are up to date. The [test guide](JUDGE_GUIDE.md) starts with a walkthrough that needs no project writes. The [entry draft](DEVPOST.md) and [validation log](VALIDATION.md) distinguish the live queue test from the modeled onboarding example.

On a dedicated site, the Billing draft lost both members and gained two others. One request lost business coverage. The revised draft passed 40 modeled cases and five live membership checks. All five temporary issues were deleted and the saved policy and native filters were left unchanged.

The Sharing link recognized both existing installations. A fresh installation of this build and an independent user trial remain unverified. Jira startup time varied. Native automation, SLA behavior and portal changes still need a separately configured test. No public entry has been submitted.

## 2026-12-14 · Plan 2.1 development candidate

Forge development **2.13.0** runs engine **0.5.0**. The [validation log](VALIDATION.md) separates local checks from read-only Cloud observations. Production and external sharing were unchanged.

| Area | Evidence and remaining work |
| --- | --- |
| Diagnosis and comparison | Issue lookup, per-ID scans, multiple filter drafts, billing cases and native rechecks have local coverage. The development project had no visible issues. A populated scan and manual save, recheck and rollback remain open. |
| Migrations | Request types loaded from Jira. Copy, group and single-select effects use modeled examples or a representative issue. Portal submissions and option changes still need controlled validation. |
| Simulation | Four branches, three repairs, eight controls and the Singapore clock run in the embedded workbench. A browser draft retains one expectation. Native transitions, automation, SLA cycles, recovery and branch agreement still need fresh test requests. |
| Release | [Test guide](JUDGE_GUIDE.md), [English entry](DEVPOST.md) and [private 3:06 demonstration](DEMO_SCRIPT.md) prepared. The recording shows modeled cases. |

Before publication, obtain approval for production and test writes, verify the candidate through the private Sharing link on a fresh site with a non-contributor, and record false positives, misses, unknowns and configuration effort with an independent team. Keep the installation URL in the private submission field. Verify rights, entrant details, eligibility and a signed-out public YouTube viewing before submitting. Leave MCP claims out unless verified again on the candidate. See the [competition rules](https://codegeist2026.devpost.com/rules).

## 2026-12-13 · Previous release

The [plan](../QueueLab_PLAN.md) defines the gates. The following results belong to the earlier builds.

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
