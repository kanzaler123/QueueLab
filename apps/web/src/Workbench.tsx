import { useMemo, useState } from "react";
import {
  ArrowRight, BookmarkPlus, Check, CheckCircle2, ChevronLeft, ChevronRight, CircleHelp,
  CircleX, FlaskConical, GitCompareArrows, Grid2x2, Minus, ShieldAlert, X,
} from "lucide-react";
import type { CheckRun, Domain, Policy, Witness } from "../../../packages/contracts";
import { Badge, CopyButton, JiraBadge, Notice, labelName, priorityName, workflowName } from "./ui";

type Props = {
  policy: Policy;
  run: CheckRun;
  caseItem?: Witness;
  select: (item: Witness) => void;
  synthetic: boolean;
  compare: (item: Witness) => void;
  verify: (item: Witness) => void;
  remember: (item: Witness) => void;
};

function verdict(item: Witness, complete: boolean) {
  const first = item.violations[0];
  if (first) return {
    tone: "danger",
    icon: X,
    label: { coverage: "Gap", overlap: "Overlap", fallback: "No fallback", target: "Wrong queue" }[first.kind],
  };
  if (!complete || Object.values(item.matches).some(result => result.match === "unknown"))
    return { tone: "warning", icon: CircleHelp, label: "Unknown" };
  return { tone: "success", icon: Check, label: "Pass" };
}

function Summary({ run, synthetic, noIssues }: Pick<Props, "run" | "synthetic"> & { noIssues: boolean }) {
  const { model, history, witnesses, states } = run;
  const failing = witnesses.length;
  const complete = model.complete && model.status !== "UNKNOWN" && run.validity === "CURRENT";
  const historyComplete = history.status === "COMPLETE_FOR_SCOPE" && run.validity === "CURRENT";
  const onlyCoverage = failing > 0 && witnesses.every(w => w.violations.every(v => v.kind === "coverage"));
  const disagreement = run.jiraStatus === "JIRA_DISAGREES";
  const partial = !historyComplete || run.jiraStatus === "PENDING_INDEX"
    || (!synthetic && !noIssues && run.jiraStatus === "NOT_CHECKED");
  const failed = disagreement || failing > 0 || history.expectationFailures.length > 0;
  const TitleIcon = failed ? ShieldAlert : !complete || partial ? CircleHelp : CheckCircle2;
  const title = disagreement ? "Model and Jira results differ" : !complete ? "Model check incomplete"
    : !failing && history.expectationFailures.length ? "Regression expectations failed"
    : !failing ? partial ? "Regression check incomplete" : "Model checks passed"
    : `${failing} ${failing === 1 ? "case" : "cases"} ${onlyCoverage
      ? failing === 1 ? "reaches no team" : "reach no team"
      : failing === 1 ? "violates the policy" : "violate the policy"}`;
  const sampleState = history.expectationFailures.length ? "Failed" : partial ? "Incomplete"
    : history.observedIssueCount ? "Passed" : "No samples";

  return (
    <section className={`panel overview ${failed ? "danger" : !complete || partial ? "warning" : "success"}`} aria-label="Coverage summary">
      <div className="row">
        <span className={`status-icon ${failed ? "danger" : !complete || partial ? "warning" : "success"}`}><TitleIcon size={23} /></span>
        <div>
          <h2>{title}</h2>
          <p className="muted">{complete ? `${states.length - failing} of ${states.length} in-scope cases passed the model check.`
            : `${model.exploredStates} states checked so far. ${failing} known failures.`}</p>
          {complete && states.length > 0 && <meter className="coverage-meter" aria-label="Passing model cases"
            min={0} max={states.length} value={states.length - failing} />}
        </div>
      </div>
      {!noIssues && <div className="summary-detail">
        <span className="muted">{synthetic ? "Synthetic samples" : "Visible regressions"}</span>
        <div className="row"><strong>{history.observedIssueCount}</strong>
          <Badge tone={history.expectationFailures.length ? "danger" : partial ? "warning" : history.observedIssueCount ? "success" : "neutral"}>
            {sampleState}
          </Badge>
        </div>
      </div>}
      <div className="summary-detail">
        <span className="muted">Jira regressions</span>
        <div>{noIssues ? <Badge>No issues selected</Badge> : synthetic ? <Badge>Not run</Badge> : <JiraBadge status={run.jiraStatus} />}</div>
      </div>
    </section>
  );
}

