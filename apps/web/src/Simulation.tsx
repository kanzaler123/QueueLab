import { useMemo, useState } from "react";
import * as client from "../../../packages/client";
import { fingerprint, type Fields, type Policy, type QueueLookup, type RequestType, type Truth } from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { branches, buildStatusNames, compareFlow, controls, demoDomain, expressions, initialFlow, repairs, replay, simulateMatrix, type Flow, type FlowSnapshot, type Repair, type Step } from "../../../packages/engine/flow";
import { FlowEditor } from "./FlowEditor";
import { Badge, CopyButton, Notice, SettingsTable, download, priorityName, workflowName, type StartTask } from "./ui";

const answer = (hit: Truth) => hit === "unknown" ? "Unknown" : hit ? "Yes" : "No";
const labelSet = (list: string[]) => [...new Set(list.map(l => l.toLowerCase()))].sort();
const outcome = (s: Step, raw = false) => [s.state, s.cycle, s.onboarding, s.urgent, s.priority, raw ? s.labels : labelSet(s.labels), s.error];
const timer = (s: Step) => s.cycle === "Not applicable" || s.cycle === "Not started" ? s.cycle
  : !s.clock ? "Timing unknown"
  : (s.clock.remaining < 0 ? -s.clock.remaining + " min overdue" : s.clock.remaining + " min left")
    + (s.clock.working ? "" : " · Outside hours") + (s.clock.due ? " · Due " + s.clock.due : "");
type Expected = { input: string; repair: Repair; branch: number; result: string; legacy?: boolean; finalFields?: boolean };
type Saved = { flow: Flow; type: RequestType; expected?: Expected | Expected[]; version: string; domain: string;
  original?: FlowSnapshot; disabled?: string[]; selection?: Pick<Expected, "input" | "branch" | "repair"> };

function Timeline({ title, steps, first, domain }: { title: string; steps: Step[]; first?: Step; domain: Policy["domain"] }) {
  return <div className="stack timeline">
    <h3>{title}</h3>
    {steps.map((s, i) => <details key={i} className={s === first ? "change-row divergence" : "change-row"} open={s === first || (!!s.error && s.error !== steps[i - 1]?.error)}>
      <summary>{s.event} · {s.state} · {s.cycle}</summary>
      <p>{s.at.replace("T", " ")} · {timer(s)}</p>
      <p>{s.detail}</p>
      <details><summary>Evaluated conditions · modeled</summary>
        {s.conditions.map((condition, j) => <code key={j}>{answer(condition.match)} · {condition.jql}</code>)}
      </details>
      <p>Priority · {priorityName(domain, s.priority)} · Labels {s.labels.join(", ") || "Empty"}</p>
      {s.selectIds && <p>{workflowName(domain, { selectIds: s.selectIds })}</p>}
      <p>{domain === demoDomain ? "Onboarding" : "Primary"} {answer(s.onboarding)} · Urgent {answer(s.urgent)} · All open {answer(s.overview)}</p>
      {s.reasons.map((reason, j) => <p key={j}>{reason}</p>)}
      {s.error && <Notice tone="warning">{s.error}</Notice>}
    </details>)}
  </div>;
}

type Props = { policy: Policy; synthetic: boolean; scope: string; start: StartTask };

