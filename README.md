# QueueLab

**Catch silently dropped Jira Service Management tickets before you save a single queue filter.**

**[Watch the QueueLab demo on YouTube (2:53)](https://youtu.be/ORG-eGWtiLc)**

A Jira queue can keep the exact same ticket count—**2 before, 2 after**—and still make a customer's urgent **"Charged twice"** request vanish from every support team's daily list.

**QueueLab** is a native **Atlassian Forge** app for **Jira Service Management Cloud** built for [Codegeist 2026](https://codegeist2026.devpost.com/) (*"Build with context. Ship with confidence."*) in the **Apps for Business Teams** category and targeting the **Best App with Atlassian MCP** bonus track. Living directly inside your JSM **Queues** sidebar, it gives support teams full cross-queue, workflow, SLA, and migration context so they can ship every filter change with confidence—combining deterministic JQL pre-flight verification, workflow & SLA simulation, request-type/field migration previews, live Jira Cloud checking, and **Rovo MCP** tools with **zero external servers** and **zero automatic writes** to your native queues.

[Why QueueLab](#why-queuelab) · [2-Minute Demo](#try-it-in-2-minutes) · [Key Capabilities](#key-capabilities) · [Verified in Jira Cloud](#verified-in-jira-service-management-cloud) · [MCP Agent Skill](skills/queuelab-jql-review/SKILL.md) · [Judge Guide](docs/JUDGE_GUIDE.md) · [Devpost Entry](docs/DEVPOST.md)

---

## Why QueueLab

Support teams rely on Jira Service Management queues to make sure every customer request lands in front of the right responder. In practice, a valid JQL edit—or a seemingly harmless Automation or SLA change—can silently drop tickets into a fallback list that nobody triages every hour.

Consider a **High** priority customer request labeled only `billing`:

| Queue | Filter | Appears in queue? |
| --- | --- | --- |
| **Priority support** | High priority and labeled `VIP` | No — lacks the `VIP` label |
| **General support** | Any priority except High | No — priority is High |
| **All requests** | Every open request in scope | Yes — buried in the fallback list |

The same trap happens when renaming labels: swapping `labels = billing` to `labels = payments` can leave the Billing queue at **2 requests before and 2 requests after**, while both original tickets silently leave and **Charged twice** disappears from every working team queue.

QueueLab previews which requests would leave a team queue, suggests candidate fixes and shows modeled changes outside the chosen scope. Administrators can verify results against visible Jira issues before editing a native queue.

---

## Key Capabilities

- **One-Click Billing Walkthrough (`Workbench → Run billing example`)** — Experience the core problem and solution in 60 seconds inside any JSM project (even an empty one) with zero setup. Step through all five rules, customize filters directly via **Edit & compare** and **Try suggested fix**, or switch straight into your live project via **Try in `<PROJECT>`** / **Back to workbench**.
- **Deterministic Bounded Verification Engine (`Policy` & `Compare`)** — Exhaustively evaluates JQL filter combinations up to 2,048 states in milliseconds using a TypeScript engine with lossless quotient compression and explicit `EMPTY` + `Unlisted` (`OTHER`) label modeling. Automatically catches unseen labels (such as `refund`) that sample tests miss, generates guarded **Suggest a fix** repairs, finds live Jira examples matching a failing case, and scans visible Jira issues without requiring issue IDs.
- **Cross-Configuration Workflow & SLA Simulation (`Simulate`)** — Replay how **Automation rules + Workflow transitions + SLA pause/resume clocks + Business-hours calendars (`Asia/Singapore`, `UTC`, holidays) + Queue JQL** interact together. Isolate combinational failures (where neither Change A nor Change B drops tickets alone, only A + B together), compare repair trade-offs side by side, detect broken recovery transitions, and spot SLA overdue regressions even when queue coverage holds.
- **Request Type & Field Migration Previews (`Migrations`)** — Preview duplicating or renaming a request type across direct, `requestTypesInGroup()`, and work-type filters, and separate historical stored single-select option IDs from future default and disabled-option behavior.
- **Live Jira Cloud Verification & Managed Cleanup (`Jira checks`)** — Look up any visible issue, compare QueueLab predictions directly against Jira JQL matches and native JSM queue lists, pin real regression expectations, and safely manage opt-in test batches with strict identity-guarded cleanup.
- **100% Native Atlassian Forge + Rovo MCP (`rovo:mcp`) + Agent Skill** — Runs natively inside JSM Cloud (`jiraServiceManagement:queuePage`, React 19 Custom UI, Node.js 24, Forge KVS) with zero external backend and zero data egress. Built **fail-closed by design**: unsupported predicates (such as `currentUser()`) are explicitly flagged `Unknown` rather than silently guessed. Exposes three read-only Rovo MCP tools (`queuelab_get_policy`, `queuelab_check_candidate`, `queuelab_compare_candidate`) with SHA-256 `resultFingerprint` parity against the UI, paired with the [`skills/queuelab-jql-review/SKILL.md`](skills/queuelab-jql-review/SKILL.md) recipe for third-party MCP agents (Claude Code, Cursor, VS Code).

---

## Try It in 2 Minutes

### Option A · One click inside Jira Service Management Cloud

1. Install QueueLab on a JSM Cloud site using the Forge Sharing link provided with the submission (see [docs/JUDGE_GUIDE.md](docs/JUDGE_GUIDE.md)).
2. Open any service project (even an empty one), go to **Queues → Apps → QueueLab**.
3. On **Workbench**, click **Run billing example** and step through **Try next fix** four times to watch **Charged twice** disappear at `2 → 2`, see the model catch an unseen `refund` gap across all five priorities, and verify the final guarded rule passing **40/40** cases with **0** changes outside scope.
4. Explore **Simulate** (the missing early-shipment laptop scenario) and **Migrations** (request type & single-select option impact), or run **Jira checks** and **Compare → Scan issues** on live project tickets.

### Option B · Instant local preview (no Jira account required)

Requires **Node.js 24** and `npm`:

```sh
npm ci
npm run dev
```

Open the URL printed by Vite in your browser. **Synthetic preview** runs completely offline with tab-local session storage and browser-local simulation drafts:

1. Notice both sample requests pass, while the exhaustive model flags **2 of 8** generated cases failing. Select **Failed 2** to inspect the gaps.
2. Open the **High × Unlisted** cell and inspect why each team queue excluded a request with a label outside the filters, such as `billing`.
3. Choose **Compare change → Suggest a fix for General support**. QueueLab compares the suggestion automatically. Verify that both gaps close with zero out-of-scope changes and all protected VIP rules intact.
4. Choose **Use in draft & check** to confirm **8 of 8** cases pass.

---

## Verified in Jira Service Management Cloud

QueueLab runs on Atlassian Forge production (**v2.25.0**, engine **0.7.1**). The following checks were recorded across releases on Jira Service Management Cloud test sites.

| Live Jira Cloud Verification | Key Result |
| --- | --- |
| **20-issue JSM queue coverage matrix** (before & after fix) | **12/20 → 20/20** business queue coverage (**8/8** silent gaps eliminated), **4/4** protected VIP issues retained in Priority support |
| **Live JQL prediction accuracy** (55 queries × 20 issues, before & after) | **2,200 / 2,200** predictions matched Jira Cloud (**100%**, 0 mismatches); reproduced on a second JSM Cloud site with a 5-priority schema |
| **Live Billing 5-rule progression** (Production 2.14.0) | Reproduced the `2 → 2` member swap; final guarded rule passed **40/40** modeled cases (**0** out-of-scope changes), **5/5** live expectations, and **530 / 530** Jira query checks |
| **Four-queue ownership verification** (70 queries × 20 issues) | **1,400 / 1,400** Jira query checks matched while flagging **4/4** VIP tickets misrouted into the wrong team queue |
| **Rovo MCP end-to-end verification** (Production 2.15.0) | All **3** read-only Rovo MCP tools executed via OAuth with exact 64-character SHA-256 `resultFingerprint` parity against the UI |
| **Automated test suite** | **148 Vitest tests** + **34 Playwright Chromium E2E tests** + ESLint + TypeScript + `forge lint` |

Full details and reproducible procedures are documented in [Validation & Benchmarks](docs/VALIDATION.md), [Judge Guide](docs/JUDGE_GUIDE.md), [Engine Semantics](docs/SEMANTICS.md), and [Architecture Decisions](docs/DECISIONS.md).

---

## Architecture & Development

| Path | Responsibility |
| --- | --- |
| [apps/web](apps/web) | React 19 Forge Custom UI workbench (Workbench, Policy, Compare, Migrations, Simulate, Jira checks, Billing example) |
| [apps/forge](apps/forge) | Node.js 24 Forge resolver, Rovo MCP read-only action handlers, Forge KVS versioned policy & fixture store |
| [packages/engine](packages/engine) | Deterministic JQL parser/evaluator, bounded model checker (2,048-state budget + quotient compression), flow/SLA simulator, migration analyzer |
| [packages/jira](packages/jira) | Jira Cloud REST & JSM Service Desk API adapter (`asUser()`), native queue comparator, managed test-fixture lifecycle |
| [packages/contracts](packages/contracts) | Shared TypeScript schemas and SHA-256 policy/result fingerprinting |
| [skills/queuelab-jql-review/SKILL.md](skills/queuelab-jql-review/SKILL.md) | Agent Skill teaching third-party MCP agents how to review JSM queue changes safely via QueueLab's Rovo MCP tools |

### Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local offline synthetic preview with Vite |
| `npm test` | Run all 148 Vitest engine, flow, Jira adapter, Forge resolver, and oracle tests |
| `npm run lint` | Lint all apps, packages, and tests with ESLint |
| `npx playwright install chromium` | Install Chromium for browser E2E tests if needed |
| `npm run test:e2e` | Run all 34 Playwright E2E scenarios across desktop and mobile viewports |
| `npm run build` | Type-check and bundle the Forge Custom UI and Node.js 24 resolver |
