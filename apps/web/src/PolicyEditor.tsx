import { useEffect, useState } from "react";
import { Plus, Save, Play, Trash2 } from "lucide-react";
import type { Domain, Policy, Queue, Workspace } from "../../../packages/contracts";
import type { CompiledQuery } from "../../../packages/engine";
import { Badge, Notice, count, queueRoles } from "./ui";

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

export function JqlHint({ jql, domain, compiler }: { jql: string; domain: Domain; compiler?: CompileFn }) {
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

export function useCompiler() {
  const [compiler, setCompiler] = useState<CompileFn>();

  useEffect(() => {
    let active = true;
    import("../../../packages/engine").then(mod => {
      if (active) setCompiler(() => mod.compile);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return compiler;
}

export function FirstCheck({ workspace, policy, change, loadType, submit }: Pick<Props, "workspace" | "policy" | "change" | "loadType" | "submit">) {
  const compiler = useCompiler();
  const { queues, domain } = policy;
  const all = workspace.policy.scope;
  const unresolved = all + " AND resolution IS EMPTY";
  const [search, setSearch] = useState("");
  const [reviewOnly, setReviewOnly] = useState(false);
  const choices = workspace.nativeQueues.map(queue => ({
    queue, role: queues.find(q => q.id === queue.id)?.role,
    reason: compiler?.(queue.jql, domain).unsupported[0],
  }));
  const visible = choices.filter(({ queue, reason, role }) => (!reviewOnly || (role && reason))
    && queue.name.toLowerCase().includes(search.trim().toLowerCase()));
  const unsupported = choices.filter(c => c.role && c.reason).length;
  const teams = queues.filter(q => q.role === "business").length;
  const roles = Object.entries({ ...queueRoles, "": "Exclude" });
  function choose(id: string, next: Queue["role"] | "") {
    const updated = choices.flatMap(c => {
      const selected = c.queue.id === id ? next : c.role;
      return selected ? [{ ...c.queue, role: selected }] : [];
    });
    if (reviewOnly && !next && unsupported === 1) setReviewOnly(false);
    change({ ...policy, queues: updated });
  }
  return <section className="panel stack">
    <div className="row between wrap">
      <div><h2>Which queues does your team work from?</h2>
        <p className="muted">Mark each list your team works from as <strong>Team queue</strong>. We’ll flag requests that miss all of them.</p>
      </div>
      <div className="row wrap">
        <label>Work type
          <select value={domain.issueType.id} disabled={workspace.issueTypes.length < 2} onChange={e => loadType(e.target.value)}>
            {workspace.issueTypes.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
          </select>
        </label>
        <label>Requests to check
          <select value={policy.scope} onChange={e => change({ ...policy, scope: e.target.value })}>
            <option value={all}>All, including resolved</option>
            <option value={unresolved}>Unresolved only</option>
            {policy.scope !== all && policy.scope !== unresolved && <option value={policy.scope}>Custom JQL</option>}
          </select>
        </label>
      </div>
    </div>
    {unsupported > 0 && <Notice tone="warning"><div className="row wrap">
      <p>{unsupported} included {unsupported === 1 ? "filter needs" : "filters need"} review. Exclude a queue only if it’s outside this check.</p>
      <button aria-pressed={reviewOnly} onClick={() => { setReviewOnly(!reviewOnly); setSearch(""); }}>
        {reviewOnly ? "Show all queues" : "Show flagged queues"}
      </button>
    </div></Notice>}
    {choices.length > 6 && <input type="search" aria-label="Find a queue" placeholder="Find a queue" value={search} onChange={e => setSearch(e.target.value)} />}
    <div className="queue-picker">
      {!visible.length && <p>No queues match that name.</p>}
      {visible.map(({ queue, role, reason }) => <div className={`row between${role === "business" ? " selected-row" : ""}`} key={queue.id}>
        <details className="grow"><summary>{queue.name}
          {reason && role && <span className="jql-hint"> · {reason}</span>}</summary>
          <code>{queue.jql || "JQL unavailable"}</code>
        </details>
        <div className="segmented" role="group" aria-label={`Role for ${queue.name}`}>
          {roles.map(([value, title]) => <button key={value} aria-pressed={value === (role ?? "")}
            onClick={() => choose(queue.id, value as Queue["role"] | "")}>{title}</button>)}
        </div>
        <select aria-label={`Use of ${queue.name}`} value={role ?? ""}
          onChange={event => choose(queue.id, event.target.value as Queue["role"] | "")}>
          {roles.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
      </div>)}
    </div>
    <div className="row between check-actions">
      <p className="muted" role="status"><strong>{teams ? `${count(teams, "team queue")} · ${queues.length} included · ${choices.length - queues.length} excluded.`
        : "Select at least one team queue."}</strong> This check won’t save changes.</p>
      <button className="primary" disabled={!teams} onClick={() => submit(false)}><Play />Run check</button>
    </div>
  </section>;
}

export function PolicyEditor({ workspace, policy, change, submit, loadType, discard, dirty, note }: Props) {
  const { queues, exclusive, targets, regressions, domain } = policy;
  const compiler = useCompiler();
  const teams = queues.filter(q => q.role === "business").length;
  const update = (values: Partial<Policy>) => change({ ...policy, ...values });
  const editQueue = (id: string, values: Partial<Queue>) =>
    update({ queues: queues.map(queue => queue.id === id ? { ...queue, ...values } : queue) });
  const native = workspace.nativeQueues.filter(q => !queues.some(existing => existing.id === q.id));
  const incompleteGroup = exclusive.findIndex(group => group.length < 2);
  const invalid = !queues.length ? { message: "Add at least one queue to check.", field: "#queues button" }
    : policy.coverage && !teams ? { message: "Choose at least one team queue.", field: "#queues .queue-edit select" }
    : policy.requireFallback && !queues.some(q => q.role === "fallback") ? { message: "Choose a backup queue.", field: "#queues .queue-edit select" }
    : incompleteGroup >= 0 ? { message: `Select at least two queues in group ${incompleteGroup + 1}.`, field: `#exclusive-${incompleteGroup} input` }
    : undefined;

  function focusField(selector: string, index = 0) {
    requestAnimationFrame(() => {
      const field = document.querySelectorAll<HTMLElement>(selector)[index];
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });
    });
  }

  return (
    <form className="stack" onSubmit={event => {
      event.preventDefault();
      submit((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "save");
    }}>
      <div className="section-links row wrap" role="group" aria-label="Policy sections">
        <button type="button" onClick={() => document.getElementById("queues")?.scrollIntoView()}>Team queues · {teams}</button>
        <button type="button" onClick={() => document.getElementById("coverage")?.scrollIntoView()}>Coverage & visibility</button>
        <button type="button" onClick={() => document.getElementById("expectations")?.scrollIntoView()}>Expectations · {targets.length + regressions.length}</button>
      </div>
      <section className="panel stack" id="scope">
        <h2>Which requests should be checked?</h2>
        <p className="muted">Scope means the requests you want to check. JQL is the filter language Jira uses to pick them.</p>
        <div className="field-grid">
          <label>Policy name
            <input required value={policy.name} onChange={event => update({ name: event.target.value })} />
          </label>
          <label>Work type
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
      <section className="panel stack" id="queues">
        <div className="row between wrap">
          <h2>Which queues do teams work from?</h2>
          <button type="button" onClick={() => {
            update({ queues: [...queues, {
              id: "draft-" + crypto.randomUUID(), name: "", kind: "draft", role: "business", jql: "",
            }] });
            focusField("#queues .queue-edit:last-child input");
          }}><Plus />Add draft</button>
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
        <div className="roles">
          <div><strong>Team queue · {teams}</strong><p>Lists your team checks for work.</p></div>
          <div><strong>Backup · {queues.filter(q => q.role === "fallback").length}</strong><p>Catch-all lists such as All open.</p></div>
          <div><strong>Observe only · {queues.filter(q => q.role === "observer").length}</strong><p>Track matches without counting them as coverage.</p></div>
        </div>
        {policy.coverage && !teams && <Notice tone="info">Choose Team queue for at least one list, then check without saving.</Notice>}
        {!!queues.some(q => q.kind === "native") && <p className="muted">All included filters must be supported for a complete model check. Remove a queue here to exclude it from this policy only. Jira stays unchanged.</p>}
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
              <select className={queue.role === "business" ? "team-role" : ""} aria-label={`Role for ${displayName}`} value={queue.role}
                onChange={event => editQueue(queue.id, { role: event.target.value as Queue["role"] })}>
                {Object.entries(queueRoles).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
              </select>
              <button className="icon remove" type="button" disabled={used} aria-label={`Remove ${displayName} from policy`}
                title={used ? "Remove linked expectations or restrictions first" : "Remove from this policy only"}
                onClick={() => update({ queues: queues.filter(q => q.id !== queue.id) })}><Trash2 /></button>
            </div>
            {queue.kind === "draft" ? <>
              <textarea required rows={2} aria-label={`JQL for ${displayName}`} value={queue.jql}
                placeholder="Queue JQL" onChange={event => editQueue(queue.id, { jql: event.target.value })} />
            </> : <details><summary>Jira filter</summary><code>{queue.jql || "JQL unavailable"}</code></details>}
            <JqlHint jql={queue.jql} domain={domain} compiler={compiler} />
          </div>;
        })}
      </section>
      <section className="panel stack" id="coverage">
        <h2>Coverage & visibility</h2>
        <label className="check"><input type="checkbox" checked={policy.coverage}
          onChange={event => update({ coverage: event.target.checked })} />Each request must reach at least one team queue</label>
        <label className="check"><input type="checkbox" checked={policy.requireFallback}
          onChange={event => update({ requireFallback: event.target.checked })} />Each request must also reach a backup queue</label>
        <div className="row between wrap">
          <h3>Exclusive groups</h3>
          <button type="button" onClick={() => {
            update({ exclusive: [...exclusive, []] });
            focusField(`#exclusive-${exclusive.length} input`);
          }}><Plus />Add group</button>
        </div>
        <p className="muted">Overlap is allowed by default. A request can match at most one queue in each group.</p>
        {exclusive.map((group, i) => <div key={i} className="row wrap queue-edit" id={`exclusive-${i}`}>
          <strong className={group.length < 2 ? "uncertain" : ""}>Group {i + 1} · {group.length} selected</strong>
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
          <button type="button" onClick={() => {
            update({ targets: [...targets, { when: "", queueId: "", expected: true }] });
            focusField("#expectations input.code", targets.length);
          }}>
            <Plus />Add expectation
          </button>
        </div>
        <p className="muted">Choose the queue that must include or exclude each subset of in-scope requests.</p>
        {targets.map((target, i) => <div className="stack" key={i}>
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
          <button type="button" onClick={() => {
            update({ regressions: [...regressions, { issueId: "", queueId: "", expected: true }] });
            focusField("#expectations > div:last-child input");
          }}>
            <Plus />Add issue
          </button>
        </div>
        <p className="muted">{workspace.mode === "jira" ? `Use a visible issue key such as ${domain.project.key}-12 or its numeric ID. QueueLab checks the work type and stores its stable ID.`
          : "Synthetic samples only. 9001 has High priority and the VIP label. 9002 has Normal priority and no labels."}</p>
        {regressions.map((regression, i) => <div className="row wrap" key={i}>
          <input required className="grow" pattern={workspace.mode === "jira" ? "([a-zA-Z][a-zA-Z0-9_]*-)?[1-9][0-9]*" : "[1-9][0-9]*"}
            aria-label="Issue ID or key" placeholder={workspace.mode === "jira" ? `${domain.project.key}-12 or ID` : "Issue ID"} value={regression.issueId}
            onChange={event => update({ regressions: regressions.map((r, j) => i === j ? { ...r, issueId: event.target.value } : r) })} />
          <Membership queues={queues} {...regression}
            change={(queueId, expected) => update({ regressions: regressions.map((r, j) => i === j ? { ...r, queueId, expected } : r) })}
            remove={() => update({ regressions: regressions.filter((_, j) => i !== j) })} />
        </div>)}
      </section>
      {!workspace.canEdit && <Notice tone="info">Only project administrators can save shared policies.</Notice>}
      <div className="row wrap end panel policy-actions">
        <span className={`grow ${invalid ? "uncertain" : "muted"}`}>{invalid?.message || `${count(teams, "team queue")} · ${queues.length} total · ${count(regressions.length, "issue expectation")}`}</span>
        {invalid && <button type="button" onClick={() => focusField(invalid.field)}>Show me where</button>}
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
