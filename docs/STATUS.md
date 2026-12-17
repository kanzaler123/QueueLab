# QueueLab Release & Delivery Summary

**Current Production Release:** Forge Production **v2.25.0** · Verification Engine **v0.7.1**

QueueLab is deployed and running live on Atlassian Forge for Jira Service Management Cloud, delivering end-to-end queue verification, cross-configuration workflow & SLA simulation, request-type and field migration previews, live Jira Cloud checking, and read-only Rovo MCP tools.

---

## Delivered Capabilities

| Module | Status | Highlights |
| --- | --- | --- |
| **Forge Workbench & Trust Boundary** | Shipped | Native `jiraServiceManagement:queuePage` React 19 Custom UI + Node.js 24 Forge resolver; zero external servers, zero egress, `asUser()` scoped permissions |
| **Deterministic JQL Engine (v0.7.1)** | Shipped | Fast-path + Atlaskit JQL parser, `EMPTY` + `OTHER` label abstraction, lossless quotient compression, 2,048-state budget, fail-closed `Unknown` handling |
| **One-Click Billing Walkthrough** | Shipped | Zero-setup interactive 5-rule demo inside any JSM project (even empty ones), proving the `2 → 2` silent drop and 40/40 guarded repair without touching drafts or Jira |
| **Policy & Candidate Compare** | Shipped | Business coverage, fallback, mutual exclusivity, ownership targets, **Suggest JQL** guarded repairs, multi-filter **Scan issues**, and native reload & recheck |
| **Workflow & SLA Simulation (`Simulate`)** | Shipped | Four-branch combinational replay (Baseline, A, B, A + B), side-by-side repair comparison, `Asia/Singapore` & `UTC` business-hours clocks, baseline diffing, and broken recovery detection |
| **Request Type & Field Migrations (`Migrations`)** | Shipped | Direct, `requestTypesInGroup()`, and work-type impact analysis; separation of stored single-select option IDs vs. future default/disabled options |
| **Live Jira Verification & Cleanup** | Shipped | Live issue lookup, JSM native queue comparison, 20-issue matrix & 5-issue Billing verification, Forge KVS versioned policies, and strict identity-guarded multi-tab cleanup |
| **Rovo MCP Integration (`rovo:mcp`)** | Shipped | Three read-only Forge actions (`queuelab_get_policy`, `queuelab_check_candidate`, `queuelab_compare_candidate`) with bit-for-bit 64-char SHA-256 `resultFingerprint` parity against the UI, plus [`skills/queuelab-jql-review/SKILL.md`](../skills/queuelab-jql-review/SKILL.md) for third-party MCP agents |
| **Submission & Quality Suite** | Shipped | 148 Vitest tests, 34 Playwright E2E tests, MIT License, [Devpost Entry](DEVPOST.md), [Judge Guide](JUDGE_GUIDE.md), [Demo Script](DEMO_SCRIPT.md), and [Validation Report](VALIDATION.md) |

---

## Release History

### Production 2.25.0 (2026-12-17) · Engine 0.7.1

- Released the build tested on development 2.27.0. Project reads can overlap, and the browser remembers the default policy ID for the current tab. Jira still determines the selected work type and permissions.
- Verified all five Billing rules in Jira Cloud, edited a candidate, tried the suggested fix and restored the original draft. See [validation details](VALIDATION.md#production-2250--billing-walkthrough).

### Production 2.15.0 (2026-12-16) · Engine 0.7.1
- Enhanced **Workbench → Run billing example** to walk named customer requests (`Charged twice`, `Account blocked`, `Card declined`, `Checkout down`, `Receipt missing`) through all five progressive rules with zero project setup.
- Verified end-to-end on production JSM Cloud: zero-setup walkthrough, customer portal submission & native queue sync, all three Rovo MCP tools with matching UI result fingerprints, 144 Vitest tests, and 30 Playwright E2E tests (including 390 px mobile viewport coverage).

### Production 2.14.0 (2026-12-16) · Engine 0.7.1
- Deployed Engine **0.7.1** across development and production with preserved primary comparison state across scans and refined combined-scan guardrails.
- Completed live 5-issue Billing verification on production JSM Cloud: **40/40** modeled cases passing with **0** out-of-scope changes, **5/5** live Jira expectations met, **530/530** exact Jira query agreements, and 100% verified cleanup.

### Production 2.13.0 & 2.11.0 (2026-12-15 – 2026-12-16) · Engine 0.7.0
- Shipped the one-click Billing walkthrough, multi-filter **Compare → Scan issues**, **Simulate** (workflow/automation/SLA combinational replay + Singapore/UTC business-hours calendar), and **Migrations** (request type copies & single-select option lifecycle).
- Verified live Jira issue scanning, combined-scan overlap detection, and Rovo MCP candidate parity in production.

### Production 2.0.0 – 2.2.0 (2026-12-13) · Engine 0.4.0
- Shipped Forge Sharing production distribution, lossless quotient compression, single-select custom field modeling, Forge KVS multi-tab cleanup reconciliation, automatic iframe readiness retry, and Rovo MCP actions.
- Completed the live 20-issue JSM matrix (**2,200/2,200** exact query agreements, **12/20 → 20/20** coverage recovery, **4/4** VIP retention), four-queue ownership verification (**1,400/1,400** exact agreements), multi-site Forge Sharing verification, and initial production Rovo MCP OAuth verification.

---

## Upcoming Roadmap

- **Broader Jira Field Coverage**: Native domain modeling for multi-select custom fields, Components, and expanded workflow/resolution predicates.
- **Multi-Cycle SLA & Richer Automation Simulation**: Multi-cycle SLA tracking, expanded Jira Automation rule imports, and multi-timezone calendars.
- **Collaborative Policy Governance & Marketplace**: Team policy approval workflows, automated drift monitoring on native JSM queue changes, and full Atlassian Marketplace release.
