# QueueLab Validation & Benchmarks

This report covers **QueueLab Production 2.25.0** and earlier Jira Service Management Cloud and Rovo MCP test runs. Historical results are labeled by release.

---

## Verification Scorecard

| Verification Track | Environment | Observed Result |
| --- | --- | --- |
| **Live JSM 20-issue matrix** (before & after fix) | JSM Cloud (55 queries × 20 issues × 2 runs) | **2,200 / 2,200** predictions matched Jira (**100%**); coverage **12/20 → 20/20**; **4/4** VIP issues retained |
| **Multi-site JSM verification** (5-priority schema) | Production Forge Sharing (2nd JSM Cloud site) | **12/20 → 20/20** coverage recovery; **1,100 / 1,100** before & after matches; **4/4** VIP issues preserved |
| **Live Billing 5-rule progression** | Production 2.14.0 · Engine 0.7.1 | **40/40** modeled cases (**0** out-of-scope changes); **5/5** live expectations; **530 / 530** Jira query checks matched |
| **Four-queue ownership & fail-closed matrix** | JSM Cloud (70 queries × 20 issues + native `currentUser()`) | **1,400 / 1,400** query matches catching **4/4** misrouted VIP tickets; **20/20** `currentUser()` cells fail-closed as `Unknown` |
| **Customer portal & native queue sync** | Production 2.15.0 · Engine 0.7.1 | **3/3** native queue lists & status transitions matched Jira; graceful missing-SLA reporting & clean deletion |
| **Live Rovo MCP parity** | Production 2.15.0 · Forge MCP OAuth | All **3** read-only tools executed with exact 64-char SHA-256 `resultFingerprint` parity against the UI |
| **Exhaustive engine equivalence sweeps** | Local Node.js 24 · Engine 0.7.1 | **468,360** cached vs. direct checks, **2,816** simulation checks, **5,000+** calendar checks — **100%** agreement |
| **Automated test suite** | Vitest + Playwright Chromium + Forge CLI | **147** Vitest tests + **34** E2E tests + ESLint + TypeScript + Vite/esbuild build + `forge lint` passing |

---

## Live Billing verification

