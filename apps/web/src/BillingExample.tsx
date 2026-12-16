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
const samples = [["billing"], ["billing", "urgent"], ["payments"], ["payments", "urgent"], []];
const rules = [
  { name: "Switch to payments", condition: "labels = payments",
    detail: "Switch the Billing filter from ‘billing’ to ‘payments’. Both original requests leave. One loses its only team queue." },
  { name: "Accept both labels", condition: "labels IN (billing, payments)",
    detail: "The unlabeled request still has no team. Both urgent requests now appear in two team queues." },
  { name: "Include empty labels", condition: "(labels IS EMPTY OR (labels IN (billing, payments) AND labels NOT IN (urgent)))",
    detail: "Excluding urgent requests and accepting empty labels fixes the five samples." },
  { name: "All non-urgent", condition: "(labels IS EMPTY OR labels NOT IN (urgent))",
    detail: "Every modeled request has one team, but this also changes Billing for missing or unlisted priorities." },
  { name: "Limit to five priorities", condition: "((priority IN (1, 2, 3, 4, 5) AND (labels IS EMPTY OR labels NOT IN (urgent))) " +
      "OR ((priority NOT IN (1, 2, 3, 4, 5) OR priority IS EMPTY) AND labels = billing))",
    detail: "Urgent takes urgent requests and Billing takes the rest. Missing or unlisted priorities keep the original Billing rule." },
].map(rule => {
  const jql = scope + " AND " + rule.condition;
  const { before, after, outsideScope, outsideScopeCount, safe } = compare(policy, "billing", jql);
  const referenced = [...new Set(after.states.flatMap(s => s.fields.labels!))];
  const rows = samples.map(labels => {
    const fields = { projectId: "100", issueTypeId: "101", resolutionId: null, priorityId: "5", labels };
    const index = after.states.findIndex(s => representsCase(s.fields, fields, referenced));
    return { labels, original: before.states[index], proposed: after.states[index] };
  });
  const passed = rows.filter(r => !r.proposed.violations.length && r.proposed.matches[r.labels.includes("urgent") ? "urgent" : "billing"].match === true).length;
  return { ...rule, jql, rows, passed, after, safe, outside: outsideScopeCount ?? outsideScope.length };
});

function teams(item: Witness) {
  return policy.queues.filter(q => q.role === "business" && item.matches[q.id].match === true).map(q => q.name).join(" + ") || "Fallback only";
}

export default function BillingExample({ close }: { close: () => void }) {
  const [selected, select] = useState(rules[0]);
  const { rows } = selected;
  const before = rows.filter(r => r.original.matches.billing.match).length;
  const after = rows.filter(r => r.proposed.matches.billing.match).length;
  const kept = rows.filter(r => r.original.matches.billing.match && r.proposed.matches.billing.match).length;
  const otherGaps = selected.after.witnesses.filter(w => w.fallbackOnly && w.fields.otherLabel && !w.fields.labels?.length);
  return <>
    <div className="row between wrap heading">
      <div>
        <div className="row wrap"><h1>Billing example</h1><Badge tone="info">Simulated · No live Jira checks</Badge></div>
        <p className="muted">Each request needs exactly one team queue. The “All requests” queue is a fallback. Your project and drafts stay unchanged.</p>
      </div>
      <button onClick={close}>Back to workbench</button>
    </div>
    <div className="field-grid">
      <section className="panel stack" aria-live="polite">
        <div className="row between wrap">
          <h2>Billing · {before} → {after} requests</h2>
          <strong>{before - kept} left · {after - kept} entered</strong>
        </div>
        <div className="scroll"><table aria-label="Sample requests">
          <thead><tr><th>Labels</th><th>Before</th><th>After</th><th>Result</th></tr></thead>
          <tbody>{rows.map(({ labels, original, proposed }) => <tr key={labels.join()}>
            <th scope="row">{labels.join(" + ") || "Empty"}</th>
            <td>{teams(original)}</td><td>{teams(proposed)}</td>
            <td>{proposed.fallbackOnly ? <Badge tone="danger">{original.fallbackOnly ? "Existing gap" : "New gap"}</Badge>
              : proposed.violations.length ? <Badge tone="warning">Overlap</Badge>
              : <Badge tone="success">{original.fallbackOnly ? "Restored" : "Covered"}</Badge>}</td>
          </tr>)}</tbody>
        </table></div>
        <Notice tone={selected.safe ? "success" : "warning"}>{selected.detail}
          {selected.passed === samples.length && !!otherGaps.length && <> A request tagged only ‘refund’ still misses both teams at {otherGaps.length} of {policy.domain.priorities.length} priorities.</>}
        </Notice>
        <details><summary>Inspect Billing JQL</summary>
          <p>Before</p><code>{policy.queues[0].jql}</code>
          <p>After</p><code>{selected.jql}</code>
        </details>
      </section>
      <section className="panel stack">
        <h2>Compare Billing rules</h2>
        <p>Choose a rule to see which requests move. Urgent keeps every request tagged ‘urgent’.</p>
        <div className="scroll"><table aria-label="Billing rule comparisons">
          <thead><tr><th>Billing rule</th><th>Samples passed</th><th>Model passed</th><th>Changes outside scope</th></tr></thead>
          <tbody>{rules.map(rule => <tr key={rule.name}>
            <th scope="row"><button className={selected === rule ? "primary" : ""} aria-pressed={selected === rule}
              onClick={() => select(rule)}>{rule.name}</button></th>
            <td>{rule.passed}/{samples.length}</td>
            <td>{rule.after.states.length - rule.after.witnesses.length}/{rule.after.states.length}</td>
            <td><Badge tone={rule.outside ? "warning" : "success"}>{rule.outside}</Badge></td>
          </tr>)}</tbody>
        </table></div>
        <p className="muted">The samples share one priority. The model tests five. Each named label doubles the combinations. The last two comparisons group ‘payments’ with other labels.</p>
      </section>
    </div>
  </>;
}
