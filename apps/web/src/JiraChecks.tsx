import { useRef, useState } from "react";
import { Download, FlaskConical, RefreshCw, Trash2 } from "lucide-react";
import * as client from "../../../packages/client";
import type { Fixture, FixturePlan, OracleReport, Policy, Witness, Workspace } from "../../../packages/contracts";
import { representsCase } from "../../../packages/engine/case";
import { OracleMatrix } from "./OracleMatrix";
import { Badge, Dialog, Notice, count, download, labelName, priorityName, workflowName, type StartTask } from "./ui";

type Props = {
  policy: Policy;
  workspace: Workspace;
  start: StartTask;
  selected?: Witness;
  setFixtures: (records: Fixture[]) => void;
  verified: (issueId: string, report: OracleReport) => void;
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

export function JiraChecks({ policy, workspace, start, selected, setFixtures, verified }: Props) {
  const { domain } = policy;
  const [ids, setIds] = useState("");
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
  const issueIds = [...new Set(ids.trim().split(/[\s,]+/).filter(Boolean))];
  const validIds = issueIds.length > 0 && issueIds.length <= 50 && issueIds.every(id => /^[1-9]\d*$/.test(id));

  const mergeRecords = (records: Fixture[]) => {
    ledger.current = combineFixtures(ledger.current, records);
    setFixtures(ledger.current);
    return ledger.current;
  };

  const refresh = async (receipts: Fixture[] = [], extraRuns: string[] = []) => {
    const requestedRuns = [...new Set([...runIds, ...extraRuns])];
    const fresh = await client.load(domain.issueType.id, requestedRuns);
    const items = mergeRecords([...fresh.fixtures, ...receipts]);
    const deleted = new Set(items.filter(f => f.status === "DELETED" || f.status === "DELETING").map(f => f.issueId));
    if (deleted.size) {
      setIds(previous => {
        const list = previous.split(/[\s,]+/).filter(Boolean);
        if (list.some(id => deleted.has(id))) {
          setReport(undefined);
          setCaseId("");
        }
        return list.filter(id => !deleted.has(id)).join(", ");
      });
    }
    return items;
  };

  function runOracle(exportResult = false) {
    setReport(undefined);
    setCaseId("");
    start("Reading issues and matching JQL", async ({ signal }) => {
      const result = await client.oracle(policy, issueIds);
      signal.throwIfAborted();
      setReport(result);
      if (exportResult) download("queuelab-oracle", result);
      if (selected && result.status === "JIRA_CONFIRMED") {
        const { referencedLabels } = await import("../../../packages/engine");
        signal.throwIfAborted();
        const labels = referencedLabels(policy);
        const issue = result.issues.find(i => representsCase(selected.fields, i.fields, labels));
        if (issue) {
          verified(issue.id, result);
          setCaseId(issue.key);
        }
      }
    });
  }
  function plan(single: boolean) {
    setProjectKey("");
    start("Checking test project permissions and fields", async ({ signal }) => {
      const next = await client.previewFixtures(policy, single ? selected?.fields : undefined);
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
      <p>In Jira, you can provide existing issue IDs or preview test issues before creating them. QueueLab reads back the fields and compares each model prediction with Jira's query result.</p>
    </section>
  );

  return (
    <div className="stack">
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Compare against Jira</h2>
          <Badge>Read only</Badge>
        </div>
        <label>Jira issue IDs
          <textarea rows={2} value={ids} placeholder="Enter numeric IDs, separated by commas"
            onChange={event => { setIds(event.target.value); setReport(undefined); }} />
        </label>
        <div className="row between wrap">
          <p className="muted">Up to 50 visible issues in {domain.project.key} · {domain.issueType.name}</p>
          <button className="primary" disabled={!validIds} onClick={() => runOracle()}>
            <FlaskConical />Run Jira checks
          </button>
        </div>
      </section>
      {report && selected && <Notice tone={caseId ? "info" : "warning"}>{caseId
        ? `${caseId} confirms this model case. Open Workbench to review it.`
        : "The selected model case was not confirmed by these issues."}</Notice>}
      {report && <OracleMatrix report={report} domain={domain} exportReport={() => runOracle(true)} />}
      <section className="panel stack">
        <h2>Test issue setup</h2>
        <p>Use a dedicated test project. QueueLab creates Jira issues directly. Review the count, priority and labels before creating anything.</p>
        {!workspace.canCreate && <Notice tone="warning">Test issue creation is unavailable for your account. You can still check visible issue IDs above.</Notice>}
        {selected && <div className="row between wrap case-fields">
          <div>
            <strong>Selected model case</strong>
            <p>{priorityName(domain, selected.fields.priorityId)} priority · Labels {labelName(selected.fields)}</p>
          </div>
          {workflowName(domain, selected.fields)
            ? <p>{workflowName(domain, selected.fields)} · Check an existing issue with these values.</p>
            : <button disabled={!workspace.canCreate} onClick={() => plan(true)}>Preview this case</button>}
        </div>}
        <div className="row between wrap">
          <p className="muted">Exercise empty, multiple, other and mixed-case labels.</p>
          <button disabled={!workspace.canCreate} onClick={() => plan(false)}>Preview test matrix</button>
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
      </section>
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
                window.scrollTo(0, 0);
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
