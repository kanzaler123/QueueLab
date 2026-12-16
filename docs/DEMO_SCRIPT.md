# QueueLab Video Demonstration Script

This script covers the flagship **2:20 Billing walkthrough** ("Same count, different requests"), the **0:25 Rovo MCP parity scene**, and an optional **Extended Walkthrough** showcasing cross-configuration **Workflow/SLA Simulation** and **Migrations**.

---

## Main Demo (2:20) · Billing: Same count, different requests

### Opening Hook (0:00–0:30)

| Time | On Screen | Narration |
| --- | --- | --- |
| 0:00–0:06 | Open **Workbench → Run billing example** on **Switch to payments**. Focus on **Billing · 2 → 2 requests** and **2 left · 2 entered**. | Two requests in Billing before the edit. Two after. Look closer—both are completely different tickets. |
| 0:06–0:14 | Highlight the first two rows; pause on **Charged twice** showing **New gap** and **All requests only**. | One original request stays covered in Urgent. The other—**Charged twice**—vanishes from both teams' daily queues. |
| 0:14–0:22 | Select **Include empty labels**. Highlight **5/5** samples passing alongside **75/80** model cases and the `refund` warning. | A typical repair passes all five sample tickets. QueueLab's bounded model still catches an unseen `refund` request that both teams would miss. |
| 0:22–0:30 | Select **Limit to five priorities** (**40/40 · 0 changes outside scope**). Flash the live Jira verification card (**5/5 Jira · 530/530 query checks · 0 mismatches**). | Our final guarded rule passes 40 out of 40 modeled cases with zero side effects—and 530 out of 530 live query checks in Jira Cloud. |

### Full Walkthrough (0:30–2:20)

| Time | On Screen | Narration |
| --- | --- | --- |
| 0:30–0:44 | Inside Jira Service Management: **Queues → Apps → QueueLab → Workbench → Run billing example**. | Imagine leading a busy support team. You're renaming a label from `billing` to `payments`. Before you save that filter in Jira, you need to know exactly which customer requests will move or disappear. |
| 0:44–0:58 | Expand **Inspect Billing JQL** showing `billing` → `payments`. Trace **Checkout down** (`payments` + `urgent`) to **Overlap**. | Billing switches to the new tag while Urgent keeps its existing filter. Instantly, **Charged twice** loses all team coverage and **Checkout down** overlaps across both teams—breaking our one-team-per-ticket agreement. |
| 0:58–1:12 | Click **Try next fix** → **Accept both labels** (show 2 overlaps + empty gap), then **Try next fix** → **Include empty labels**. | Accepting both labels brings **Charged twice** back, but two urgent requests now double-up and an unlabeled ticket is still orphaned. Giving urgent issues to Urgent and unlabeled tickets to Billing fixes all five samples. |
| 1:12–1:27 | Pause on **75/80** and the `refund` warning. Click **Try next fix** → **All non-urgent** and highlight **40/40** beside **8** out-of-scope changes. | Yet a `refund` tag never appeared in our five samples. QueueLab models unreferenced labels automatically and catches that gap across every priority. Widening Billing to all non-urgent tickets fixes it—but changes eight cases outside our intended scope. |
| 1:27–1:40 | Click **Try next fix** → **Limit to five priorities**. Open **Inspect Billing JQL** to highlight the priority guard keeping the original rule for unlisted priorities. | By scoping our change strictly to the five configured priorities and preserving the original rule elsewhere, all eight unintended side effects drop to zero. |
| 1:40–1:55 | Click **Back to workbench → Compare → Billing**. Paste the **Include empty labels** candidate and click **Compare candidate**, showing the `OTHER` counterexamples and clear separation between model checks and live Jira scans. | In your own project, **Compare** checks any proposed JQL edit against every team queue and policy rule at once—clearly separating instant model verification from live Jira issue scans so you always know what has been checked. |
| 1:55–2:10 | Show the live Jira Cloud validation summary (**2,200/2,200** matrix accuracy, **12/20 → 20/20** coverage recovery, **530/530** live Billing checks, zero native queue overwrites). | Across thousands of live Jira Cloud query checks, QueueLab matched Jira 100% of the time while leaving administrators completely in control of native queue edits. |
| 2:10–2:20 | Return to **Charged twice** resolved in **Limit to five priorities** and close on **Workbench → Run billing example**. | Before you save your next Jira queue filter, prove no customer gets left behind. Open QueueLab and try the one-click Billing example in any service project. |