On **Production 2.14.0** (**Engine 0.7.1**), QueueLab created five temporary issues in a dedicated JSM Cloud project via **Preview five billing cases** and evaluated the full five-rule Billing progression using the procedure in [JUDGE_GUIDE.md](JUDGE_GUIDE.md#optional-controlled-checks-in-an-authorized-test-project):

| Billing rule | Live Billing members | New gaps | Existing gaps | Overlaps | Rule violations |
| --- | :---: | ---: | ---: | ---: | ---: |
| **Switch to payments** | 2 → 2 | 1 | 1 | 1 | 3 |
| **Accept both labels** | 2 → 4 | 0 | 1 | 2 | 3 |
| **Include empty labels & exclude urgent** | 2 → 3 | 0 | 0 | 0 | 0 |
| **All non-urgent** | 2 → 3 | 0 | 0 | 0 | 0 |
| **Limit to five priorities** | 2 → 3 | 0 | 0 | 0 | 0 |

Key verified outcomes:
- **Reproduced the silent `2 → 2` drop live**: Switching from `billing` to `payments` kept Billing's live count at 2 while exchanging both members and dropping one customer request out of all working team queues.
- **Model catches what samples miss**: Rule 3 satisfied all 5 live issues while QueueLab's bounded model still caught 5 unseen-label (`OTHER`) gaps; Rule 4 cleared in-scope gaps while flagging 8 unintended out-of-scope changes.
- **Final priority-guarded rule**: Passed **40/40** modeled cases in scope with **0** out-of-scope changes and met **5/5** live Jira membership expectations.
- **530 / 530 exact Jira query agreements**: Across 53 JQL queries × 5 issues before and after the repair, all **530** predictions matched Jira Cloud with **0 differences** and **0 unknowns**. A separate check of the native **All open** queue list agreed on all 5 issues.
- **Combined-scan guardrails**: Enabling a second filter cleanly cleared single-filter approval and exposed cross-queue overlap; returning to the primary comparison restored the verdict.
- **Zero-trace cleanup**: All 5 temporary issues were deleted through QueueLab's identity-guarded cleanup flow (HTTP 404 verified on every ID, empty ledger, untouched shared policy and native Jira queues).

### Production 2.25.0 · Billing walkthrough

On 17 December 2026, the production JSM workbench loaded `main-CD6-nUMG.js`, the same frontend entry as development 2.27.0. The existing test project showed a passing 20-case model. In **Run billing example**, both original members left a two-request queue. The third rule exposed an unlisted label and the fifth passed **40/40** generated cases with no changes outside scope. In **Edit & compare**, appending ` AND priority != 1` to the first rule produced a gap. **Try suggested fix** changed the draft and **Restore my filter** recovered the exact input. Returning to the workbench preserved the project result.

The walkthrough uses simulated inputs inside the live Jira app. The ticket comparisons and OAuth checks below are separate historical runs.

A site administrator used the Forge link provided to judges to install QueueLab on a separate Jira Cloud site for the first time. The installer reported success and Forge listed the production installation as current. That site had Jira Software only. The in-app walkthrough above ran on an existing JSM Cloud installation under the same account.

### Production 2.15.0 · First-use walkthrough & portal sync

On **Production 2.15.0** (**Engine 0.7.1**, matching **Development 2.20.0**), all 11 deployed JavaScript and CSS bundles matched the production build by SHA-256:
- **Zero-setup walkthrough**: Opening an empty JSM project surfaced **Workbench → Run billing example** above setup, stepped cleanly through all five rules (including backtracking via **Previous** and returning via **Back to workbench**), and preserved existing drafts untouched.
- **Customer portal submission & native queue agreement**: Submitting an **Onboard new employees** request through the customer portal and moving it through **Waiting for support → Pending → In Progress** confirmed 100% agreement between QueueLab **Find issue** and all three native JSM queue lists. When a project has no configured SLA goals, QueueLab cleanly displays **No visible SLA cycles for this request** instead of fabricating timer data. Verified HTTP 204 deletion and HTTP 404 reread afterward.

---

## Live 20-issue JSM matrix & multi-site validation

To stress-test JQL semantics—including empty labels, unreferenced labels, mixed sets, case variants (`Alpha`, `ALPHA`, `alpha`), and Unicode (`客户`)—QueueLab generated and verified 20 distinct test issues in dedicated JSM Cloud projects:

| Live Jira Cloud Run | Queries × Issues | Local = Jira | Differences | Unknown | Verified Outcome |
| --- | :---: | ---: | ---: | ---: | --- |
| **Original guided drafts** | 55 × 20 | **1,100** | 0 | 0 | **12/20** covered; accurately exposed all **8** fallback-only silent gaps |
| **Revised General support draft** | 55 × 20 | **1,100** | 0 | 0 | **20/20** covered; **0** removals; **4/4** protected VIP requests retained in Priority support |
| **Four-queue ownership edit** (with Urgency & Impact single-select) | 70 × 20 | **1,400** | 0 | 0 | Caught **4/4** VIP tickets misrouted to the wrong team queue despite 20/20 total coverage |
| **Mixed native observers** (`All open`, `Open tasks`, `Assigned to me`) | 58 × 20 | **1,140** | 0 | 20 | All supported queries matched; all 20 `currentUser()` cells accurately failed closed as `Unknown` |

- **Multi-site Forge Sharing verification**: Repeated on a second production JSM Cloud site (5-priority schema), reproducing the exact **12/20 → 20/20** coverage recovery, **1,100/1,100** before-and-after query agreement, **4/4** VIP preservation, and verified 20/20 cleanup. Installation and guided/4-queue walkthroughs were also verified via the Forge Sharing link on an external site administrator account outside the Forge contributor list.
- **Archived matrix replay**: Replaying six archived Cloud matrices on the updated engine reproduced **6,940 / 6,940** supported cells (plus the 20 expected fail-closed `currentUser()` unknowns) with **0** disagreements.

---

## Live Rovo MCP verification

On **Production 2.15.0**, an OAuth + PKCE MCP client connected to QueueLab's production Forge MCP endpoint with read-only (`Read` and `Search`) scopes:

1. `queuelab_get_policy` returned saved revision 3, engine `0.7.1`, and all three configured queues.
2. `queuelab_check_candidate` and `queuelab_compare_candidate` evaluated a proposed General support filter against that exact revision and policy fingerprint.
3. Both MCP tools returned the **exact 64-character SHA-256 `resultFingerprint`** produced by the embedded JSM QueueLab workbench UI for the identical proposal, flagging `safe: false`, two failing model cases, and zero out-of-scope changes.
4. Token revocations returned HTTP 200 and site-level MCP exposure was cleanly toggled back to **Disabled**.

---

## Engine performance & equivalence benchmarks

### Bounded model checking speed (Node.js 24, Windows x64, local engine)

Warm-up of 4 calls followed by 25 timed synchronous `check(policy)` runs on a 7-priority policy with two ownership targets, an exclusive business pair, and a fallback queue:

| Additional referenced labels | State space bound | States explored | Verdict | Median | p95 |
| ---: | ---: | ---: | --- | ---: | ---: |
| 0 | 28 | 28 | `FAIL_MODEL` | **0.95 ms** | **1.29 ms** |
| 6 | 1,792 | 1,792 | `FAIL_MODEL` | **7.99 ms** | **9.51 ms** |
| 7 | 3,584 | 2,048 (budget cap) | `UNKNOWN` | **7.03 ms** | **8.48 ms** |

### Exhaustive local equivalence & stress checks

- **468,360** cached vs. direct queue-and-state evaluations — **100%** agreement.
- **22 × 22** rule pairs comparing quotient-compressed vs. uncompressed evaluation — **100%** agreement on verdicts, safety, and membership change classes.
- **316** generated **Suggest JQL** candidates — **100%** resolved at least one gap with zero added failures and zero out-of-scope changes.
- **2,816** simulation matrix combinations (22 scenarios × 4 branches × 4 repair options × 8 controls) — **100%** agreement between batch runs and individual replays.
- **5,000+** independent business-hours calendar checks (including weekends, pauses, and holidays) — **100%** agreement.
- **50-queue / 1,024-state** large-report stress check (>4.8 MB uncompressed) — complete trace decoding and failure rendering verified.

---

## Automated test suite & quality gates

Run `npm test`, `npm run lint`, `npm run build`, and `npm run test:e2e` from the repository root:

- **147 Vitest tests** (`packages/engine`, `tests/integration`, `tests/oracle`) covering JQL parsing, `EMPTY`/`OTHER` label modeling, quotient compression, suggestion generation, workflow/SLA simulation, migrations, Jira REST adapter, Forge KVS storage/recovery, and Rovo MCP handlers.
- **34 Playwright Chromium E2E tests** covering the Billing walkthrough, Simulate, Migrations, Compare & combined scans, Jira checks, multi-tab KVS cleanup & recovery, interrupted saves, retries, and responsive layouts (`390 px`, `960 px`, and `1,280 px` with zero uncaught page errors and zero horizontal overflow).
- **Build checks** include ESLint, strict TypeScript (`tsc --noEmit`), Vite and esbuild production bundling, and `forge lint`.
