# QueueLab

A Jira queue can still show two requests after losing both originals. QueueLab shows support teams which requests a filter edit would hide and lets them test a fix before saving.

**Category** · Apps for Business Teams

**Bonus** · Best app with Atlassian MCP

**Built with** · Atlassian Forge, Jira Service Management, Jira, Atlassian Rovo MCP, TypeScript, React, Node.js, Forge KVS, JQL

## Inspiration

A support lead changes a Jira Service Management filter from `labels = billing` to `labels = payments`. The Billing queue still shows two requests. Would you approve the change?

In QueueLab's example, both original requests have left. “Charged twice” now appears only in the backup list. Nobody on either working queue sees it.

I built QueueLab so the person responsible for the queue can answer three questions before saving an edit. Who leaves? Which team will see those requests next? What else would the proposed fix change?

## What it does

Open **Queues → QueueLab** in Jira Service Management Cloud. Choose **Run billing example** to follow five simulated requests without changing Jira.

- **Try a repair.** Accepting both labels brings the customer back, but now two teams see the same urgent work.
- **Look beyond the samples.** The third filter passes all five examples. A request tagged only `refund` still reaches neither team at any of five priorities.
- **Check the side effects.** The fourth filter passes the 40 cases in scope and changes eight others. The final filter passes all 40 without changing the other modeled cases.

The example is editable. Change a filter, compare the result, try a suggested fix and restore your own version.

For a real project, choose the queues that count as team coverage, identify backup queues, and set ownership expectations. **Compare** previews a proposed change. **Scan issues** checks visible Jira requests and shows who would enter or leave each queue. The administrator decides whether to apply the change in Jira. QueueLab leaves native queue filters untouched.

**Simulate** lets teams replay proposed workflow, automation and SLA changes together. **Migrations** explores how a request type or field option change could affect routing. These are what-if analyses based on the inputs provided. The workbench distinguishes model results from observations made in Jira.

## How I built it

QueueLab runs on **Atlassian Forge**. The `jiraServiceManagement:queuePage` module puts a React Custom UI in the JSM sidebar. Node.js resolvers use Jira and JSM APIs with the signed-in user's permissions. Forge KVS stores policy revisions and opt-in test records.

A TypeScript engine checks combinations of the field values relevant to each rule. It treats a missing label separately from a label the query never mentions. If a condition is unsupported or the state budget is exhausted, the result remains **Unknown**. Reviewers can see which conditions and cases were covered.

## Atlassian MCP

The Forge `rovo:mcp` module exposes three read-only tools through Atlassian's MCP server. An authorized client can retrieve a saved policy with `queuelab_get_policy`, check an edit with `queuelab_check_candidate`, and inspect membership differences with `queuelab_compare_candidate`. The client supplies the expected policy revision and fingerprint so stale proposals are automatically flagged for review. QueueLab also ships an open-source Agent Skill ([`skills/queuelab-jql-review/SKILL.md`](../skills/queuelab-jql-review/SKILL.md)) so third-party MCP clients (Claude Code, Cursor, VS Code) follow the exact fetch → draft → verify → fingerprint-handoff workflow out of the box.

The workbench and the tools share the exact same deterministic engine. On a live Jira Cloud test site, both candidate tools returned the identical 64-character SHA-256 `resultFingerprint` as the embedded UI for the same saved policy and proposed edit.

## Challenges and results

The hardest challenge was catching a dropped customer even when every sample test turned green. Modeling `EMPTY` and `Unlisted` (`OTHER`) labels separately exposed hidden gaps such as an unseen `refund` tag, while out-of-scope verification caught overly broad fixes before they could affect unlisted priorities. Applying lossless quotient compression kept exhaustive checks under 10 ms inside Forge's runtime limits.

Across live Jira Service Management Cloud validation runs:
- **Live 5-rule Billing verification**: Reproduced the exact `2 → 2` member swap on live Jira issues; the final priority-guarded fix passed **40/40** modeled cases with **0** out-of-scope changes, met **5/5** live membership expectations, and matched Jira across **530 / 530** query-issue comparisons with zero mismatches and verified cleanup.
- **20-issue JSM queue coverage matrix**: Raised business queue coverage from **12/20 → 20/20** with **4/4** protected VIP requests retained in Priority support and **2,200 / 2,200** exact Jira query matches across before-and-after runs (reproduced across a second 5-priority JSM Cloud site).
- **Four-queue ownership & fail-closed checks**: Matched Jira across **1,400 / 1,400** query comparisons while pinpointing **4/4** VIP tickets misrouted to the wrong team queue, and accurately failed closed (`Unknown`) on native `currentUser()` queues.
- **Automated suite**: Backed by **148 Vitest tests** and **34 Playwright Chromium E2E tests** running cleanly in CI.

## What I learned

A valid query can implement the wrong service policy. The most useful result for a support lead was seeing a named request, the rule that excluded it and the effect of a proposed repair together.

## What's next

I plan to extend coverage to more Jira field types and expand SLA replay to cover repeated cycles and additional business calendars.
