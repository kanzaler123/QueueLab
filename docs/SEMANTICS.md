# Verification Engine & JQL Semantics

QueueLab's deterministic TypeScript engine (**v0.7.1**) models Jira Service Management queue membership, cross-configuration workflow/SLA transitions, and request-type/field migrations with **fail-closed guarantees**—never guessing when a query uses unsupported predicates or incomplete metadata.

Informed by Atlassian's [JQL fields reference](https://support.atlassian.com/jira-software-cloud/docs/jql-fields/) and [JQL operators reference](https://support.atlassian.com/jira-software-cloud/docs/jql-operators/), and validated directly against live Jira Service Management Cloud sites (see [VALIDATION.md](VALIDATION.md)).

---

## Supported JQL & Domain Model

| Domain | Engine Behavior | Design & Cloud Alignment |
| --- | --- | --- |
| **JQL Parser** | Fast-path parser with `@atlaskit/jql-parser` (3.1.0) / `@atlaskit/jql-ast` (4.3.2) fallback and bounded AST caching. Full support for parentheses, `AND` precedence over `OR`, prefix `NOT`, quoted literals, and `ORDER BY` preservation (excluded from membership). | Validated against Jira's live JQL parse API; prefix `NOT` fails closed (`Unknown`) whenever an inner comparison touches an empty value unless another disjunct resolves the truth value (e.g., `OR labels IS EMPTY`). |
| **Labels** | Exact set membership with `=`, `!=`, `IN`, `NOT IN`, `IS EMPTY`, `IS NOT EMPTY`, `IS NULL`, `IS NOT NULL`. Exclusions match Jira semantics by requiring a non-empty set with no excluded member. | Models every referenced label alongside `EMPTY` and a synthetic `OTHER` class. Case-folded matching and Unicode labels (`客户`) verified against live Jira Cloud. |
| **Priority** | Resolves by exact priority ID or unambiguous case-folded name against project create metadata. | Supports multi-priority JSM schemas; missing metadata explicitly prevents false passes. |
| **Project & Work Type** | Scoped per project and work type; resolves `project`, `type`, and `issuetype` by ID or name. | Guards candidate repairs against spilling into other projects or work types. |
| **Workflow** | Type-specific `status` IDs/names, `statusCategory`, and empty/non-empty `resolution` (including the `Unresolved` alias). | Cross-type `statusCategory` and custom resolution names fail closed as `Unknown`. |
| **Request Type & SLA** *(Migrations & Simulate)* | Contextual `"Request Type"` / `"Customer Request Type"` equality/list matching, `requestTypesInGroup(project, group)`, and SLA `running()` / `paused()` predicates. | Evaluates business-hours clocks in `Asia/Singapore` and `UTC` with strict `YYYY-MM-DD` holiday schedules; cleanly separates portal groups from JQL request type groups. |
| **Single-Select Custom Fields** | Explicit `cf[ID]` syntax or unambiguous single-select display name (never shadowing built-in fields), resolved by option ID or unambiguous active name from complete create contexts. | Preserves distinct handling for empty values, historical stored option IDs, and disabled/renamed options. |
| **Fail-Closed `Unknown`** | Unrecognized functions (e.g., `currentUser()`), missing field reads, incomplete metadata, or unsupported clauses evaluate to `Unknown`. | Uses three-valued logic: a known `false` conjunct still proves `false` and a known `true` disjunct still proves `true`; any unresolved verdict blocks unsafe auto-confirmation. |

---

## Label Abstraction (`EMPTY` + `OTHER`)

Naive sample testing checks only the labels mentioned in a query—missing the exact real-world failures caused by unlabeled tickets or unrelated tags (such as `billing` or `refund`).

QueueLab's label domain tracks:
1. Every subset of labels explicitly referenced across the scope, queues, targets, and candidate JQL.
2. A dedicated **`OTHER`** flag representing one or more unreferenced labels.

For positive predicates (`=`, `IN`), the referenced subset alone decides membership. For empty checks (`IS EMPTY`) and exclusions (`!=`, `NOT IN`), combining the referenced subset with `OTHER` cleanly distinguishes:
- an **empty label set** (`[]`),
- a set containing **only unreferenced labels** (e.g., `["refund"]`), and
- **mixed sets** combining referenced and unreferenced labels.

A real label literally named `OTHER` is handled safely as a normal label. Both before and after versions of a candidate always share the identical refined domain.

---

## State Budget & Lossless Quotient Compression

The default verification budget is **2,048 states**. For *L* distinct referenced labels and *P* priority classes, the base Cartesian bound is `P × 2^(L+1)`, multiplied by referenced workflow statuses, resolution states (×2), and single-select option counts (+1 for empty).

When the raw Cartesian product exceeds the state budget, Engine 0.4.0+ applies **lossless quotient compression** over observationally equivalent unreferenced priorities, statuses (partitioned by `statusCategory` when referenced), and single-select options. This allows larger real-world JSM schemas to complete soundly within milliseconds while staying inside Forge's runtime limits.

If a policy still exceeds the budget or contains unsupported clauses, QueueLab **fails closed**:
- Partial comparisons preserve every discovered change from visited states and display confirmed counterexamples immediately.
- Overall confirmation is withheld (`UNKNOWN`) so a truncated scan or Jira parse error can never masquerade as a clean pass.

---

## Decision Rules in Engine 0.7.1

- **Coverage vs. policy targets**: Issue scans report raw coverage separately from policy agreements. Any confirmed gap within the proposed scope violates required business coverage unless an explicit temporary absence rule allows it; any target whose destination cannot be evaluated stays `Unknown`.
- **Migration safety**: Making a required single-select field optional can re-enable ticket creation while leaving queue membership uncertain—**Migrations** explicitly flags affected queues as **Needs review** until the proposed filter can be evaluated cleanly.
- **Deterministic simulation equivalence**: **Simulate** evaluates urgent and excluded requests both while waiting and after recovery. Two automation rule orders count as distinct only when they yield different states, clocks, queue memberships, or violations (ignoring superficial differences such as label order or field insertion order).
- **Live regression consistency**: When verifying regression issues, QueueLab re-reads issue fields after checking native queues. If a ticket mutates mid-read, QueueLab reports `PENDING_INDEX` and withdraws stale confirmation until re-verified cleanly.

---

## Oracle Verification Protocol

To validate engine parity directly against live Jira Service Management Cloud:
1. Select two active priorities in a dedicated JSM test project.
2. Generate all **8 subsets** of `{a, b, VIP}` for each priority (16 combinations), where `VIP` acts as both an unreferenced label for `a`/`b` probes and an explicit predicate in guided drafts.
3. Add **4 single-label edge cases** on the first priority: `Alpha`, `ALPHA`, `alpha` (case-folding parity) and `客户` (Unicode parity), keeping genuine empty-label rows cleanly empty via unique title markers.
4. Compare local predictions against live Jira JQL match and native JSM queue membership across every row—tagging each queue row with its exact queue ID, kind (`native` vs. `draft`), and role (`business` vs. `fallback`).
5. Report prediction mismatches independently from business-policy failures, and require both in-scope/out-of-scope model verification and selected regression confirmations before marking a candidate Jira-confirmed.
