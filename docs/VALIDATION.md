# QueueLab validation log

Dates use UTC+8. Local assertions and live observations are recorded separately. No API tokens, tenant IDs or user profiles are needed to reproduce these steps.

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

This installation confirms packaging and registration only. Queue membership, actual issue fields, JQL equivalence, fixture cleanup, permissions, second-site installation and tool invocation require their own evidence. Follow the [test guide](JUDGE_GUIDE.md) and [oracle protocol](SEMANTICS.md).
