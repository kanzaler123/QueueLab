# QueueLab

**See which requests your support teams would miss before changing a Jira queue filter.**

QueueLab is an Atlassian Forge app for Jira Service Management Cloud. Service desk administrators can compare queue filters, specify which teams must see each kind of request, and check a proposed change against both generated cases and real Jira issues.

Built for [Codegeist 2026](https://codegeist2026.devpost.com/) in the **Apps for Business Teams** category. The [production release](docs/STATUS.md) includes Simulate, Migrations and issue scans. The local preview uses synthetic data.

Start with **Workbench → Run billing example**. Billing still shows two requests, but both original requests leave and one loses its only team queue. Compare five rules using simulated data without changing your project or draft. The [Jira validation log](docs/VALIDATION.md#live-queue-checks) covers the separate live test.

Use **Simulate** for the onboarding and SLA example or **Migrations** for request type and single-select examples. In Jira, use **Jira checks** to find a specific issue or **Compare → Scan issues** to find gaps without supplying IDs.

[Try it locally](#try-it-locally) · [Install and test in Jira](docs/JUDGE_GUIDE.md) · [Validation results](docs/VALIDATION.md)

## A request both teams miss

Imagine a **High** priority request labeled only `billing`. The service desk can find it in **All requests**, yet neither support team sees it in its working queue.

| Queue | Filter in the example | Does the request appear? |
| --- | --- | --- |
| Priority support | High priority and labeled `VIP` | No, it lacks the VIP label |
| General support | Any priority except High | No, its priority is High |
| All requests | Every request in scope | Yes, but this is the fallback queue |

The fix should bring this request into General support while keeping High priority VIP requests out of that queue. QueueLab shows which requests each draft adds or removes and flags any broken expectations. An administrator reviews and applies native queue edits in Jira. QueueLab never assigns issues or overwrites native filters.

## Try it locally

Run these commands from the repository root with Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite in a browser tab. **Synthetic preview** runs without a Jira account. Policy drafts use tab session storage. Saved simulations use local browser storage.

1. Both sample requests pass, but only **6 of 8** generated cases pass. Select **Failed 2** to see the gaps.
2. Open the **High** × **OTHER** cell. Here, `OTHER` represents labels outside the filters, such as `billing`. The second gap is a High priority request with no labels.
3. Choose **Compare change** → **General support** → **Suggest JQL** → **Compare candidate**. Check that two cases are resolved and none change outside the selected scope.
4. Choose **Use in draft & check**. All **8 of 8** cases should pass. **Jira unverified** is expected because the preview makes no Jira requests.

## Check real issues in Jira

Follow the [developer installation guide](docs/JUDGE_GUIDE.md#developer-installation-on-a-dedicated-site) on a dedicated test site. Open **Queues → Apps → QueueLab**, import visible queues or use guided drafts, then follow the [Jira test procedure](docs/JUDGE_GUIDE.md#jira-acceptance-run). Creating test issues can trigger notifications and automation. Review the proposed issues first and [clean up the registered batch](docs/JUDGE_GUIDE.md#recover-and-clean-up) afterward.

In a [controlled test on one Jira Service Management Cloud site](docs/VALIDATION.md), we compared two versions of the General support draft against the same 20 test issues.

| Result | Original | Revised |
| --- | ---: | ---: |
| Issues visible in at least one support team's queue | 12/20 | 20/20 |
| Issues visible only in the fallback queue | 8/20 | 0/20 |
| Protected VIP issues retained in Priority support | 4/4 | 4/4 |
| Predictions that agreed with Jira across 55 queries | 1,100/1,100 | 1,100/1,100 |

QueueLab predicted Jira's results correctly even when the original filters missed eight requests. Checking the team's expectations separately exposed that gap. We removed all 20 test issues afterward.

## Development

The [React workbench](apps/web) calls [Forge functions](apps/forge) that store versioned policies in Forge KVS. The [TypeScript engine](packages/engine) checks both versions against the same field combinations. The [Jira adapter](packages/jira) compares predictions with issues visible to the signed-in user.

The default model limit is 2,048 states. Unsupported JQL, missing field metadata, or an incomplete scan prevent a full pass. See [supported fields and model limits](docs/SEMANTICS.md).

| Command | Purpose |
| --- | --- |
| `npm test` | Run local engine and integration tests with simulated external responses |
| `npx playwright install chromium` | Install Chromium for the browser tests if needed |
| `npm run test:e2e` | Exercise the synthetic preview in Chromium |
| `npm run build` | Type-check and bundle the Forge UI and functions |
