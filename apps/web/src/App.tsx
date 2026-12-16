import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Download, FlaskConical, GitCompareArrows, LayoutDashboard, LoaderCircle,
  Play, RefreshCw, SlidersHorizontal, Workflow,
} from "lucide-react";
import * as client from "../../../packages/client";
import { fingerprint, type CheckRun, type Fixture, type Policy, type Witness, type Workspace } from "../../../packages/contracts";
import { representsCase } from "../../../packages/engine/case";
import { Candidate, type CandidateDraft } from "./Candidate";
import { JiraChecks } from "./JiraChecks";
import { PolicyEditor } from "./PolicyEditor";
import { Workbench } from "./Workbench";
import { Badge, Dialog, Notice, count, download, labelName, priorityName, type StartTask } from "./ui";

const BillingExample = lazy(() => import("./BillingExample"));
const Migrations = lazy(() => import("./Migrations"));
const Simulation = lazy(() => import("./Simulation"));
const tabs = [
  { name: "Workbench", icon: LayoutDashboard },
  { name: "Policy", icon: SlidersHorizontal },
  { name: "Compare", icon: GitCompareArrows },
  { name: "Migrations", icon: Workflow },
  { name: "Simulate", icon: Play },
  { name: "Jira checks", icon: FlaskConical },
] as const;
type Page = typeof tabs[number]["name"] | "Billing example";

