# QueueLab validation log

Dates use UTC+8. Local assertions and live observations are recorded separately. No API tokens, tenant IDs or user profiles are needed to reproduce these steps.

## 2026-12-15 · Production 2.11.0, engine 0.7.0

Both existing production installations reported up to date after deployment. The private Sharing link recognized both as already installed. This check did not exercise a new installation. The following observations use the final build on one dedicated service project.

On one full reload, Jira started requesting the embedded page 50.9 seconds after navigation. The workbench was visible by 69.9 seconds. Three subsequent visits from **All open** in the same loaded tab showed the saved results within 7.5, 11.4 and 10.7 seconds. These are upper bounds from browser checks on one site. The warm visits do not predict first-open performance.

### Live queue checks

Five temporary Jira issues shared one work type and one priority. The [billing walkthrough](JUDGE_GUIDE.md#optional-controlled-checks-in-an-authorized-test-project) used two exclusive business drafts and a fallback. All comparisons were unsaved. The first column describes the Billing rule within the project, type and unresolved scope. Urgent always selected the urgent label.

| Billing rule | Live Billing count | Observations |
| --- | --- | --- |
| Replace billing with payments | 2 → 2 | Two left and two entered. One new gap, one restored request, one overlap and one existing gap. |
| Accept either label | 2 → 4 | No new gap. One existing gap and two overlaps. |
| Accept empty labels or either label without urgent | 2 → 3 | One business queue per issue. The model still found a gap for other labels at each of five priorities and 14 changes outside the selected scope or field values. |
| Accept empty labels or any non-urgent label set | 2 → 3 | One business queue per issue. Zero modeled failures in scope. Eight cases still changed outside it. |
| Use the preceding rule for the five priority IDs and retain the original rule for other or empty priorities | 2 → 3 | All five Jira expectations and 40 model cases passed. Zero modeled changes outside scope. |

Before and after the repair, 53 JQL queries across five issues produced 265 comparisons per run, with zero differences and zero unknowns each time. The unchanged native **All open** list agreed on all five. The app reported no visible SLA cycles for the checked issue. Migration checks found no visible request types on these five directly created issues, kept request type impact unknown and included all five in the field check.

After discarding edits, the app reported all five issues deleted. The refreshed ledger was empty. Each ID returned HTTP 404 and the completed ID search returned no matches. The three native filters were unchanged. The saved policy remained at revision 3 with 20 of 20 model cases passing and no Jira regression samples.

### Modeled and local checks

In the production simulator the narrow exception covered C1 while the clock stayed paused. Reducing the target from 120 to 10 minutes changed 105 minutes left to five minutes overdue. A missing calendar gave **Unknown**. Restoring both settings gave **Unchanged**. These results describe the built-in model. No native SLA, automation, transition, portal group or field option was changed.

ESLint, type checking, build, Forge lint, 136 automated tests and 19 Playwright tests passed. Separate local checks exercised 1,408 simulation combinations and compared 12,000 generated calendar cases with a second calculation. Three browser profiles with simulated read-only Jira data and no saved policy completed the first walkthrough at widths of 1,280, 1,000 and 390 pixels. These checks provide no independent user feedback.

## 2026-12-14 · Plan 2.1, engine 0.5.0

The candidate was built from the working tree based on `bfbcee5`. Forge lint passed and the existing development environment received 2.12.0, then 2.13.0 with the final timing and evidence export changes. No production deployment, Jira writes or shared policy saves were made during this check.

| Check | Observation |
| --- | --- |
| Local | ESLint, TypeScript and production build passed. Vitest passed 124 tests across five files. Playwright passed 14 tests. A separate browser probe with simulated Jira responses confirmed that evidence export reads again and keeps an unknown SLA unverified. |
| Simulated Jira | The five billing cases exchanged both queue members while keeping the total at two. The union repair left the existing empty-label gap. Tests also covered a 53rd queue, incomplete matches, actor changes and stale native evidence. |
| Development UI | A previously open Jira session first showed the older navigation. A refresh on 2.12.0 encountered a module fetch error once. Retry and reopening through a native queue succeeded. The final 2.13.0 reload loaded the same main, Simulation and Migrations assets as the local build (`main-BYTsQWsl.js`, `Simulation-P8VUC-fq.js`, `Migrations-BeJAymEF.js`). |
| Model in the embedded app | Only A + B lost C1 coverage in the original example. The narrow repair restored coverage with the SLA paused. Recovery showed 105 minutes left and a due time of Monday 11:15 in Singapore. These events were simulated. |
| Current Jira reads | The signed-in user could see three native queues. Both new pages read the onboarding request type. The project search returned no issues. Scanning General support without IDs returned an explicit warning that coverage could not be assessed. |

No populated issue lookup, native edit, field migration, portal submission or SLA replay was validated against live requests on this version. There is no current accuracy estimate. The scan uses one work type and creation window at a time. The migration preview accepts one representative issue. The simulator models one SLA cycle, a daily working interval in Singapore or UTC and up to two additional rules with a 24-evaluation limit per trigger chain. JSON import covers simple creation rules with JQL and a transition or priority assignment. Historical configurations, live recalculation of existing cycles and unrestricted automation remain outside this evidence.

## 2026-12-13 · Production sharing and the 0.4.0 engine

The first production deployment, 2.0.0 at `c6bff50`, was installed through the same Sharing link on two new JSM Cloud sites. The link stays private. A separate agent operated the second installation with a distinct Atlassian account outside the Forge contributor list. Both accounts were controlled by one person.

| Site and actor | Live observations |
| --- | --- |
| Site administrator with Forge access | Three native queues, five priorities, 18 of 20 guided cases initially passing and 20 of 20 after revision. A custom four-queue edit produced two ownership failures in 40 cases. |
| Same site, 20 managed test issues | Across 55 queries per issue, the original export and the revised on-screen matrix each had 1,100 agreements. Jira fields were read back unchanged. Business coverage increased from 12 to 20. All four protected VIP issues stayed in Priority support. No native queue was edited. |
| Cleanup | All 20 registered issues had deletion receipts. The ledger had no active rows, a project search was empty and a separate read of every ID returned 404 with project access intact. The saved revision retained no test issue expectations. |
| Non-contributor administrator | Installation succeeded. The first embedded connection needed a full Jira tab refresh. Four native queues appeared. Guided drafts passed 18 of 20 cases and an edited policy passed 38 of 40 with the expected ownership failures. No shared save or issue writes. Project issue counts were zero before and after. |

The non-contributor test covers installation and a clean project. The full issue lifecycle was observed separately on the first production site. Neither site was uninstalled.

The integrated release at [`163c2f9`](https://github.com/kanzaler123/QueueLab/commit/163c2f98cb2d28fbd8eebff2c1f48929d35f43dd) passed 108 automated tests, eight Playwright tests, lint, type checking, the production build and Forge lint. [Clean Linux CI](https://github.com/kanzaler123/QueueLab/actions/runs/49084313539) repeated the npm checks. A 50-queue report with 1,024 states exceeded 4.8 MB uncompressed. The client decoded every trace and all four failures. Simulations covered a lost cleanup receipt, inaccessible issues, continued batch cleanup, connection recovery and candidate retention after editing samples. The outage and storage failures were simulated locally.

Engine 0.4.0 replayed six archived Jira observations from the development and first production sites. Of 6,960 cells, 6,940 agreed and 20 remained unknown for the native current-user query. There were no disagreements. The revised production replay used the recorded matrix, original field snapshots and verified unchanged issue order. This replay did not call Jira or exercise the new JQL operators against live issues.

Development 2.7.0 loaded saved revision 4 with 28 of 28 model cases passing. Additional status metadata prompted a review of the saved domain. Production 2.1.0 was deployed with the existing sharing configuration. The first production site's Connected apps page showed 2.1.0 as up to date.

### Production MCP checks

A temporary local client used OAuth with PKCE and the app-specific Forge MCP endpoint on the first production site. The consent screen showed Read and Search. The client discovered and invoked all three tools. `queuelab_get_policy` returned saved revision 3, engine 0.4.0 and three queues. The candidate restored the original General support filter for comparison only.

`queuelab_check_candidate` and `queuelab_compare_candidate` returned identical result fingerprints, two failing model cases and `safe: false`. The comparison removed two model cases, added none and reported zero changes outside the scope. Both tools reported zero observed issues and `NOT_CHECKED`. The client requested revocation of both tokens, received HTTP 200 for each request and exited. Administration showed external access disabled after the test.

After a page refresh, Administration still showed external exposure disabled. The production workbench loaded revision 3 with 20 of 20 passing model cases. Comparing the identical old filter in the UI produced the same 64-character fingerprint as both tools, two new failures and no changes outside the scope. The missing cases had the first priority with empty labels or only unreferenced labels. Copy and apply stayed disabled. No policy or native filter was saved.

Direct navigation sometimes left Jira showing loading bars with a zero-height embedded frame. The console reported a Forge readiness failure. Opening a native queue first and reselecting QueueLab from the sidebar restored the production workbench. The app cannot display a recovery button while Jira hides the frame.

### Connection recovery and release materials

Commit `9cdd5ae` added one automatic reload of the app frame on an initial Forge readiness error. The per-tab retry flag clears when the project loads. The [CI run](https://github.com/kanzaler123/QueueLab/actions/runs/49088038361) passed. Playwright simulated two consecutive failures, confirmed the retry stopped and recovered using the manual button. Development 2.8.0 and production 2.2.0 were deployed. A stalled host page or an undelivered script can prevent the retry from running.

On the first production site a fresh tab reload fetched the 2.2.0 script (`index-DKKnd_Tz.js`) but the frame stayed at zero height after a handshake timeout. Opening **All open** and then **QueueLab** in the sidebar loaded the same script and displayed revision 3. **Run check** passed 20 of 20 model cases. The saved metadata warning remained because the policy was not saved again. There were no regression samples and Jira remained unverified. No issues were created or deleted during this recheck.

The private English release video runs 265.88 seconds at 1920 × 1080, 25 fps. The audio stream has the same duration. Decoding, timing and sampled frames were checked, including the production workbench, tool summary, comparison fingerprints and private installation instructions. The recording uses production 2.1.0 for the UI and MCP comparison. No public video or Devpost submission was made.

## 2026-12-13 · Integrated baseline

Local main at `4e1240d` includes the model, Jira adapter, resolver and UI. The Playwright configuration was exercised in the working tree before its first commit.

| Command or check | Result | Scope |
| --- | --- | --- |
| `npm run build` | Passed | TypeScript, Vite Custom UI and Node 24 resolver bundle |
| `npm run lint` | Passed | ESLint, including the tests |
| `npm test` | 83 passed | 51 model, 17 adapter, 11 resolver and 4 oracle tests. All external responses are simulated. |
| `npm run test:e2e` | 4 passed | Local Chromium, synthetic preview only |
| `npm audit` | 0 findings | npm registry check of the installed dependency graph on this date |
| Separate local checkout | Passed | Offline clean install with lifecycle scripts disabled, tests, build and manifest validation. The unregistered manifest used a temporary validation ID in this check only. |

The synthetic guided policy shows two successful samples, eight model states and two fallback-only failures. Applying the suggested General support draft resolves both in the model. The exported run explicitly reports `NOT_CHECKED` for Jira. A separate policy tests `labels IN (backup, customer)` and `labels IS EMPTY` against an unrelated label. Unsupported predicates stay unresolved.

## 2026-12-13 · Forge development installation

The signed-in account was verified by `forge whoami` using Forge CLI 16.1.0 on Node 24.24.0. The CLI provisioned a dedicated demo site and reported it active through 2027-03-12. The owner approved a dedicated developer space and registration. The Forge-assigned application ID replaced the offline placeholder in the manifest.

From `apps/forge`, `forge lint` returned no issues. `forge deploy --environment development` uploaded and validated version 2.0.0. `forge install --environment development --product jira --site <demo-host>` completed. `forge install list` showed the single developer demo installation as up to date, major version 2. No production version was deployed.

## 2026-12-13 · First real JSM matrix

One restricted Basic IT service management project on the provisioned demo site was used. The agent had browse, administer, create and delete rights. The project and service desk IDs differed. A fresh Forge page listed three native queues. After the owner approved a 20-issue run, the app displayed the target, issue type and every combination. It registered all 20 issues in one batch. The issue type was [System] Service request. See the [test guide](JUDGE_GUIDE.md) and [oracle protocol](SEMANTICS.md).

| Browser export in development 2.0.0 | UTC time | Cells | Differences | Unknown | Meaning |
| --- | --- | ---: | ---: | ---: | --- |
| Native, initial | Dec 12 19:09:09 | 840 | 0 | 60 | All 38 probes and the scope agreed. Three unsupported native predicates kept the entire matrix unconfirmed. |
| Guided drafts, before | Dec 12 19:16:37 | 880 | 0 | 0 | Four priority members and eight general members. Eight issues matched only the fallback. |
| Guided drafts, first candidate | Dec 12 19:22:22 | 880 | 0 | 0 | All eight gaps closed, no removal, all four protected members retained. |

The initial native queries returned 20 All open, zero Assigned to me and zero Open tasks matches. The JSM queue membership comparison reported no disagreements. The model lacked resolution and other issue type handling in the initial run. Independent, read-only Jira checks then verified all 20 status and resolution readbacks, by-name and by-ID predicates, the Unresolved alias, negative cases, and a separate Task type. One status and a null resolution do not establish general workflow reachability.

The guided policy was saved at revision 1 in KVS. Two model states failed out of 28 (seven priorities times four label classes). The issue-level tests required the first empty-label issue to enter General support, and a VIP issue to enter Priority support and stay outside General support. Only the first expectation failed before the edit. The proposed draft passed all three and all 28 model states. A separate comparison of the two JSON exports joined by issue ID, checked matching read-back fields and native fingerprints and confirmed that only the intended eight issues changed.

The first candidate was kept in the test tab only. A subsequent review found that empty priority could enter the new branch despite being excluded from the configured model. Commit `1728610` checks this case even in the selected project and restricts generated branches to the modeled values. It also adds workflow probes and links a confirmed real issue to its matching abstract case. The revised local build passed 88 tests, ESLint, type checking and five Chromium scenarios.

## 2026-12-13 · Revised JSM comparison

Development 2.1.0 used engine 0.2.0 at `1728610`. Fields, issue IDs, source fingerprints and the 20 distinct test combinations matched between exports. Each comparison used 49 probes, one scope, two target conditions and three draft queues. The third run also included three native observers.

| Export | Dec 12 UTC | Local and Jira agree | Differences | Unknown |
| --- | --- | ---: | ---: | ---: |
| Original rules, based on revision 1 | 19:27:54 | 1,100 | 0 | 0 |
| Revised General support draft, based on revision 2 | 19:35:45 | 1,100 | 0 | 0 |
| Revision 3 plus native observers | 19:40:25 | 1,140 | 0 | 20 |

Running Jira checks on the Critical / OTHER witness identified an actual matching issue. Revision 2 added the three real issue expectations and reproduced the original failure after reload. Revision 3 saved the corrected draft. It passed 28 of 28 model cases and all three issue expectations. The before/after oracle exports show General support changing from 8 to 16 actual members, Priority support retaining its 4 VIP members, and the fallback still matching all 20. No removals or overlapping business memberships occurred. Only the QueueLab policy was saved. No native queue was edited.

The three native queues also agreed with Jira's queue API. The 20 unknowns are all local predictions for Assigned to me, which uses `currentUser()`. Jira returned zero for that query in this session. The whole mixed matrix stayed unverified. No error or missing cell was treated as a match.

The editor's sticky controls could cover import controls in the JSM frame. A click intended for Include saved the already checked candidate as revision 3. The saved version contained three drafts and no imported queues. The save buttons now follow the form in normal flow. Saving also reads the policy back, refreshes notices and compares the saved and returned fingerprints before checking.

## 2026-12-13 · Single-select investigation and local limits

Before enabling single-select predicates, the test project returned 26 of 26 create fields, including three standard single-select fields with four options each. Read-only Jira checks on the original batch found Medium urgency for all 20 and empty Impact and Pending reason. Urgency by ID, name and lower-case name matched all 20. NOT IN excluding two other options matched all 20. Excluding the current value matched zero. An empty Impact matched neither equality nor exclusion, including NOT IN. No issue was updated. The project did not provide a positive component or multi-select case.

The updated local build passed 92 tests, five Chromium scenarios, type checking and ESLint. Development 2.2.0 passed Forge lint, deployed and was reported up to date on the same demo installation.

The following local measurements used the original seven-priority guided model with the two membership targets, exclusive business pair and fallback. The larger inputs added one observer with `labels IN (extra0, …)` and distinct literals. Run `check(policy)` four times to warm up, then time 25 synchronous calls with `performance.now()`. Sort in ascending order and take the 13th and 24th readings. Node 24.18.0 on Windows x64, bundled engine 0.3.0, no browser, Forge or network latency.

| Additional labels | Bound | Explored | Result | Median | p95 |
| ---: | ---: | ---: | --- | ---: | ---: |
| 0 | 28 | 28 | FAIL_MODEL | 0.95 ms | 1.29 ms |
| 6 | 1,792 | 1,792 | FAIL_MODEL | 7.99 ms | 9.51 ms |
| 7 | 3,584 | 2,048 | UNKNOWN | 7.03 ms | 8.48 ms |

These are observations for one policy on one machine. A truncated scan can finish faster while providing less evidence.

## 2026-12-13 · Independent four-queue edit

In the 2.2.0 JSM page, a temporary fourth business draft took Critical VIP cases with empty Impact and Medium or empty Urgency. The Priority support draft kept the remaining VIP cases. Neither the two original targets nor the fallback changed. The edit ran with **Check without saving**.

The model checked 7 priorities × 4 label classes × 5 Urgency values × 5 Impact values. Four of 700 states failed the positive membership target. The protected VIP issue also failed its saved expectation. At Dec 12 19:52:25 UTC the new export contained 70 queries × 20 issues. All 1,400 predictions agreed with Jira. All 20 issues had business coverage, but all four VIP issues entered Urgency review instead of Priority support. The export matched the original IDs, base fields and native fingerprint. A fresh tab still showed the saved three drafts and 28/28 passing cases.

## 2026-12-13 · Cleanup on development 2.2.0

At `9b47ee7`, revision 4 was saved and read back with the three corrected QueueLab drafts, both VIP subgroup targets and no temporary regression issue expectations. The reloaded model passed 28/28 and the Jira regression status was unverified, as expected with no selected issues.

The exported cleanup list matched all 20 original IDs and keys, project, issue type, requested priorities, labels and unique title markers. After reviewing the exact list in the workbench, one batch was deleted. The UI returned 20 deleted keys and no active records. At Dec 12 19:57:14 UTC, while Browse Projects and Delete Issues were still granted, the enhanced search restricted to that project and those 20 IDs returned HTTP 200 with zero matches and a final page. A separate bulk fetch of the same IDs returned HTTP 200 with zero issues. Reloading the project confirmed the empty active ledger.

The demo project, installation and saved QueueLab policy remain available. The ledger retains deletion receipts and prior policy revisions can retain numeric test IDs. Local exports contain identifiers. They stay out of Git.

## 2026-12-13 · Optional MCP and shared comparison

The development 2.3.0 build passed 95 local tests, five Chromium scenarios, ESLint, type checking, bundling and Forge lint. Simulated Jira and KVS responses verified identical result fingerprints from the workbench resolver and both candidate actions, protected project access, stale inputs, unsupported predicates and no test creation or deletion. The first upload failed during TLS negotiation. The deployment list showed no new version. A retry succeeded and the installation was up to date.

In the JSM workbench, revision 4 still passed 28/28. Previewing the old General support filter showed two model removals, two failures, no outside-scope changes and zero observed issues. Jira remained unverified and the change was disabled. The evidence panel showed a comparison fingerprint. The administration page identified the installation as Development 2.3.0 with external MCP access disabled. No external authorization, tool discovery, production deployment or live MCP call was performed. The [optional test procedure](JUDGE_GUIDE.md#optional-mcp-check) remains open.

## 2026-12-13 · Evidence checks after cleanup

Three local assertions first reproduced missing queue identity in matrix rows, a locally passing candidate rejected by Jira parse and missing observed changes in a truncated single-select comparison. All three passed after the fixes. The suite passed 96 tests and five Chromium scenarios, ESLint, type checking and both builds. A separate Chromium rendering of two same-name rows verified distinct Jira and Draft labels in the comparison table and role information in the selected detail.

An initial Forge lint request failed to fetch. The retry passed and the CLI deployed development 2.4.0 to the same installation. After a full page reload, the workbench showed engine 0.3.1, revision 4, 28/28 in scope, zero samples and Jira unverified. The import panel still showed three native queues. The earlier Jira matrices were preserved. No new test issues were created.

## 2026-12-13 · Offline release rehearsals

At `bcd91aa`, engine 0.3.1 re-evaluated the four archived matrices from development 2.1.0 and 2.2.0. The check reconstructed the guided policy, matched the original sequence of names and queries, and compared every issue ID, local answer and recorded Jira answer. Across 4,760 cells it reproduced 4,740 agreements and the same 20 unknowns. The suggested JQL matched the corrected export exactly. The difference remained two added model cases, zero removals, zero new failures and zero changes outside scope. No new Cloud queries were used in this replay.

An isolated Chromium run used the React app, the bundled resolver and an in-memory substitute for the Forge bridge, Jira responses and KVS. It started with empty storage, different project and desk IDs, a Chinese issue type and French priority labels. Query responses used the recorded rows with remapped identifiers. A read-only first check left storage untouched. A simulated lost response after the twentieth creation was recovered by ID without creating a duplicate. The browser checked both matrices, added three expectations, compared, saved and reloaded the correction. A simulated deletion denial after four successful deletions left 16 records. After access returned only those 16 needed cleanup. A reader could not save or preview creation. Removing browse access suppressed the previous pass and showed an error. This is a local recovery and configuration test. Independent site installation remains unverified.

The portable synthetic HTML ran offline at 1,440 and 390 CSS pixels. Both widths allowed case selection, candidate comparison, draft application, JSON export and save/reload. The export recorded `NOT_CHECKED` for Jira. No network requests or console errors occurred. The private Chinese report was checked separately with four recorded matrices and per-issue details.

The two private [English rehearsals](DEMO_SCRIPT.md) include captions and local synthesized narration. The 1,920 × 1,080 H.264 video and AAC streams run 30.00 seconds (750 frames) and 228.52 seconds (5,713 frames) at 25 fps. Both were decoded and sampled for visual review. The source labels distinguish local examples, installed development screens and archived Cloud evidence. No public upload, sharing link or submission was made.

## 2026-12-13 · Cleanup across tabs

An offline browser test found that a tab could still list an issue after another tab deleted it. Requesting receipts alone still failed when the simulated KVS query returned the old creation record. At `b84dace` the resolver also reads apparently active records by key. With the delayed index, refreshing retained the other 19 records and removed the deleted ID, its stale matrix and its entry in the cleanup export. The simulated fresh-site run also passed, including the interrupted cleanup. The test suite passed 97 Vitest and five Playwright cases, ESLint, type checking, build and Forge lint.

The CLI deployed development 2.5.0 and reported the only Jira installation up to date. After reloading, the embedded page served `index-DLElwB1C.js`, matching the local build. Revision 4 passed 28 of 28 model cases and displayed **Jira unverified**. Using **Refresh** in **Jira checks** confirmed no active registrations. This deployment check created no issues and changed no native queues.

## 2026-12-13 · Rechecking a native edit and exporting linked cases

An offline browser run added a native queue and a fourth regression expectation without saving either change to QueueLab. The earlier reload discarded both, reported a mismatch despite identical JQL and displayed a passing result for the older policy. At `e4203d3` the same simulated Jira edit preserved the working name, role and all four expectations. The resolver loaded and checked the policy without saving. A different returned JQL and a separate change to the priority metadata each prevented a passing result. No native queue was edited in Cloud.

Two more browser reproductions initially lost the issue link during export and selected the first issue after verifying a second. After the fix, **Add expectation** used the second ID. Exports with one and two linked failures rechecked Jira and retained the confirmed IDs in both the states and the counterexamples. Saved regressions stayed unverified with zero samples. Three separate tests prevented a download after lost access, changed fixture fields and an issue that still matched its refreshed queries but no longer represented the original case. All used local scripted responses.

The full suite passed 97 Vitest cases, five Playwright scenarios, ESLint, type checking and build. The rebuilt portable page passed the offline workflow at 1,440 and 390 CSS pixels.

Forge lint passed and development 2.6.0 deployed to the same demo installation. The reloaded Jira page served the local build's `index-U1PmkSVY.js`. Saved revision 4 showed 28/28 model cases passing, no samples, Jira unverified and no active test issues. No further Cloud fixtures were created.
