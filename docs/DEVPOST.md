# QueueLab

**A queue can keep the exact same ticket count—and lose every customer request in it. QueueLab proves which requests will move, drop, or miss SLAs before you touch Jira.**

**Category** · Apps for Business Teams

**Bonus Track** · Best App with Atlassian MCP (`rovo:mcp` + open-source `SKILL.md`)

**Built with** · Atlassian Forge, Jira Service Management Cloud, Rovo MCP, React 19 Custom UI, TypeScript, Node.js 24, Atlaskit JQL AST & Parser, Jira Cloud REST APIs, Forge KVS

---

## Inspiration

Every support operations team depends on Jira Service Management queues to keep incoming customer work visible. Yet a single JQL edit—or an unrelated Automation or SLA tweak—can silently push real customer requests out of every working queue without raising a single error in Jira.

Real Atlassian Community stories show how painful and invisible these failures are:

- A service desk team had to [export issues to a spreadsheet](https://community.atlassian.com/forums/discussion/2883166/jira-queues-and-issue-reporting-filter-issues) just to figure out why a queue showed fewer tickets than expected—excluding one label had silently hidden every ticket with no labels.
- Another administrator [added an empty-label clause](https://community.atlassian.com/forums/discussion/1852591/jql-for-showing-all-service-requests-in-a-single-queue) to fix missing requests and accidentally pulled resolved tickets back into active queues because of operator precedence.
- In an [onboarding incident](https://community.atlassian.com/forums/discussion/1750581/unable-to-find-new-user-requests-in-unassigned-queue), a new hire needed a laptop shipped early—but an automation rule moved the request into a waiting status while an SLA paused its timer, causing the equipment queue (`running()`) to silently drop the request.

Even worse, **queue counts lie**. Renaming a billing filter from `labels = billing` to `labels = payments` can keep the queue total at **2 before and 2 after**, while both original tickets silently exit and a customer's **"Charged twice"** request vanishes from every team's daily list.

Existing tools inspect tickets only *after* they are already lost, or test only hand-picked sample issues that miss empty labels, unreferenced tags, and cross-configuration collisions. In the spirit of **Build with context. Ship with confidence.**, we built **QueueLab** to give service desk teams complete cross-queue, workflow, SLA, and migration context right inside Jira Service Management—so every filter change ships with deterministic proof.

---

## What it does

QueueLab embeds a full verification and impact-analysis workbench inside the JSM **Queues** sidebar—turning complex JQL, workflow, SLA, and migration checks into clear, actionable decisions.

### 1. Instant One-Click Billing Walkthrough — Leading Straight into Your Live Workbench
Open **Workbench → Run billing example** in any JSM service project—even an empty one—with zero configuration and zero project writes. Follow five realistic requests across five progressive JQL rules:
- Watch **Billing** stay at **2 → 2** while both original requests silently leave and **Charged twice** drops into fallback-only.
- Step through **Try next fix** to see how accepting both labels introduces team overlap, how fixing all five sample requests still misses an unseen `refund` label across all five priorities, and how scoping a priority guard achieves **40/40 passing modeled cases** with **zero side effects outside scope**.
- Click **Back to workbench** anytime to switch seamlessly into your live JSM project—importing real native queues, editing policies in Forge KVS, scanning real Jira issues, and verifying changes against live Jira Cloud APIs.

### 2. Exhaustive Pre-Flight Queue Verification & Guided JQL Repairs
Import your live JSM queues or work in safe drafts. Define explicit team agreements—required business coverage, fallback visibility, mutually exclusive team queues, targeted ownership rules, and pinned Jira regression issues.
- QueueLab exhaustively tests boundary field combinations (including `EMPTY` labels and a synthetic `OTHER` class for unreferenced labels) and pinpoints the exact clauses that excluded a ticket.
- Click **Suggest JQL** to generate a guarded repair candidate, then diff **added and removed tickets, broken team rules, and out-of-scope changes** side by side before touching Jira.

### 3. Cross-Configuration Workflow, Automation & SLA Simulation (`Simulate`)
Catch multi-system collisions before they reach production. In **Simulate**, run an early-shipment laptop request across four controlled branches (**Baseline**, **Change A only**, **Change B only**, and **A + B together**)—proving that neither an automation transition nor an SLA pause drops coverage on its own, yet combining them hides the ticket from every active team queue.
- Compare three repair strategies side by side—including a narrow exception that keeps early shipments visible to the equipment team while preserving the paused SLA clock.
- Track exact business-hours SLA math (e.g., an `Asia/Singapore` Monday–Friday working calendar consuming 15 minutes on Friday, pausing over the weekend, and resuming Monday at 09:30 with 105 working minutes left and a Monday 11:15 deadline).
- Capture a baseline and test configuration shocks—catching a broken recovery transition or a shortened SLA target (`120 min → 10 min` turning into `5 min overdue`) even when queue coverage remains green.

### 4. Request Type & Single-Select Field Migration Previews (`Migrations`)
Before duplicating or renaming a request type—or disabling, renaming, or changing the default of a single-select field—preview the exact blast radius across direct filters, `requestTypesInGroup()`, and underlying work-type filters. QueueLab separates **existing stored option IDs** from **future default creation behavior**, flagging blocked creation or silent queue drift ahead of time.

### 5. Live Jira Cloud Checks & Human-in-the-Loop Safety (`Jira checks` & `Compare`)
Look up any visible issue by key, or run **Compare → Scan issues** across your project without needing issue IDs. QueueLab verifies predictions directly against Jira JQL matching and native JSM queue membership, tracks opt-in test batches with strict identity-guarded cleanup, and **never overwrites native Jira queue filters automatically**—an administrator reviews the verified candidate and applies native edits on their own terms.

### 6. Native Rovo MCP Server & Open-Source Agent Skill (`Best App with Atlassian MCP`)
QueueLab exposes three read-only Forge actions—`queuelab_get_policy`, `queuelab_check_candidate`, and `queuelab_compare_candidate`—through Atlassian's cloud-hosted Rovo MCP server (`rovo:mcp` module + `app.rovo` metadata). Teammates and third-party AI agents (such as Claude Code, Cursor, or VS Code) can inspect saved policies and verify proposed JQL edits against the exact same deterministic engine—returning bit-for-bit identical 64-character SHA-256 `resultFingerprint` values matching the QueueLab UI. We also ship an open-source Agent Skill ([`skills/queuelab-jql-review/SKILL.md`](../skills/queuelab-jql-review/SKILL.md)) so any MCP-compatible agent follows QueueLab's exact fetch → draft → verify → fingerprint-handoff workflow out of the box.

---

## How we built it on Atlassian Forge

- **100% Native Forge, Zero External Servers, Zero Data Egress**: QueueLab runs completely inside Atlassian Forge using the `jiraServiceManagement:queuePage` Custom UI module (React 19 + TypeScript), Node.js 24 Forge functions, and **Forge KVS** for versioned policy storage and per-user fixture records. No external application servers or LLMs sit in the verification path—every check is fast, repeatable, and private within Atlassian's trust boundary.
- **Deterministic Bounded Verification Engine (`packages/engine`, v0.7.1)**: Combines a fast-path JQL parser with `@atlaskit/jql-parser` (3.1.0) / `@atlaskit/jql-ast` (4.3.2) fallback and bounded AST caching. Models referenced labels alongside `EMPTY` and a synthetic `OTHER` class so unreferenced labels (like `billing` or `refund`) are caught automatically. Uses **lossless quotient compression** over observationally equivalent priorities, statuses, and single-select options to check real-world domains cleanly within a 2,048-state budget in under 10 ms locally (median **0.95 ms** at 28 states, **7.99 ms** at 1,792 states).
- **Fail-Closed Trust & Permission Model**: All Jira reads execute as the signed-in user (`asUser()`) via JSM Service Desk, Jira JQL Parse, and Jira JQL Match APIs. Whenever an unsupported predicate (such as `currentUser()`), incomplete field metadata, or concurrent source change occurs, QueueLab **fails closed**—explicitly flagging `Unknown` or requiring a reload rather than silently giving false assurance.
- **Cryptographic Result Parity**: Policy snapshots and comparison verdicts are hashed with SHA-256 (`@noble/hashes`) so UI reviews, exported evidence, and Rovo MCP tool responses can be verified bit-for-bit against the exact policy revision and engine version.

---

## Verified in Jira Service Management Cloud

We deployed QueueLab to Atlassian Forge production (**v2.15.0**, engine **0.7.1**) and validated it directly against live Jira Service Management Cloud sites:

- **2,200 / 2,200 Live JSM Matrix Accuracy (100%)**: Across 20 real JSM Cloud issues and 55 JQL queries per run, QueueLab agreed with Jira on **1,100 / 1,100** cells before the edit and **1,100 / 1,100** after—raising business queue coverage from **12/20 → 20/20** (eliminating all 8 silent gaps), with **0** unintended removals and **4/4** protected VIP requests retained in Priority support. Repeated consistently on a second production JSM Cloud site with a 5-priority schema.
- **530 / 530 Live Production Billing Verification (v2.14.0)**: Executed the full five-rule Billing progression on live JSM Cloud issues, reproducing the exact `2 → 2` member swap where both original issues exit Billing and one drops out of business coverage. The final priority-guarded fix passed **40/40** modeled cases with **0** out-of-scope changes, met **5/5** live Jira membership expectations, achieved **530 / 530** exact query-issue agreements with Jira (0 differences, 0 unknowns), and completed 100% verified cleanup with zero native queue modifications.
- **1,400 / 1,400 Ownership & Fail-Closed Detection**: On a four-queue live experiment (70 queries × 20 issues), QueueLab matched Jira on **1,400 / 1,400** checks while pinpointing **4/4** VIP tickets silently misrouted into the wrong team queue even when overall coverage remained 20/20. On a native `currentUser()` queue, QueueLab accurately flagged predictions `Unknown` and withheld false confirmation.
- **Live Production Rovo MCP Parity (v2.15.0)**: Connected an OAuth MCP client to the production Forge MCP endpoint, ran `queuelab_get_policy`, `queuelab_check_candidate`, and `queuelab_compare_candidate` against a saved production policy, and confirmed exact 64-character SHA-256 `resultFingerprint` parity with the embedded JSM workbench.
- **Comprehensive Automated Suite**: Verified across **144 Vitest tests**, **30 Playwright Chromium E2E tests** (390 px to 1,280 px viewports, retries, error recovery, and offline synthetic mode), **468,360** cached-vs-direct engine equivalence checks, **2,816** simulation batch checks, and **5,000+** business-calendar SLA clock verifications.

---

## Challenges we ran into

- **JQL's subtle empty-value and exclusion traps**: In Jira JQL, `labels != VIP` or `NOT IN` silently excludes unlabeled tickets—and naive sample testing misses unseen tags entirely. Designing an explicit `EMPTY` + `OTHER` label abstraction captured every real JQL corner case while keeping generated counterexamples concrete and readable for non-technical support leads.
- **Preventing state-space explosion inside Forge**: Combining priorities, labels, workflow statuses, and custom single-select options quickly outgrows naïve enumeration. Building lossless quotient compression over observationally equivalent field values kept exhaustive checking sound and sub-10 ms within Forge's runtime limits.
- **Handling Forge KVS eventual consistency across tabs**: When an admin manages test fixtures across multiple open browser tabs, KVS query indexes can briefly lag behind deletes. We implemented pre-creation title reservations, key-level record rechecks, and deletion receipts so cleanup and recovery remain deterministic across tabs.
- **Designing safe human-in-the-loop operations**: Because production service desk queues are mission-critical, we intentionally separated QueueLab drafts from native Jira filters—building reload-and-recheck diffing and cryptographic fingerprints so teams verify every edit safely before saving in Jira.

---

## Accomplishments that we're proud of

- **Making formal verification accessible in one click**: Support leads don't need to know anything about model checking—they click **Run billing example**, immediately see **"Charged twice"** vanish while the queue count stays at 2, and step straight to a verified fix.
- **100% prediction fidelity on live Jira Cloud**: Thousands of live JSM Cloud query-issue comparisons (2,200 + 530 + 1,400) matched Jira with **zero mismatches**, proving our TypeScript JQL engine faithfully mirrors live Jira semantics.
- **Complete Atlassian Forge + Rovo MCP integration with zero egress**: Delivering a full live JSM workbench, workflow/SLA simulation, migration impact analysis, live Jira verification, SHA-256-matched Rovo MCP tools, and an open-source third-party `SKILL.md` entirely inside Forge without a single external server.

---

## What we learned

- **Valid JQL is not valid routing**: Syntactically valid queries break service agreements every day when they collide with empty labels, unreferenced tags, or paused SLA timers.
- **Query accuracy and team ownership are distinct checks**: Jira faithfully executes a flawed rule—modeling explicit team coverage, exclusivity, and ownership agreements separately from JQL execution is what exposes silent drops before customers notice.
- **Fail-closed UX builds admin trust**: Explicitly marking unsupported predicates as `Unknown`—instead of guessing—turns a verification tool into something service desk leads can actually rely on for production changes.

---

## What's next for QueueLab

- **Expanded Jira Field & JQL Coverage**: Extending native domain modeling to multi-select custom fields, Components, and richer workflow and resolution conditions.
- **Multi-Cycle SLA & Deeper Jira Automation Support**: Expanding the cross-configuration simulator to cover multi-cycle SLAs, broader Jira Automation rule imports, and multi-timezone calendars.
- **Team Regression Suites & Atlassian Marketplace**: Adding collaborative policy review workflows, automated drift detection when native JSM queues change, and full Atlassian Marketplace distribution for Jira Service Management Cloud teams.