export function App({ initialLoad }: { initialLoad: ReturnType<typeof client.load> }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [policy, setPolicy] = useState<Policy>();
  const [run, setRun] = useState<CheckRun>();
  const [page, setPage] = useState<Page>("Workbench");
  const [caseItem, setCaseItem] = useState<Witness>();
  const [candidate, setCandidate] = useState<CandidateDraft>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const bridgeFailed = !workspace && /failed to establish ready state with product/i.test(error);
  const [confirmation, setConfirmation] = useState<{ title: string; text: string; proceed: () => void }>();
  const [busy, setBusy] = useState<{ title: string; mode?: "batch" | "write"; progress?: string }>();
  const controller = useRef<AbortController | null>(null);
  const dirty = useMemo(() => {
    if (!workspace?.policy || !policy) return false;
    return fingerprint(workspace.policy) !== fingerprint(policy);
  }, [workspace?.policy, policy]);
  const synthetic = workspace?.mode === "synthetic";
  const firstCheck = !run && !dirty && !policy?.revision;
  const native = policy?.queues.filter(q => q.kind === "native").length ?? 0;
  const drafts = (policy?.queues.length ?? 0) - native;

  const start: StartTask = (title, task, mode) => {
    if (controller.current) return;
    controller.current = new AbortController();
    const { signal } = controller.current;
    setBusy({ title, mode });
    setError("");
    setMessage("");
    let lastProgressAt = 0;
    task({
      signal,
      onProgress: (done, total) => {
        const now = performance.now();
        if (done === total || now - lastProgressAt >= 40) {
          lastProgressAt = now;
          setBusy({ title, mode, progress: `${done} / ${total}` });
        }
      },
    })
      .catch(reason => {
        if ((!mode && signal.aborted) || reason?.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : "The operation could not be completed.");
        window.scrollTo(0, 0);
      })
      .finally(() => { setBusy(undefined); controller.current = null; });
  };

  function show(next: Page, item?: Witness) {
    setPage(next);
    setCaseItem(item);
    setError("");
    setMessage("");
    window.scrollTo(0, 0);
  }

  function change(next: Policy) {
    setCandidate(draft => draft && draft.policy.id === next.id &&
      next.queues.some(q => q.id === draft.queueId && (q.jql !== draft.jql || Object.keys(draft.settings?.extra ?? {}).length ||
        Object.keys(draft.settings?.options ?? {}).length || draft.settings?.days)) ? { ...draft, preview: undefined } : undefined);
    setPolicy(next);
    setRun(undefined);
    setCaseItem(undefined);
    setMessage("");
  }

  function load(typeId?: string, request?: ReturnType<typeof client.load>) {
    const read = () => start("Loading the project", async options => {
      setRun(undefined);
      setWorkspace(undefined);
      setPolicy(undefined);
      setCandidate(undefined);
      const { initialRun, checkError, ...data } = await (request ?? client.load(typeId, undefined, true));
      options.signal.throwIfAborted();
      setWorkspace(data);
      change(data.policy);
      show("Workbench");
      if (checkError) setError(checkError);
      else if (initialRun) setRun(initialRun);
      else if (data.mode === "synthetic" || data.policy.revision) {
        const result = await client.check(data.policy, options);
        options.signal.throwIfAborted();
        setRun(result);
      }
    });
    if (dirty) setConfirmation({ title: "Reload the project?", text: "This discards your unsaved policy changes.", proceed: read });
    else read();
  }

  useEffect(() => { load(undefined, initialLoad); }, []);

  useEffect(() => {
    try {
      const attempts = history.state?.queueLabBridgeRetries ?? 0;
      if (workspace && attempts) {
        history.replaceState({ ...history.state, queueLabBridgeRetries: 0 }, "");
      } else if (bridgeFailed && attempts < 2) {
        history.replaceState({ ...history.state, queueLabBridgeRetries: attempts + 1 }, "");
        const timer = window.setTimeout(() => window.location.reload(), attempts ? 8000 : 2000);
        return () => window.clearTimeout(timer);
      }
    } catch {
      return;
    }
  }, [bridgeFailed, workspace]);

  function recheck(current: Policy, queueId: string, jql: string) {
    start("Reloading the Jira queue and checking the policy", async options => {
      const data = await client.load(current.domain.issueType.id);
      options.signal.throwIfAborted();
      if (data.policy.sourceFingerprint !== current.sourceFingerprint) {
        setRun(undefined);
        setCaseItem(undefined);
      }
      const queue = data.nativeQueues.find(q => q.id === queueId);
      if (queue?.jql !== jql) {
        throw new Error("The reloaded Jira queue does not exactly match the candidate. Review its saved JQL.");
      }
      const revised = { ...current, sourceFingerprint: data.policy.sourceFingerprint,
        queues: current.queues.map(q => q.id === queueId ? { ...q, jql: queue.jql } : q) };
      const result = await client.check(revised, options);
      options.signal.throwIfAborted();
      setWorkspace(data);
      change(revised);
      setRun(result);
      show("Workbench");
      setMessage("The saved Jira JQL matches your candidate. Review the new check below.");
    });
  }

  function check(next: Policy, save = false, exportResult = false) {
    start(save ? "Saving and checking the policy" : exportResult ? "Rechecking and preparing export" : "Checking queue rules", async options => {
      setRun(undefined);
      if (exportResult) options.signal.addEventListener("abort", () => setRun(run), { once: true });
      let current = next;
      let mode = workspace?.mode;
      if (save) {
        const saved = await client.save(next);
        change(saved);
        setWorkspace(previous => previous && { ...previous, policy: saved });
        const refreshed = await client.load(saved.domain.issueType.id).catch(reason => {
          throw new Error("Policy saved, but the project could not be reloaded. " + reason.message);
        });
        setWorkspace(refreshed);
        mode = refreshed.mode;
        current = refreshed.policy;
        if (fingerprint(current) !== fingerprint(saved)) {
          throw new Error("The policy or source changed after saving. Reload the project to review the current version.");
        }
      }
      const previousRun = run;
      const result = await client.check(current, options);
      options.signal.throwIfAborted();
      const linked = exportResult && previousRun ? previousRun.states.filter(item => item.fixtureId) : [];
      if (linked.length) {
        const { referencedLabels } = await import("../../../packages/engine");
        options.signal.throwIfAborted();
        const labels = referencedLabels(current);
        const states = new Map(result.states.map(item => [fingerprint(item.fields), item]));
        for (let i = 0; i < linked.length; i += 50) {
          options.signal.throwIfAborted();
          const batch = linked.slice(i, i + 50);
          const report = await client.oracle(current, [...new Set(batch.map(item => item.fixtureId!))]);
          options.signal.throwIfAborted();
          if (report.status !== "JIRA_CONFIRMED" || report.policyFingerprint !== result.policyFingerprint ||
            report.engineVersion !== result.engineVersion) {
            throw new Error("Jira could not reconfirm the linked cases. Review Jira checks before exporting.");
          }
          for (const item of batch) {
            const state = states.get(fingerprint(item.fields));
            const issue = report.issues.find(issue => issue.id === item.fixtureId);
            if (!state || !issue || !representsCase(state.fields, issue.fields, labels)) {
              throw new Error("A linked issue no longer represents its model case. Verify it again before exporting.");
            }
            state.fixtureId = issue.id;
            state.jiraStatus = report.status;
          }
          result.observedUntil = report.observedAt;
        }
        result.witnesses = result.states.filter(item => item.violations.length);
      }
      if (!exportResult && !save) change(current);
      setRun(result);
      show("Workbench");
      if (exportResult) download("queuelab-check", { mode, policy: current, run: result });
      if (save) setMessage(synthetic ? "Policy saved in this browser tab." : "Shared QueueLab policy saved.");
    }, save ? "write" : undefined);
  }

  function updateFixtures(nextFixtures: Fixture[]) {
    setWorkspace(previous => previous && { ...previous, fixtures: nextFixtures });
    const deleted = new Set(nextFixtures.filter(f => f.status === "DELETED" || f.status === "DELETING").map(f => f.issueId));
    if (deleted.size && run && (run.states.some(s => s.fixtureId && deleted.has(s.fixtureId))
      || policy?.regressions.some(r => deleted.has(r.issueId)))) {
      setRun(undefined);
      setCaseItem(undefined);
    }
  }

  function useTemplate(current: Policy) {
    setConfirmation({
      title: "Use guided drafts?",
      text: "This replaces your working policy, including unsaved edits, with three QueueLab drafts. Jira queues stay unchanged.",
      proceed: () => {
        setCandidate(undefined);
        change(client.template(current));
        show("Policy");
      },
    });
  }

  function remember(current: Policy, item: Witness) {
    start("Preparing the expectation", async ({ signal }) => {
      const { priorityId, labels, otherLabel, statusId, resolutionId } = item.fields;
      let note = "Choose the expected membership for this test issue.";
      if (item.fixtureId) {
        change({ ...current, regressions: [...current.regressions, { issueId: item.fixtureId, expected: true, queueId: "" }] });
      } else {
        const otherOnly = otherLabel && !labels?.length;
        const manual = !labels || priorityId === undefined || (otherOnly && (!run?.model.complete || run.validity !== "CURRENT"));
        let labelTest = labels?.length ? labels.map(label => `labels = ${JSON.stringify(label)}`).join(" AND ") : "labels IS EMPTY";
        if (otherOnly && !manual) {
          const { referencedLabels } = await import("../../../packages/engine");
          signal.throwIfAborted();
          const values = referencedLabels(current).map(label => JSON.stringify(label));
          labelTest = values.length ? `labels NOT IN (${values.join(", ")})` : "labels IS NOT EMPTY";
        }
        const priority = priorityId === null ? "priority IS EMPTY" : priorityId && `priority = ${priorityId}`;
        const selectors = Object.entries(item.fields.selectIds ?? {}).map(([id, value]) =>
          `cf[${id}] ${value === null ? "IS EMPTY" : "= " + value}`);
        const when = manual ? "" : [priority, labelTest, ...selectors, statusId && `status = ${statusId}`,
          resolutionId !== undefined && `resolution IS ${resolutionId === null ? "" : "NOT "}EMPTY`].filter(Boolean).join(" AND ");
        change({ ...current, targets: [...current.targets, { when, expected: true, queueId: "" }] });
        note = manual ? "Some fields or label references are unknown. Enter a condition manually and choose a queue."
          : `Review the condition for ${priorityName(current.domain, priorityId)} priority, labels ${labelName(item.fields)}. Choose the expected queue before saving.`;
        if (!manual && labels?.length) note += " This condition also matches requests that carry additional labels.";
      }
      show("Policy");
      setMessage(note);
      requestAnimationFrame(() => document.getElementById("expectations")?.scrollIntoView());
    });
  }

  return (
    <>
      <div inert={!!busy}>
        <header className="topbar">
          <div className="container row">
            <div className="brand">
              <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
                <rect width="32" height="32" rx="8" fill="#1260d8" />
                <path d="M8 9h16M8 15h10M8 21h4" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" />
                <path d="m17 21 3 3 6-7" fill="none" stroke="#a4f3dd" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              QueueLab
            </div>
            {workspace && <nav aria-label="QueueLab">
              {tabs.map(({ name, icon: Icon }) => <button key={name}
                aria-current={page === name ? "page" : undefined} onClick={() => { if (page !== name) show(name, name === "Workbench" ? caseItem : undefined); }}>
                <Icon />{name}
              </button>)}
            </nav>}
            {workspace && <div className="row context">
              {synthetic ? <Badge tone="info"><FlaskConical />Synthetic preview</Badge>
                : <Badge><Workflow />{workspace.policy.domain.project.key}</Badge>}
              <button className="icon" title="Reload project" aria-label="Reload project" onClick={() => load(policy?.domain.issueType.id)}>
                <RefreshCw />
              </button>
            </div>}
          </div>
        </header>
        <main className="container stack">
          {error && <Notice tone="danger">{bridgeFailed
            ? "QueueLab could not connect to Jira. Reload QueueLab below. If this message returns, refresh the entire Jira tab or open a Jira queue and select QueueLab again."
            : error}</Notice>}
          {message && page !== "Policy" && <Notice tone="info">{message}</Notice>}
          {workspace && page === "Billing example" ? <Suspense fallback={<p>Checking billing rules…</p>}>
            <BillingExample close={() => show("Workbench")} />
          </Suspense> : workspace && policy ? <>
            {page === "Workbench" && firstCheck && <section className="panel stack">
              <div>
                <h2>Which requests could your team miss?</h2>
                <p>Billing shows two requests before and after a filter change. See which customer’s request drops off both team lists and try a fix.</p>
              </div>
              <div className="row wrap">
                <button className="primary" onClick={() => show("Billing example")}><FlaskConical />Run billing example</button>
                <p className="muted">Five sample requests. No setup or changes to Jira.</p>
              </div>
            </section>}
            <div className="row between wrap heading">
              <div>
                <div className="row wrap">
                  <h1>{policy.name || "Untitled policy"}</h1>
                  <Badge>{dirty ? "Unsaved edits" : policy.revision ? `v${policy.revision}` : "Draft policy"}</Badge>
                </div>
                <p className="muted">{policy.domain.project.name} / {policy.domain.issueType.name}
                  {!!native && " · " + count(native, "Jira queue")}
                  {!!drafts && " · " + count(drafts, "queue draft")}</p>
              </div>
              {page === "Workbench" && <div className="row wrap">
                {!firstCheck && <button onClick={() => show("Billing example")}><FlaskConical />Run billing example</button>}
                {run && <button onClick={() => check(policy, false, true)} title="Recheck current access and download JSON">
                  <Download />Export
                </button>}
                <button className={firstCheck ? "" : "primary"} disabled={!policy.queues.length} onClick={() => check(policy)}>
                  <Play />Run check
                </button>
              </div>}
              {page === "Policy" && !synthetic && <button disabled={policy.domain.priorities.length < 2}
                onClick={() => useTemplate(policy)}>Use guided drafts</button>}
            </div>
            {workspace.notices.map((notice, i) => <Notice key={i} tone="warning">{notice}</Notice>)}
            {page === "Workbench" && (run ? <Workbench key={run.runId} policy={policy} run={run} synthetic={synthetic} initialCase={caseItem}
              compare={item => show("Compare", item)} verify={item => show("Jira checks", item)}
              remember={item => remember(policy, item)} />
              : <section className="panel stack">
                <h2>{dirty ? "Check your changes" : "Check your own queues"}</h2>
                {!synthetic && <p>{count(workspace.nativeQueues.length, "Jira queue")} visible in {policy.domain.project.key}.
                  Choose which lists teams work from (business) and which are backups (fallback). Then set the requests each team should see.</p>}
                <div className="row wrap">
                  <button onClick={() => show("Policy")}>Review policy</button>
                  {!synthetic && <button disabled={policy.domain.priorities.length < 2}
                    onClick={() => useTemplate(policy)}>Use guided drafts</button>}
                </div>
              </section>)}
            {page === "Policy" && <PolicyEditor workspace={workspace} policy={policy} change={change} dirty={dirty} note={message}
              loadType={id => load(id)} submit={save => check(policy, save)} discard={() => change(workspace.policy)} />}
            {page === "Compare" && <Candidate policy={policy} synthetic={synthetic} item={caseItem} start={start}
              draft={candidate} setDraft={setCandidate} scope={workspace.draftScope ?? "local"}
              remember={expectation => {
                change({ ...policy, regressions: [...policy.regressions, expectation] });
                show("Policy");
                setMessage("Proposed membership added to your draft. Review the expectation before saving.");
                requestAnimationFrame(() => document.getElementById("expectations")?.scrollIntoView());
              }}
              stage={(id, jql) => check({ ...policy, queues: policy.queues.map(q => q.id === id ? { ...q, jql } : q) })}
              recheck={(queueId, jql) => recheck(policy, queueId, jql)} />}
            {page === "Simulate" && <Suspense fallback={<p>Loading simulation…</p>}>
              <Simulation policy={policy} synthetic={synthetic} scope={workspace.draftScope ?? "local"} start={start} />
            </Suspense>}
            {page === "Migrations" && <Suspense fallback={<p>Loading migration preview…</p>}>
              <Migrations policy={policy} synthetic={synthetic} scope={workspace.draftScope ?? "local"} start={start} />
            </Suspense>}
            {page === "Jira checks" && <JiraChecks policy={policy} workspace={workspace} start={start} selected={caseItem}
              setFixtures={updateFixtures}
              draft={(id, issue) => {
                const queue = workspace.nativeQueues.find(q => q.id === id);
                if (!queue || policy.domain.issueType.id !== issue.fields.issueTypeId) {
                  setError("Select this issue's work type in Policy and reload the queue.");
                  return;
                }
                const next = policy.queues.some(q => q.id === id) ? policy : { ...policy, queues: [...policy.queues, queue] };
                change(next);
                setCandidate({ policy: next, queueId: id, jql: queue.jql });
                show("Compare");
                setMessage(`Draft for ${issue.key} · ID ${issue.id}. Edit the filter and scan visible issues to check its impact.`);
              }}
              rechecked={(ids, report, labels) => {
                if (!run || (report && (run.sourceFingerprint !== report.sourceFingerprint ||
                  run.policyFingerprint !== report.policyFingerprint || run.engineVersion !== report.engineVersion))) return;
                let key;
                const states = run.states.map(item => {
                  const linked = item.fixtureId && ids.includes(item.fixtureId);
                  if (!linked && item !== caseItem) return item;
                  const issue = report?.issues.find(i => (item === caseItem || i.id === item.fixtureId) &&
                    representsCase(item.fields, i.fields, labels));
                  if (!issue && !linked) return item;
                  const updated: Witness = { ...item, jiraStatus: issue ? "JIRA_CONFIRMED" : "NOT_CHECKED", fixtureId: issue?.id };
                  if (item === caseItem) {
                    key = issue?.key;
                    setCaseItem(updated);
                  }
                  return updated;
                });
                setRun({ ...run, states, witnesses: states.filter(item => item.violations.length) });
                return key;
              }} />}
          </> : !busy && (bridgeFailed
            ? <button className="primary" onClick={() => window.location.reload()}>Reload QueueLab</button>
            : <button className="primary" onClick={() => load()}>Retry connection</button>)}
        </main>
      </div>
      {confirmation && <Dialog title={confirmation.title} close={() => setConfirmation(undefined)}>
        <p>{confirmation.text}</p>
        <div className="row end">
          <button onClick={() => setConfirmation(undefined)}>Cancel</button>
          <button className="primary" onClick={() => { setConfirmation(undefined); confirmation.proceed(); }}>Continue</button>
        </div>
      </Dialog>}
      {busy && <div className="loading">
        <div className="panel row wrap" role="status" tabIndex={-1}>
          <LoaderCircle className="spinner" size={18} />{busy.title} {busy.progress}
          {busy.mode !== "write" && <button autoFocus onClick={() => controller.current?.abort()}>
            {busy.mode === "batch" ? "Stop after this issue" : "Cancel"}
          </button>}
        </div>
      </div>}
    </>
  );
}
