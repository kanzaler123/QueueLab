import { useRef, useState } from "react";
import { Download, FlaskConical, RefreshCw, Search, Trash2 } from "lucide-react";
import * as client from "../../../packages/client";
import { fingerprint, type Fixture, type FixturePlan, type OracleReport, type Policy, type QueueLookup, type SlaCycle, type Truth, type Witness, type Workspace } from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { OracleMatrix } from "./OracleMatrix";
import { Badge, CopyButton, Dialog, Notice, count, download, labelName, priorityName, workflowName, type StartTask } from "./ui";

type Props = {
  policy: Policy;
  workspace: Workspace;
  start: StartTask;
  selected?: Witness;
  backToCase: () => void;
  reviewQueues: () => void;
  setFixtures: (records: Fixture[]) => void;
  rechecked: (ids: string[], report: OracleReport | undefined, labels: string[]) => string | undefined;
  draft: (id: string, issue: QueueLookup["issue"]) => void;
};

function combineFixtures(base: Fixture[], records: Fixture[]) {
  const merged = new Map<string, Fixture>();
  const order = { RESERVED: 0, CREATED: 1, DELETING: 2, DELETED: 3 };
  for (const item of [...base, ...records]) {
    const key = item.runId + "/" + item.index;
    const prior = merged.get(key);
    if (prior && order[prior.status] > order[item.status]) continue;
    merged.set(key, item);
  }
  return [...merged.values()];
}

