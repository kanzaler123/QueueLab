import { useMemo, useState } from "react";
import { Check, CircleHelp, Download, Minus, X } from "lucide-react";
import type { OracleReport, Policy, Truth } from "../../../packages/contracts";
import { Badge, JiraBadge, Notice, count, labelName, priorityName, queueRoles, workflowName } from "./ui";

function answer(value: Truth) {
  return value === true ? "Match" : value === false ? "No match" : "Unknown";
}

export function OracleMatrix({ report, policy, reviewQueues, exportReport }: {
  report: OracleReport;
  policy: Policy;
  reviewQueues: () => void;
  exportReport: () => void;
}) {
  const { domain } = policy;
  const { groups, affected } = useMemo(() => {
    const queues = report.rows.filter(line => line.queue);
    const all = [...queues, ...report.rows.filter(line => !line.queue)];
    const byId = new Map(report.issues.map(issue => [issue.id, issue]));
    const affected = new Set<OracleReport["issues"][number]>();
    const review = all.filter(line => {
      const problems = line.cells.filter(c => line.errors.length || c.local === "unknown" || c.jira === "unknown" || c.local !== c.jira);
      for (const cell of problems) affected.add(byId.get(cell.issueId)!);
      return problems.length > 0;
    });
    return { groups: { Queues: queues, "Needs review": review, "All queries": all }, affected: [...affected] };
  }, [report]);
  const [view, setView] = useState<keyof typeof groups>(groups["Needs review"].length ? "Needs review"
    : groups.Queues.length ? "Queues" : "All queries");
  const [selected, setSelected] = useState({ row: 0, column: 0 });
  const rows = groups[view];
  const issues = view === "Needs review" ? affected : report.issues;
  const cellMaps = useMemo(() =>
    rows.map(line => new Map(line.cells.map(c => [c.issueId, c]))),
  [rows]);
  const safeRow = Math.min(selected.row, Math.max(0, rows.length - 1));
  const safeColumn = Math.min(selected.column, Math.max(0, issues.length - 1));
  const row = rows[safeRow];
  const issue = issues[safeColumn];
  const cell = issue ? cellMaps[safeRow]?.get(issue.id) : undefined;
  const teams = groups.Queues.filter(line => line.queue?.role === "business");
  const scope = report.rows.find(line => !line.queue && line.name === "Scope");
  const inScope = report.status === "JIRA_CONFIRMED" && scope
    ? report.issues.filter(item => scope.cells.some(c => c.issueId === item.id && c.jira === true)) : [];
  const matches = (id: string, queueId: string) => groups.Queues.find(line => line.queue?.id === queueId)
    ?.cells.find(c => c.issueId === id)?.jira;
  const gaps = policy.coverage && teams.length ? inScope.filter(item => teams.every(line => matches(item.id, line.queue!.id) === false)) : [];
  const overlaps = inScope.filter(item => policy.exclusive.some(group =>
    group.filter(id => matches(item.id, id) === true).length > 1));
  const observerOnly = report.status === "NOT_CHECKED" && !report.differences && report.unknown > 0 &&
    groups["Needs review"].length > 0 && groups["Needs review"].every(line => line.queue?.role === "observer" &&
      !line.errors.length && line.cells.every(c => c.jira !== "unknown"));

  return (
    <section className="panel stack">
      <div className="row between wrap">
        <h2>Local vs. Jira</h2>
        {report.status === "JIRA_CONFIRMED" ? <Badge tone="info">Model and Jira agree</Badge> : <JiraBadge status={report.status} />}
      </div>
      {(!!gaps.length || !!overlaps.length) && <Notice tone="danger">
        {!!gaps.length && <p><strong>No team queue</strong> · {gaps.map(i => i.key).join(", ")}</p>}
        {!!overlaps.length && <p><strong>Multiple exclusive queues</strong> · {overlaps.map(i => i.key).join(", ")}</p>}
        <p>These issues break the current rules even though Jira and the model agree on which filters match.</p>
      </Notice>}
      {(observerOnly || (policy.coverage && !teams.length)) && <Notice tone="warning">
        {observerOnly && <p>All {report.unknown} unknown results come from observe-only filters · {groups["Needs review"].map(r => r.name).join(", ")}.
          Jira returned a result, but the model could not evaluate these filters. Exclude them only if they are outside your check.</p>}
        {policy.coverage && !teams.length && <p>Choose at least one team queue to check for missed requests.</p>}
        <button onClick={reviewQueues}>Review queue selection</button>
      </Notice>}
      <p>{count(report.issues.length, "issue")} · {count(report.rows.length, "query", "queries")} · <strong>{count(report.differences, "difference")}</strong> · {report.unknown} unknown</p>
      <details><summary>How these checks work</summary>
        <p>Queue rows compare your filters with Jira JQL. Probes check individual conditions. Select a cell to inspect the query and its result.</p>
        <p>{report.matrixCases} of 20 standard test cases matched the selected issues. This separate test set is optional.</p>
      </details>
      <p className="muted">Observed {report.observedAt}. These results apply only to the issues read back for your account.</p>
      {report.diagnostics.map((message, i) => <Notice key={i} tone="warning">{message}</Notice>)}
      {report.rows.flatMap((line, i) => line.errors.map((error, j) => <Notice key={`${i}-${j}`} tone="danger">{line.name} · {error}</Notice>))}
      <div className="segmented wrap" role="group" aria-label="Show queries">
        {(Object.keys(groups) as (keyof typeof groups)[]).map(name => <button key={name} aria-pressed={view === name}
          disabled={!groups[name].length} onClick={() => { setView(name); setSelected({ row: 0, column: 0 }); }}>
          {name} {groups[name].length}
        </button>)}
      </div>
      <div className="scroll oracle">
        <table aria-label="Local model and Jira query comparison">
          <thead><tr>
            <th scope="col">Query</th>
            {issues.map(issue => <th scope="col" key={issue.id}>{issue.key}</th>)}
          </tr></thead>
          <tbody>{rows.map((line, i) => <tr key={i}>
            <th scope="row">{line.name} {line.queue && <Badge>{line.queue.kind === "native" ? "Jira" : "Draft"}</Badge>}</th>
            {issues.map((item, j) => {
              const data = cellMaps[i]?.get(item.id);
              const unknown = !data || line.errors.length || data.local === "unknown" || data.jira === "unknown";
              const mismatch = data?.local !== data?.jira;
              const Icon = unknown ? CircleHelp : mismatch ? X : data?.local ? Check : Minus;
              const label = unknown ? "Unknown" : mismatch ? "Diff" : data?.local ? "Both yes" : "Both no";
              return <td key={item.id}>
                <button aria-label={`${line.name}${line.queue ? ", " + line.queue.kind : ""}, ${item.key}, ${label}`}
                  className={`cell ${unknown ? "warning" : mismatch ? "danger" : data?.local ? "success" : "neutral"}`}
                  aria-pressed={i === safeRow && j === safeColumn}
                  onClick={() => setSelected({ row: i, column: j })}>
                  <Icon size={15} />{label}
                </button>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      {issue && row && <div className="stack case-fields">
        <h3>{row.name} · {issue.key} {row.queue && <Badge>{row.queue.kind === "native" ? "Jira" : "Draft"} · {queueRoles[row.queue.role]}</Badge>}</h3>
        <code>{row.jql}</code>
        <p>{priorityName(domain, issue.fields.priorityId)} priority · Labels {labelName(issue.fields)}</p>
        {workflowName(domain, issue.fields) && <p>{workflowName(domain, issue.fields)}</p>}
        <p>Model · {answer(cell?.local ?? "unknown")} &nbsp; Jira · {answer(cell?.jira ?? "unknown")}</p>
        {cell?.reasons.map((reason, i) => <p key={i}>{reason}</p>)}
      </div>}
      <div className="row wrap">
        <button onClick={exportReport}><Download />Recheck & export JSON</button>
        <p className="muted">Includes issue IDs, read-back fields and JQL.</p>
      </div>
    </section>
  );
}
