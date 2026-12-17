import { useState } from "react";
import * as client from "../../../packages/client";
import { fingerprint, type MigrationInputs, type Policy, type RequestType, type SelectField, type Truth } from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { fieldMigration, requestMigration, type FieldDraft, type TypeDraft } from "../../../packages/engine/migrations";
import { Badge, DraftButtons, Notice, SettingsTable, count, download, type StartTask } from "./ui";
import { IssueLookup } from "./JiraChecks";

function Setting({ label, value, set }: { label: string; value: Truth; set: (v: Truth) => void }) {
  return <label>{label}
    <select value={String(value)} onChange={e => set(e.target.value === "unknown" ? "unknown" : e.target.value === "true")}>
      <option value="unknown">Unknown</option><option value="true">Yes</option><option value="false">No</option>
    </select>
  </label>;
}

type Props = { policy: Policy; inputs?: MigrationInputs; example: boolean; start: StartTask };

function Results({ run, policy, inputs, start, draft, objectId, example, source }: Props & {
  run: (sample?: MigrationInputs["sample"]) => ReturnType<typeof requestMigration>;
  draft: TypeDraft | FieldDraft; objectId: string; source?: RequestType;
}) {
  const [filter, setFilter] = useState("All");
  const [reviewOnly, setReviewOnly] = useState(false);
  const [selected, setSelected] = useState("");
  const [review, setReview] = useState<{ id: string; at: string; results: string[] }>();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [bound, setBound] = useState<Record<string, string>>({});
  let cases;
  let existing;
  try {
    cases = run(inputs?.sample);
    existing = (inputs?.samples ?? []).filter(s => !("copy" in draft) || s.requestTypeId === objectId).map(s => run(s)[0]);
  } catch (error) {
    return <Notice tone="warning">{error instanceof Error ? error.message : "Check the draft."}</Notice>;
  }
  const answer = (value: Truth) => value === "unknown" ? "Unknown" : value ? "Match" : "No match";
  const groups = [
    ["All", existing],
    ["Affected", existing.filter(c => c.rows.some(r => !r.probe && r.status === "Affected"))],
    ["Inconclusive", existing.filter(c => c.rows.some(r => !r.probe && ["Needs review", "Baseline differs"].includes(r.status)))],
    ["Referenced only", existing.filter(c => c.rows.some(r => !r.probe && r.status === "Referenced · unchanged")
      && c.rows.every(r => r.probe || r.status.toLowerCase().endsWith("unchanged")))],
  ] as const;
  const visible = groups.find(([name]) => name === filter)![1];
  const current = visible.find(c => c.id === selected) ?? visible[0];
  if (current) cases.unshift(current);
  const visibleRows = cases.map(item => reviewOnly
    ? item.rows.filter(row => row.reviewList || !row.status.toLowerCase().endsWith("unchanged")) : item.rows);
  const request = "copy" in draft;
  const field = policy.domain.selects?.find(f => f.id === objectId);
  const original = request ? source : field;
  const targetId = request && draft.copy ? "draft-" + objectId : objectId;
  const optionName = (id: string) => field?.options.find(o => o.id === id)?.name ?? (id || "No default");
  const settings = request ? {
    before: { name: original?.name, group: draft.group, member: draft.before, id: objectId },
    after: { name: draft.name, group: draft.group, member: draft.after, id: targetId },
  } : {
    before: { option: optionName(draft.optionId), default: optionName(draft.beforeDefault), required: draft.beforeRequired, available: example ? true : undefined },
    after: { option: draft.name, default: draft.afterDefault === draft.optionId ? draft.name : optionName(draft.afterDefault),
      required: draft.afterRequired, available: draft.disabled ? false : example ? true : undefined },
  };
  return <section className="panel stack">
    <div className="row between wrap">
      <h2>Which queues could change?</h2>
      <label className="check"><input type="checkbox" checked={reviewOnly}
        onChange={event => setReviewOnly(event.target.checked)} />Changes & warnings only</label>
    </div>
    <p className="muted">{example ? "Try a change in the draft, then select a case to see which example filters gain or lose a match."
      : "Compare your queues and example filters separately. Only loaded Jira issues have observed results."}</p>
    <div className="migration-links" aria-label="Jump to a migration case">
      {cases.map((item, i) => {
        const affected = item.rows.filter(row => row.status === "Affected");
        const probes = affected.filter(row => row.probe).length;
        const uncertain = item.rows.filter(row => row.reviewList || ((example || !row.probe) && ["Needs review", "Baseline differs"].includes(row.status))).length;
        const creation = item.rows.find(row => row.status === "Creation blocked" || row.status === "Creation enabled")?.status;
        const changes = example ? count(probes, "example filter") + " changed" : count(affected.length - probes, "queue") + " changed";
        return <button key={item.id} onClick={() => document.getElementById("migration-" + i)?.scrollIntoView()}>
          <span>{item.title}</span><Badge tone={creation === "Creation blocked" ? "danger" : uncertain ? "warning" : affected.length || creation ? "info" : "neutral"}>
            {creation ?? [changes, !example && probes && count(probes, "example filter"), uncertain && uncertain + " to review"].filter(Boolean).join(" · ")}
          </Badge>
        </button>;
      })}
    </div>
    <details><summary>Apply and restore · {original?.name}</summary>
      <p>1. Record the original settings for {policy.domain.project.key} / {policy.domain.issueType.name} · policy v{policy.revision}.</p>
      <SettingsTable {...settings} />
      {!request && <p>{field?.name} · cf[{objectId}] · option #{draft.optionId}</p>}
      <details><summary>Source and draft values</summary><code>{JSON.stringify(original)}</code><code>{JSON.stringify(draft)}</code></details>
      <p>2. In a test project, apply manually. Check existing requests and use distinct new requests for future cases.</p>
      <p>3. Restore the previous settings in reverse order. {request && draft.copy && "Remove the test copy only after checking its requests."}</p>
    </details>
    {inputs?.samples && <>
      <p>{existing.length} relevant requests out of {inputs.total} visible · counts can overlap. Examples are separate.</p>
      {!existing.length && <Notice tone="warning">No matching requests to verify. Existing impact is unknown.</Notice>}
      <div className="segmented wrap">{groups.map(([name, items]) =>
        <button key={name} aria-pressed={filter === name} onClick={() => { setFilter(name); setSelected(""); }}>{name} {items.length}</button>)}</div>
      {!!visible.length && <label>Inspect request<select value={current.id} onChange={e => setSelected(e.target.value)}>
        {visible.map(c => <option key={c.id}>{c.id}</option>)}
      </select></label>}
    </>}
    {cases.map((item, i) => <div key={item.id} id={"migration-" + i} className="stack change-row">
      <div className="row between wrap">
        <h3>{item.id} · {item.title}</h3>
        <Badge>{item.existing ? "Jira issue" : "Modeled example"}</Badge>
      </div>
      <p>{item.before} → {item.after}</p>
      {!example && <div className="row wrap">
        {item.existing ? <IssueLookup issueKey={item.id} start={start} domain={policy.domain} /> :
          <label>Jira key for {item.id}<input value={keys[item.id] ?? ""} onChange={e => {
            setKeys({ ...keys, [item.id]: e.target.value }); setReview(undefined);
          }} /></label>}
        <button disabled={!item.existing && !keys[item.id]?.trim()} onClick={() => {
          setReview(undefined);
          start("Rechecking migration prediction", async ({ signal }) => {
            const key = item.existing ? item.id : keys[item.id].trim();
            const sample = item.existing ? inputs?.sample ?? inputs?.samples?.find(s => s.issue.key === key) : undefined;
            const { policy: fresh } = await client.load(policy.domain.issueType.id);
            signal.throwIfAborted();
            const probes = item.rows.filter(r => r.probe).map(r => ({
              id: "draft-" + r.id, name: r.name, jql: r.jql, role: "observer" as const, kind: "draft" as const,
            }));
            const [actual, observedInputs] = await Promise.all([client.lookup(key),
              client.migrationInputs({ ...fresh, queues: probes, targets: [], exclusive: [], regressions: [] }, request, key)]);
            signal.throwIfAborted();
            const tested = observedInputs.sample;
            if (!tested || actual.issue.id !== tested.issue.id || (item.existing && actual.issue.id !== sample?.issue.id)
              || actual.issue.fields.issueTypeId !== policy.domain.issueType.id || actual.sourceFingerprint !== fresh.sourceFingerprint) {
              throw new Error("The issue or work type changed. Reload the migration.");
            }
            if (!item.existing && ((bound[item.id] && bound[item.id] !== tested.issue.id)
              || Object.entries(bound).some(([id, value]) => value === tested.issue.id && id !== item.id)
              || ((item.id === "RT-2" || item.id === "F-3" || item.id === "F-4") &&
                (inputs?.sample?.issue.id === tested.issue.id || inputs?.samples?.some(s => s.issue.id === tested.issue.id))))) {
              throw new Error("Use a separate new Jira request for this case.");
            }
            const settings: { name: string; prediction?: string | null; observed?: string | null }[] = [];
            if (request) {
              const type = observedInputs.requestTypes.find(t => t.id === tested.requestTypeId);
              if (!type || type.issueTypeId !== policy.domain.issueType.id || (item.id === "RT-2" ? type.id === objectId || type.name !== draft.name.trim()
                || inputs?.requestTypes.some(t => t.id === type.id) : type.id !== objectId)) {
                throw new Error("The Jira request type does not match this migration case.");
              }
              settings.push({ name: "Request type", prediction: draft.copy && item.id !== "RT-2" ? original?.name : draft.name.trim(),
                observed: type.name });
              if (item.id === "RT-2") settings.push({ name: "Original type", prediction: original?.name,
                observed: observedInputs.requestTypes.find(t => t.id === objectId)?.name });
            } else {
              const option = fresh.domain.selects?.find(f => f.id === objectId)?.options.find(o => o.id === draft.optionId);
              const expected = item.existing ? sample?.issue.fields.selectIds?.[objectId] : item.id === "F-2" ? null :
                item.id === "F-3" ? (draft.afterDefault === "unknown" ? undefined : draft.afterDefault || null) : draft.optionId;
              settings.push({ name: "Option #" + draft.optionId, prediction: draft.name.trim(), observed: option?.name },
                { name: "Stored option ID", prediction: expected, observed: tested.issue.fields.selectIds?.[objectId] });
            }
            const values = settings.map(s => ({ ...s, result: s.observed === undefined || s.prediction === undefined
              ? "Unverified" : s.observed === s.prediction ? "Agrees" : "Differs" }));
            if (!item.existing) setBound({ ...bound, [item.id]: tested.issue.id });
            const checks = item.rows.map(r => {
              const queue = actual.queues.find(q => q.id === r.id);
              const probe = tested.queues.find(q => q.id === "draft-" + r.id);
              const observed = r.probe ? probe?.match ?? "unknown" :
                queue && queue.jql === r.jql && queue.listed === queue.matched ? queue.listed : "unknown";
              const prediction = r.candidate.match;
              const errors = r.probe ? probe?.errors : queue?.errors;
              const result = errors?.length ? "Query unverified · " + errors.join(" · ") :
                observed === "unknown" || prediction === "unknown" || r.status === "Baseline differs" || r.status === "Needs review" ? "Unverified"
                : observed === prediction ? "Agrees" : "Differs";
              return { id: r.id, name: r.name, jql: r.jql, source: r.probe ? "Jira JQL" : "Native list and Jira JQL", prediction, observed, result };
            });
            const show = (v?: string | null) => v === null ? "Empty" : v ?? "Unknown";
            setReview({ id: item.id, at: actual.observedAt, results: [
              ...values.map(s => s.name + " · " + show(s.prediction) + " → " + show(s.observed) + " · " + s.result),
              ...checks.map(c => c.name + " · " + answer(c.prediction) + " → " + answer(c.observed) + " · " + c.result),
            ] });
            download("queuelab-migration", { engineVersion, project: policy.domain.project.key, workType: policy.domain.issueType.id,
              revision: policy.revision, before: policy.sourceFingerprint, after: actual.sourceFingerprint,
              actorScope: "Current user", predictedAt: inputs?.observedAt, observedAt: actual.observedAt,
              objectId, original, targetId, draft, caseId: item.id, requestTypeId: tested.requestTypeId, issueId: actual.issue.id, values, checks });
          });
        }}>Recheck membership and export</button>
        {review?.id === item.id && <p>{review.at} · {review.results.join(" · ")}</p>}
      </div>}
      {item.rows.some(r => !r.probe) && <p className="muted">
        {count(item.rows.filter(r => !r.probe && r.status === "Affected").length, "policy queue")} with predicted membership changes
        {" · "}{item.rows.filter(r => !r.probe && (r.status === "Needs review" || r.status === "Baseline differs")).length} inconclusive
      </p>}
      <div className="scroll">
        <table aria-label={item.title}>
          <thead><tr><th>Rule</th><th>Before</th><th>Draft</th><th>Impact</th></tr></thead>
          <tbody>{!visibleRows[i].length && <tr><td colSpan={4} className="muted">{item.rows.length ? "No changes or warnings." : "No rules to compare."}</td></tr>}
          {visibleRows[i].map(row => <tr key={row.id} className={row.status === "Affected" ? "selected-row" : row.status === "Creation blocked" ? "at-risk" : ""}>
            <td><details><summary>{row.name} · {row.probe ? "Example filter" : "Your queue"}</summary>
              <code>{row.jql}</code>
              <p>Before · {row.current.reasons.join(" · ")}</p>
              <p>Draft · {row.candidate.reasons.join(" · ")}</p>
              {row.observed?.errors.map((message, i) => <p key={i}>{message}</p>)}
            </details></td>
            <td>{answer(row.current.match)}{row.observed && <p>Jira · {answer(row.observed.match)}</p>}</td>
            <td>{answer(row.candidate.match)}</td>
            <td><Badge tone={row.status === "Affected" ? "info" : row.status.toLowerCase().endsWith("unchanged") ? "neutral" : "warning"}>
              {row.status}
            </Badge>{row.reviewList && <p>Review the explicit list for the copy.</p>}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>)}
  </section>;
}

function TypeEditor({ policy, inputs, start, example, types, source, scope }: Props & { types: RequestType[]; source: RequestType; scope: string }) {
  const [observed, setObserved] = useState("");
  const issue = inputs?.sample ?? inputs?.samples?.find(s => s.requestTypeId === source.id);
  const [draft, set] = useState<TypeDraft>({ copy: true, name: source.name + " copy",
    group: example ? "Employee onboarding" : "", before: example ? true : "unknown", after: example ? true : "unknown" });
  return <>
    <section className="panel stack">
      <h2>Request type and group</h2>
      <DraftButtons scope={[scope, policy.id, "type", source.id].join(":")} source={[policy, types]}
        draft={draft} restore={data => { setObserved(""); set(data); }} />
      <div className="field-grid">
        <label>Operation
          <select value={draft.copy ? "copy" : "edit"} onChange={event => {
            const copy = event.target.value === "copy";
            set({ ...draft, copy, name: source.name + (copy ? " copy" : "") });
          }}>
            <option value="copy">Duplicate type</option><option value="edit">Rename or move existing type</option>
          </select>
        </label>
        <label>Draft type name<input value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} /></label>
      </div>
      <label>Request type group<input value={draft.group} onChange={e => {
        setObserved(""); set({ ...draft, group: e.target.value, before: "unknown", after: "unknown" });
      }} /></label>
      <p className="muted">Use a request type group from project settings. Portal groups are separate. Future membership is an assumption.</p>
      {issue && <button disabled={!draft.group.trim()} onClick={() => {
        setObserved("");
        set({ ...draft, before: "unknown" });
        start("Checking request type group in Jira", async ({ signal }) => {
          const probe = { ...policy, targets: [], exclusive: [], regressions: [], queues: [{
            id: "draft-group", kind: "draft" as const, role: "observer" as const, name: "Request type group",
            jql: `"Request Type" IN requestTypesInGroup(${JSON.stringify(policy.domain.project.key)}, ${JSON.stringify(draft.group)})`,
          }] };
          const { sample, observedAt } = await client.migrationInputs(probe, true, issue.issue.key);
          signal.throwIfAborted();
          const result = sample?.queues[0];
          if (!result || sample?.issue.id !== issue.issue.id || sample.requestTypeId !== source.id
            || fingerprint(sample.issue.fields) !== fingerprint(issue.issue.fields)) throw new Error("Request changed. Reload the inputs.");
          set({ ...draft, before: result.match });
          setObserved([issue.issue.key, observedAt, ...result.errors].join(" · "));
        });
      }}>Check current group with {issue.issue.key}</button>}
      {observed && <p>Jira JQL · {observed}</p>}
      <div className="field-grid">
        <Setting label="Source in group now" value={draft.before} set={before => { setObserved(""); set({ ...draft, before }); }} />
        <Setting label={draft.copy ? "Copy in group after change" : "In group after change"}
          value={draft.after} set={after => set({ ...draft, after })} />
      </div>
    </section>
    <Results key={fingerprint(draft)} policy={policy} inputs={inputs} start={start} example={example} source={source} objectId={source.id} draft={draft}
      run={sample => requestMigration(policy, types, source, draft, sample)} />
  </>;
}

function FieldEditor({ policy, inputs, start, example, field, scope }: Props & { field: SelectField; scope: string }) {
  const initial = field.options[0];
  const [draft, set] = useState<FieldDraft>({ optionId: initial.id, name: initial.name, disabled: false,
    beforeDefault: example ? "" : "unknown", afterDefault: example ? initial.id : "unknown",
    beforeRequired: example ? false : "unknown", afterRequired: example ? false : "unknown" });
  const choices = field.options.map(o => <option key={o.id} value={o.id}>{o.name} (#{o.id})</option>);
  return <>
    <section className="panel stack">
      <h2>Single-select field · {field.name}</h2>
      <DraftButtons scope={[scope, policy.id, "field", field.id].join(":")} source={policy} draft={draft} restore={set} />
      <div className="field-grid">
        <label>Current option
          <select value={draft.optionId} onChange={e => {
            const option = field.options.find(o => o.id === e.target.value)!;
            set({ ...draft, optionId: option.id, name: option.name, disabled: false });
          }}>{choices}</select>
        </label>
        <label>Draft option name<input value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} /></label>
      </div>
      <label className="check"><input type="checkbox" checked={draft.disabled}
        onChange={e => set({ ...draft, disabled: e.target.checked })} />Disable this option for new requests</label>
      <p className="muted">Confirm defaults and required settings for this project and work type. Stored values keep their IDs.</p>
      <div className="field-grid">
        {(["beforeDefault", "afterDefault"] as const).map(key => <label key={key}>
          {key === "beforeDefault" ? "Current default" : "Draft default"}
          <select value={draft[key]} onChange={e => set({ ...draft, [key]: e.target.value })}>
            <option value="unknown">Unknown</option><option value="">No default</option>{choices}
          </select>
        </label>)}
        <Setting label="Required now" value={draft.beforeRequired} set={beforeRequired => set({ ...draft, beforeRequired })} />
        <Setting label="Required after change" value={draft.afterRequired} set={afterRequired => set({ ...draft, afterRequired })} />
      </div>
    </section>
    <Results key={fingerprint(draft)} policy={policy} inputs={inputs} start={start} example={example} objectId={field.id} draft={draft}
      run={sample => fieldMigration(policy, field, draft, sample)} />
  </>;
}

export default function Migrations({ policy, synthetic, start, scope }: { policy: Policy; synthetic: boolean; start: StartTask; scope: string }) {
  const [request, setRequest] = useState(true);
  const [example, setExample] = useState(synthetic);
  const [key, setKey] = useState("");
  const [windowDays, setWindow] = useState("");
  const [selected, setSelected] = useState("");
  const [inputs, setInputs] = useState<MigrationInputs>();
  const { domain } = policy;
  const sample = inputs?.sample;
  const unavailable = inputs?.diagnostics?.filter(d => d.endsWith(" · Request type unavailable")) ?? [];
  const types = example ? [{ id: "example", name: "New employee", issueTypeId: domain.issueType.id }] : inputs?.requestTypes ?? [];
  const fields = example ? [{ id: "12345", name: "Delivery", options: [{ id: "71", name: "Courier" }, { id: "72", name: "Pickup" }] }]
    : domain.selects ?? [];
  const choices = request ? types.filter(t => t.issueTypeId === domain.issueType.id) : fields;
  const id = (request && sample?.requestTypeId) || selected || choices[0]?.id;
  const type = types.find(t => t.id === id);
  const field = fields.find(f => f.id === id);
  const context = example ? { ...policy, queues: [], domain: { ...domain, selects: fields } } : policy;
  const reset = () => { setSelected(""); setInputs(undefined); };
  return <div className="stack migrations">
    <section className="panel stack">
      <div className="row between wrap">
        <h2>Preview a migration</h2>
        <Badge tone="info">{example ? "Example data" : "Read only"} · No changes saved</Badge>
      </div>
      <div className="row between wrap">
        <div className="segmented">
          <button aria-pressed={request} onClick={() => { if (!request) { setRequest(true); reset(); } }}>Request types</button>
          <button aria-pressed={!request} onClick={() => { if (request) { setRequest(false); reset(); } }}>Field options</button>
        </div>
        {!synthetic && <label className="check"><input type="checkbox" checked={example}
          onChange={e => { setExample(e.target.checked); reset(); }} />Use example data</label>}
      </div>
      {!example && <>
        <div className="row wrap">
          <label>Requests to analyze<select value={windowDays} onChange={e => { setWindow(e.target.value); reset(); }}>
            <option value="">Single issue or examples</option><option value="0">All visible requests</option>
            {[7, 30, 90].map(n => <option key={n} value={n}>Created in the last {n} days</option>)}
          </select></label>
          {!windowDays && <label>Representative issue key (optional)
            <input value={key} onChange={e => { setKey(e.target.value); reset(); }} />
          </label>}
          <button className="primary" onClick={() => {
            reset();
            start("Loading Jira migration inputs", async ({ signal }) => {
              const result = await client.migrationInputs(policy, request, windowDays ? undefined : key.trim() || undefined,
                windowDays ? Number(windowDays) : undefined);
              signal.throwIfAborted();
              setInputs(result);
            });
          }}>Load Jira inputs</button>
        </div>
        {!!unavailable.length && <Notice tone="warning">
          <p><strong>Request type available for {inputs?.samples?.length ?? 0} of {inputs?.total} issues.</strong> The others were skipped.
            Check the Request Type field in Jira and your access to the request, then load again.</p>
          <details><summary>Show {count(unavailable.length, "skipped issue")}</summary>
            <p>{unavailable.map(d => d.split(" · ")[0]).join(", ")}</p>
          </details>
        </Notice>}
        {inputs?.diagnostics?.filter(d => !unavailable.includes(d)).map(d => <Notice key={d} tone="warning">{d}</Notice>)}
        {inputs && <p className="muted">{policy.revision ? "Policy v" + policy.revision : "Draft policy"} · Current user · {inputs.observedAt}</p>}
      </>}
      {choices.length ? <label>{request ? "Source request type" : "Field in this context"}
        <select value={id} disabled={request && !!sample?.requestTypeId} onChange={e => setSelected(e.target.value)}>
          {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name} (#{choice.id})</option>)}
        </select>
      </label> : <Notice tone="info">{request && !inputs ? "Load the request types visible to you or use example data."
        : request ? `No request types are visible for ${domain.issueType.name}. Switch work type in Policy, try Field options, or use example data.`
        : "No supported options visible for this work type. Check permissions and field context or use example data."}</Notice>}
    </section>
    <div className="migration-layout">
      {request && type && <TypeEditor key={type.id} policy={context} scope={scope} inputs={inputs} start={start} example={example} types={types} source={type} />}
      {!request && field && <FieldEditor key={String(example) + field.id + inputs?.observedAt} policy={context} scope={scope} inputs={inputs} start={start} example={example} field={field} />}
    </div>
  </div>;
}
