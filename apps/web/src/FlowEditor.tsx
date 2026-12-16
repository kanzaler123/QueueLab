import { useMemo, useState } from "react";
import type { Domain, Option, Queue, Truth } from "../../../packages/contracts";
import { expressions, type Flow, type Rule } from "../../../packages/engine/flow";
import { importRule } from "../../../packages/engine/importRule";
import { Notice } from "./ui";

export function FlowEditor({ domain, flow: f, queues, update }: {
  domain: Domain; flow: Flow; queues: Queue[]; update: (patch: Partial<Flow>) => void;
}) {
  const [preview, setPreview] = useState<ReturnType<typeof importRule>>([]);
  const [warning, setWarning] = useState("");
  const x = useMemo(() => expressions(domain, f), [domain, f]);
  const statuses = domain.statuses ?? [];
  const options = (list: Option[]) => list.map(o => <option key={o.id} value={o.id}>{o.name} (#{o.id})</option>);
  const selectFields = domain.selects?.map(o => <option key={o.id} value={"customfield_" + o.id}>{o.name} (#{o.id})</option>);
  const destinations = (action: Rule["action"]) => {
    const field = domain.selects?.find(f => "customfield_" + f.id === action);
    return field ? <><option value="empty">Clear field</option>{options(field.options)}</>
      : options(action === "Priority" ? domain.priorities : statuses);
  };
  const selection = (label: string, key: "initial" | "waiting" | "high" | "normal") => <label>{label}
    <select value={f[key]} onChange={e => update({ [key]: e.target.value })}>
      {options(key === "high" || key === "normal" ? domain.priorities : statuses)}
    </select>
  </label>;
  const cal = f.calendar;
  const patchCalendar = (patch: Partial<typeof cal>) => update({ calendar: { ...cal, ...patch } });
  const changeRule = (i: number, patch: Partial<Rule>) =>
    update({ extra: f.extra.map((r, j) => i === j ? { ...r, ...patch } : r) });
  const events = f.event ? [f.event, ...(f.later ?? [])] : [];
  const setEvents = ([event, ...later]: typeof events) => update({ event, later });
  const editEvent = (i: number, patch: Partial<typeof events[number]>) =>
    setEvents(events.map((event, j) => i === j ? { ...event, ...patch } : event));
  return <section className="panel stack" id="scenario">
    <h2>Scenario settings</h2>
    <details><summary>Request and business requirements</summary>
      <div className="field-grid">
        {selection("Normal priority", "normal")}{selection("Highest priority", "high")}
        <label>Advance label<input value={f.early} onChange={e => update({ early: e.target.value })} /></label>
        <label>Shipping label<input value={f.shipping} onChange={e => update({ shipping: e.target.value })} /></label>
        <label>Request type group<input value={f.group ?? ""} onChange={e => update({ group: e.target.value, member: "unknown" })} /></label>
        {f.group && <label>Assumed membership for {f.type.name}<select value={String(f.member ?? "unknown")}
          onChange={e => update({ member: e.target.value === "unknown" ? "unknown" : e.target.value === "true" })}>
          <option value="unknown">Unknown</option><option value="true">In group</option><option value="false">Outside group</option>
        </select></label>}
        {domain.selects?.map(field => <label key={field.id}>New request default · {field.name} (#{field.id})
          <select value={f.defaults?.[field.id] === null ? "empty" : f.defaults?.[field.id] ?? ""} onChange={e => {
            const defaults = { ...f.defaults };
            if (!e.target.value) delete defaults[field.id];
            else defaults[field.id] = e.target.value === "empty" ? null : e.target.value;
            update({ defaults });
          }}><option value="">Unknown</option><option value="empty">Empty</option>{options(field.options)}</select>
        </label>)}
        <label className="check"><input type="checkbox" checked={f.requireShipping}
          onChange={e => update({ requireShipping: e.target.checked })} />Early shipments must stay in Onboarding</label>
        <label className="check"><input type="checkbox" checked={f.allowWaiting}
          onChange={e => update({ allowWaiting: e.target.checked })} />Allow waiting without shipment to leave</label>
        <label className="check"><input type="checkbox" checked={f.checkOnboarding ?? f.type.id === "example"}
          onChange={e => update({ checkOnboarding: e.target.checked })} />Require pause and recovery, urgent coverage and onboarding exclusions</label>
      </div>
    </details>
    <details id="workflow-transitions"><summary>Workflow and recovery</summary>
      <div className="stack">
        <p>Use transitions and prerequisites confirmed by an administrator. Status names alone do not establish permission.</p>
        <div className="field-grid">{selection("Starting status", "initial")}{selection("Waiting status", "waiting")}</div>
        {f.paths.map((path, i) => {
          const edit = (patch: Partial<typeof path>) => update({ paths: f.paths.map((p, j) => i === j ? { ...p, ...patch } : p) });
          return <div key={i} className="row wrap queue-edit">
            <label>From<select value={path.from} onChange={e => edit({ from: e.target.value })}>{options(statuses)}</select></label>
            <label>To<select value={path.to} onChange={e => edit({ to: e.target.value })}>{options(statuses)}</select></label>
            <label>Permission and validators<select value={String(path.allowed)} onChange={e =>
              edit({ allowed: (e.target.value === "unknown" ? "unknown" : e.target.value === "true") as Truth })}>
              <option value="unknown">Unknown</option><option value="true">Confirmed</option><option value="false">Denied</option>
            </select></label>
            <label className="grow">Prerequisite JQL<input value={path.when} onChange={e => edit({ when: e.target.value })} /></label>
            <button onClick={() => update({ paths: f.paths.filter((_, j) => i !== j) })}>Remove transition {i + 1}</button>
          </div>;
        })}
        <div className="row wrap">
          <button onClick={() => update({ paths: [...f.paths, { from: f.waiting, to: f.initial, allowed: "unknown", when: "resolution IS EMPTY" }] })}>Add transition</button>
          <label className="check"><input type="checkbox" checked={f.recovery} onChange={e => update({ recovery: e.target.checked })} />
            Return to starting status on start date</label>
        </div>
      </div>
    </details>
    <details><summary>Automation, rule order and JSON import</summary>
      <div className="stack">
        <label>A · On creation, transition to waiting when
          <input value={f.rule.when} placeholder={x.trigger} onChange={e => update({ rule: { ...f.rule, when: e.target.value } })} />
        </label>
        <label className="check"><input type="checkbox" checked={!!f.event} onChange={e => setEvents(e.target.checked
          ? [{ at: f.evaluated, action: "Priority", value: f.high }] : [])} />Replay an external update before recovery</label>
        {events.map((event, i) => <div key={i} className="row wrap">
          <label>Update time<input type="datetime-local" value={event.at}
            onChange={e => editEvent(i, { at: e.target.value })} /></label>
          <label>External action<select value={event.action} onChange={e => editEvent(i, {
            action: e.target.value as Rule["action"], value: "",
          })}><option>Transition</option><option>Priority</option><option>Labels</option>{selectFields}</select></label>
          {event.action === "Labels" ? <label>External labels<input value={event.value}
            onChange={e => editEvent(i, { value: e.target.value })} /></label> :
            <label>External destination<select value={event.value} onChange={e => editEvent(i, { value: e.target.value })}>
              <option value="">Choose a value</option>{destinations(event.action)}
            </select></label>}
          <button onClick={() => setEvents(events.filter((_, j) => i !== j))}>Remove update {i + 1}</button>
        </div>)}
        {!!events.length && <button disabled={events.length >= 24} onClick={() => setEvents([...events,
          { at: events.at(-1)!.at, action: "Priority", value: f.high }])}>Add external update</button>}
        <p>Up to two additional rules run in every branch. All fixed rule orders are compared. No external actions run.</p>
        {f.extra.map((r, i) => <div className="stack queue-edit" key={i}>
          <div className="row wrap">
            <label className="check"><input type="checkbox" checked={r.enabled} onChange={e => changeRule(i, { enabled: e.target.checked })} />{r.name}</label>
            <label>Trigger<select value={r.trigger} onChange={e => changeRule(i, {
              trigger: e.target.value as Rule["trigger"], field: undefined, from: undefined, to: undefined,
            })}>
              <option>Created</option><option>Status changed</option><option>Field changed</option>
            </select></label>
            {r.trigger === "Field changed" && <label>Changed field<select value={r.field ?? ""}
              onChange={e => changeRule(i, { field: e.target.value as Rule["field"] || undefined })}>
              <option value="">Any modeled field</option><option value="priority">Priority</option><option value="labels">Labels</option>{selectFields}
            </select></label>}
            {r.trigger === "Status changed" && (["from", "to"] as const).map(key => <label key={key}>Trigger {key}
              <select value={r[key] ?? ""} onChange={e => changeRule(i, { [key]: e.target.value || undefined })}>
                <option value="">Any status</option>{options(statuses)}
              </select></label>)}
            {r.trigger !== "Created" && <label className="check"><input type="checkbox" checked={r.cascading !== false}
              onChange={e => changeRule(i, { cascading: e.target.checked })} />Allow events from other rules</label>}
            <label>Action<select value={r.action} onChange={e => changeRule(i, { action: e.target.value as Rule["action"], value: "" })}>
              <option>Transition</option><option>Priority</option><option>Labels</option>{selectFields}
            </select></label>
            {r.action === "Labels" ? <label>Replace labels (comma separated)<input value={r.value} onChange={e => changeRule(i, { value: e.target.value })} /></label>
              : <label>Destination<select value={r.value} onChange={e => changeRule(i, { value: e.target.value })}>
                <option value="">Choose a value</option>{destinations(r.action)}
              </select></label>}
            <button onClick={() => update({ extra: f.extra.filter((_, j) => j !== i) })}>Remove rule</button>
          </div>
          <label>Condition JQL<input value={r.when} onChange={e => changeRule(i, { when: e.target.value })} /></label>
        </div>)}
        <button disabled={f.extra.length >= 2} onClick={() => update({ extra: [...f.extra, { name: "Rule " + (f.extra.length + 2),
          trigger: "Created", enabled: false, when: "resolution IS EMPTY", action: "Priority", value: f.high }] })}>Add automation</button>
        <label>Sanitized Jira Automation JSON · parsed in this browser
          <input type="file" accept=".json" onChange={async e => {
            const file = e.target.files?.[0];
            setPreview([]); setWarning("");
            if (!file) return;
            try { setPreview(importRule(await file.text(), statuses, domain.selects)); }
            catch { setWarning("Could not read a supported rules export."); }
          }} />
        </label>
        {warning && <Notice tone="warning">{warning}</Notice>}
        {preview.map(p => <div key={p.name} className="stack">
          <strong>{p.name}</strong>
          {p.skipped.length ? <Notice tone="warning">Skipped · {p.skipped.join(", ")}</Notice> : <>
            <p>{p.rule.trigger} {p.rule.field}{p.rule.from && " from #" + p.rule.from}{p.rule.to && " to #" + p.rule.to}
              {" · "}{p.rule.when || "All requests in this project"} → {p.rule.action} {p.rule.value}</p>
            <button disabled={f.extra.length >= 2} onClick={() => update({ extra: [...f.extra,
              { ...p.rule, when: p.rule.when || `project = ${domain.project.id}` }] })}>Add disabled rule</button>
          </>}
        </div>)}
      </div>
    </details>
    <details><summary>SLA conditions and business hours</summary>
      <div className="field-grid">
        <label>SLA name<input value={f.metric} onChange={e => update({ metric: e.target.value })} /></label>
        <label>SLA applies when (optional JQL)<input value={f.applicable ?? ""} onChange={e => update({ applicable: e.target.value })} /></label>
        <label>Target minutes<input type="number" min={1} value={cal.goal} onChange={e => patchCalendar({ goal: Number(e.target.value) })} /></label>
        {(["start", "pause", "restart", "stop"] as const).map((key, i) => <label key={key}>
          {["Start", "B · Pause", "Resume", "Finish"][i]} when
          <input value={f[key]} placeholder={key === "pause" ? x.pause : key === "restart" ? x.restart : ""}
            onChange={e => update({ [key]: e.target.value })} />
        </label>)}
        {(["created", "evaluated", "resume"] as const).map((key, i) => <label key={key}>
          {["Created at", "Automation runs at", f.type.id === "example" ? "Start date event" : "Recovery event"][i]}
          <input type="datetime-local" value={f[key]} onChange={e => update({ [key]: e.target.value })} />
        </label>)}
        <label>Calendar time zone<select value={cal.zone} onChange={e => patchCalendar({ zone: e.target.value as typeof cal.zone })}>
          <option value="">Missing calendar</option><option>Asia/Singapore</option><option>UTC</option>
        </select></label>
        <label>Open<input type="time" value={cal.open} onChange={e => patchCalendar({ open: e.target.value })} /></label>
        <label>Close<input type="time" value={cal.close} onChange={e => patchCalendar({ close: e.target.value })} /></label>
        <div className="row wrap">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, i) =>
          <label className="check" key={d}><input type="checkbox" checked={cal.days.includes(i)}
            onChange={e => patchCalendar({ days: e.target.checked ? [...cal.days, i] : cal.days.filter(day => day !== i) })} />{d}</label>)}</div>
        <label>Holidays (YYYY-MM-DD, comma separated)<input value={cal.holidays.join(",")}
          onChange={e => patchCalendar({ holidays: e.target.value ? e.target.value.split(",").map(s => s.trim()) : [] })}
          onBlur={() => patchCalendar({ holidays: cal.holidays.filter(Boolean) })} /></label>
      </div>
    </details>
    <details><summary>Queue JQL and repair drafts</summary>
      <p>Clear an override to use the generated expression shown in the field.</p>
      {!!queues.length && <div className="field-grid">{(["queue", "urgent"] as const).map(key =>
        <label key={key}>{key === "queue" ? "Primary" : "Urgent"} policy source
          <select value={f.queueSources?.[key]?.id ?? ""} onChange={e => {
            const q = queues.find(item => item.id === e.target.value);
            const queueSources = { ...f.queueSources };
            if (q) queueSources[key] = { id: q.id, kind: q.kind, original: q.jql };
            else delete queueSources[key];
            update({ [key]: q?.jql ?? "", queueSources });
          }}><option value="">Generated filter</option>
            {queues.map(q => <option key={q.id} value={q.id}>{q.name} · {q.kind}</option>)}
          </select>
          {f.queueSources?.[key] && <code>{f.queueSources[key].original}</code>}
        </label>)}</div>}
      <div className="stack">
        {(["queue", "urgent", "narrow", "broad", "exception"] as const).map((key, i) => <label key={key}>
          {[f.type.id === "example" ? "Onboarding JQL" : "Primary queue JQL", "Urgent JQL", "Narrow exception JQL", "Drop SLA filter JQL", "Skip automation when"][i]}
          <textarea rows={2} value={f[key]} placeholder={x[key]} onChange={e => {
            const queueSources = { ...f.queueSources };
            if (!e.target.value) delete queueSources[key];
            update({ [key]: e.target.value, queueSources });
          }} />
          <code>{x[key]}</code>
        </label>)}
      </div>
    </details>
  </section>;
}