export default function Simulation({ policy, synthetic, scope, start }: Props) {
  const [types, setTypes] = useState<RequestType[]>();
  const [type, setType] = useState<RequestType>();
  const domain = type ? policy.domain : demoDomain;
  const [flow, setFlow] = useState(() => initialFlow(demoDomain));
  const [caseId, setCase] = useState(controls[0].id);
  const [branch, setBranch] = useState(3);
  const [repair, setRepair] = useState<Repair>("Original");
  const [expected, setExpected] = useState<Expected[]>([]);
  const [original, setOriginal] = useState<FlowSnapshot>();
  const [disabled, setDisabled] = useState<string[]>([]);
  const [filter, setFilter] = useState("All");
  const comparison = useMemo(() => original && compareFlow(domain, original, { flow, branch, repair }, disabled),
    [domain, original, flow, branch, repair, disabled]);
  const index = controls.findIndex(c => c.id === caseId);
  const matches = (r: ReturnType<typeof compareFlow>["results"][number], name: string) =>
    name === "All" || (name === "Rule violations" ? !!r.violations.length : r.result === name || r.sla === name);
  const [notice, setNotice] = useState("");
  const [key, setKey] = useState("");
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [observations, setObservations] = useState<{
    code: string; stage: string; issueId: string; config: string; observedAt: string; sourceFingerprint: string;
    onboardId: string; urgentId: string; checks: ReturnType<typeof evidence>; events: string[];
  }[]>([]);
  const [actual, setActual] = useState<QueueLookup>();
  const [inputError, setInputError] = useState("");
  const clearEvidence = () => { setActual(undefined); setInputError(""); };
  const [onboardId, setOnboard] = useState("");
  const [urgentId, setUrgent] = useState("");
  const storageKey = "queuelab:flow:" + scope + ":" + policy.id + ":" + (type?.id ?? "example");
  const input = controls.find(c => c.id === caseId)!;
  const matrix = useMemo(() => simulateMatrix(domain, flow), [flow, domain]);
  const get = (r: Repair, b: number, id: string) => matrix[repairs.indexOf(r)][b][controls.findIndex(c => c.id === id)];
  const current = get(repair, branch, caseId);
  const run = current[0];
  const { waiting, final } = run;
  const problem = current.length === 1 && (waiting.error || final.error);
  const teamName = type ? policy.queues.find(q => q.id === flow.queueSources?.queue?.id)?.name ?? "Primary" : "Onboarding";
  const urgentName = type ? policy.queues.find(q => q.id === flow.queueSources?.urgent?.id)?.name ?? "Urgent" : "Urgent";
  const coverage = (s: Step, gap: boolean, allowed = false) => s.error ? "Unknown" : allowed ? "Allowed absence"
    : gap ? "Gap" : input.other || input.resolved ? "Control" : "Covered";
  const beforeStart = coverage(waiting, run.gap, run.allowed);
  const afterRecovery = coverage(final, run.finalGap);
  const combinedGap = branch === 3 && current.length === 1 && beforeStart === "Gap" && [0, 1, 2].every(i => {
    const alternatives = get(repair, i, caseId);
    const other = alternatives[0];
    return alternatives.length === 1 && coverage(other.waiting, other.gap, other.allowed) === "Covered";
  });
  const tone = (value: string) => value === "Gap" ? "danger" : value === "Covered" ? "success" : value === "Unknown" ? "warning" : "info";
  const x = useMemo(() => expressions(domain, flow), [domain, flow]);
  const change = (patch: Partial<Flow>) => { setFlow({ ...flow, ...patch }); setNotice(""); clearEvidence(); };
  const signature = (r: Repair, b: number, id: string, saved?: Expected) => {
    const results = get(r, b, id);
    if (results.length !== 1 || results[0].final.error || (!results[0].final.clock && !results[0].final.cycle.startsWith("Not "))) return "";
    const { waiting, final } = results[0];
    const hash = (raw: boolean) => {
      const end = final.selectIds ? [...outcome(final, raw), final.selectIds] : outcome(final, raw);
      if (saved?.legacy) return fingerprint([outcome(waiting, raw), end, final.clock]);
      return fingerprint([outcome(waiting, raw), waiting.selectIds, waiting.clock, end, final.clock, results[0].allowed, results[0].problems]);
    };
    if (saved && hash(true) === saved.result) return saved.result;
    return hash(false);
  };
  const save = (next: Expected[]) => {
    const record: Saved = { flow, type: flow.type, expected: next, domain: fingerprint(domain), version: engineVersion,
      original, disabled, selection: { input: caseId, branch, repair } };
    try {
      localStorage.setItem(storageKey, JSON.stringify(record));
      setExpected(next);
      setNotice("Saved in this browser. No Jira configuration was changed.");
    } catch { setNotice("Browser storage unavailable. Export the scenario to keep it."); }
  };
  const select = (item: Pick<Expected, "input" | "branch" | "repair">) => {
    setCase(item.input); setBranch(item.branch); setRepair(item.repair); clear();
  };
  const load = () => {
    try {
      const data: Saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (!data || data.domain !== fingerprint(domain) || ![engineVersion, "0.7.0", "0.6.0", "0.5.0"].includes(data.version) || data.type.name !== flow.type.name) {
        setNotice("No matching draft for this project, type and engine version."); return;
      }
      if ([...Object.values(data.flow.queueSources ?? {}), ...Object.values(data.original?.flow.queueSources ?? {})].some(source =>
        !policy.queues.some(q => q.id === source.id && q.kind === source.kind && q.jql === source.original))) {
        setNotice("A source filter changed. Review the current queues before using this draft."); return;
      }
      const items = !data.expected ? [] : Array.isArray(data.expected) ? data.expected : [{ ...data.expected, legacy: true }];
      const valid = ({ branch, repair }: Pick<FlowSnapshot, "branch" | "repair">) =>
        Number.isInteger(branch) && branches[branch] && repairs.includes(repair);
      const selections = data.selection ? [...items, data.selection] : items;
      if ((data.original && !valid(data.original)) || selections.some(item => !valid(item) || !controls.some(c => c.id === item.input))) {
        setNotice("Could not read the saved draft."); return;
      }
      setFlow(data.flow); setExpected(items); clear();
      setOriginal(data.original); setDisabled(data.disabled ?? []); setFilter("All");
      if (data.selection) select(data.selection);
      else if (items.length) select(items[items.length - 1]);
      setNotice("Draft restored.");
    } catch { setNotice("Could not read the saved draft."); }
  };
  const clear = () => { clearEvidence(); setKey(""); setNotice(""); };
  const code = [flow.type.id, caseId, branches[branch].name, repair].join("/");
  const config = useMemo(() => fingerprint(flow), [flow]);
  const recorded = observations.filter(o => o.config === config);
  const bind = (exportReport = false) => {
    clearEvidence();
    start("Reading native lists, history and SLA", async ({ signal }) => {
      const data = await client.lookup(key, true, Object.keys(step.selectIds ?? {}));
      signal.throwIfAborted();
      if (Object.entries(bindings).some(([id, value]) => value === data.issue.id && id !== code)) {
        throw new Error("Use a distinct test issue for each creation branch.");
      }
      if (bindings[code] && bindings[code] !== data.issue.id) {
        throw new Error("Use the same issue before and after recovery, or clear this branch's binding.");
      }
      if (data.issue.fields.issueTypeId !== domain.issueType.id) throw new Error("Select a request of the modeled work type.");
      const checks = evidence(data);
      const invalid = checks.filter(c => c.input && c.result !== "Agrees");
      if (invalid.length) {
        setInputError(`Check the test input for ${data.issue.key}. ` + invalid.map(c => {
          const value = (v: typeof c.observed) => c.label === "Priority" && typeof v === "string"
            ? priorityName(domain, v) : String(v ?? "Unknown");
          return `${c.label} · ${c.result} · Model ${value(c.prediction)} / Jira ${value(c.observed)}`;
        }).join(". "));
        return;
      }
      setBindings({ ...bindings, [code]: data.issue.id });
      setActual(data);
      if (exportReport) {
        if (data.issue.id !== actual?.issue.id || data.sourceFingerprint !== actual.sourceFingerprint) {
          throw new Error("Issue or queue configuration changed. Review the new observations before exporting.");
        }
        download("queuelab-flow-evidence", { engineVersion, scope, project: domain.project.key, workType: domain.issueType.id,
          caseId, branch: branches[branch], repair, stage, flow, prediction: step, issueId: data.issue.id,
          observedAt: data.observedAt, sourceFingerprint: data.sourceFingerprint, onboardId, urgentId,
          checks, diagnostics: data.diagnostics });
      }
    });
  };
  const metric = actual?.metrics?.find(m => m.name === flow.metric);
  const [stage, setStage] = useState<"waiting" | "final">("waiting");
  const step = run[stage];
  const evidence = (data: QueueLookup) => {
    const checked = (id: string) => data.queues.find(q => q.id === id);
    const destination = (id: string) => {
      const q = checked(id);
      return q && q.listed === q.matched ? q.listed : "unknown";
    };
    const sla = data.metrics?.find(m => m.name === flow.metric);
    const observedStatus = buildStatusNames(domain).get(data.issue.fields.statusId ?? "");
    const fields = data.issue.fields;
    const initial = (id: string) => {
      if (input.existing) return fields;
      if (!data.history) return;
      const change = data.history.find(h => h.fieldIds.includes(id));
      return change ? change.before : fields;
    };
    const labels = (list?: string[]) => list && JSON.stringify(labelSet(list));
    const option = (id?: string | null) => id === null ? "Empty" : id;
    const values = (s: Step, read: (id: string) => Fields | undefined) => {
      const resolution = read("resolution")?.resolutionId;
      return [
        ["Priority", s.priority, option(read("priority")?.priorityId)],
        ["Labels", labels(s.labels), labels(read("labels")?.labels)],
        ["Resolved", !!input.resolved, resolution === undefined ? undefined : resolution !== null],
        ...Object.entries(s.selectIds ?? {}).map(([id, value]) =>
          [`cf[${id}]`, option(value), option(read("customfield_" + id)?.selectIds?.[id])]),
      ];
    };
    const inputs = [
      input.other ? ["Other request type", true, data.requestTypeId && data.requestTypeId !== flow.type.id]
        : ["Request type", flow.type.id, data.requestTypeId],
      ["Work type", domain.issueType.id, fields.issueTypeId],
      ...(input.existing ? [] : [["Starting status ID", flow.initial, initial("status")?.statusId]]),
      ...values(input.existing ? step : run.steps[0], initial),
    ];
    const changes = values(step, () => fields).filter(([label, predicted, observed]) =>
      !inputs.some(([l, p, o]) => l === label && p === predicted && o === observed));
    return [
      ...inputs, ...changes.map(([label, p, o]) => ["At observation · " + label, p, o]),
      ["Status", step.state, observedStatus], ["SLA", step.cycle, sla?.cycle],
      ["Running JQL", step.cycle === "Running", sla?.running],
      ["Working minutes left", step.clock?.remaining, sla?.remaining],
      ["Within business hours", step.clock?.working, sla?.inHours],
      ["Onboarding", step.onboarding, destination(onboardId)], ["Urgent", step.urgent, destination(urgentId)],
      ["Onboarding filter", run.queue, checked(onboardId)?.jql], ["Urgent filter", x.urgent, checked(urgentId)?.jql],
    ].map(([label, prediction, observed], i) => ({ label, prediction, observed, input: i < inputs.length,
      result: [prediction, observed].some(v => v === undefined || v === "unknown" || v === "Unknown")
        ? "Unverified" : prediction === observed ? "Agrees" : "Differs" }));
  };
  const record = (data: QueueLookup) => {
    const next = { code, stage, issueId: data.issue.id, config, observedAt: data.observedAt, sourceFingerprint: data.sourceFingerprint,
      onboardId, urgentId, checks: evidence(data), events: data.history?.map(h => h.at + " · " + h.fields.join(", ")) ?? [] };
    setObservations([...observations.filter(o => o.code !== code || o.stage !== stage || o.config !== config), next]);
  };
  return <div className="stack">
    <section id="branches" className="panel stack">
      <div className="row between wrap">
        <h2>{type ? `Which team sees “${type.name}”?` : "Will the equipment team see the request?"}</h2><Badge tone="info">{type ? "Project metadata · modeled events" : "Onboarding example"}</Badge>
      </div>
      <p>Compare automation (A) and an SLA pause (B), alone or together. Only {teamName} and {urgentName} count for coverage.</p>
      {!synthetic && <div className="row wrap">
        <button onClick={() => start("Loading request types", async ({ signal }) => {
          const data = await client.migrationInputs(policy, true);
          signal.throwIfAborted();
          const list = data.requestTypes.filter(t => t.issueTypeId === policy.domain.issueType.id);
          setTypes(list);
        })}>Read project types</button>
        <label>Request type<select value={type?.id ?? ""} onChange={e => {
          const t = types?.find(item => item.id === e.target.value);
          setType(t); setFlow(initialFlow(t ? policy.domain : demoDomain, t)); setExpected([]); clear();
          setOriginal(undefined); setDisabled([]); setFilter("All");
        }}>
          <option value="">Built-in example</option>{types?.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        {types && !types.length && <Notice tone="info">No request types are visible for {policy.domain.issueType.name}. Choose another work type in Policy or continue with the built-in example.</Notice>}
      </div>}
      {type && !problem && <Notice tone="warning">These are modeled events. Check the selected filters, automation, timer and field defaults against Jira.</Notice>}
      <div className="row between wrap">
        <label>Input<select value={caseId} onChange={e => { setCase(e.target.value); clear(); }}>
          {controls.map(c => <option key={c.id} value={c.id}>{c.id} · {c.name}</option>)}
        </select></label>
        <label className="check"><input type="checkbox" checked={branches[branch].a}
          onChange={() => { setBranch(branch ^ 1); clear(); }} />A · Automation</label>
        <label className="check"><input type="checkbox" checked={branches[branch].b}
          onChange={() => { setBranch(branch ^ 2); clear(); }} />B · SLA pause</label>
      </div>
      {current.length > 1 ? <Notice tone="warning">Order dependent · Compare the timelines for all {current.length} possible outcomes.</Notice> :
        <div className="flow-strip" aria-live="polite">
          <div><small>{branches[branch].name} · {repair}</small><strong>{waiting.state}</strong></div>
          <div><small>{flow.metric}</small><strong>{waiting.error ? "Unverified" : waiting.cycle}</strong>
            {!waiting.error && waiting.clock && <><progress max={flow.calendar.goal} value={Math.max(0, flow.calendar.goal - waiting.clock.remaining)}
              aria-label="Working minutes used" /><small>{timer(waiting)}</small></>}</div>
          <div className={tone(beforeStart)}><small>Before start</small><strong>{beforeStart}</strong>
            <small>{teamName} · {answer(waiting.onboarding)} / {urgentName} · {answer(waiting.urgent)}</small></div>
          <div className={tone(afterRecovery)}><small>After recovery</small><strong>{afterRecovery}</strong>{!final.error && <small>{timer(final)}</small>}</div>
        </div>}
      {problem && <Notice tone="warning"><div className="row wrap">
        <p>{problem === "Transition permission or validator unknown"
          ? "Coverage is unknown until you confirm the workflow transitions and their permissions with an administrator."
          : problem}</p>
        {/transition/i.test(problem) && <button onClick={() => {
          const section = document.getElementById("workflow-transitions") as HTMLDetailsElement;
          section.open = true;
          section.scrollIntoView();
        }}>Review transitions</button>}
      </div></Notice>}
      {combinedGap && <p role="status"><strong>Only the combined change causes a gap before start.</strong> The request stays visible with automation or the SLA pause alone. Try a repair and check both stages.</p>}
      <div className="row wrap">
        <button className={!problem && current.length === 1 && (beforeStart === "Gap" || afterRecovery === "Gap") ? "primary" : ""}
          onClick={() => document.getElementById("repairs")?.scrollIntoView()}>Try repairs</button>
        <div className="section-links row wrap">
          <button onClick={() => document.getElementById("differences")?.scrollIntoView()}>View timeline</button>
          <button onClick={() => document.getElementById("scenario")?.scrollIntoView()}>Edit scenario</button>
          <button onClick={() => document.getElementById("handoff")?.scrollIntoView()}>Save or export</button>
        </div>
      </div>
      <div className="scroll">
        <table aria-label="Combination comparison">
          <thead><tr><th>Changes</th><th>Status</th><th>SLA</th><th>{teamName}</th><th>{urgentName}</th><th>Coverage before start</th><th>After recovery</th></tr></thead>
          <tbody>{branches.map((b, i) => {
            const results = get(repair, i, caseId);
            const { waiting: s, final, gap, allowed, finalGap } = results[0];
            return <tr key={b.name} className={branch === i ? "selected-row" : ""}><td><button className={branch === i ? "primary" : ""} aria-pressed={branch === i}
              onClick={() => { setBranch(i); clear(); }}>{b.name}</button></td>
              {results.length > 1 ? <td colSpan={6}>Order dependent · {results.length} outcomes</td> : <>
                <td>{s.state}</td><td>{s.error ? "Unverified" : s.cycle}</td><td>{answer(s.onboarding)}</td><td>{answer(s.urgent)}</td>
                <td><Badge tone={s.error ? "warning" : gap && !allowed ? "danger" : "neutral"}>
                  {coverage(s, gap, allowed)}
                </Badge></td>
                <td><Badge tone={final.error ? "warning" : finalGap ? "danger" : "neutral"}>
                  {coverage(final, finalGap)}
                </Badge></td>
              </>}
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="muted">{repair} · {flow.metric} · {flow.calendar.zone || "Calendar unknown"} · Model only</p>
      <code>{run.queue}</code>
      <button onClick={() => { setOriginal({ flow, branch, repair }); setDisabled([]); setFilter("All"); }}>
        {original ? "Replace comparison baseline" : "Capture comparison baseline"}
      </button>
    </section>
    {comparison && original && <section className="panel stack">
      <h2>Configuration impact</h2>
      <p>{branches[original.branch].name} · {original.repair} → {branches[branch].name} · {repair}.
        Both sides use the current input and event times. Switches affect this comparison only. Counts overlap.</p>
      {!comparison.objects.length && <p>Change a branch, repair or scenario setting to compare it with the captured configuration.</p>}
      {comparison.objects.map(o => <div key={o.name}>
        <label className="check"><input type="checkbox" checked={o.enabled}
          onChange={() => setDisabled(o.enabled ? [...disabled, o.name] : disabled.filter(n => n !== o.name))} />{o.name}</label>
        <details><summary>{o.id} · Original and proposed settings</summary>
          <SettingsTable before={o.before} after={o.after} />
          <p>{caseId} · This change alone · {o.alone[index].result} · Without this change · {o.without[index].result}</p>
        </details>
      </div>)}
      <div className="segmented wrap">{["All", "New gap", "Rule violations", "Restored", "SLA changed", "Unknown", "Allowed absence"].map(name =>
        <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>{name} {comparison.results.filter(r =>
          matches(r, name)).length}</button>)}</div>
      <div className="row wrap">{comparison.results.map((r, i) =>
        matches(r, filter) &&
        <button key={r.id} aria-pressed={r.id === caseId} onClick={() => { setCase(r.id); clear(); }}>
          {r.id} · {controls[i].name} · {r.result}
          {r.sla !== "Unchanged" && r.sla !== r.result && (r.sla === "Unknown" ? " · SLA unknown" : " · SLA changed")}
        </button>)}</div>
      <p>{caseId} · {comparison.results[index].violations.join(" · ") || comparison.results[index].result}</p>
      {comparison.baseline[index].length === 1 && comparison.combined[index].length === 1 &&
        (["waiting", "final"] as const).map(stage => {
          const from = comparison.baseline[index][0][stage], to = comparison.combined[index][0][stage];
          if (from.error || to.error || (from.cycle === to.cycle && timer(from) === timer(to))) return null;
          return <p key={stage}>SLA {stage === "waiting" ? "before start" : "after recovery"} · {from.cycle} · {timer(from)} → {to.cycle} · {timer(to)}</p>;
        })}
      <div className="field-grid">
        {comparison.baseline[index].map((v, i) => <Timeline key={"b" + i} domain={domain} title={"Captured · " + caseId} steps={v.steps} />)}
        {comparison.combined[index].map((v, i) => <Timeline key={"c" + i} domain={domain} title={"Enabled changes · " + caseId} steps={v.steps} />)}
      </div>
      <p>Apply the enabled settings in the order shown. To roll back, restore the original settings in reverse order.</p>
    </section>}
    <section id="differences" className="panel stack">
      <h2>What changed?</h2>
      {current.length > 1 && <Notice tone="warning">Execution order changes the result. Review every outcome.</Notice>}
      {current.map((v, i) => {
        const ref = repair === "Original" ? branches[0] : branches[branch];
        const reference = replay(domain, flow, input, ref.a, ref.b, "Original", v.order);
        let counterpart: Step | undefined;
        const first = v.steps.find((s, index) => {
          const occurrence = v.steps.slice(0, index).filter(t => t.event === s.event && t.at === s.at).length;
          const other = reference.steps.filter(t => t.event === s.event && t.at === s.at)[occurrence] ??
            reference.steps.filter(t => t.at <= s.at).at(-1);
          counterpart = other;
          return !other || fingerprint([outcome(other), other.selectIds, other.clock]) !== fingerprint([outcome(s), s.selectIds, s.clock]);
        });
        return <div className="stack" key={i}>
        {current.length > 1 && <h3>Rule order · {v.order.map(n => n ? flow.extra[n - 1].name : "A").join(" → ")}</h3>}
        <p>{first ? "First difference · " + first.event + " · " + first.at.replace("T", " ") : "No state difference in this comparison."}</p>
        <div className="field-grid">
          <Timeline title={repair === "Original" ? "Baseline" : "Before repair"} domain={domain} first={first && counterpart} steps={reference.steps} />
          <Timeline title={branches[branch].name + " · " + repair} domain={domain} first={first} steps={v.steps} />
        </div>
        <p>{v.final.state} · {v.final.cycle} · {timer(v.final)}</p>
        {v.problems.length > 0 && <Notice tone="warning">{v.problems.join(" · ")}</Notice>}
      </div>;
      })}
      <p className="muted">Expand an event to see conditions, labels and queue decisions. Turning off A skips its transition. Turning off B removes the proposed pause.</p>
    </section>
    <section id="repairs" className="panel stack">
      <h2>Compare repairs</h2>
      <p>Each choice runs all {controls.length} inputs under all four branches. The table shows both changes enabled.</p>
      <div className="repair-outcome row between wrap" aria-live="polite">
        <div><strong>{input.name} · {branches[branch].name} · {repair}</strong>
          <p>{problem || (current.length > 1 ? "Order dependent. Review all outcomes in the timeline."
            : `Before start · ${beforeStart} / SLA ${waiting.cycle} → After recovery · ${afterRecovery} / ${timer(final)}`)}</p>
        </div>
        <button onClick={() => document.getElementById("branches")?.scrollIntoView()}>View branches</button>
      </div>
      {(!x.narrow || !x.broad) && <Notice tone="warning">Cannot isolate one running condition. Enter repair filters in Scenario settings.</Notice>}
      <div className="scroll"><table aria-label="Repair side effects">
        <thead><tr><th>Draft</th><th>Restores {teamName}</th><th>Trade-offs across controls</th></tr></thead>
        <tbody>{repairs.map(r => {
          const group = matrix[repairs.indexOf(r)][3];
          const restored = controls.filter((c, i) => get("Original", 3, c.id).every(v => v.waiting.onboarding === false)
            && group[i].every(v => v.waiting.onboarding === true && v.final.onboarding === true));
          const issues = group.flatMap((values, i) => {
            const failures = new Set(values.flatMap(v => v.problems));
            const before = get("Original", 3, controls[i].id);
            if (values.some(v => v.gap && !v.allowed)) {
              failures.add(before.every(v => !v.waiting.error && (!v.gap || v.allowed)) ? "New gap before start" : "Gap before start");
            }
            if (values.some(v => v.finalGap)) {
              failures.add(before.every(v => !v.final.error && !v.finalGap) ? "New gap after recovery" : "Gap after recovery");
            }
            if (values.length > 1) failures.add("Order dependent");
            if (values.some(v => !v.final.clock && !v.final.cycle.startsWith("Not "))) failures.add("Timing unknown");
            return failures.size ? [controls[i].id + " · " + [...failures].join(", ")] : [];
          });
          return <tr key={r} className={repair === r ? "selected-row" : ""}><td><button aria-pressed={repair === r} className={repair === r ? "primary" : ""} onClick={() => { setRepair(r); clear(); }}>{r}</button></td>
            <td>{restored.map(c => c.name).join(", ") || "None confirmed"}</td>
            <td>{issues.length ? issues.map(issue => <p key={issue}>{issue}</p>) : "No modeled side effects found"}</td></tr>;
        })}</tbody>
      </table></div>
    </section>
    <FlowEditor key={flow.type.id} domain={domain} flow={flow} queues={type ? policy.queues : []} update={change} />
    <section id="handoff" className="panel stack">
      <h2>Regression and handoff</h2>
      {expected.map((item, i) => {
        const missingFields = !item.finalFields && !!domain.selects?.length;
        const result = missingFields ? "" : signature(item.repair, item.branch, item.input, item);
        return <div className="row wrap" key={i}>
          <button onClick={() => select(item)}>{item.input} · {branches[item.branch].name} · {item.repair}</button>
          <Notice tone={result && result === item.result ? "info" : "warning"}>
            {missingFields ? "Saved without recovery fields. Review and remember the outcome again."
              : !result ? "Inconclusive" : result === item.result ? "Matches saved expectation" : "Regression detected"}
          </Notice>
          <button onClick={() => save(expected.filter(e => e !== item))}>Forget expectation</button>
        </div>;
      })}
      {notice && <p>{notice}</p>}
      <div className="row wrap">
        <button onClick={() => save(expected)}>Save draft</button>
        <button disabled={!signature(repair, branch, caseId)} onClick={() => save([
          ...expected.filter(e => e.input !== caseId || e.branch !== branch || e.repair !== repair),
          { input: caseId, branch, repair, result: signature(repair, branch, caseId), finalFields: true },
        ])}>Remember outcome</button>
        <button onClick={load}>Restore draft</button>
        <button onClick={() => download("queuelab-scenario", { engineVersion, source: type ? "Administrator model" : "Example",
          project: domain.project.key, workType: domain.issueType.id, policyRevision: type && policy.revision,
          sourceFingerprint: type && policy.sourceFingerprint, flow, controls, branches, repairs, matrix, expected,
          original, comparison, selected: { caseId, branch, repair } })}>Export modeled report</button>
      </div>
      <details><summary>Manual application and rollback checklist</summary>
        <ol>
          <li>Record the current Jira workflow, automation, SLA and queue settings. Use an isolated test project.</li>
          <li>Confirm transitions from {buildStatusNames(domain).get(flow.initial) ?? flow.initial} to {buildStatusNames(domain).get(flow.waiting) ?? flow.waiting} and back. Check the configured recovery action.</li>
          <li>A · {branches[branch].a ? x.trigger : "Off"} {repair === "Skip automation" && "except " + x.exception}</li>
          <li>B · {branches[branch].b ? x.pause + " / resume " + x.restart : "Off"} · {flow.calendar.goal} working minutes</li>
          <li>Original filter <CopyButton value={x.queue} label="original filter" /><code>{x.queue}</code>
            Proposed draft <CopyButton value={run.queue} label="proposed draft" /><code>{run.queue}</code></li>
          <li>Submit one fresh test request per creation branch. Compare status, timer and native lists before and after recovery.</li>
          <li>Restore the captured filters, SLA, automation and workflow in reverse order. Remove only registered test issues.</li>
        </ol>
      </details>
    </section>
    {type && <section className="panel stack">
      <h2>Verify the selected branch in Jira</h2>
      <p>Use a different real issue for each creation branch. History shows observed changes. Trigger provenance and historical settings remain unverified.</p>
      {bindings[code] && <div className="row wrap">
        <p>Bound request #{bindings[code]}</p>
        <button onClick={() => {
          const next = { ...bindings };
          delete next[code];
          setBindings(next); setObservations(observations.filter(o => o.code !== code)); clear();
        }}>Clear binding and observations for this branch</button>
      </div>}
      <div className="row wrap">
        <label>Test issue key<input value={key} onChange={e => { setKey(e.target.value); clearEvidence(); }} /></label>
        <button disabled={!key.trim() || current.length !== 1 || !!step.error} onClick={() => bind()}>Read Jira evidence</button>
        {actual && <button onClick={() => bind(true)}>Recheck and export evidence</button>}
        <label>Observation<select value={stage} onChange={e => { setStage(e.target.value as typeof stage); clearEvidence(); }}>
          <option value="waiting">Before start date</option><option value="final">After recovery</option>
        </select></label>
      </div>
      {inputError && <Notice tone="warning">
        <p>{inputError}</p>
        <p>Choose a matching issue or adjust the scenario, then read Jira evidence again.</p>
        <button onClick={() => document.getElementById("scenario")?.scrollIntoView()}>Review scenario settings</button>
      </Notice>}
      {actual && <>
        {actual.diagnostics.map(d => <Notice tone="warning" key={d}>{d}</Notice>)}
        <p>{actual.issue.key} · {actual.observedAt} · {caseId} · {branches[branch].name} · {repair}</p>
        <div className="row wrap">
          {[onboardId, urgentId].map((id, i) => <label key={i}>{i ? "Urgent" : "Onboarding"} native queue
            <select value={id} onChange={e => (i ? setUrgent : setOnboard)(e.target.value)}>
              <option value="">Select</option>{actual.queues.map(q => <option key={q.id} value={q.id}>{q.name}</option>)}
            </select></label>)}
          <label>Observed SLA<select value={metric?.name ?? ""} onChange={e => change({ metric: e.target.value })}>
            <option value="">Select</option>{actual.metrics?.map(m => <option key={m.id}>{m.name}</option>)}
          </select></label>
        </div>
        <div className="scroll"><table><thead><tr><th>Check</th><th>Predicted</th><th>Observed</th><th>Result</th></tr></thead>
          <tbody>{evidence(actual).map(({ label, prediction, observed, result }) => <tr key={String(label)}><th>{label}</th>
            <td>{String(prediction ?? "Unknown")}</td><td>{String(observed ?? "Unknown")}</td>
            <td>{result}</td>
          </tr>)}</tbody></table></div>
        {actual.history?.map((h, i) => <p key={i}>{h.at} · {h.fields.join(", ")}</p>)}
        <button disabled={!onboardId || !urgentId || onboardId === urgentId} onClick={() => record(actual)}>
          Record observation for this stage
        </button>
      </>}
      {!!recorded.length && <>
        <h3>Recorded stages for this configuration</h3>
        <p>Readings stay available across tabs in this workspace. Export them before changing the policy or reloading the project.</p>
        {recorded.map(o => <details key={o.code + o.stage}>
          <summary>{o.code} · {o.stage} · #{o.issueId} · {o.observedAt}</summary>
          {o.checks.map(c => <p key={String(c.label)}>{c.label} · {String(c.prediction ?? "Unknown")} → {String(c.observed ?? "Unknown")} · {c.result}</p>)}
        </details>)}
        <button onClick={() => start("Checking access to recorded requests", async ({ signal }) => {
          for (const id of new Set(recorded.map(o => o.issueId))) {
            const data = await client.lookup(id);
            signal.throwIfAborted();
            if (data.issue.id !== id || data.issue.fields.issueTypeId !== domain.issueType.id ||
              recorded.some(o => o.issueId === id && [o.onboardId, o.urgentId].some(q => !data.queues.some(v => v.id === q)))) {
              throw new Error("Recorded requests or queues are no longer visible in this context.");
            }
          }
          download("queuelab-branch-observations", { engineVersion, scope, project: domain.project.key,
            workType: domain.issueType.id, revision: policy.revision, flow, controls, observations: recorded });
        })}>Recheck access and export recorded stages</button>
      </>}
    </section>}
  </div>;
}
