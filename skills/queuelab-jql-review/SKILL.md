---
name: queuelab-jql-review
description: Deterministically verify proposed Jira Service Management queue JQL changes through QueueLab's read-only Atlassian Forge Rovo MCP tools before saving edits in Jira. Use whenever drafting, reviewing, or debugging JSM queue filter edits on a site with QueueLab installed.
---

# QueueLab JQL Review (Atlassian Forge Rovo MCP Skill)

Use this skill to verify Jira Service Management (JSM) queue filter changes deterministically through QueueLab's read-only **Atlassian Forge Rovo MCP** server—never guess whether a JQL edit silently drops customer tickets.

## Prerequisites

- QueueLab installed on the target Jira Service Management Cloud site with **Expose tools to MCP-compatible apps** enabled by a site administrator (**Atlassian Administration → Apps → Sites → your site → Connected apps → QueueLab**).
- MCP client connected via OAuth 2.1 to QueueLab's Forge MCP endpoint:
  `https://mcp.atlassian.com/forge/46484fa4-3adf-4019-8ca4-fd7ae1acfe7d`
- A saved QueueLab policy ID (`<projectId>:<issueTypeId>`, copied from **Check evidence & scope** inside the QueueLab JSM workbench).

## Available Read-Only MCP Tools

| Tool | Purpose | Required Inputs |
| --- | --- | --- |
| `queuelab_get_policy` | Load the saved policy, queues, team agreements, current revision, and SHA-256 `policyFingerprint`. | `policyId` |
| `queuelab_check_candidate` | Evaluate a proposed replacement JQL against the saved policy (bounded model + pinned Jira regressions). | `policyId`, `expectedRevision`, `policyFingerprint`, `queueId`, `jql` |
| `queuelab_compare_candidate` | Diff a proposed JQL against the saved queue—reporting resolved cases, new failures, member additions/removals, and out-of-scope changes. | `policyId`, `expectedRevision`, `policyFingerprint`, `queueId`, `jql` |

All three tools are strictly **read-only** (`actionVerb: GET`) and execute under the signed-in user's Jira permissions. They never modify native Jira queues, policies, or issues.

---

## Step-by-Step Review Workflow

### 1. Load the live policy context first

Always call `queuelab_get_policy` with `policyId` before evaluating any edit. Extract and retain:
- `revision` (integer) and `policyFingerprint` (64-character SHA-256 hex)
- `scope` (the project, work type, and resolution guard)
- `queues[]` (`id`, `kind`, `role`, `name`, `jql`)
- Team constraints: `coverage`, `requireFallback`, `exclusive`, and `targets`
- `modelComplete`, `unsupported`, and `notices`

Never invent queue IDs, revision numbers, or fingerprints.

### 2. Draft a scope-safe replacement JQL

When proposing or refining a candidate query (complete replacement string, max 4,096 characters):
- Preserve the existing `scope` prefix (project, work type, and unresolved conditions) outside any new `OR` branch using explicit parentheses.
- Watch for Jira's empty-label and unreferenced-label traps: `labels != X` and `labels NOT IN (...)` silently exclude tickets with **no labels** (`EMPTY`) unless you explicitly include `labels IS EMPTY`.
- Respect mutually exclusive team queues (`exclusive`) and protected ownership rules (`targets`).
- When modifying behavior only for configured priorities, guard the priority branch so unlisted or empty priorities keep the original rule (preventing out-of-scope side effects).

### 3. Verify and diff deterministically

Call `queuelab_compare_candidate` (preferred for before/after impact analysis) or `queuelab_check_candidate` using the exact `revision` as `expectedRevision` and `policyFingerprint` returned in Step 1.

Inspect the response strictly:
- **`validity: "STALE"`**: The saved policy changed since Step 1. Re-run `queuelab_get_policy` and retry with the fresh `revision` and `policyFingerprint`.
- **`parseErrors` non-empty**: Fix the JQL syntax error and re-verify.
- **`model.status === "UNKNOWN"` or `modelComplete === false`**: Fail closed. Report the exact `unsupported` predicates or diagnostics instead of claiming the filter is safe.
- **`safe: false` or `failingCases > 0` or `changes.outsideScope > 0`**:
  - Inspect `examples` (up to 3 concrete counterexamples with `fields` and `violations`), `expectationFailures`, and `changes` (`resolved`, `newFailures`, `added`, `removed`, `outsideScope`, `addedIssueIds`, `removedIssueIds`).
  - Refine the candidate JQL to eliminate `newFailures`, `failingCases`, and `changes.outsideScope`, then re-run `queuelab_compare_candidate` until verified.

### 4. Produce an auditable administrator handoff

Because native Jira queue updates are intentionally human-approved, return a concise handoff containing:
1. **Verified Replacement JQL** (ready to copy into Jira Service Management).
2. **Impact Summary**: `changes.resolved`, `changes.newFailures`, `changes.added`, `changes.removed`, `changes.outsideScope`, `failingCases`, and any `addedIssueIds` / `removedIssueIds`.
3. **Evidence Status**: `model.status`, `jiraStatus`, `observedIssueCount`, and `engineVersion`.
4. **Cryptographic Parity**: Include `policyId`, `revision`, `policyFingerprint`, and the 64-character **`resultFingerprint`** so the administrator can paste the identical JQL into QueueLab's **Compare** tab and verify bit-for-bit parity with **Comparison evidence** before saving in Jira.

---

## Guardrails

- **Never substitute LLM intuition for tool output.** Always verify every candidate JQL through `queuelab_compare_candidate` or `queuelab_check_candidate` before declaring it safe.
- **Fail closed on incomplete evidence.** If `safe` is `false`, `validity` is `STALE`, or `model.status` is `UNKNOWN`, explicitly state what failed or could not be evaluated.
- **Distinguish model vs. live Jira checks.** Report `jiraStatus` and `observedIssueCount` accurately alongside the model verdict.
- **Never promise automatic Jira writes.** Remind the administrator to apply the reviewed JQL manually in Jira Service Management and click **Reload & recheck** in QueueLab.
