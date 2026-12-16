import { useMemo, useState } from "react";
import { ArrowRight, Copy, ExternalLink, GitCompareArrows, RefreshCw, WandSparkles } from "lucide-react";
import * as client from "../../../packages/client";
import { fingerprint, maxJqlLength, type CandidateResult, type Domain, type Fields, type ImpactRow, type ImpactScan, type Policy, type Witness } from "../../../packages/contracts";
import { IssueLookup } from "./JiraChecks";
import { Badge, CopyButton, DraftButtons, JiraBadge, Notice, count, download, labelName, priorityName, workflowName, type StartTask } from "./ui";

const PAGE_LIMIT = 50;

function tokenize(jql: string): string[] {
  return jql.match(/"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|[(),]|\S+/g) ?? [];
}

function JqlDiff({ before, after }: { before: string; after: string }) {
  const tokens = useMemo(() => {
    const a = tokenize(before);
    const b = tokenize(after);
    if (!a.length || !b.length || a.length * b.length > 40_000) return undefined;
    const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out: { kind: "same" | "del" | "ins"; text: string }[] = [];
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { out.push({ kind: "same", text: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ kind: "del", text: a[i] }); i++; }
      else { out.push({ kind: "ins", text: b[j] }); j++; }
    }
    while (i < a.length) out.push({ kind: "del", text: a[i++] });
    while (j < b.length) out.push({ kind: "ins", text: b[j++] });
    return out;
  }, [before, after]);

  if (!tokens) return null;
  return (
    <div className="jql-diff" aria-label="JQL token differences">
      {tokens.map((tok, idx) => (
        <span key={idx}>
          {idx > 0 ? " " : ""}
          {tok.kind === "ins" ? <ins>{tok.text}</ins> : tok.kind === "del" ? <del>{tok.text}</del> : tok.text}
        </span>
      ))}
    </div>
  );
}

function PagedList<T>({ items, total, render }: { items: T[]; total?: number; render: (item: T, index: number) => React.ReactNode }) {
  const [shown, setShown] = useState(PAGE_LIMIT);
  if (!items.length) return <p>None observed.</p>;
  const slice = items.slice(0, shown);
  const fullTotal = total ?? items.length;
  return (
    <>
      {slice.map((item, i) => render(item, i))}
      {shown < items.length && (
        <button type="button" className="subtle" onClick={() => setShown(s => s + PAGE_LIMIT)}>
          Show {Math.min(PAGE_LIMIT, items.length - shown)} more ({items.length - shown} remaining)
        </button>
      )}
      {fullTotal > items.length && shown >= items.length && (
        <p className="muted">Showing first {items.length} of {fullTotal} total matches.</p>
      )}
    </>
  );
}

