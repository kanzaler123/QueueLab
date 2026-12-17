import { useState } from "react";
import { maxJqlLength, type Policy, type Witness } from "../../../packages/contracts";
import { projectScope } from "../../../packages/contracts/template";
import { compare, representsCase } from "../../../packages/engine";
import { Badge, Notice } from "./ui";

const scope = "project = 100 AND issuetype = 101 AND resolution IS EMPTY";
const policy: Policy = {
  id: "billing", name: "Billing example", serviceDeskId: "demo", revision: 0, sourceFingerprint: "",
  domain: {
    project: { id: "100", key: "DEMO", name: "Example desk" }, issueType: { id: "101", name: "Support request" },
    priorities: ["1", "2", "3", "4", "5"].map(id => ({ id, name: id })),
    includeEmptyPriority: false, complete: true, assumptions: [],
  },
  scope, coverage: true, requireFallback: true, exclusive: [["billing", "urgent"]], targets: [], regressions: [],
  queues: [
    { id: "billing", kind: "draft", role: "business", name: "Billing", jql: scope + " AND labels = billing" },
    { id: "urgent", kind: "draft", role: "business", name: "Urgent", jql: scope + " AND labels = urgent" },
    { id: "all", kind: "draft", role: "fallback", name: "All requests", jql: scope },
  ],
};
const samples = [
  { name: "Charged twice", labels: ["billing"] },
  { name: "Account blocked", labels: ["billing", "urgent"] },
  { name: "Card declined", labels: ["payments"] },
  { name: "Checkout down", labels: ["payments", "urgent"] },
  { name: "Receipt missing", labels: [] },
];
function guardedRule(domain: Policy["domain"]) {
  const ids = domain.priorities.map(p => p.id).join(", ");
  return `((priority IN (${ids}) AND (labels IS EMPTY OR labels NOT IN (urgent))) ` +
    `OR ((priority NOT IN (${ids}) OR priority IS EMPTY) AND labels = billing))`;
}

const rules = [
  { name: "Switch to payments", condition: "labels = payments",
    title: "Billing still shows two requests. Neither was there before.",
    detail: "Billing now looks for ‘payments’ instead of ‘billing’. ‘Charged twice’ disappears from both teams’ lists. You can still find it in All requests." },
  { name: "Accept both labels", condition: "labels IN (billing, payments)",
    title: "One request returns. Two now appear on both lists.",
    detail: "Billing sees ‘Charged twice’ again. Both teams now see the two urgent requests, and neither sees ‘Receipt missing’ because it has no label." },
  { name: "Include empty labels", condition: "(labels IS EMPTY OR (labels IN (billing, payments) AND labels NOT IN (urgent)))",
    title: "All five samples pass. What about a refund?",
    detail: "Giving urgent requests to Urgent and unlabeled requests to Billing fixes these five examples." },
  { name: "All non-urgent", condition: "(labels IS EMPTY OR labels NOT IN (urgent))",
    title: "The refund reaches Billing, but the change goes too far",
    detail: "Billing takes every non-urgent request. That also changes what the team sees for requests with a missing or unlisted priority." },
  { name: "Limit to five priorities", condition: guardedRule(policy.domain),
    title: "Each request reaches one team in this example",
    detail: "For the five priorities we chose, Urgent sees urgent requests and Billing sees the rest. Other priorities keep the old rule." },
].map(rule => ({ ...rule, ...evaluate(scope + " AND " + rule.condition) }));

function evaluate(jql: string) {
  const { before, after, outsideScope, outsideScopeCount, safe } = compare(policy, "billing", jql, { compress: "never" });
  const referenced = [...new Set(after.states.flatMap(s => s.fields.labels!))];
  const rows = !after.model.complete || !before.model.complete ? [] : samples.map(({ name, labels }) => {
    const fields = { projectId: "100", issueTypeId: "101", resolutionId: null, priorityId: "5", labels };
    const index = after.states.findIndex(s => representsCase(s.fields, fields, referenced));
    return { name, labels, original: before.states[index], proposed: after.states[index] };
  });
  const passed = rows.filter(r => !r.proposed.violations.length && r.proposed.matches[r.labels.includes("urgent") ? "urgent" : "billing"].match === true).length;
  return { jql, rows, passed, after, safe, outside: outsideScopeCount ?? outsideScope.length };
}

function teams(item: Witness) {
  return policy.queues.filter(q => q.role === "business" && item.matches[q.id].match === true).map(q => q.name).join(" + ") || "All requests only";
}

export type BillingDraft = { step: number; jql?: string; previous?: BillingDraft };