---

## Bonus Scene (0:25) · Rovo MCP Fingerprint Parity

| Duration | On Screen | Narration |
| --- | --- | --- |
| 0:10 | Show an OAuth-authorized MCP client (optionally guided by `skills/queuelab-jql-review/SKILL.md`) calling `queuelab_get_policy` and `queuelab_check_candidate` against a saved production policy. | QueueLab also exposes three read-only Rovo MCP tools directly from Forge, paired with an open-source Agent Skill. Any MCP-compatible agent or teammate can inspect saved policies and verify proposed JQL edits against the exact same deterministic engine. |
| 0:15 | Call `queuelab_compare_candidate` and place its 64-character SHA-256 `resultFingerprint` side by side with **Comparison evidence** inside QueueLab for the identical proposal. | Both the MCP tool and the JSM workbench return the exact same cryptographic result fingerprint—delivering zero-hallucination, read-only verification right in your workflow. |

---

## Extended Feature Walkthrough (3:00) · Simulate & Migrations

Use this optional cut to showcase QueueLab's cross-configuration **Workflow/SLA Simulation** and **Request Type & Field Migrations** modules.

| Start | Scene | Narration |
| --- | --- | --- |
| 0:00 | **The missing laptop request** (`Simulate`) | A new employee needs a laptop shipped early. Nobody edited the equipment team's queue—so why did the request disappear? QueueLab lets you replay multi-system changes before saving them. |
| 0:14 | **Change A alone** | Change A adds an automation rule that moves early-shipment requests into Waiting. On its own, the SLA keeps running and Onboarding still sees the request. |
| 0:26 | **Two changes, one gap** (`A + B`) | Change B pauses the SLA timer in Waiting. Alone, it looks harmless. Combined, the paused timer fails the queue's `running()` filter—dropping the laptop request out of every working queue. |
| 0:42 | **Pinpoint the trigger** | Expanding **Wait for start** shows the exact divergence: creation rule fires, status changes, timer pauses, and the queue filter stops matching. |
| 0:57 | **Compare three repairs** | Dropping the SLA filter pulls in ordinary waiting tickets; skipping automation breaks the pause goal. **Narrow exception** keeps early shipments visible to the equipment team while the clock stays paused. |
| 1:12 | **Inspect guard conditions** | Project, request type, and unresolved filters stay guarded outside the parentheses so the exception applies strictly to early-shipment requests. |
| 1:25 | **Business-hours SLA math** | Using a Monday–Friday `Asia/Singapore` calendar, 15 minutes elapse on Friday before pausing—resuming Monday at 09:30 with 105 working minutes remaining and a Monday 11:15 deadline. |
| 1:40 | **Catch broken recovery & SLA regressions** | Removing the return transition immediately exposes an interrupted recovery path; tightening the SLA target from 120 to 10 minutes flags `5 minutes overdue` even while queue coverage holds. |
| 1:54 | **Save expectations & rollback handoff** | Saving the outcome preserves your expectation for future edits alongside the original filter for clean rollback. |
| 2:07 | **Request type migrations** (`Migrations`) | Duplicating a request type shares the underlying work type—QueueLab separates dynamic `requestTypesInGroup()` filters from explicit lists that need updating. |
| 2:21 | **Field option lifecycle** | Disabling or renaming a single-select option does not erase stored option IDs. QueueLab previews historical matches and future creation behavior separately before you touch Jira. |
| 2:34 | **Exhaustive workbench check** | Across every tab, QueueLab pairs intuitive examples with exhaustive boundary checks and live Jira verification—all natively on Atlassian Forge. |
