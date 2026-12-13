import { useEffect, useRef, useState } from "react";
import { Plus, Save, Play, Trash2 } from "lucide-react";
import type { Domain, Policy, Queue, Workspace } from "../../../packages/contracts";
import type { CompiledQuery } from "../../../packages/engine";
import { Badge, Notice } from "./ui";

type Props = {
  workspace: Workspace;
  policy: Policy;
  change: (policy: Policy) => void;
  loadType: (id: string) => void;
  submit: (save: boolean) => void;
  discard: () => void;
  dirty: boolean;
  note: string;
};

type CompileFn = (jql: string, domain: Domain) => CompiledQuery;

function useJqlHint(jql: string, domain: Domain, compiler?: CompileFn): string[] {
  const [issues, setIssues] = useState<string[]>([]);
  useEffect(() => {
    const trimmed = jql.trim();
    if (!trimmed || !compiler) {
      setIssues([]);
      return;
    }
    const timer = setTimeout(() => {
      setIssues(compiler(trimmed, domain).unsupported);
    }, 180);
    return () => clearTimeout(timer);
  }, [jql, domain, compiler]);
  return issues;
}

function JqlHint({ jql, domain, compiler }: { jql: string; domain: Domain; compiler?: CompileFn }) {
  const issues = useJqlHint(jql, domain, compiler);
  if (!issues.length) return null;
  return <p className="jql-hint" role="status">{issues[0]}</p>;
}

function Membership({ queues, queueId, expected, change, remove }: {
  queues: Queue[];
  queueId: string;
  expected: boolean;
  change: (id: string, expected: boolean) => void;
  remove: () => void;
}) {
  return (
    <>
      <select aria-label="Expected membership" value={String(expected)}
        onChange={event => change(queueId, event.target.value === "true")}>
        <option value="true">Must enter</option>
        <option value="false">Must stay out of</option>
      </select>
      <select required aria-label="Target queue" value={queueId}
        onChange={event => change(event.target.value, expected)}>
        <option value="">Choose a queue</option>
        {queues.map(queue => <option key={queue.id} value={queue.id}>{queue.name}</option>)}
      </select>
      <button type="button" className="icon remove" aria-label="Remove expectation" onClick={remove}><Trash2 /></button>
    </>
  );
}