function SlaReview({ start, policy }: { start: StartTask; policy: Policy }) {
  const [key, setKey] = useState("");
  const [baseline, setBaseline] = useState<QueueLookup>();
  const [latest, setLatest] = useState<QueueLookup>();
  const [noCycles, setNoCycles] = useState<string>();
  const compare = (first: QueueLookup, next?: QueueLookup) => {
    const rows: { name: string; before?: SlaCycle; after?: SlaCycle; beforeState?: string; afterState?: string; result: string }[] = [];
    for (const metric of first.metrics ?? []) {
      const current = next?.metrics?.find(m => m.id === metric.id);
      for (const before of metric.completed ?? []) {
        const after = current?.completed?.find(c => c.start === before.start && c.stop === before.stop);
        const complete = (c?: SlaCycle) => c && [c.start, c.stop, c.goalMs, c.elapsedMs, c.remainingMs].every(Number.isFinite);
        rows.push({ name: metric.name + " · Completed", before, after,
          result: !complete(before) || !complete(after) ? "Unverified" : fingerprint(before) === fingerprint(after)
            ? "Historical values preserved" : "Historical values differ" });
      }
      if (metric.active) {
        const before = metric.active;
        const same = before.start !== undefined && before.start === current?.active?.start;
        const after = same ? current?.active : current?.completed?.find(c => before.start !== undefined && c.start === before.start);
        rows.push({ name: metric.name + " · Ongoing", before, after,
          beforeState: metric.cycle, afterState: same ? current?.cycle : after && "Completed",
          result: !after ? "Unverified" : !same ? "Cycle completed" : after.goalMs === undefined || before.goalMs === undefined
            ? "Goal unverified" : before.goalMs !== after.goalMs ? "Goal changed on active cycle" : "Same goal on active cycle" });
      }
    }
    const matched = new Set(rows.map(row => row.after));
    for (const metric of next?.metrics ?? []) {
      for (const after of [...metric.completed ?? [], metric.active]) {
        if (!after || matched.has(after)) continue;
        const active = after === metric.active;
        rows.push({ name: metric.name + (active ? " · Ongoing" : " · Completed"), after,
          afterState: active ? metric.cycle : undefined,
          result: after.start === undefined ? "Unverified" : "First seen on recheck" });
      }
    }
    return rows;
  };
  const read = (save: boolean) => {
    setLatest(undefined);
    setNoCycles(undefined);
    start("Reading SLA cycles", async ({ signal }) => {
      const data = await client.lookup(key.trim(), true);
      signal.throwIfAborted();
      if (!data.metrics?.length) {
        setNoCycles([data.issue.key + " has no visible SLA cycles. Try a customer request with an SLA.", ...data.diagnostics].join(" · "));
        return;
      }
      if (!baseline) { setBaseline(data); return; }
      if (data.issue.id !== baseline.issue.id || data.issue.fields.issueTypeId !== baseline.issue.fields.issueTypeId) {
        throw new Error("The issue or work type changed. Capture a new baseline.");
      }
      setLatest(data);
      if (save) download("queuelab-sla-cycles", { engineVersion, project: policy.domain.project.key, issueId: data.issue.id,
        workType: data.issue.fields.issueTypeId, scope: "Current user", from: baseline.observedAt, to: data.observedAt,
        before: baseline.metrics, after: data.metrics, checks: compare(baseline, data) });
    });
  };
  const rows = baseline ? compare(baseline, latest) : [];
  const describe = (cycle?: SlaCycle, state?: string) => cycle ? (state ? state + " · " : "") + [cycle.goalMs, cycle.elapsedMs, cycle.remainingMs]
    .map(ms => ms === undefined ? "?" : Math.round(ms / 600) / 100).join(" / ") : "Unknown";
  return <details><summary>Check SLA cycles before and after a change</summary>
    <p>Read again after a change to see new cycles alongside the original ones. Use the latest reading as your baseline to track them from now on.</p>
    <div className="row wrap">
      <label>SLA request key<input value={key} onChange={e => { setKey(e.target.value); setBaseline(undefined); setLatest(undefined); setNoCycles(undefined); }} /></label>
      <button disabled={!key.trim()} onClick={() => read(false)}>{baseline ? "Read cycles again" : "Capture SLA baseline"}</button>
      {latest && <button onClick={() => read(true)}>Recheck and export cycles</button>}
      {latest && <button onClick={() => { setBaseline(latest); setLatest(undefined); }}>Use latest as baseline</button>}
    </div>
    {noCycles && <Notice tone="warning">{noCycles}</Notice>}
    {baseline && <>
      <p>{baseline.issue.key} · {baseline.observedAt} → {latest?.observedAt ?? "Awaiting recheck"} · Goal / elapsed / remaining minutes</p>
      {!rows.length ? <Notice tone="warning">No ongoing or completed cycles to compare.</Notice> :
        <div className="scroll"><table><thead><tr><th>Metric and start</th><th>Original</th><th>Current</th><th>Finding</th></tr></thead>
          <tbody>{rows.map((r, i) => {
            const start = r.before?.start ?? r.after?.start;
            return <tr key={i}>
              <th>{r.name} · {start !== undefined ? new Date(start).toISOString() : "Unknown start"}</th>
              <td>{r.before ? describe(r.before, r.beforeState) : "No baseline"}</td>
              <td>{latest ? describe(r.after, r.afterState) : "—"}</td><td>{latest ? r.result : "Awaiting recheck"}</td>
            </tr>;
          })}</tbody></table></div>}
    </>}
  </details>;
}