type MatrixRow = {
  key: string;
  cells: Map<string | null | undefined, Witness>;
  searchText: string;
};

function Matrix({ run, domain, selected, select }: {
  run: CheckRun;
  domain: Domain;
  selected: Witness;
  select: (item: Witness) => void;
}) {
  const [failOnly, setFailOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const { allRows, columns } = useMemo(() => {
    const groups = new Map<string, Map<string | null | undefined, Witness>>();
    const cols = new Set<string | null | undefined>();
    for (const state of run.states) {
      if (failOnly && !state.violations.length) continue;
      const key = JSON.stringify([state.fields.labels, !!state.fields.otherLabel, state.fields.statusId,
        state.fields.resolutionId, state.fields.selectIds]);
      let row = groups.get(key);
      if (!row) {
        row = new Map();
        groups.set(key, row);
      }
      row.set(state.fields.priorityId, state);
      cols.add(state.fields.priorityId);
    }
    const list: MatrixRow[] = [];
    for (const [key, cells] of groups.entries()) {
      const sample = [...cells.values()][0];
      const text = `${labelName(sample.fields)} ${workflowName(domain, sample.fields)} ${[...cells.values()].flatMap(c =>
        c.violations.flatMap(v => [v.kind, verdict(c, true).label])).join(" ")}`.toLowerCase();
      list.push({ key, cells, searchText: text });
    }
    return { allRows: list, columns: [...cols] };
  }, [run.states, failOnly, domain]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? allRows.filter(row => row.searchText.includes(needle)) : allRows;
  }, [allRows, query]);

  const totalPages = Math.max(1, Math.ceil(rows.length / 8));
  const safePage = Math.min(page, totalPages - 1);
  const complete = run.model.complete && run.model.status !== "UNKNOWN" && run.validity === "CURRENT";

  return (
    <section className="panel stack matrix-panel">
      <div className="row between wrap">
        <h2 className="row"><Grid2x2 />Check by label and priority</h2>
        <div className="row wrap">
          {allRows.length > 8 && (
            <input
              className="matrix-filter"
              type="search"
              aria-label="Filter boundary rows"
              placeholder="Filter labels, status, field..."
              value={query}
              onChange={event => { setQuery(event.target.value); setPage(0); }}
            />
          )}
          <div className="segmented" role="group" aria-label="Filter cases">
            <button onClick={() => { setFailOnly(false); setPage(0); }} aria-pressed={!failOnly}>All {run.states.length}</button>
            <button disabled={!run.witnesses.length} aria-pressed={failOnly} onClick={() => {
              if (!selected.violations.length) select(run.states.find(w => w.violations.length)!);
              setFailOnly(true);
              setPage(0);
            }}>Failed {run.witnesses.length}</button>
          </div>
        </div>
      </div>
      <div className="scroll">
        <table className="matrix" aria-label="Model cases by labels and priority">
          <thead>
            <tr>
              <th scope="col" className="axis">Labels <ArrowRight size={14} /> Priority</th>
              {columns.map(id => <th scope="col" key={String(id)}>{priorityName(domain, id)}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.slice(safePage * 8, safePage * 8 + 8).map(row => {
              const fields = [...row.cells.values()][0].fields;
              const workflow = workflowName(domain, fields);
              return <tr key={row.key}>
                <th scope="row">
                  {workflow && <div>{workflow}</div>}
                  <div className="labels">
                    {fields.labels?.map(label => <span className="label-tag" key={label}>{label}</span>)}
                    {fields.otherLabel && <span className="label-tag other">Unlisted</span>}
                    {!fields.labels?.length && !fields.otherLabel && <span className="muted">{labelName(fields)}</span>}
                  </div>
                </th>
                {columns.map(id => {
                  const item = row.cells.get(id);
                  if (!item) return <td key={String(id)}><Minus size={14} aria-label="Not displayed" /></td>;
                  const { tone, icon: Icon, label } = verdict(item, complete);
                  return <td key={String(id)}>
                    <button className={`cell ${tone}`} aria-pressed={selected === item} onClick={() => {
                      select(item);
                      if (window.matchMedia("(max-width: 850px)").matches) {
                        requestAnimationFrame(() => document.getElementById("case-details")?.scrollIntoView({ block: "nearest" }));
                      }
                    }}
                      aria-label={`${priorityName(domain, id)} priority, ${labelName(fields)} labels, ${workflow ? workflow + ", " : ""}${label}`}>
                      <Icon size={16} />{label}
                    </button>
                  </td>;
                })}
              </tr>;
            })}
            {rows.length === 0 && (
              <tr><td colSpan={columns.length + 1} className="muted">No rows match the current filter.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > 8 && <div className="row end wrap">
        <button className="icon" aria-label="Previous rows" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}><ChevronLeft /></button>
        {totalPages > 4 ? (
          <select aria-label="Matrix page" className="page-jump" value={safePage} onChange={e => setPage(Number(e.target.value))}>
            {Array.from({ length: totalPages }, (_, idx) => <option key={idx} value={idx}>Page {idx + 1} / {totalPages}</option>)}
          </select>
        ) : (
          <span>{safePage + 1} / {totalPages}</span>
        )}
        <button className="icon" aria-label="Next rows" disabled={safePage + 1 >= totalPages}
          onClick={() => setPage(safePage + 1)}><ChevronRight /></button>
      </div>}
      <p className="muted matrix-note">Select a case to see which queues match and why. <strong>Unlisted</strong> means one or more labels your rules never mention.</p>
    </section>
  );
}

function CaseDetail({ selected, policy, synthetic, compare, verify, remember }: Omit<Props, "run"> & { selected: Witness }) {
  return (
    <section id="case-details" className="panel stack case-detail">
      <div className="row between wrap">
        <h2>Case details</h2>
        {selected.jiraStatus === "NOT_CHECKED" ? <Badge>Model only</Badge> : <JiraBadge status={selected.jiraStatus} />}
      </div>
      <div className="row case-fields">
        <div><span className="muted">Priority</span><strong>{priorityName(policy.domain, selected.fields.priorityId)}</strong></div>
        <div><span className="muted">Labels</span><strong>{labelName(selected.fields)}</strong></div>
      </div>
      {workflowName(policy.domain, selected.fields) && <p>{workflowName(policy.domain, selected.fields)}</p>}
      {selected.fixtureId && <p>Test issue ID · {selected.fixtureId}</p>}
      {(selected.violations.length > 0 || selected.fallbackOnly) &&
        <Notice tone={selected.violations.length ? "danger" : "info"}>
          {selected.fallbackOnly && <><strong>Fallback only</strong><p>This request appears in a backup list but misses every team’s working queue.</p></>}
          {selected.violations.filter(v => !selected.fallbackOnly || v.kind !== "coverage")
            .map((v, i) => <p key={i}>{v.message}</p>)}
        </Notice>}
      <div className="row wrap actions">
        <button className="primary" onClick={() => compare(selected)}><GitCompareArrows />Compare change</button>
        {!synthetic && <button onClick={() => verify(selected)}><FlaskConical />Verify in Jira</button>}
        <button className="subtle" onClick={() => remember(selected)}><BookmarkPlus />Add expectation</button>
      </div>
      <div>
        <h3>Queue membership</h3>
        {policy.queues.map(queue => {
          const evaluation = selected.matches[queue.id];
          const match = evaluation?.match ?? "unknown";
          const Icon = match === true ? CheckCircle2 : match === false ? CircleX : CircleHelp;
          return <details key={queue.id} className="trace">
            <summary>
              <span className="row">
                <Icon size={17} className={match === true ? "good" : match === false ? "muted" : "uncertain"} />
                <strong className="grow">{queue.name}</strong>
                {policy.queues.some(q => q.kind !== queue.kind) && <Badge>{queue.kind === "draft" ? "Draft" : "Jira"}</Badge>}
                {queue.role !== "business" && <Badge>{queue.role}</Badge>}
                <ChevronRight size={15} />
              </span>
              <span className="trace-reason">{evaluation?.reasons[0] ??
                (match === true ? "Matched" : match === false ? "No match" : "Unknown")}</span>
            </summary>
            <code>{queue.jql || "JQL unavailable"}</code>
            {evaluation?.reasons.slice(1).map((reason, i) => <p key={i}>{reason}</p>)}
          </details>;
        })}
      </div>
    </section>
  );
}

export function Workbench(props: Props) {
  const { run, policy } = props;
  const { states, model, history } = run;
  const noIssues = !props.synthetic && !policy.regressions.length && run.jiraStatus === "NOT_CHECKED"
    && history.status === "COMPLETE_FOR_SCOPE" && !history.observedIssueCount;
  const diagnostics = props.synthetic ? [] : run.diagnostics.filter(message =>
    !noIssues || message !== "No real regression issues selected. Membership has not been verified.");
  const warnings = [...model.unsupported, ...diagnostics];
  const selected = props.caseItem ?? states.find(item => item.fixtureId) ?? states.find(item => item.violations.length) ?? states[0];
  return (
    <div className="stack">
      <Summary {...props} noIssues={noIssues} />
      {run.validity === "STALE" && <Notice tone="warning">This result is stale. Reload the project before comparing changes.</Notice>}
      {run.jiraStatus === "JIRA_DISAGREES" && <Notice tone="danger">Jira returned different membership results from the model. Review the regression issues.</Notice>}
      {run.jiraStatus === "PENDING_INDEX" && <Notice tone="warning">Jira is still indexing the issues. Check again when results stabilize.</Notice>}
      {warnings.length > 0 && <Notice tone="warning">
        {warnings.map((message, index) => <p key={index}>{message}</p>)}
      </Notice>}
      {history.expectationFailures.map((message, index) => <Notice key={index} tone="danger">{message}</Notice>)}
      {selected ? <div className="workbench">
        <Matrix run={run} domain={policy.domain} selected={selected} select={props.select} />
        <CaseDetail {...props} selected={selected} />
      </div> : <Notice tone="warning">No model cases are available. Review the scope, field values and supported conditions.</Notice>}
      <details className="panel evidence">
        <summary>Check evidence & scope</summary>
        <dl>
          <dt>Policy ID</dt><dd className="row wrap"><span>{policy.id}</span><CopyButton value={policy.id} label="policy ID" /></dd>
          <dt>Policy fingerprint</dt><dd className="row wrap"><span>{run.policyFingerprint}</span><CopyButton value={run.policyFingerprint} label="policy fingerprint" /></dd>
          <dt>Scope</dt><dd><code>{policy.scope}</code></dd>
          <dt>Model</dt><dd>{model.status} · {model.exploredStates} of {model.totalStates} {model.compressed ? `groups covering ${model.concreteStates} combinations` : "states"} explored · Engine {run.engineVersion}</dd>
          <dt>Assumptions</dt><dd>{model.assumptions.join(" ") || "None recorded"}</dd>
          {run.diagnostics.length > 0 && <><dt>Diagnostics</dt><dd>{run.diagnostics.join(" ")}</dd></>}
          <dt>Visible history</dt><dd>{history.status} · {history.observedIssueCount} issues</dd>
          <dt>Observation window</dt><dd>{run.observedFrom} – {run.observedUntil}</dd>
          <dt>Queue fingerprint</dt><dd>{run.sourceFingerprint}</dd>
          <dt>Domain fingerprint</dt><dd>{run.domainFingerprint}</dd>
        </dl>
      </details>
    </div>
  );
}
