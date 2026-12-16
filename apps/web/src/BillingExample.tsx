import { useState } from "react";
import type { Policy, Witness } from "../../../packages/contracts";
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
  { name: "Limit to five priorities", condition: "((priority IN (1, 2, 3, 4, 5) AND (labels IS EMPTY OR labels NOT IN (urgent))) " +
      "OR ((priority NOT IN (1, 2, 3, 4, 5) OR priority IS EMPTY) AND labels = billing))",
    title: "Each request reaches one team in this example",
    detail: "For the five priorities we chose, Urgent sees urgent requests and Billing sees the rest. Other priorities keep the old rule." },
].map(rule => {
  const jql = scope + " AND " + rule.condition;
  const { before, after, outsideScope, outsideScopeCount, safe } = compare(policy, "billing", jql);
  const referenced = [...new Set(after.states.flatMap(s => s.fields.labels!))];
  const rows = samples.map(({ name, labels }) => {
    const fields = { projectId: "100", issueTypeId: "101", resolutionId: null, priorityId: "5", labels };
    const index = after.states.findIndex(s => representsCase(s.fields, fields, referenced));
    return { name, labels, original: before.states[index], proposed: after.states[index] };
  });
  const passed = rows.filter(r => !r.proposed.violations.length && r.proposed.matches[r.labels.includes("urgent") ? "urgent" : "billing"].match === true).length;
  return { ...rule, jql, rows, passed, after, safe, outside: outsideScopeCount ?? outsideScope.length };
});

function teams(item: Witness) {
  return policy.queues.filter(q => q.role === "business" && item.matches[q.id].match === true).map(q => q.name).join(" + ") || "All requests only";
}

export default function BillingExample({ close }: { close: () => void }) {
  const [step, select] = useState(0);
  const selected = rules[step];
  const { rows } = selected;
  const before = rows.filter(r => r.original.matches.billing.match).length;
  const after = rows.filter(r => r.proposed.matches.billing.match).length;
  const kept = rows.filter(r => r.original.matches.billing.match && r.proposed.matches.billing.match).length;
  const otherGaps = selected.after.witnesses.filter(w => w.fallbackOnly && w.fields.otherLabel && !w.fields.labels?.length);
  return <>
    <div className="row between wrap heading">
      <div>
        <div className="row wrap"><h1>Billing example</h1><Badge tone="info">Simulated · No live Jira checks</Badge></div>
        <p className="muted">Each request should reach either Billing or Urgent. “All requests” is a backup list. Your drafts stay unchanged.</p>
      </div>
      <button onClick={close}>Back to workbench</button>
    </div>
    <section className="panel stack">
      <div className="row between wrap">
        <strong>Rule {step + 1} of {rules.length} · {selected.name}</strong>
        <div className="row wrap">
          <button disabled={!step} onClick={() => select(step - 1)}>Previous</button>
          {step < rules.length - 1
            ? <button className="primary" onClick={() => select(step + 1)}>Try next fix</button>
            : <button onClick={() => select(0)}>Start over</button>}
        </div>
      </div>
      <Notice tone={selected.safe ? "success" : "warning"}>
        <h2>{selected.title}</h2>
        <p>{selected.detail}
          {selected.passed === samples.length && !!otherGaps.length && <> A request tagged only ‘refund’ still misses both teams at {otherGaps.length} of {policy.domain.priorities.length} priorities.</>}
          {selected.passed === samples.length && !otherGaps.length && <> {selected.after.states.length - selected.after.witnesses.length} of {selected.after.states.length} generated cases pass. {selected.outside ? `${selected.outside} other cases change.` : "No other cases change."}</>}
        </p>
      </Notice>
    </section>
    <div className="field-grid">
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Billing · {before} → {after} requests</h2>
          <strong>{before - kept} left · {after - kept} entered</strong>
        </div>
        <div className="scroll"><table aria-label="Sample requests">
          <thead><tr><th>Request</th><th>Before</th><th>After</th><th>Result</th></tr></thead>
          <tbody>{rows.map(({ name, labels, original, proposed }) => <tr key={name}>
            <th scope="row">{name}<div className="muted">{labels.join(" + ") || "No label"}</div></th>
            <td>{teams(original)}</td><td>{teams(proposed)}</td>
            <td>{proposed.fallbackOnly ? <Badge tone="danger">{original.fallbackOnly ? "Existing gap" : "New gap"}</Badge>
              : proposed.violations.length ? <Badge tone="warning">Overlap</Badge>
              : <Badge tone="success">{original.fallbackOnly ? "Restored" : "Covered"}</Badge>}</td>
          </tr>)}</tbody>
        </table></div>
        <details><summary>Inspect Billing JQL</summary>
          <p>Before</p><code>{policy.queues[0].jql}</code>
          <p>After</p><code>{selected.jql}</code>
        </details>
      </section>
      <section className="panel stack">
        <h2>Compare Billing rules</h2>
        <p>Choose any rule. QueueLab checks the five samples, then tries more labels and priorities. The last column should stay at zero.</p>
        <div className="scroll"><table aria-label="Billing rule comparisons">
          <thead><tr><th>Billing rule</th><th>Samples passed</th><th>Generated cases passed</th><th>Other cases changed</th></tr></thead>
          <tbody>{rules.map((rule, index) => <tr key={rule.name}>
            <th scope="row"><button className={selected === rule ? "primary" : ""} aria-pressed={selected === rule}
              onClick={() => { select(index); window.scrollTo(0, 0); }}>{rule.name}</button></th>
            <td>{rule.passed}/{samples.length}</td>
            <td>{rule.after.states.length - rule.after.witnesses.length}/{rule.after.states.length}</td>
            <td><Badge tone={rule.outside ? "warning" : "success"}>{rule.outside}</Badge></td>
          </tr>)}</tbody>
        </table></div>
        <details><summary>Why do the totals change?</summary>
          <p>The samples share one priority. Generated cases cover five. The last two rules treat ‘payments’ like any other unlisted label, so fewer combinations are needed.</p>
        </details>
      </section>
    </div>
  </>;
}