export function IssueLookup({ issueKey, start, draft, domain }: {
  issueKey?: string; start: StartTask; draft?: Props["draft"]; domain: Policy["domain"];
}) {
  const [key, setKey] = useState(issueKey ?? "");
  const [report, setReport] = useState<QueueLookup>();
  const [search, setSearch] = useState("");
  const [openError, setOpenError] = useState(false);
  const answer = (value: Truth) => value === "unknown" ? "Unknown" : value ? "Yes" : "No";
  const find = () => start("Checking native queues", async ({ signal }) => {
    const result = await client.lookup(issueKey ?? key.trim());
    signal.throwIfAborted();
    setSearch("");
    setOpenError(false);
    setReport(result);
  });
  const listed = report?.queues.filter(q => q.listed === true) ?? [];
  const queues = report?.queues.filter(q => q.name.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  const status = (id: string) => domain.statuses?.find(s => s.id === id)?.name ?? "#" + id;
  return <>
    {issueKey ? <button onClick={find}>{issueKey}</button> : <form className="row wrap lookup" onSubmit={e => { e.preventDefault(); find(); }}>
      <label className="grow">Jira issue key
        <input placeholder={`${domain.project.key}-12 or numeric ID`} required value={key} onChange={event => setKey(event.target.value)} />
      </label>
      <button className="primary" disabled={!key.trim()}><Search />Find issue</button>
    </form>}
    {report && <Dialog wide title={`${report.issue.key} · ${report.issueType}`} close={() => setReport(undefined)}>
      <div className="case-fields stack">
        <strong>Confirmed in {listed.length} of {report.queues.length} native queues
          {listed.length > 0 && " · " + listed.map(q => q.name).join(", ")}</strong>
        <p>Priority · {priorityName(domain, report.issue.fields.priorityId)} · Labels · {labelName(report.issue.fields)}
          {" · "}{report.queues.filter(q => q.listed === "unknown").length} lists unverified</p>
      </div>
      {report.diagnostics.map(message => <Notice key={message} tone="warning">{message}</Notice>)}
      {report.lastChange && <p>Latest change to a modeled queue field · {report.lastChange.fields.join(", ")} · {report.lastChange.at}</p>}
      {!!report.history?.length && <details><summary>Observed history and field replay</summary>
        <p>Current rules with recorded changes and current project and work type. Missing historical values and original automation are unknown.</p>
        {report.history.map((h, i) => <div key={i} className="change-row">
          <strong>{h.at} · {h.fields.join(", ")}</strong>
          {h.fromStatus && h.toStatus && <p>Status · {status(h.fromStatus)} → {status(h.toStatus)}</p>}
          {h.before && h.after && <div className="field-grid">
            {[h.before, h.after].map((fields, j) => <div key={j}>
              <strong>{j ? "After" : "Before"}</strong>
              <p>Priority · {priorityName(domain, fields.priorityId)}</p>
              <p>Labels · {labelName(fields)}</p>
              <p>{workflowName(domain, fields)}</p>
            </div>)}
          </div>}
          {h.replay?.map((q, j) => <p key={j}>{q.name} · {answer(q.before)} → {answer(q.after)}</p>)}
        </div>)}
      </details>}
      <p className="muted">Your account · {report.observedAt}. Expand a queue to inspect its rule and local explanation.</p>
      {report.queues.length > 4 && <input type="search" aria-label="Filter queues" placeholder="Filter queues by name"
        value={search} onChange={e => setSearch(e.target.value)} />}
      {!queues.length && <p>{search ? "No queues match that name." : "No native queues are visible."}</p>}
      {queues.map(q => <details className="change-row" key={q.id}>
        <summary>{q.name} · Listed {answer(q.listed)} · Jira JQL {answer(q.matched)}</summary>
        <code>{q.jql}</code>
        {q.errors.map((error, i) => <Notice key={i} tone="warning">{error}</Notice>)}
        <p>Local model · {answer(q.local.match)}</p>
        {q.local.reasons.map((reason, i) => <p key={i}>{reason}</p>)}
        <div className="row wrap">
          {draft && <button onClick={() => { setReport(undefined); draft(q.id, report.issue); }}>Draft a change for this issue</button>}
          <CopyButton value={q.jql} label={q.name + " filter"} text="Copy filter" />
        </div>
      </details>)}
      <button onClick={async () => {
        try {
          const { router } = await import("@forge/bridge");
          await router.open(`/browse/${encodeURIComponent(report.issue.key)}`);
        } catch { setOpenError(true); }
      }}>Open issue in Jira</button>
      {openError && <Notice tone="warning">Could not open Jira. Search for {report.issue.key} in your project.</Notice>}
    </Dialog>}
  </>;
}

export function JiraChecks({ policy, workspace, start, selected, backToCase, reviewQueues, setFixtures, rechecked, draft }: Props) {
  const { domain } = policy;
  const [ids, setIds] = useState("");
  const [matches, setMatches] = useState<Awaited<ReturnType<typeof client.findCaseIssues>>>();
  const [report, setReport] = useState<OracleReport>();
  const [preview, setPreview] = useState<FixturePlan>();
  const [projectKey, setProjectKey] = useState("");
  const [caseId, setCaseId] = useState("");
  const [cleanup, setCleanup] = useState<Fixture[]>();
  const [pending, setPending] = useState<Fixture>();
  const [confirmedKey, setConfirmedKey] = useState("");
  const ledger = useRef(workspace.fixtures);
  const [recovery, setRecovery] = useState<Fixture>();
  const [recoveryId, setRecoveryId] = useState("");
  const active = workspace.fixtures.filter(item => item.status !== "DELETED");
  const runIds = [...new Set(active.map(item => item.runId))];
  const refs = [...new Set(ids.trim().toUpperCase().split(/[\s,]+/).filter(Boolean))];
  const validIds = refs.length > 0 && refs.length <= 50 && refs.every(id => /^(?:[A-Z][A-Z0-9_]*-)?[1-9]\d*$/.test(id));

  const mergeRecords = (records: Fixture[]) => {
    ledger.current = combineFixtures(ledger.current, records);
    setFixtures(ledger.current);
    return ledger.current;
  };

  const refresh = async (receipts: Fixture[] = [], extraRuns: string[] = []) => {
    const requestedRuns = [...new Set([...runIds, ...extraRuns])];
    const fresh = await client.load(domain.issueType.id, requestedRuns);
    const items = mergeRecords([...fresh.fixtures, ...receipts]);
    const deleted = new Set(items.filter(f => f.status === "DELETED" || f.status === "DELETING").flatMap(f => [f.issueId, f.key]));
    if (deleted.size) {
      setIds(previous => {
        const list = previous.toUpperCase().split(/[\s,]+/).filter(Boolean);
        if (list.some(id => deleted.has(id))) {
          setReport(undefined);
          setCaseId("");
        }
        return list.filter(id => !deleted.has(id)).join(", ");
      });
    }
    return items;
  };

  function findIssues() {
    if (!selected) return;
    setMatches(undefined);
    start("Finding visible issues for this case", async ({ signal }) => {
      const result = await client.findCaseIssues(policy, selected.fields);
      signal.throwIfAborted();
      setMatches(result);
    });
  }

  function runOracle(exportResult = false) {
    setReport(undefined);
    setMatches(undefined);
    setCaseId("");
    rechecked(refs, undefined, []);
    start("Reading issues and matching JQL", async ({ signal }) => {
      const issueIds = refs.some(ref => ref.includes("-"))
        ? [...new Set(await client.resolveIssueKeys(refs, domain.issueType.id))] : refs;
      signal.throwIfAborted();
      if (issueIds !== refs) rechecked(issueIds, undefined, []);
      const result = await client.oracle(policy, issueIds);
      signal.throwIfAborted();
      setReport(result);
      if (exportResult) download("queuelab-oracle", result);
      if (result.status === "JIRA_CONFIRMED") {
        const { referencedLabels } = await import("../../../packages/engine");
        signal.throwIfAborted();
        setCaseId(rechecked(issueIds, result, referencedLabels(policy)) ?? "");
      }
      if (!exportResult) requestAnimationFrame(() => document.getElementById("jira-result")?.scrollIntoView());
    });
  }
  function plan(single: boolean, swap = false) {
    setPreview(undefined);
    setProjectKey("");
    start("Checking test project permissions and fields", async ({ signal }) => {
      const next = await client.previewFixtures(policy, single ? selected?.fields : undefined, swap);
      signal.throwIfAborted();
      setPreview(next);
    });
  }
  function create(batch: FixturePlan) {
    setPreview(undefined);
    setReport(undefined);
    setIds("");
    setCaseId("");
    start("Creating test issues", async ({ signal, onProgress }) => {
      const created: Fixture[] = [];
      let primaryError: unknown;
      try {
        for (let i = 0; i < batch.cases.length; i++) {
          signal.throwIfAborted();
          const fixture = await client.createFixture(batch, i, projectKey);
          created.push(fixture);
          mergeRecords(created);
          setIds(created.map(f => f.issueId).join(", "));
          onProgress(i + 1, batch.cases.length);
        }
      } catch (err) {
        primaryError = err;
        throw err;
      } finally {
        try {
          await refresh(created, [batch.runId]);
        } catch (refreshError) {
          if (!primaryError) throw refreshError;
        }
      }
      requestAnimationFrame(() => document.getElementById("verify-case")?.scrollIntoView({ block: "center" }));
    }, "batch");
  }
  function remove(items: Fixture[]) {
    setCleanup(undefined);
    setReport(undefined);
    start("Cleaning up registered test issues", async ({ signal, onProgress }) => {
      const deleted: Fixture[] = [];
      const failures: string[] = [];
      const extraRuns = [...new Set(items.map(item => item.runId))];
      for (const [index, fixture] of items.entries()) {
        if (signal.aborted) break;
        try {
          const receipt = await client.cleanupFixture(fixture.runId, fixture.index);
          deleted.push(receipt);
          mergeRecords([receipt]);
          setIds(previous => previous.split(/[\s,]+/).filter(id => id && id !== receipt.issueId).join(", "));
        } catch (error) {
          failures.push(`${fixture.key ?? fixture.issueId}: ${error instanceof Error ? error.message : "Cleanup interrupted."}`);
        }
        onProgress(index + 1, items.length);
      }
      try {
        await refresh(deleted, extraRuns);
      } catch {
        failures.push("Could not reload the ledger. Refresh before retrying.");
      }
      if (failures.length) throw new Error(`Deleted ${deleted.length} of ${items.length}. ${failures.join(" ")}`);
    }, "batch");
  }
  if (workspace.mode === "synthetic") return (
    <section className="panel stack">
      <h2>Jira checks</h2>
      <Notice tone="info">Synthetic preview uses the local model. To verify a case against Jira, open QueueLab in a dedicated Jira Service Management test project.</Notice>
      <p>In Jira, look up a request by key, compare queue membership or review SLA changes. Creating test requests is optional.</p>
    </section>
  );

  return (
    <div className="stack">
      <section className="panel stack lookup-panel">
        <h2>Find an issue in Jira queues</h2>
        <p>Enter one issue to see every visible Jira queue it appears in, including queues outside this policy.</p>
        <IssueLookup start={start} draft={draft} domain={domain} />
        <SlaReview start={start} policy={policy} />
      </section>
      <section id="verify-case" className="panel stack">
        <div className="row between wrap">
          <h2>Compare against Jira</h2>
          <Badge>Read only</Badge>
        </div>
        <p className="muted">Check whether real issues match the queues QueueLab predicts. Use issues you can view in {domain.project.key}.</p>
        {selected && <div className="case-fields">
          <div>
            <strong>Selected model case</strong>
            <p>{priorityName(domain, selected.fields.priorityId)} priority · Labels {labelName(selected.fields)}</p>
            {workflowName(domain, selected.fields) && <p>{workflowName(domain, selected.fields)}</p>}
          </div>
          <span className="row wrap end">
            {selected.fixtureId && <button onClick={() => { setIds(selected.fixtureId!); setReport(undefined); }}>Use linked issue {selected.fixtureId}</button>}
            <button title="Search up to 100 of the newest visible issues of this work type" onClick={findIssues}><Search />Find matching issues</button>
          </span>
        </div>}
        {matches && <div role="status">
          {!matches.checked ? <p>No visible {domain.issueType.name} issues found in {domain.project.key}. Check the work type and your project access.</p>
            : !matches.keys.length ? <p>No match among {count(matches.checked, "recent visible issue")}. Try another case or enter an issue key below.</p>
            : <>
              <p>{count(matches.checked, "recent issue")} checked · {count(matches.keys.length, "match", "matches")}. Select issues, then run Jira checks to verify the queues.</p>
              <div className="row wrap">
                {matches.keys.slice(0, 5).map(key => <button key={key} className={refs.includes(key) ? "selected-row" : ""}
                  aria-pressed={refs.includes(key)} disabled={!refs.includes(key) && refs.length >= 50}
                  onClick={() => {
                    setIds((refs.includes(key) ? refs.filter(ref => ref !== key) : [...refs, key]).join(", "));
                    setReport(undefined);
                  }}>
                  {refs.includes(key) ? "Remove" : "Add"} {key}
                </button>)}
                {matches.keys.length > 5 && <span className="muted">Showing the 5 newest matches</span>}
              </div>
            </>}
        </div>}
        <label>Jira issue IDs or keys
          <textarea rows={2} value={ids} placeholder={`${domain.project.key}-12, ${domain.project.key}-19, 10421`}
            onChange={event => { setIds(event.target.value); setReport(undefined); }} />
        </label>
        {!!refs.length && !validIds && <p role="alert" className="uncertain">{refs.length > 50
          ? "Choose up to 50 issues." : "Separate Jira keys or numeric IDs with spaces, commas or new lines."}</p>}
        <div className="row between wrap">
          <p className="muted">Up to 50 visible issues in {domain.project.key} · {domain.issueType.name}</p>
          <button className="primary" disabled={!validIds} onClick={() => runOracle()}>
            <FlaskConical />Run Jira checks
          </button>
        </div>
      </section>
      {report && <div id="jira-result" className="stack">
        {selected && <Notice tone={!caseId ? "warning" : selected.violations.length ? "danger" : "success"}>
          <div className="row between wrap">
            <p>{!caseId ? "The selected model case was not confirmed by these issues."
              : selected.violations.length ? `${caseId} confirms the failure in this case.` : `${caseId} confirms this model case.`}</p>
            <button onClick={backToCase}>Back to case</button>
          </div>
        </Notice>}
        <OracleMatrix report={report} policy={policy} reviewQueues={reviewQueues} exportReport={() => runOracle(true)} />
      </div>}
      <details className="panel test-setup" onToggle={event => {
        if (!event.currentTarget.open) { setPreview(undefined); setProjectKey(""); }
      }}>
        <summary>Test issue setup <Badge tone="warning">Optional · Creates Jira issues</Badge></summary>
        <p>Use a dedicated test project. QueueLab creates Jira issues directly. Review the count, priority and labels before creating anything.</p>
        {!workspace.canCreate && <Notice tone="warning">Test issue creation is unavailable for your account. You can still check visible issues above.</Notice>}
        {selected && <div className="row between wrap case-fields">
          <div>
            <strong>Preview a test issue for this case</strong>
            <p>{priorityName(domain, selected.fields.priorityId)} priority · Labels {labelName(selected.fields)}</p>
          </div>
          {workflowName(domain, selected.fields) || !selected.violations.length || !selected.fields.priorityId || !selected.fields.labels
            ? <p>Check an existing issue with these values. {workflowName(domain, selected.fields)}</p>
            : <button disabled={!workspace.canCreate} onClick={() => plan(true)}>Preview this case</button>}
        </div>}
        <div className="row between wrap">
          <p className="muted">Exercise empty, multiple, other and mixed-case labels.</p>
          <button disabled={!workspace.canCreate} onClick={() => plan(false)}>Preview test matrix</button>
            <button disabled={!workspace.canCreate} onClick={() => plan(false, true)}>Preview five billing cases</button>
        </div>
        {preview && <div className="stack">
          <Notice tone="warning">Create {count(preview.cases.length, "Jira issue")} in {preview.projectKey} · {domain.issueType.name}. Normal Jira notifications and automations may run.</Notice>
          <div className="scroll">
            <table aria-label="Planned test issues">
              <thead><tr><th>Case</th><th>Priority</th><th>Labels</th></tr></thead>
              <tbody>{preview.cases.map((fields, i) => <tr key={i}>
                <td>{i + 1}</td><td>{priorityName(domain, fields.priorityId)}</td><td>{labelName(fields)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <label>Type {preview.projectKey} to confirm this is a dedicated test project
            <input autoComplete="off" value={projectKey} onChange={event => setProjectKey(event.target.value)} />
          </label>
          <div className="row end wrap">
            <button onClick={() => setPreview(undefined)}>Cancel</button>
            <button className="primary" disabled={!projectKey || projectKey !== preview.projectKey || !preview.cases.length}
              onClick={() => create(preview)}>Create {count(preview.cases.length, "test issue")}</button>
          </div>
        </div>}
      </details>
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Registered test issues</h2>
          <div className="row wrap">
            <button onClick={() => start("Refreshing issue records", async () => { await refresh(); })}><RefreshCw />Refresh</button>
            <button onClick={() => start("Reading the cleanup list", async ({ signal }) => {
              const items = await refresh();
              signal.throwIfAborted();
              download("queuelab-cleanup", items.filter(item => item.status !== "DELETED"));
            })}><Download />Export cleanup list</button>
          </div>
        </div>
        <p className="muted">Your active records in {domain.project.key} across issue types. After an interrupted creation, refresh and recover missing IDs before starting again.</p>
        {workspace.fixtures.some(item => item.status === "DELETED") && <p className="muted">
          Deleted · {workspace.fixtures.filter(item => item.status === "DELETED").map(item =>
            (item.key ?? item.issueId) + (item.deletionConfirmedByAdmin ? " (admin confirmation)" : "")).join(", ")}
        </p>}
        {!runIds.length && <p>No active test issues registered.</p>}
        {runIds.map(runId => {
          const items = active.filter(item => item.runId === runId).sort((a, b) => a.index - b.index);
          const created = items.filter(item => item.status !== "RESERVED" && item.issueId);
          const visible = created.filter(item => item.status === "CREATED" && item.issueTypeId === domain.issueType.id);
          return <section key={runId} className="stack queue-edit">
            <h3>Batch {runId}</h3>
            {items.map(item => <div key={item.index} className="row wrap">
              <span className="grow">{item.key ? `${item.key} · ID ${item.issueId}` : item.summary}</span>
              {item.status === "RESERVED" ? <button onClick={() => {
                setRecoveryId("");
                setRecovery(item);
              }}>Recover ID</button> : <Badge>{item.status === "DELETING" ? "Deletion unconfirmed" : item.status}</Badge>}
              {item.status === "DELETING" && workspace.canEdit && <button onClick={() => {
                setConfirmedKey("");
                setPending(item);
              }}>Reconcile deletion</button>}
            </div>)}
            <div className="row wrap end">
              <button disabled={!visible.length} onClick={() => {
                setIds(visible.map(item => item.issueId).join(", "));
                setReport(undefined);
                document.getElementById("verify-case")?.scrollIntoView({ block: "center" });
              }}>Use {count(visible.length, "ID")} for this type</button>
              <button disabled={!created.length} onClick={() => setCleanup(created)}><Trash2 />Review cleanup</button>
            </div>
          </section>;
        })}
      </section>
      {cleanup && <Dialog title="Delete registered test issues?" close={() => setCleanup(undefined)}>
        <p>QueueLab verifies each marker before permanently deleting {count(cleanup.length, "test issue")} in {domain.project.key}.</p>
        <code>{cleanup.map(f => `${f.key} (${f.issueId})`).join(", ")}</code>
        <div className="row end wrap">
          <button onClick={() => setCleanup(undefined)}>Cancel</button>
          <button className="destructive" onClick={() => remove(cleanup)}>Delete {count(cleanup.length, "test issue")}</button>
        </div>
      </Dialog>}
      {pending && <Dialog title="Confirm a missing deletion receipt" close={() => setPending(undefined)}>
        <p>First verify in Jira that {pending.key} was deleted. A missing issue can also mean you lost access.
          If it still exists, cancel and use Review cleanup. This action only updates the ledger.</p>
        <label>Type {pending.key} to confirm deletion
          <input autoComplete="off" value={confirmedKey} onChange={event => setConfirmedKey(event.target.value)} />
        </label>
        <button className="primary" disabled={!confirmedKey || confirmedKey !== pending.key} onClick={() => {
          setPending(undefined);
          start("Reconciling deletion", async () => {
            const receipt = await client.cleanupFixture(pending.runId, pending.index, confirmedKey);
            mergeRecords([receipt]);
            await refresh([receipt], [pending.runId]);
          }, "write");
        }}>Record admin confirmation</button>
      </Dialog>}
      {recovery && <Dialog title="Recover a test issue ID" close={() => setRecovery(undefined)}>
        <p>Find this exact summary in Jira and enter its numeric issue ID. QueueLab checks the marker before recording the ID.</p>
        <code>{recovery.summary}</code>
        <label>Issue ID<input value={recoveryId} onChange={event => setRecoveryId(event.target.value)} /></label>
        <button className="primary" disabled={!/^[1-9]\d*$/.test(recoveryId)} onClick={() => {
          setRecovery(undefined);
          start("Verifying the issue marker", async () => {
            const recovered = await client.recoverFixture(recovery.runId, recovery.index, recoveryId);
            mergeRecords([recovered]);
            await refresh([recovered], [recovery.runId]);
          }, "write");
        }}>Verify & recover</button>
      </Dialog>}
    </div>
  );
}