function Changes({ domain, result, queueName }: { domain: Domain; result: CandidateResult; queueName: string }) {
  const { before, after, outsideScope, newFailures, resolved } = result;
  const outsideTotal = result.outsideScopeCount ?? outsideScope.length;
  const label = (fields: Fields) => [
    fields.projectId !== domain.project.id && `Project ${fields.projectId}`,
    fields.issueTypeId !== domain.issueType.id && `Type ${fields.issueTypeId}`,
    `${priorityName(domain, fields.priorityId)} priority`,
    workflowName(domain, fields),
    `Labels · ${labelName(fields)}`,
  ].filter(Boolean).join(" / ");
  const rows = [
    { name: "Added to queue", fields: result.added, total: result.added.length },
    { name: "Removed from queue", fields: result.removed, total: result.removed.length },
    { name: "Changed outside scope", fields: outsideScope, total: outsideTotal },
    { name: "Resolved cases", fields: resolved.map(w => w.fields), total: resolved.length },
  ];

  return (
    <section className="panel stack">
      <div className="row between wrap">
        <h2>Impact on the model · {queueName} change only</h2>
        <JiraBadge status={result.jiraStatus} />
      </div>
      <div className="row wrap comparison-status">
        <span>{count(before.witnesses.length, "failing case")}</span><ArrowRight size={18} />
        <strong>{count(after.witnesses.length, "failing case")}</strong>
        <Badge tone={after.model.status === "UNKNOWN" ? "warning" : result.safe ? "success" : "danger"}>
          {after.model.status === "UNKNOWN" ? "Incomplete" : result.safe ? "Model checks passed" : "Needs review"}
        </Badge>
      </div>
      {[...after.model.unsupported, ...result.diagnostics].map((d, i) => <Notice key={i} tone="warning">{d}</Notice>)}
      {[...result.parseErrors, ...result.expectationFailures].map((d, i) => <Notice key={i} tone="danger">{d}</Notice>)}
      {outsideTotal > 0 && <Notice tone="danger">This filter changes {count(outsideTotal, "model case")} outside the selected scope or field values. Expand Changed outside scope to review them.</Notice>}
      {result.resultFingerprint && <details className="change-row">
        <summary>Comparison evidence</summary>
        <p>{count(result.observedIssueCount ?? 0, "observed Jira issue")}</p>
        <div className="row wrap">
          <span>Result fingerprint · <code>{result.resultFingerprint}</code></span>
          <CopyButton value={result.resultFingerprint} label="result fingerprint" />
        </div>
      </details>}
      {rows.map(row => <details key={row.name} className="change-row">
        <summary>{row.name} ({row.total})</summary>
        <PagedList items={row.fields} total={row.total} render={(fields, i) => <p key={i}>{label(fields)}</p>} />
      </details>)}
      {[{ name: "New failures", items: newFailures }, { name: "All candidate failures", items: after.witnesses }].map(row =>
        <details key={row.name} className="change-row" open={row.items.length > 0}>
          <summary>{row.name} ({row.items.length})</summary>
          <PagedList items={row.items} render={(item, i) =>
            <p key={i}><strong>{label(item.fields)}</strong> · {item.violations.map(v => v.message).join(" ")}</p>} />
        </details>)}
      <h3>Regression membership changes</h3>
      <p>Added · {result.addedIssueIds.join(", ") || "None observed"}</p>
      <p>Removed · {result.removedIssueIds.join(", ") || "None observed"}</p>
    </section>
  );
}

type Review = Awaited<ReturnType<typeof client.reviewScan>>;

