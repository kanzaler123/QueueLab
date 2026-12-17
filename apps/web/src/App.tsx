import { Activity, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Download, FlaskConical, GitCompareArrows, LayoutDashboard, LoaderCircle,
  Play, RefreshCw, Search, SlidersHorizontal, Workflow,
} from "lucide-react";
import * as client from "../../../packages/client";
import { fingerprint, type CheckRun, type Fixture, type Policy, type Witness, type Workspace } from "../../../packages/contracts";
import { projectScope } from "../../../packages/contracts/template";
import { representsCase } from "../../../packages/engine/case";
import type { BillingDraft } from "./BillingExample";
import type { CandidateDraft } from "./Candidate";
import { JiraChecks } from "./JiraChecks";
import { FirstCheck, PolicyEditor } from "./PolicyEditor";
import { Workbench } from "./Workbench";
import { Badge, Dialog, Notice, count, download, labelName, priorityName, type StartTask } from "./ui";

const BillingExample = lazy(() => import("./BillingExample"));
const Candidate = lazy(() => import("./Candidate").then(({ Candidate }) => ({ default: Candidate })));
const Migrations = lazy(() => import("./Migrations"));
const Simulation = lazy(() => import("./Simulation"));
const tabs = [
  { name: "Workbench", icon: LayoutDashboard, title: "Check coverage" },
  { name: "Compare", icon: GitCompareArrows, title: "Preview a queue change" },
  { name: "Jira checks", icon: Search, title: "Investigate a request" },
  { name: "Simulate", icon: Play, title: "Simulate workflow and SLA changes" },
  { name: "Migrations", icon: Workflow, title: "Check a request type or field change" },
  { name: "Policy", icon: SlidersHorizontal, title: "Set up coverage rules" },
] as const;
type Page = typeof tabs[number]["name"] | "Billing example" | "Billing draft";