export function PolicyEditor({ workspace, policy, change, submit, loadType, discard, dirty, note }: Props) {
  const { queues, exclusive, targets, regressions, domain } = policy;
  const [compiler, setCompiler] = useState<CompileFn>();
  const keyMap = useRef(new WeakMap<object, string>());
  const keySeq = useRef(0);
  const stableKey = (item: object) => {
    let id = keyMap.current.get(item);
    if (!id) {
      id = `row-${++keySeq.current}`;
      keyMap.current.set(item, id);
    }
    return id;
  };

  useEffect(() => {
    let active = true;
    import("../../../packages/engine").then(mod => {
      if (active) setCompiler(() => mod.compile);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const update = (values: Partial<Policy>) => change({ ...policy, ...values });
  const editQueue = (id: string, values: Partial<Queue>) =>
    update({ queues: queues.map(queue => queue.id === id ? { ...queue, ...values } : queue) });
  const native = workspace.nativeQueues.filter(q => !queues.some(existing => existing.id === q.id));
  const invalid = policy.coverage && !queues.some(q => q.role === "business") ? "Choose a business queue for coverage."
    : policy.requireFallback && !queues.some(q => q.role === "fallback") ? "Choose a fallback queue for visibility."
    : exclusive.some(group => group.length < 2) ? "Select at least two queues in each exclusive group."
    : !queues.length ? "Add at least one queue to check." : "";

  return (
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      submit((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "save");
    }}>
      <section className="panel stack">
        <h2>Scope</h2>
        <div className="field-grid">
          <label>Policy name
            <input required value={policy.name} onChange={event => update({ name: event.target.value })} />
          </label>
          <label>Issue type
            <select value={domain.issueType.id} disabled={workspace.issueTypes.length < 2}
              onChange={event => loadType(event.target.value)}>
              {workspace.issueTypes.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
            </select>
          </label>
        </div>
        <label>In-scope requests (JQL)
          <textarea required rows={2} value={policy.scope} onChange={event => update({ scope: event.target.value })} />
          <JqlHint jql={policy.scope} domain={domain} compiler={compiler} />
        </label>
        <details>
          <summary>Model inputs for {domain.project.key}</summary>
          <p>Priorities · {domain.priorities.map(p => p.name).join(", ") || "Unavailable"}
            {domain.includeEmptyPriority && ", Empty"}</p>
          {domain.selects?.map(field => <p key={field.id}>
            {field.name} · <code>cf[{field.id}]</code> · {field.options.map(option => option.name).join(", ")}, Empty
          </p>)}
          {domain.assumptions.map((value, i) => <p key={i}>{value}</p>)}
          {!domain.complete && <Notice tone="warning">Some field values could not be read.</Notice>}
        </details>
      </section>
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Queues <span className="muted">{queues.length}</span></h2>
          <button type="button" onClick={() => update({ queues: [...queues, {
            id: "draft-" + crypto.randomUUID(), name: "", kind: "draft", role: "business", jql: "",
          }] })}><Plus />Add draft</button>
        </div>
        {workspace.mode === "jira" && <details>
          <summary>Import Jira queues ({native.length} available)</summary>
          {native.length === 0 && <p>No additional queues are visible in this service desk.</p>}
          {native.map(q => <div key={q.id} className="queue-edit">
            <div className="row between"><strong>{q.name}</strong>
              <button type="button" onClick={() => update({ queues: [...queues, q] })}><Plus />Include</button>
            </div>
            <code>{q.jql || "JQL unavailable"}</code>
          </div>)}
        </details>}
        <p className="muted">Business queues count toward coverage. Fallback queues keep requests visible. Observers can overlap freely unless you set a restriction.</p>
        {queues.map((queue, index) => {
          const used = [...targets, ...regressions].some(t => t.queueId === queue.id) || exclusive.some(g => g.includes(queue.id));
          const displayName = queue.name || `Queue ${index + 1}`;
          return <div className="queue-edit" key={queue.id}>
            <div className="row wrap">
              <Badge tone={queue.kind === "draft" ? "info" : "neutral"}>{queue.kind === "draft" ? "Draft" : "Jira"}</Badge>
              {queue.kind === "draft"
                ? <input className="grow" aria-label={`Queue ${index + 1} name`} placeholder="Queue name" value={queue.name}
                    required onChange={event => editQueue(queue.id, { name: event.target.value })} />
                : <strong className="grow">{queue.name}</strong>}
              <select aria-label={`Role for ${displayName}`} value={queue.role}
                onChange={event => editQueue(queue.id, { role: event.target.value as Queue["role"] })}>
                <option value="business">Business</option>
                <option value="fallback">Fallback</option>
                <option value="observer">Observer</option>
              </select>
              <button className="icon remove" type="button" disabled={used} aria-label={`Remove ${displayName} from policy`}
                title={used ? "Remove linked expectations or restrictions first" : "Remove from this policy only"}
                onClick={() => update({ queues: queues.filter(q => q.id !== queue.id) })}><Trash2 /></button>
            </div>
            {queue.kind === "draft" ? <>
              <textarea required rows={2} aria-label={`JQL for ${displayName}`} value={queue.jql}
                placeholder="Queue JQL" onChange={event => editQueue(queue.id, { jql: event.target.value })} />
              <JqlHint jql={queue.jql} domain={domain} compiler={compiler} />
            </> : <code>{queue.jql || "JQL unavailable"}</code>}
          </div>;
        })}
      </section>
      <section className="panel stack">
        <h2>Coverage & visibility</h2>
        <label className="check"><input type="checkbox" checked={policy.coverage}
          onChange={event => update({ coverage: event.target.checked })} />Require at least one business queue</label>
        <label className="check"><input type="checkbox" checked={policy.requireFallback}
          onChange={event => update({ requireFallback: event.target.checked })} />Require fallback visibility</label>
        <div className="row between wrap">
          <h3>Exclusive groups</h3>
          <button type="button" onClick={() => update({ exclusive: [...exclusive, []] })}><Plus />Add group</button>
        </div>
        <p className="muted">Overlap is allowed by default. A request can match at most one queue in each group.</p>
        {exclusive.map((group, i) => <div key={stableKey(group)} className="row wrap queue-edit">
          {queues.map(q => <label className="check" key={q.id}>
            <input type="checkbox" checked={group.includes(q.id)}
              onChange={event => update({ exclusive: exclusive.map((g, j) => j !== i ? g :
                event.target.checked ? [...g, q.id] : g.filter(id => id !== q.id)) })} />{q.name || "Untitled queue"}
          </label>)}
          <button type="button" className="icon remove" aria-label="Remove group"
            onClick={() => update({ exclusive: exclusive.filter((_, j) => j !== i) })}><Trash2 /></button>
        </div>)}
      </section>
      <section className="panel stack" id="expectations">
        {note && <Notice tone="info">{note}</Notice>}
        <div className="row between wrap">
          <h2>Membership expectations</h2>
          <button type="button" onClick={() => update({ targets: [...targets, { when: "", queueId: "", expected: true }] })}>
            <Plus />Add expectation
          </button>
        </div>
        <p className="muted">Choose the queue that must include or exclude each subset of in-scope requests.</p>
        {targets.map((target, i) => <div className="stack" key={stableKey(target)}>
          <div className="row wrap">
            <input className="grow code" required aria-label="When JQL" placeholder="When JQL" value={target.when}
              onChange={event => update({ targets: targets.map((t, j) => i === j ? { ...t, when: event.target.value } : t) })} />
            <Membership queues={queues} {...target}
              change={(queueId, expected) => update({ targets: targets.map((t, j) => i === j ? { ...t, queueId, expected } : t) })}
              remove={() => update({ targets: targets.filter((_, j) => i !== j) })} />
          </div>
          <JqlHint jql={target.when} domain={domain} compiler={compiler} />
        </div>)}
        <div className="row between wrap">
          <h3>Regression issues</h3>
          <button type="button" onClick={() => update({ regressions: [...regressions, { issueId: "", queueId: "", expected: true }] })}>
            <Plus />Add issue
          </button>
        </div>
        <p className="muted">{workspace.mode === "jira" ? "Use the numeric ID of a Jira issue you can read in this project."
          : "Synthetic samples only. 9001 has High priority and the VIP label. 9002 has Normal priority and no labels."}</p>
        {regressions.map((regression, i) => <div className="row wrap" key={stableKey(regression)}>
          <input required className="grow" pattern="[1-9][0-9]*" aria-label="Issue ID" placeholder="Issue ID" value={regression.issueId}
            onChange={event => update({ regressions: regressions.map((r, j) => i === j ? { ...r, issueId: event.target.value } : r) })} />
          <Membership queues={queues} {...regression}
            change={(queueId, expected) => update({ regressions: regressions.map((r, j) => i === j ? { ...r, queueId, expected } : r) })}
            remove={() => update({ regressions: regressions.filter((_, j) => i !== j) })} />
        </div>)}
      </section>
      {invalid && <Notice tone="warning">{invalid}</Notice>}
      {!workspace.canEdit && <Notice tone="info">Only project administrators can save shared policies.</Notice>}
      <div className="row wrap end panel policy-actions">
        {dirty && <button type="button" className="subtle" onClick={discard}>Discard edits</button>}
        <button disabled={!!invalid} className={workspace.canEdit ? "" : "primary"} type="submit">
          <Play />Check without saving
        </button>
        {workspace.canEdit && <button disabled={!!invalid} type="submit" value="save" className="primary">
          <Save />Save & check
        </button>}
      </div>
    </form>
  );
}