function ImpactResults({ report, policy, start, remember, initialReview }: {
  report: ImpactScan; policy: Policy; start: StartTask; remember: Props["remember"]; initialReview?: Review;
}) {
  const { rows, change, diagnostics } = report;
  const [review, setReview] = useState(initialReview);
  const verified = new Map(review?.rows.map(r => [r.id, r]));
  const native = policy.queues.filter(q => q.kind === "native");
  const canReview = !report.failedTypes && rows.length > 0 && report.changes.every(c => native.some(q => q.id === c.queueId));
  const verify = (exportResult: boolean) => {
    setReview(undefined);
    start("Checking original issues and native queues", async ({ signal }) => {
      const actual = await client.reviewScan(policy, report);
      signal.throwIfAborted();
      setReview(actual);
      if (exportResult) download("queuelab-native-review", { scope: policy.scope, queues: policy.queues, report, actual });
    });
  };
  const [filter, setFilter] = useState("All");
  const business = policy.queues.filter(q => report.options?.business?.includes(q.id) ?? (q.role === "business"));
  const fallback = policy.queues.filter(q => q.role === "fallback" && !business.includes(q));
  const types = [policy.domain.issueType, ...(policy.domain.issueTypes?.filter(t => report.options?.types?.includes(t.id)) ?? [])];
  const filters: [string, (row: ImpactRow) => boolean][] = [
    ["All", () => true],
    ["New gaps", r => r.outcome === "New gap"],
    ["Rule violations", r => !!r.violations.length],
    ["Restored", r => r.outcome === "Restored"],
    ["Existing gaps", r => r.outcome === "Existing gap"],
    ["Allowed absence", r => r.outcome === "Allowed absence"],
    ["Still covered", r => r.outcome === "Still covered"],
    ["Unknown", r => r.outcome === "Unknown" || !!r.unknownBefore.length || !!r.unknownAfter.length || !!r.unknownTargets.length],
    ["Outside scope", r => r.outcome === "Outside scope"],
    ["Entered scope", r => r.outcome === "Entered scope"],
    ["Left scope", r => r.outcome === "Left scope"],
    ["Added to selected queue", r => r.after.includes(change.queueId) && !r.before.includes(change.queueId) && !r.unknownBefore.includes(change.queueId)],
    ["Removed from selected queue", r => r.before.includes(change.queueId) && !r.after.includes(change.queueId) && !r.unknownAfter.includes(change.queueId)],
  ];
  const selected = rows.filter(filters.find(([name]) => name === filter)![1]);
  const names = (ids: string[]) => policy.queues.filter(q => ids.includes(q.id))
    .map(q => q.name + (q.kind === "draft" ? " (draft)" : "")).join(", ");
  const membership = (ids: string[], unknown: string[]) => <>
    {names(ids) || (unknown.length ? "No confirmed matches" : "None")}
    {!!unknown.length && <p>Unknown · {names(unknown)}</p>}
  </>;
  return <section className="panel stack">
    <div className="row between wrap">
      <h2>Impact on visible issues</h2><Badge tone="info">{!review ? "JQL preview · native recheck pending"
        : review.rows.some(r => r.outcome === "Unverified") ? "Native review incomplete" : "Native lists checked"}</Badge>
    </div>
    {report.changes.length > 1 && <p>Combined scan of {report.changes.length} filters. Model and regression checks apply only to the primary change.</p>}
    <p>{count(rows.length, "issue")} · {policy.domain.project.key} / {types.map(t => t.name).join(", ")} ·
      {report.createdWithinDays ? ` Created in the last ${report.createdWithinDays} days` : " All creation dates"}</p>
    <p>Search complete for {types.length - (report.failedTypes ?? 0)} of {types.length} work types ·
      {report.failedTypes ? " total and unchecked count unknown" : " no truncated pages"}</p>
    <p>Business queues · {names(policy.queues.filter(q => q.role === "business").map(q => q.id))}
      {report.options?.business && " → " + names(report.options.business)}</p>
    {report.options?.allowAbsence && <p>Allowed absence · {report.options.allowAbsence}</p>}
    <p>Checked {rows.length} · Inconclusive {rows.filter(filters.find(([name]) => name === "Unknown")![1]).length}
      {" · "}Failed work types {report.failedTypes ?? 0} · Unchecked {report.failedTypes ? "unknown" : "0"}</p>
    <p className="muted">Policy scope · {policy.scope}{report.options?.scope && " → " + report.options.scope} · {report.observedUntil}.
      Counts can overlap. Select an issue to check its current native queues.</p>
    {diagnostics.map((message, i) => <Notice key={i} tone="warning">{message}</Notice>)}
    <details><summary>Apply manually and restore</summary>
      <p>Keep this tab open. Record the native rules, apply each target in Jira, then recheck here. To roll back, restore the originals in reverse order.</p>
      {report.changes.map((c, i) => <div key={c.queueId}>
        <strong>{i + 1} · {names([c.queueId])}</strong><p>Original</p><code>{c.before}</code><p>Target</p><code>{c.after}</code>
        <p>Added · {rows.filter(r => r.after.includes(c.queueId) && !r.before.includes(c.queueId) && !r.unknownBefore.includes(c.queueId))
          .map(r => r.key).join(", ") || "None confirmed"}</p>
        <p>Removed · {rows.filter(r => r.before.includes(c.queueId) && !r.after.includes(c.queueId) && !r.unknownAfter.includes(c.queueId))
          .map(r => r.key).join(", ") || "None confirmed"}</p>
      </div>)}
    </details>
    {!!rows.length && !report.failedTypes && <button onClick={() => start("Rechecking preview access", async ({ signal }) => {
      const edits = Object.fromEntries(report.changes.slice(1).map(c => [c.queueId, c.after]));
      const next = await client.scan(policy, change.queueId, change.after, report.createdWithinDays, edits, report.options);
      signal.throwIfAborted();
      if (next.actorAccountId !== report.actorAccountId || next.failedTypes || fingerprint(next.rows) !== fingerprint(report.rows)
        || fingerprint(next.contexts) !== fingerprint(report.contexts) || next.policyFingerprint !== report.policyFingerprint) {
        throw new Error("Preview changed or incomplete. Scan again before exporting.");
      }
      download("queuelab-preview", { status: "JQL preview only", project: policy.domain.project.key,
        scope: policy.scope, queues: policy.queues, targets: policy.targets, exclusive: policy.exclusive, report, recheckedAt: next.observedUntil });
    })}>Recheck and export JQL preview</button>}
    {canReview && <div className="row wrap">
      <button onClick={() => verify(false)}>Verify native lists</button>
      <button onClick={() => verify(true)}>Recheck and export evidence</button>
      {review && <p>Native queues only · {review.observedAt} · {["Agrees", "Differs", "Unverified"].map(status =>
        status + " " + review.rows.filter(r => r.outcome === status).length).join(" · ")}</p>}
    </div>}
    {!!rows.length && <>
      <p>Selected queue · {rows.filter(r => r.before.includes(change.queueId)).length} confirmed matches before
        {" → "}{rows.filter(r => r.after.includes(change.queueId)).length} after, across the scan</p>
      <div className="segmented wrap">
        {filters.map(([name, test]) => <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>
          {name} {rows.filter(test).length}
        </button>)}
      </div>
      <PagedList key={filter} items={selected} render={row => <div key={row.id} className="change-row stack">
        <div className="row wrap">
          <IssueLookup issueKey={row.key} start={start} />
          {row.issueTypeId === policy.domain.issueType.id && !row.unknownAfter.includes(change.queueId) &&
            <button disabled={policy.regressions.some(r => r.issueId === row.id && r.queueId === change.queueId)}
              onClick={() => remember({ issueId: row.id, queueId: change.queueId, expected: row.after.includes(change.queueId) })}>
              Remember proposed membership
            </button>}
          {types.length > 1 && <span>{types.find(t => t.id === row.issueTypeId)?.name}</span>}
          <Badge tone={row.outcome === "New gap" ? "danger" : row.outcome === "Unknown" ? "warning" : "neutral"}>{row.outcome}</Badge>
          {row.before.includes(change.queueId) && !row.after.includes(change.queueId) && !row.unknownAfter.includes(change.queueId) && <Badge>Removed from selected queue</Badge>}
          {row.after.includes(change.queueId) && !row.before.includes(change.queueId) && !row.unknownBefore.includes(change.queueId) && <Badge>Added to selected queue</Badge>}
          {["New gap", "Existing gap", "Allowed absence"].includes(row.outcome) && fallback.some(q => row.after.includes(q.id)) && <Badge>Fallback only</Badge>}
          {business.filter(q => row.after.includes(q.id)).length > 1 && <Badge>Business overlap</Badge>}
        </div>
        <div className="field-grid">
          <div><h3>Before</h3>{membership(row.before, row.unknownBefore)}</div>
          <div><h3>After</h3>{membership(row.after, row.unknownAfter)}</div>
        </div>
        {row.individual && <details><summary>Each filter change alone · original business queues</summary>
          {row.individual.map(item => <p key={item.queueId}>{names([item.queueId])} · {item.covered === "unknown" ? "Unknown"
            : item.covered ? "Covered" : "No coverage"}</p>)}
        </details>}
        {!!row.unknownTargets.length && <Notice tone="warning">Unverified targets · {row.unknownTargets.join(", ")}</Notice>}
        {verified.has(row.id) && <Notice tone={verified.get(row.id)!.outcome === "Agrees" ? "info" : "warning"}>
          {verified.get(row.id)!.outcome} · Native lists · {names(verified.get(row.id)!.actual)
            || (verified.get(row.id)!.outcome === "Unverified" ? "No confirmed matches" : "None")} {verified.get(row.id)!.reasons.join(" ")}
        </Notice>}
        {row.violations.map((message, i) => <Notice key={i} tone="danger">{message}</Notice>)}
      </div>} />
    </>}
  </section>;
}