export default function BillingExample({ draft, change, editing, show, project, preview }: {
  draft: BillingDraft; change: (draft: BillingDraft) => void; editing: boolean;
  project?: Policy; preview: (next: Policy, jql: string) => void;
  show: (page: "Billing draft" | "Billing example" | "Compare" | "Workbench") => void;
}) {
  const [checked, setChecked] = useState<ReturnType<typeof evaluate>>();
  const { step, previous } = draft;
  const edit = (next: BillingDraft) => {
    change(next);
    setChecked(undefined);
    if (!editing) window.scrollTo(0, 0);
  };
  const check = (next: BillingDraft) => {
    setChecked(next.jql === undefined ? rules[next.step] : evaluate(next.jql));
    requestAnimationFrame(() => document.getElementById("billing-result")?.scrollIntoView({ block: "nearest" }));
  };
  const selected = rules[step];
  const jql = draft.jql ?? selected.jql;
  const result = editing ? checked : selected;
  const rows = result?.rows ?? [];
  const before = rows.filter(r => r.original.matches.billing.match).length;
  const after = rows.filter(r => r.proposed.matches.billing.match).length;
  const kept = rows.filter(r => r.original.matches.billing.match && r.proposed.matches.billing.match).length;
  const otherGaps = result?.after.witnesses.filter(w => w.fallbackOnly && w.fields.otherLabel && !w.fields.labels?.length) ?? [];
  const missed = rows.filter(r => r.proposed.fallbackOnly);
  const overlaps = rows.filter(r => r.proposed.matches.billing.match && r.proposed.matches.urgent.match).map(r => r.name);
  const failure = result?.after.witnesses[0];
  return <>
    <div className="row between wrap heading">
      <div>
        <div className="row wrap"><h1>{editing ? "Compare Billing rules" : "Billing example"}</h1><Badge tone="info">Simulated · No live Jira checks</Badge></div>
        <p className="muted">Each request should reach either Billing or Urgent. “All requests” is a backup list. Your project drafts stay unchanged.</p>
      </div>
      {editing ? <div className="row wrap">
        <button onClick={() => show("Billing example")}>Back to example</button>
        <button onClick={() => show("Compare")}>Compare my queues</button>
      </div> : <button onClick={() => show("Workbench")}>Back to workbench</button>}
    </div>
    {editing ? <section className="panel stack">
      <div className="field-grid diff">
        <div>
          <h3>Original Billing filter</h3>
          <code>{policy.queues[0].jql}</code>
          <p className="muted">Urgent keeps requests tagged “urgent”. Choose a starting rule or edit the Billing filter, then compare.</p>
        </div>
        <label>Candidate JQL
          <textarea rows={5} value={jql} onChange={event => edit({ step, jql: event.target.value })} />
        </label>
      </div>
      <div className="row between wrap">
        <label className="row wrap">Starting rule
          <select value={step} onChange={e => edit({ step: Number(e.target.value) })}>
            {rules.map((rule, i) => <option key={rule.name} value={i}>{rule.name}</option>)}
          </select>
        </label>
        <div className="row wrap">
          <button disabled={jql === selected.jql} onClick={() => edit({ step })}>Reset rule</button>
          <button className="primary" disabled={!jql.trim() || jql.length > maxJqlLength} onClick={() => check(draft)}>Compare candidate</button>
        </div>
      </div>
      {jql.length > maxJqlLength && <Notice tone="warning">Shorten the candidate to {maxJqlLength} characters.</Notice>}
      {checked && <div id="billing-result" className="stack">
        {!rows.length ? <Notice tone="warning">
          <h2>Could not check this filter</h2>
          <p>{checked.after.model.unsupported.includes("State budget reached.") ? "Try fewer labels in this example."
            : "Reset the rule or try a condition on labels or priority."}</p>
          <details><summary>Check details</summary>{checked.after.model.unsupported.join(" ")}</details>
        </Notice> : <Notice tone={checked.safe ? "success" : "warning"}>
          <h2>{missed.length ? "Neither team sees " + missed.map(r => r.name).join(" or ")
            : overlaps.length ? "Both teams see " + overlaps.join(" and ")
            : otherGaps.length ? "All five samples pass, but unlisted labels still slip through"
            : failure ? "All five samples pass, but another request fails"
            : checked.outside ? "The filter also changes requests outside the test"
            : "Every tested request reaches one team. No other cases change."}</h2>
          {missed.map(({ name, labels, original, proposed }) => <p key={name}>
            <strong>{original.fallbackOnly ? "Still missing" : "New gap"} · {name}</strong> ({labels.join(" + ") || "no label"}) · {proposed.matches.billing.reasons[0]}
          </p>)}
          {!!overlaps.length && <p>{!!missed.length && <>Both teams see {overlaps.join(" and ")}. </>}Exclude urgent requests from Billing.</p>}
          {!!otherGaps.length && !missed.length && <p>Requests with only an unlisted label miss both teams at {otherGaps.length} of {policy.domain.priorities.length} priorities.</p>}
          {failure && !missed.length && !overlaps.length && !otherGaps.length &&
            <p>Priority {failure.fields.priorityId} · {failure.fields.labels?.join(" + ") || "No label"}{failure.fields.otherLabel && " + unlisted label"} · {teams(failure)}</p>}
          <p>{checked.passed}/{samples.length} samples passed · {checked.after.states.length - checked.after.witnesses.length}/{checked.after.states.length} generated cases passed · {checked.outside} other cases changed</p>
        </Notice>}
        {!!rows.length && (!checked.safe || previous) && <div className="row wrap">
          <button onClick={() => {
            const next = previous ?? { step: rules.length - 1, previous: draft };
            change(next);
            check(next);
          }}>{previous ? "Restore my filter" : "Try suggested fix"}</button>
          {!previous && <p className="muted">Send urgent requests to Urgent and the rest to Billing, only for the five priorities.</p>}
        </div>}
      </div>}
    </section> : <section className="panel stack walkthrough">
      <div className="rule-progress" aria-hidden="true">
        {rules.map((rule, i) => <span key={rule.name} className={i <= step ? "reached" : ""} />)}
      </div>
      <div className="row between wrap">
        <strong>Rule {step + 1} of {rules.length} · {selected.name}</strong>
        <div className="row wrap">
          <button disabled={!step} onClick={() => edit({ step: step - 1 })}>Previous</button>
          {step < rules.length - 1
            ? <button className="primary" onClick={() => edit({ step: step + 1 })}>Try next fix</button>
            : <button onClick={() => edit({ step: 0 })}>Start over</button>}
          <button className={selected.safe ? "primary" : ""} onClick={() => show("Billing draft")}>Edit & compare</button>
          {project && <button disabled={step === rules.length - 1 && !project.domain.priorities.length} onClick={() => {
            const targetScope = projectScope(project.domain) + " AND resolution IS EMPTY";
            const condition = step === rules.length - 1 ? guardedRule(project.domain) : selected.condition;
            preview({
              ...project, name: "Billing and Urgent", scope: targetScope, coverage: true, requireFallback: true,
              queues: policy.queues.map(q => ({ ...q, id: "draft-" + q.id, jql: q.jql.replace(scope, targetScope) })),
              exclusive: [["draft-billing", "draft-urgent"]], targets: [], regressions: [],
            }, targetScope + " AND " + condition);
          }}>Try in {project.domain.project.key}</button>}
        </div>
      </div>
      <Notice tone={selected.safe ? "success" : "warning"}>
        <h2>{selected.title}</h2>
        <p>{selected.detail}
          {selected.passed === samples.length && !!otherGaps.length && <> A request tagged only ‘refund’ still misses both teams at {otherGaps.length} of {policy.domain.priorities.length} priorities.</>}
          {selected.passed === samples.length && !otherGaps.length && <> {selected.after.states.length - selected.after.witnesses.length} of {selected.after.states.length} generated cases pass. {selected.outside ? `${selected.outside} other cases change.` : "No other cases change."}</>}
        </p>
      </Notice>
    </section>}
    {!!rows.length && <div className={editing ? "stack" : "field-grid"}>
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Billing · {before} → {after} requests</h2>
          <strong>{before - kept} left · {after - kept} entered</strong>
        </div>
        <div className="scroll"><table className="billing-samples" aria-label="Sample requests">
          <thead><tr><th>Request</th><th>Before</th><th>After</th><th>Result</th></tr></thead>
          <tbody>{rows.map(({ name, labels, original, proposed }) => <tr key={name} className={proposed.fallbackOnly ? "at-risk" : ""}>
            <th scope="row">{name}<div className="muted">{labels.join(" + ") || "No label"}</div></th>
            <td>{teams(original)}</td><td>{teams(proposed)}</td>
            <td>{proposed.fallbackOnly ? <Badge tone="danger">{original.fallbackOnly ? "Existing gap" : "New gap"}</Badge>
              : proposed.violations.length ? <Badge tone="warning">Overlap</Badge>
              : <Badge tone="success">{original.fallbackOnly ? "Restored" : "Covered"}</Badge>}</td>
          </tr>)}</tbody>
        </table></div>
        {!editing && <details><summary>Inspect Billing JQL</summary>
          <p>Before</p><code>{policy.queues[0].jql}</code>
          <p>After</p><code>{selected.jql}</code>
        </details>}
      </section>
      {!editing && <section className="panel stack">
        <h2>Compare Billing rules</h2>
        <p>Choose any rule. QueueLab checks the five samples, then tries more labels and priorities. The last column should stay at zero.</p>
        <div className="scroll"><table aria-label="Billing rule comparisons">
          <thead><tr><th>Billing rule</th><th>Samples passed</th><th>Generated cases passed</th><th>Other cases changed</th></tr></thead>
          <tbody>{rules.map((rule, index) => <tr key={rule.name} className={selected === rule ? "selected-row" : ""}>
            <th scope="row"><button className={selected === rule ? "primary" : ""} aria-pressed={selected === rule}
              onClick={() => edit({ step: index })}>{rule.name}</button></th>
            <td>{rule.passed}/{samples.length}</td>
            <td>{rule.after.states.length - rule.after.witnesses.length}/{rule.after.states.length}</td>
            <td><Badge tone={rule.outside ? "warning" : "success"}>{rule.outside}</Badge></td>
          </tr>)}</tbody>
        </table></div>
        <details><summary>Why do the totals change?</summary>
          <p>The samples share one priority. Generated cases cover five. The last two rules treat ‘payments’ like any other unlisted label, so fewer combinations are needed.</p>
        </details>
      </section>}
    </div>}
  </>;
}