export function App({ initialLoad }: { initialLoad: ReturnType<typeof client.load> }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [policy, setPolicy] = useState<Policy>();
  const [run, setRun] = useState<CheckRun>();
  const [page, setPage] = useState<Page>("Workbench");
  const [visited, setVisited] = useState<Partial<Record<Page, boolean>>>({});
  const [caseItem, setCaseItem] = useState<Witness>();
  const [candidate, setCandidate] = useState<CandidateDraft>();
  const [billing, setBilling] = useState<BillingDraft>({ step: 0 });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const bridgeFailed = !workspace && /failed to establish ready state with product/i.test(error);
  const [confirmation, setConfirmation] = useState<{ title: string; text: string; proceed: () => void }>();
  const [busy, setBusy] = useState<{ title: string; mode?: "batch" | "write"; progress?: string }>();
  const controller = useRef<AbortController | null>(null);
  const policyKey = useMemo(() => policy && fingerprint(policy), [policy]);
  const dirty = useMemo(() => !!workspace && !!policyKey && fingerprint(workspace.policy) !== policyKey, [workspace?.policy, policyKey]);
  const synthetic = workspace?.mode === "synthetic";
  const activeTab = page === "Billing draft" ? "Compare" : page === "Billing example" ? "Workbench" : page;
  const native = policy?.queues.filter(q => q.kind === "native").length ?? 0;
  const drafts = (policy?.queues.length ?? 0) - native;
  const teams = policy?.queues.filter(q => q.role === "business").length ?? 0;
  const needsTeams = policy?.coverage && !teams;
  const hasComparison = candidate && (policy?.queues.some(q => q.id === candidate.queueId && q.jql !== candidate.jql) ||
    Object.keys(candidate.settings?.extra ?? {}).length || Object.keys(candidate.settings?.options ?? {}).length || candidate.settings?.days);
  const simplePolicy = !synthetic && !!workspace?.nativeQueues.length && policy && !policy.revision &&
    !drafts && policy.coverage && !policy.requireFallback && !policy.exclusive.length && !policy.targets.length && !policy.regressions.length;
  const quickSetup = !run && simplePolicy;
  const resolvedGaps = run && run.witnesses.length > 0 && run.witnesses.every(item =>
    item.fields.resolutionId != null && item.violations.every(v => v.kind === "coverage"));
  const firstCheck = !run && (!dirty || quickSetup) && !policy?.revision;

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
      finish: update => flushSync(() => {
        update();
        setBusy(undefined);
      }),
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
        setError(reason instanceof Error ? reason.message.replace(/^There was an error invoking the function - /, "") : "The operation could not be completed.");
        window.scrollTo(0, 0);
      })
      .finally(() => { setBusy(undefined); controller.current = null; });
  };

  function show(next: Page, item?: Witness) {
    if (!visited[next]) setVisited(previous => ({ ...previous, [next]: true }));
    setPage(next);
    if (item) setCaseItem(item);
    setError("");
    setMessage("");
    window.scrollTo(0, 0);
  }

  function setupQueues() {
    show("Policy");
    requestAnimationFrame(() => document.getElementById("queues")?.scrollIntoView());
  }

  async function resolvePolicy(current: Policy, signal: AbortSignal) {
    const ids = await client.resolveIssueKeys(current.regressions.map(r => r.issueId), current.domain.issueType.id);
    signal.throwIfAborted();
    return { ...current, regressions: current.regressions.map((r, i) => ({ ...r, issueId: ids[i] })) };
  }

  function change(next: Policy) {
    setCandidate(draft => draft && draft.policy.id === next.id &&
      next.queues.some(q => q.id === draft.queueId && (q.jql !== draft.jql || Object.keys(draft.settings?.extra ?? {}).length ||
        Object.keys(draft.settings?.options ?? {}).length || draft.settings?.days)) ? { ...draft, result: undefined, preview: undefined, review: undefined } : undefined);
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
      setVisited({});
      const { initialRun, checkError, ...data } = await (request ?? client.load(typeId, undefined, true));
      options.signal.throwIfAborted();
      const open = () => {
        setWorkspace(data);
        change(data.policy);
        show("Workbench");
        if (checkError) setError(checkError);
        else if (initialRun) setRun(initialRun);
      };
      if (!checkError && !initialRun && (data.mode === "synthetic" || data.policy.revision)) {
        open();
        const result = await client.check(data.policy, options);
        options.signal.throwIfAborted();
        setRun(result);
      } else options.finish(open);
    });
    if (dirty || hasComparison) setConfirmation({ title: "Reload the project?", text: "This discards unsaved policy changes and the current comparison.", proceed: read });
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
      let current = next.regressions.some(r => r.issueId.includes("-")) ? await resolvePolicy(next, options.signal) : next;
      let mode = workspace?.mode;
      let initialRun: CheckRun | undefined;
      if (save) {
        const saved = await client.save(current);
        change(saved);
        setWorkspace(previous => previous && { ...previous, policy: saved });
        const { initialRun: checked, checkError, ...refreshed } = await client.load(saved.domain.issueType.id, undefined, true).catch(reason => {
          throw new Error("Policy saved, but the project could not be reloaded. " + reason.message);
        });
        setWorkspace(refreshed);
        mode = refreshed.mode;
        current = refreshed.policy;
        if (fingerprint(current) !== fingerprint(saved)) {
          throw new Error("The policy or source changed after saving. Reload the project to review the current version.");
        }
        if (checkError) throw new Error(checkError);
        initialRun = checked;
      }
      const previousRun = run;
      const result = initialRun ?? await client.check(current, options);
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
      options.finish(() => {
        if (!exportResult && !save) change(current);
        if (exportResult && caseItem) setCaseItem(result.states.find(item => fingerprint(item.fields) === fingerprint(caseItem.fields)));
        setRun(result);
        show("Workbench");
      });
      if (exportResult) download("queuelab-check", { mode, policy: current, run: result });
      if (save) setMessage(synthetic ? "Policy saved in this browser tab." : "Shared QueueLab policy saved.");
    }, save ? "write" : undefined);
  }

  function updateFixtures(nextFixtures: Fixture[]) {
    setWorkspace(previous => previous && { ...previous, fixtures: nextFixtures });
    setCandidate(draft => draft && { ...draft, result: undefined, preview: undefined, review: undefined });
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
              {tabs.map(({ name, icon: Icon, title }) => <button key={name} title={title}
                aria-current={activeTab === name ? "page" : undefined}
                onClick={() => {
                  if (page === "Billing example" && name === "Compare") show("Billing draft");
                  else if (page === "Policy" && name !== page && policy?.regressions.some(r => r.issueId.includes("-"))) {
                    start("Looking up Jira issue keys", async ({ signal }) => {
                      change(await resolvePolicy(policy, signal));
                      show(name);
                    });
                  } else if (page !== name) show(name);
                }}>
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
            : <div className="row wrap">{error}<button onClick={() => setError("")}>Dismiss</button></div>}</Notice>}
          {message && page !== "Policy" && <Notice tone="info">{message}</Notice>}
          {workspace && (page === "Billing example" || page === "Billing draft") ? <Suspense fallback={<p>Checking billing rules…</p>}>
            <BillingExample draft={billing} change={setBilling} editing={page === "Billing draft"} show={show}
              project={synthetic ? undefined : policy} preview={(next, jql) => setConfirmation({
                title: `Try Billing in ${next.domain.project.key}?`,
                text: `Use three draft queues for unresolved ${next.domain.issueType.name} issues with this project's priorities. This replaces unsaved edits and the comparison. Your saved policy and Jira queues stay unchanged.`,
                proceed: () => {
                  change(next);
                  setCandidate({ policy: next, queueId: "draft-billing", jql });
                  show("Compare");
                  setMessage("Select Scan issues to see who would move, then compare the rule against the model.");
                },
              })} />
          </Suspense> : workspace && policy ? <>
            <div className="row between wrap heading">
              <div>
                <div className="row wrap">
                  <h1>{page !== "Workbench" ? tabs.find(t => t.name === page)?.title
                    : firstCheck ? "Find missed requests" : policy.name || "Untitled policy"}</h1>
                  {(!firstCheck || dirty || page !== "Workbench") &&
                    <Badge>{dirty ? "Unsaved edits" : policy.revision ? `v${policy.revision}` : "Draft policy"}</Badge>}
                </div>
                <p className="muted">{policy.domain.project.name} / {policy.domain.issueType.name}
                  {page !== "Workbench" && policy.name && policy.name !== `${policy.domain.project.key} · ${policy.domain.issueType.name}` && " · " + policy.name}
                  {!!native && " · " + count(native, "Jira queue")}
                  {!quickSetup && native < workspace.nativeQueues.length && " · " + count(workspace.nativeQueues.length - native, "Jira queue") + " outside policy"}
                  {!quickSetup && policy.scope === projectScope(policy.domain) + " AND resolution IS EMPTY" && " · Unresolved only"}
                  {!!drafts && " · " + count(drafts, "queue draft")}</p>
              </div>
              {page === "Workbench" && <div className="row wrap">
                {(!firstCheck || quickSetup) && <button className="subtle" onClick={() => show("Billing example")}><FlaskConical />Run billing example</button>}
                {run && simplePolicy && <button onClick={() => { setRun(undefined); setCaseItem(undefined); setMessage(""); }}>
                  <SlidersHorizontal />Adjust queues & scope
                </button>}
                {run && <button onClick={() => check(policy, false, true)} title="Recheck current access and download JSON">
                  <Download />Export
                </button>}
                {run && dirty && workspace.canEdit && <button onClick={() => show("Policy")}>Review & save policy</button>}
                {!quickSetup && !!policy.queues.length && (needsTeams ? <button className="primary" onClick={setupQueues}>
                  <SlidersHorizontal />Choose team queues
                </button> : <button className={run ? "" : "primary"} onClick={() => check(policy)}>
                  <Play />Run check</button>)}
              </div>}
              {page === "Policy" && !synthetic && <button disabled={policy.domain.priorities.length < 2}
                onClick={() => useTemplate(policy)}>Use guided drafts</button>}
            </div>
            {workspace.notices.map((notice, i) => <Notice key={i} tone="warning">{notice}</Notice>)}
            {page === "Workbench" && firstCheck && !quickSetup && <section className="panel billing-start row between wrap">
              <div className="swap" aria-hidden="true">2 → 2</div>
              <div className="grow">
                <h2>Which requests could your team miss?</h2>
                <p>Two requests before, two after. See which customer disappears when the Billing filter changes.</p>
                <p className="muted">Five sample requests. No setup or changes to Jira.</p>
              </div>
              <button className="primary" onClick={() => show("Billing example")}><FlaskConical />Run billing example</button>
            </section>}
            {page === "Workbench" && simplePolicy && resolvedGaps && policy.scope === workspace.policy.scope &&
              <Notice tone="info"><div className="row wrap">
                <p>All known gaps are in resolved cases. You can limit the check if your team only handles unresolved requests.</p>
                <button onClick={() => check({ ...policy, scope: policy.scope + " AND resolution IS EMPTY" })}>Check unresolved only</button>
              </div></Notice>}
            {run && <Activity mode={page === "Workbench" ? "visible" : "hidden"}>
              <Workbench key={run.runId} policy={policy} run={run} synthetic={synthetic} caseItem={caseItem} select={setCaseItem}
              excludeObserver={simplePolicy && !hasComparison ? id =>
                check({ ...policy, queues: policy.queues.filter(q => q.id !== id) }) : undefined}
              compare={item => show("Compare", item)} verify={item => {
                show("Jira checks", item);
                requestAnimationFrame(() => {
                  const form = document.getElementById("verify-case");
                  form?.scrollIntoView({ block: "center" });
                  form?.querySelector("textarea")?.focus({ preventScroll: true });
                });
              }}
              remember={item => remember(policy, item)} />
            </Activity>}
            {page === "Workbench" && !run && (quickSetup ? <FirstCheck workspace={workspace} policy={policy} change={change}
              loadType={id => load(id)} submit={() => check(policy)} />
              : <section className="panel stack setup">
                <h2>{dirty ? "Check your changes" : "Check your own queues"}</h2>
                {!synthetic && <p>{!policy.queues.length
                  ? workspace.nativeQueues.length ? "Add a draft filter or import a Jira queue to check your team’s coverage."
                    : "No Jira queues are available here. Add a draft filter to try your own rules."
                  : needsTeams ? "Which queues does your team work from? Select at least one to find requests that could slip through. Backup lists don’t count as team coverage."
                  : "Run a check to find missed requests and broken rules. Your Jira queues stay unchanged."}</p>}
                <div className="row wrap">
                  {!policy.queues.length ? <button onClick={setupQueues}>Set up my queues</button>
                    : <button onClick={() => show("Policy")}>Review policy</button>}
                  {!synthetic && policy.domain.priorities.length >= 2 && <button
                    onClick={() => useTemplate(policy)}>Use guided drafts</button>}
                </div>
              </section>)}
            {page === "Workbench" && <div className="section-links row wrap">
              {quickSetup && policy.domain.priorities.length >= 2 &&
                <button onClick={() => useTemplate(policy)}>Use guided drafts</button>}
              {!!policy.queues.length && <>
                <button onClick={setupQueues}><SlidersHorizontal />{quickSetup ? "Edit coverage rules" : "Review coverage"}</button>
                <button onClick={() => show("Compare")}><GitCompareArrows />{candidate?.queueId ? "Resume comparison" : "Preview a change"}</button>
              </>}
              {synthetic ? <button onClick={() => show("Simulate")}><Workflow />Explore an SLA change</button> : <button onClick={() => {
                show("Jira checks");
                requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".lookup input")?.focus());
              }}><Search />Find an issue</button>}
            </div>}
            {page === "Policy" && <PolicyEditor workspace={workspace} policy={policy} change={change} dirty={dirty} note={message}
              loadType={id => load(id)} submit={save => check(policy, save)} discard={() => change(workspace.policy)} />}
            {page === "Compare" && !policy.queues.length && <section className="panel stack">
              <h2>Add a queue or try the Billing example</h2>
              <p>This draft has no queues. {workspace.nativeQueues.length ? "Import a Jira queue or add a draft filter." : "Add a draft filter to test your own change."} You can also edit Billing using five sample requests without changing Jira.</p>
              <div className="row wrap">
                <button className="primary" onClick={() => show("Billing draft")}>Edit Billing example</button>
                <button onClick={setupQueues}>{workspace.nativeQueues.length ? "Add or import queues" : "Set up my queues"}</button>
              </div>
            </section>}
            {page === "Compare" && !!policy.queues.length && <Suspense fallback={<p>Loading comparison…</p>}>
              <Candidate policy={policy} synthetic={synthetic} item={caseItem} start={start}
              editBilling={() => show("Billing draft")} setupQueues={setupQueues}
              draft={candidate} setDraft={setCandidate} scope={workspace.draftScope ?? "local"}
              remember={(expectations, key) => {
                change({ ...policy, regressions: [...policy.regressions, ...expectations] });
                if (!key) {
                  show("Compare");
                  setMessage(`Added ${expectations.length} expectations to your draft. Compare candidate again to verify them in Jira.`);
                  return;
                }
                const [expectation] = expectations;
                show("Policy");
                const queue = policy.queues.find(q => q.id === expectation.queueId);
                setMessage(`${key} (ID ${expectation.issueId}) must ${expectation.expected ? "enter" : "stay out of"} ${queue?.name}. Review this expectation before saving.`);
                requestAnimationFrame(() => document.getElementById("expectations")?.scrollIntoView());
              }}
              stage={(id, jql) => check({ ...policy, queues: policy.queues.map(q => q.id === id ? { ...q, jql } : q) })}
              recheck={(queueId, jql) => recheck(policy, queueId, jql)} />
            </Suspense>}
          </> : !busy && (bridgeFailed
            ? <button className="primary" onClick={() => window.location.reload()}>Reload QueueLab</button>
            : <button className="primary" onClick={() => load()}>Retry connection</button>)}
          {workspace && policy && visited["Jira checks"] && <Activity mode={page === "Jira checks" ? "visible" : "hidden"}>
            <JiraChecks key={policyKey + (caseItem ? fingerprint(caseItem.fields) : "")} policy={policy} workspace={workspace} start={start} selected={caseItem}
              reviewQueues={quickSetup ? () => show("Workbench") : setupQueues}
              backToCase={() => {
                show("Workbench");
                requestAnimationFrame(() => document.getElementById("case-details")?.scrollIntoView({ block: "nearest" }));
              }}
              setFixtures={updateFixtures}
              draft={(id, issue) => {
                const type = workspace.issueTypes.find(t => t.id === issue.fields.issueTypeId);
                const open = (data: Workspace, current: Policy) => {
                  const queue = data.nativeQueues.find(q => q.id === id);
                  if (!queue) {
                    setError("This queue is no longer available. Reload the project and try again.");
                    return;
                  }
                  const next = current.queues.some(q => q.id === id) ? current : { ...current, queues: [...current.queues, queue] };
                  if (next !== policy) {
                    setWorkspace(data);
                    change(next);
                  } else setCaseItem(undefined);
                  setCandidate({ policy: next, queueId: id, jql: queue.jql });
                  show("Compare");
                  setMessage(`Draft for ${issue.key} · ${queue.name}. Edit the filter and scan visible issues to check its impact.`);
                };
                if (!type) {
                  setError("This work type is unavailable. Reload the project and check access.");
                  return;
                }
                if (type.id !== policy.domain.issueType.id) {
                  setConfirmation({
                    title: `Switch to ${type.name}?`,
                    text: `Load the policy for ${issue.key} and open this queue in Compare. This discards unsaved changes and readings for the current work type.`,
                    proceed: () => start("Loading the issue’s work type", async ({ signal }) => {
                      const data = await client.load(type.id);
                      signal.throwIfAborted();
                      open(data, data.policy);
                    }),
                  });
                } else if (hasComparison) {
                  setConfirmation({ title: "Replace your comparison?", text: "Opening this queue replaces the current draft filter and scan.",
                    proceed: () => open(workspace, policy) });
                } else open(workspace, policy);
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
              }} />
          </Activity>}
          {workspace && policy && visited.Simulate && <Activity mode={page === "Simulate" ? "visible" : "hidden"}>
            <Suspense fallback={<p>Loading simulation…</p>}>
              <Simulation key={policyKey} policy={policy} synthetic={synthetic} scope={workspace.draftScope ?? "local"} start={start} />
            </Suspense>
          </Activity>}
          {workspace && policy && visited.Migrations && <Activity mode={page === "Migrations" ? "visible" : "hidden"}>
            <Suspense fallback={<p>Loading migration preview…</p>}>
              <Migrations key={policyKey} policy={policy} synthetic={synthetic} scope={workspace.draftScope ?? "local"} start={start} />
            </Suspense>
          </Activity>}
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