function initialQueueFor(policy: Policy, item?: Witness): string {
  const first = item?.violations[0];
  if (!first) return "";
  if (first.queueIds.length === 1 && policy.queues.some(q => q.id === first.queueIds[0])) {
    return first.queueIds[0];
  }
  return "";
}

type ScanSettings = { extra: Record<string, string>; disabled: string[]; days: string; options: NonNullable<ImpactScan["options"]> };
export type CandidateDraft = { policy: Policy; queueId: string; jql: string; settings?: ScanSettings; preview?: ImpactScan };

type Props = {
  policy: Policy;
  scope: string;
  draft?: CandidateDraft;
  setDraft: (draft: CandidateDraft) => void;
  synthetic: boolean;
  item?: Witness;
  start: StartTask;
  stage: (id: string, jql: string) => void;
  recheck: (id: string, jql: string) => void;
  remember: (expectation: Policy["regressions"][number]) => void;
};

export function Candidate({ policy, draft, setDraft, scope, synthetic, item, start, stage, recheck, remember }: Props) {
  const queueId = draft?.queueId ?? initialQueueFor(policy, item);
  const [result, setResult] = useState<CandidateResult>();
  const [scan, setScan] = useState<ImpactScan>();
  const [review, setReview] = useState<Review>();
  const settings: ScanSettings = draft?.settings ?? { extra: {}, disabled: [], options: {}, days: "" };
  const { extra, disabled, options, days } = settings;
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(v => v !== id) : [...ids, id];
  const business = policy.queues.filter(q => options.business?.includes(q.id) ?? (q.role === "business")).map(q => q.id);
  const [copied, setCopied] = useState(false);
  const queue = policy.queues.find(q => q.id === queueId);
  const jql = draft?.jql ?? queue?.jql ?? "";
  const update = (next: string, id = queueId) => {
    setDraft({ policy, queueId: id, jql: next, settings: id === queueId ? settings : { ...settings, extra: {}, disabled: [] } });
    setCopied(false);
    setResult(undefined);
    setScan(undefined);
  };
  const active = Object.fromEntries(Object.entries(extra).filter(([id]) => !disabled.includes(id) && policy.queues.some(q => q.id === id)));
  const configure = (patch?: Partial<ScanSettings>) => {
    setDraft({ policy, queueId, jql, settings: { ...settings, ...patch } });
    if (patch || disabled.includes(queueId) || Object.keys(active).length || options.types?.length ||
      options.allowAbsence?.trim() || (options.scope ?? policy.scope) !== policy.scope ||
      policy.queues.some(q => business.includes(q.id) !== (q.role === "business"))) {
      setCopied(false);
      setResult(undefined);
    }
    setScan(undefined);
  };
  const actionable = result?.safe && result.after.model.complete && result.after.model.status === "PASS_MODEL" &&
    !result.parseErrors.length && !result.expectationFailures.length && (result.outsideScopeCount ?? result.outsideScope.length) === 0 &&
    result.jiraStatus !== "JIRA_DISAGREES" && result.jiraStatus !== "PENDING_INDEX";

  return (
    <div className="stack">
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Compare a queue change</h2>
          <Badge tone="info">Preview only</Badge>
        </div>
        {item && <p>Selected case · <strong>{priorityName(policy.domain, item.fields.priorityId)}</strong> priority
          · Labels <strong>{labelName(item.fields)}</strong></p>}
        <label>Queue to change
          <select value={queueId} onChange={event => {
            const next = policy.queues.find(q => q.id === event.target.value);
            update(next?.jql ?? "", next?.id ?? "");
          }}>
            <option value="">Select a queue</option>
            {policy.queues.map(q => <option key={q.id} value={q.id}>{q.name} · {q.role}</option>)}
          </select>
        </label>
        {queue && <>
          {draft && draft.policy !== policy && !result && <Notice tone="info">
            The policy changed. Your candidate JQL is preserved. Compare again to check its impact.
          </Notice>}
          <div className="field-grid diff">
            <div>
              <h3>{queue.kind === "native" ? "Current Jira JQL" : "Current draft JQL"}</h3>
              <code>{queue.jql}</code>
            </div>
            <label>Candidate JQL
              <textarea rows={5} value={jql} onChange={event => update(event.target.value)} />
            </label>
          </div>
          {jql.trim() && jql !== queue.jql && <JqlDiff before={queue.jql} after={jql} />}
          {jql.length > maxJqlLength && <Notice tone="warning">Shorten the candidate to {maxJqlLength} characters.</Notice>}
          <div className="row wrap end">
            {item && item.violations.length > 0 && <button onClick={() => start("Generating a candidate", async ({ signal }) => {
              const next = await client.suggest(policy, queueId, item);
              signal.throwIfAborted();
              if (!next) throw new Error("No supported suggestion for this queue and case. Edit the candidate JQL manually.");
              update(next);
            })}><WandSparkles />Suggest JQL</button>}
            <button className="primary" disabled={!jql.trim() || jql === queue.jql || jql.length > maxJqlLength} onClick={() => {
              setResult(undefined);
              start("Comparing queue membership", async options => {
                const comparison = await client.compare(policy, queueId, jql, options);
                options.signal.throwIfAborted();
                setResult(comparison);
              });
            }}><GitCompareArrows />Compare candidate</button>
          </div>
          <p className="muted">A suggestion can add missing cases or remove an exclusive overlap from the selected queue. Review the JQL and check its impact.</p>
        </>}
      </section>
      {!synthetic && queue && <section className="panel stack">
        <h2>Scan visible Jira issues</h2>
        <DraftButtons key={queueId} scope={[scope, policy.id, "scan", queueId].join(":")} source={policy}
          draft={{ jql, settings }} restore={data => {
            setDraft({ policy, queueId, ...data });
            setResult(undefined); setScan(undefined); setCopied(false);
          }} />
        <p>Preview all enabled changes together on {policy.domain.project.key} / {policy.domain.issueType.name}, including issues outside every queue. No IDs required.</p>
        <details><summary>Work types, scope and proposed business queues</summary>
          <p>Always includes {policy.domain.issueType.name}. Select other work types to check both sides of a scope change.</p>
          {policy.domain.issueTypes?.filter(t => t.id !== policy.domain.issueType.id).map(t =>
            <label key={t.id} className="check"><input type="checkbox" checked={!!options.types?.includes(t.id)}
              onChange={() => configure({ options: { ...options, types: toggle(options.types ?? [], t.id) } })} />{t.name}</label>)}
          <p>Current scope</p><code>{policy.scope}</code>
          <label>Proposed scope JQL<textarea value={options.scope ?? policy.scope} onChange={e => {
            configure({ options: { ...options, scope: e.target.value } });
          }} /></label>
          <label>Allowed temporary absence JQL (optional)<input value={options.allowAbsence ?? ""} onChange={e => {
            configure({ options: { ...options, allowAbsence: e.target.value } });
          }} /></label>
          <p>Count as business queues after the change</p>
          {policy.queues.map(q => <label key={q.id} className="check"><input type="checkbox" checked={business.includes(q.id)}
            onChange={() => configure({ options: { ...options, business: toggle(business, q.id) } })} />{q.name} · {q.role}</label>)}
        </details>
        <details><summary>Additional changes for this scan</summary>
          <label className="check"><input type="checkbox" checked={!disabled.includes(queueId)}
            onChange={() => configure({ disabled: toggle(disabled, queueId) })} />Include primary filter change</label>
          {policy.queues.filter(q => q.id !== queueId).map(q => <div key={q.id} className="stack queue-edit">
            <label className="check"><input type="checkbox" checked={q.id in extra && !disabled.includes(q.id)} onChange={() => {
              configure(q.id in extra ? { disabled: toggle(disabled, q.id) } : { extra: { ...extra, [q.id]: q.jql } });
            }} />{q.name}</label>
            {q.id in extra && <div className="field-grid"><code>{q.jql}</code>
              <label>Draft for {q.name}<textarea disabled={disabled.includes(q.id)} value={extra[q.id]} onChange={e => {
                configure({ extra: { ...extra, [q.id]: e.target.value } });
              }} /></label>
            </div>}
          </div>)}
        </details>
        <div className="row between wrap">
          <label>Created
            <select value={days} onChange={event => configure({ days: event.target.value })}>
              <option value="">Any time</option>
              {[7, 30, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}
            </select>
          </label>
          <button disabled={!disabled.includes(queueId) && (!jql.trim() || jql.length > maxJqlLength)} onClick={() => {
            configure();
            start("Scanning visible Jira issues", async ({ signal }) => {
              const next = await client.scan(policy, queueId, disabled.includes(queueId) ? queue.jql : jql,
                days ? Number(days) : undefined, active, options.business ? { ...options, business } : options);
              signal.throwIfAborted();
              setDraft({ policy, queueId, jql, settings, preview: next });
              setReview(undefined);
              setScan(next);
            });
          }}>Scan issues</button>
          {!scan && draft?.preview && draft.policy === policy && !draft.preview.failedTypes && !!draft.preview.rows.length
            && draft.preview.changes.every(c => policy.queues.some(q => q.id === c.queueId && q.kind === "native")) &&
            <button onClick={() => start("Rechecking previous preview", async ({ signal }) => {
              const report = draft.preview!;
              const actual = await client.reviewScan(policy, report);
              signal.throwIfAborted();
              setScan(report);
              setReview(actual);
            })}>Verify previous scan in Jira</button>}
        </div>
      </section>}
      {scan && <ImpactResults key={scan.runId} report={scan} policy={policy} start={start} remember={remember} initialReview={review} />}
      {result && queue && <>
        <Changes result={result} domain={policy.domain} queueName={queue.name} />
        <section className="panel stack">
          <h2>Review & recheck · {queue.name} change only</h2>
          {!actionable && <Notice tone="warning">Resolve the failures or incomplete checks before using this change.</Notice>}
          {!synthetic && !actionable && <p>In Policy, add regression issues for the affected cases and each target condition. Return to Compare and check again before saving.</p>}
          <p>{queue.kind === "native" ? "Copy the JQL, edit this queue in Jira, then reload to compare the saved JQL and run the policy again."
            : "Use this change in your QueueLab draft to run another check. The Jira queue configuration stays unchanged."}</p>
          <div className="row wrap">
            <button disabled={!actionable} onClick={() => start("Copying JQL", async () => {
              await navigator.clipboard.writeText(jql);
              setCopied(true);
            })}><Copy />{copied ? "Copied JQL" : "Copy JQL"}</button>
            {queue.kind === "native" ? <>
              <button onClick={() => start("Opening Jira queues", async () => {
                const { router } = await import("@forge/bridge");
                await router.open(`/jira/servicedesk/projects/${encodeURIComponent(policy.domain.project.key)}/queues`);
              })}><ExternalLink />Open Jira queues</button>
              <button className="primary" onClick={() => { setResult(undefined); recheck(queueId, jql); }}><RefreshCw />Reload & recheck</button>
            </> : <button className="primary" disabled={!actionable} onClick={() => {
              setResult(undefined);
              stage(queueId, jql);
            }}>Use in draft & check</button>}
          </div>
        </section>
      </>}
    </div>
  );
}
