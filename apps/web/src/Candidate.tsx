import { useMemo, useState } from "react";
import { ArrowRight, ExternalLink, GitCompareArrows, RefreshCw, WandSparkles } from "lucide-react";
import * as client from "../../../packages/client";
import { fingerprint, maxJqlLength, type CandidateResult, type Domain, type Fields, type ImpactRow, type ImpactScan, type Policy, type Witness } from "../../../packages/contracts";
import { IssueLookup } from "./JiraChecks";
import { JqlHint, useCompiler } from "./PolicyEditor";
import { Badge, CopyButton, DraftButtons, JiraBadge, Notice, count, download, labelName, priorityName, queueRoles, workflowName, type StartTask } from "./ui";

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

function Changes({ domain, result, queueName, children }: {
  domain: Domain; result: CandidateResult; queueName: string; children: React.ReactNode;
}) {
  const { before, after, outsideScope, newFailures, resolved } = result;
  const outsideTotal = result.outsideScopeCount ?? outsideScope.length;
  const incomplete = !before.model.complete || !after.model.complete || after.model.status === "UNKNOWN";
  const modelPassed = !incomplete && after.model.status === "PASS_MODEL" && !outsideTotal;
  const failure = newFailures[0] ?? after.witnesses[0];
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
    <section id="comparison-summary" className="panel stack">
      <div className="row between wrap">
        <h2>Impact on the model · {queueName} change only</h2>
        {result.jiraStatus === "JIRA_CONFIRMED" && !result.safe
          ? <Badge tone="info">Jira agrees with the prediction</Badge> : <JiraBadge status={result.jiraStatus} />}
      </div>
      <div className="row wrap comparison-status" role="status">
        <span>{count(before.witnesses.length, "failing case")}</span><ArrowRight size={18} />
        <strong>{count(after.witnesses.length, "failing case")}</strong>
        <Badge tone={incomplete ? "warning" : modelPassed ? "success" : "danger"}>
          {incomplete ? "Incomplete" : modelPassed ? "Model checks passed" : "Needs review"}
        </Badge>
      </div>
      {failure && <p><strong>{newFailures.length ? "New problem" : "Still failing"}</strong> · {label(failure.fields)} · {failure.fallbackOnly && failure.violations.some(v => v.kind === "coverage")
        ? "Only the backup list sees this request. Include it in a team’s filter."
        : failure.violations.map(v => v.message).join(" ")}</p>}
      {[...after.model.unsupported, ...result.diagnostics].map((d, i) =>
        d !== "No real regression issues selected. Membership has not been verified." && <Notice key={i} tone="warning">{d}</Notice>)}
      {[...result.parseErrors, ...result.expectationFailures].map((d, i) => <Notice key={i} tone="danger">{d}</Notice>)}
      {outsideTotal > 0 && <Notice tone="danger">This filter changes {count(outsideTotal, "model case")} outside the selected scope or field values. Expand Changed outside scope to review them.</Notice>}
      {children}
      {result.resultFingerprint && <details className="change-row">
        <summary>Comparison evidence</summary>
        <p>{count(result.observedIssueCount ?? 0, "observed Jira issue")}</p>
        <div className="row wrap">
          <span>Result fingerprint · <code>{result.resultFingerprint}</code></span>
          <CopyButton value={result.resultFingerprint} label="result fingerprint" />
        </div>
      </details>}
      <div className="change-totals">{rows.map(row => <details key={row.name} className="change-row">
        <summary>{row.name} ({row.total})</summary>
        <PagedList items={row.fields} total={row.total} render={(fields, i) => <p key={i}>{label(fields)}</p>} />
      </details>)}</div>
      {[{ name: "New failures", items: newFailures }, { name: "All candidate failures", items: after.witnesses }].map(row =>
        <details key={row.name} className="change-row" open={row.items.length > 0 && (row.items === newFailures || !newFailures.length)}>
          <summary>{row.name} ({row.items.length})</summary>
          <PagedList items={row.items} render={(item, i) =>
            <p key={i}><strong>{label(item.fields)}</strong> · {item.violations.map(v => v.message).join(" ")}</p>} />
        </details>)}
      <div className="row wrap">
        <h3>Regression membership changes</h3>
        <span>Added · {result.addedIssueIds.join(", ") || "None observed"}</span>
        <span>Removed · {result.removedIssueIds.join(", ") || "None observed"}</span>
      </div>
    </section>
  );
}

type Review = Awaited<ReturnType<typeof client.reviewScan>>;

function ImpactResults({ report, policy, start, remember, review, setReview }: {
  report: ImpactScan; policy: Policy; start: StartTask; remember: Props["remember"]; review?: Review;
  setReview: (review?: Review) => void;
}) {
  const { rows, change, diagnostics } = report;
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
  const proposedTeams = (row: ImpactRow) => business.filter(q => row.after.includes(q.id));
  const fallback = policy.queues.filter(q => q.role === "fallback" && !business.includes(q));
  const types = [policy.domain.issueType, ...(policy.domain.issueTypes?.filter(t => report.options?.types?.includes(t.id)) ?? [])];
  const added = (r: ImpactRow, id: string) => r.after.includes(id) && !r.before.includes(id) && !r.unknownBefore.includes(id);
  const removed = (r: ImpactRow, id: string) => r.before.includes(id) && !r.after.includes(id) && !r.unknownAfter.includes(id);
  const filters: [string, (row: ImpactRow) => boolean][] = [
    ["All", () => true],
    ["New gaps", r => r.outcome === "New gap"],
    ["Rule violations", r => !!r.violations.length],
    ["Restored", r => r.outcome === "Restored"],
    ["Existing gaps", r => r.outcome === "Existing gap"],
    ["Team overlaps", r => proposedTeams(r).length > 1],
    ["Allowed absence", r => r.outcome === "Allowed absence"],
    ["Still covered", r => r.outcome === "Still covered"],
    ["Unknown", r => r.outcome === "Unknown" || !!r.unknownBefore.length || !!r.unknownAfter.length || !!r.unknownTargets.length],
    ["Outside scope", r => r.outcome === "Outside scope"],
    ["Entered scope", r => r.outcome === "Entered scope"],
    ["Left scope", r => r.outcome === "Left scope"],
    ["Added to selected queue", r => added(r, change.queueId)],
    ["Removed from selected queue", r => removed(r, change.queueId)],
  ];
  const groups = Object.fromEntries(filters.map(([name, test]) => [name, rows.filter(test)]));
  const selected = groups[filter];
  const joined = groups["Added to selected queue"], left = groups["Removed from selected queue"];
  const canAddTeams = rows.length > 1 && rows.length + policy.regressions.length <= 100 &&
    !report.failedTypes && !groups.Unknown.length && !groups["Rule violations"].length &&
    report.changes.length === 1 && joined.length + left.length > 0 && !report.options?.business &&
    !report.options?.types?.length && !report.options?.allowAbsence && !report.options?.scope &&
    rows.every(row => row.issueTypeId === policy.domain.issueType.id && proposedTeams(row).length === 1 &&
      (row.outcome === "Still covered" || row.outcome === "Restored") && !policy.regressions.some(r => r.issueId === row.id));
  const names = (ids: string[]) => policy.queues.filter(q => ids.includes(q.id))
    .map(q => q.name + (q.kind === "draft" ? " (draft)" : "")).join(", ");
  const membership = (ids: string[], unknown: string[]) => <>
    {names(ids) || (unknown.length ? "No confirmed matches" : "None")}
    {!!unknown.length && <p>Unknown · {names(unknown)}</p>}
  </>;
  return <section className="panel stack">
    <div className="row between wrap" id="scan-summary">
      <h2>Impact on visible issues</h2><Badge tone="info">{!canReview ? "JQL preview only" : !review ? "JQL preview · native recheck pending"
        : review.rows.some(r => r.outcome === "Differs") ? "Native lists differ"
        : review.rows.some(r => r.outcome === "Unverified") ? "Native review incomplete" : "Native lists checked"}</Badge>
    </div>
    {report.changes.length > 1 && <p>Combined scan of {report.changes.length} filters. Model and regression checks apply only to the primary change.</p>}
    {!!rows.length && <div className="row between wrap case-fields">
      <div>
        <strong>{names([change.queueId])} · {rows.filter(r => r.before.includes(change.queueId)).length} → {rows.filter(r => r.after.includes(change.queueId)).length} confirmed matches</strong>
        <p>{left.length} left · {joined.length} entered · {count(groups["New gaps"].length, "new gap")}
          {!!groups["Existing gaps"].length && <> · {count(groups["Existing gaps"].length, "existing gap")}</>}
          {!!groups["Team overlaps"].length && <> · {count(groups["Team overlaps"].length, "team overlap")}</>}</p>
      </div>
      <CopyButton label="scan summary" text="Copy scan summary" value={[
        `## ${policy.domain.project.key} · Jira preview · ${report.observedUntil}`,
        `${rows.length} visible issues checked · ${report.failedTypes ?? 0} work types failed · ${groups.Unknown.length} inconclusive`,
        ...report.changes.map(c => `**${names([c.queueId])}**\nOriginal · ${c.before}\nDraft · ${c.after}`),
        `Left ${names([change.queueId])} · ${left.map(r => r.key).join(", ") || "None confirmed"}`,
        `Entered ${names([change.queueId])} · ${joined.map(r => r.key).join(", ") || "None confirmed"}`,
        `New gaps · ${groups["New gaps"].map(r => r.key).join(", ") || "None confirmed"}`,
        `Existing gaps · ${groups["Existing gaps"].map(r => r.key).join(", ") || "None confirmed"}`,
        `Team overlaps · ${groups["Team overlaps"].map(r => r.key).join(", ") || "None confirmed"}`,
        "JQL preview only. Recheck the Jira queues before applying changes.",
      ].join("\n\n")} />
    </div>}
    <p>{count(rows.length, "issue")} · {policy.domain.project.key} / {types.map(t => t.name).join(", ")} ·
      {report.createdWithinDays ? ` Created in the last ${report.createdWithinDays} days` : " All creation dates"}</p>
    <details open={!!report.failedTypes}><summary>Search scope and coverage</summary>
    <p>Search complete for {types.length - (report.failedTypes ?? 0)} of {types.length} work types ·
      {report.failedTypes ? " total and unchecked count unknown" : " no truncated pages"}</p>
    <p>Team queues · {names(policy.queues.filter(q => q.role === "business").map(q => q.id))}
      {report.options?.business && " → " + names(report.options.business)}</p>
    {report.options?.allowAbsence && <p>Allowed absence · {report.options.allowAbsence}</p>}
    <p>Checked {rows.length} · Inconclusive {groups.Unknown.length}
      {" · "}Failed work types {report.failedTypes ?? 0} · Unchecked {report.failedTypes ? "unknown" : "0"}</p>
    <p className="muted">Policy scope · {policy.scope}{report.options?.scope && " → " + report.options.scope}</p>
    </details>
    <p className="muted">Snapshot · {report.observedUntil}{!!rows.length && ". Counts can overlap. Select an issue to check its current native queues."}</p>
    {diagnostics.map((message, i) => <Notice key={i} tone="warning">{message}</Notice>)}
    {!rows.length && <div className="row wrap">
      <p>{report.failedTypes ? "Retry the incomplete search before drawing conclusions."
        : report.createdWithinDays ? "Try a wider date range or a different work type."
        : "Try another work type or check that you can view requests in this project."}</p>
      <button onClick={() => {
        const settings = document.getElementById("scan-settings");
        const types = settings?.querySelector("details");
        if (types) types.open = true;
        settings?.scrollIntoView();
      }}>Adjust scan</button>
    </div>}
    <details><summary>{rows.length ? "Apply manually and restore" : "Original and proposed filters"}</summary>
      {!!rows.length && <p>Keep this tab open. Record the native rules, apply each target in Jira, then recheck here. To roll back, restore the originals in reverse order.</p>}
      {report.changes.map((c, i) => <div key={c.queueId}>
        <strong>{i + 1} · {names([c.queueId])}</strong>
        <p>Original <CopyButton value={c.before} label={names([c.queueId]) + " original JQL"} /></p><code>{c.before}</code>
        <p>Proposed draft <CopyButton value={c.after} label={names([c.queueId]) + " draft JQL"} /></p><code>{c.after}</code>
        <p>Added · {rows.filter(r => added(r, c.queueId))
          .map(r => r.key).join(", ") || "None confirmed"}</p>
        <p>Removed · {rows.filter(r => removed(r, c.queueId))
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
      {report.changes.some(c => c.before !== c.after) &&
        <p>Verify native lists after saving the proposed filters in Jira. To check current membership now, select an issue below.</p>}
      <button onClick={() => verify(false)}>Verify native lists</button>
      <button onClick={() => verify(true)}>Recheck and export evidence</button>
      {review && <p>Native queues only · {review.observedAt} · {["Agrees", "Differs", "Unverified"].map(status =>
        status + " " + review.rows.filter(r => r.outcome === status).length).join(" · ")}</p>}
    </div>}
    {!!rows.length && <>
      {canAddTeams && <details className="change-row">
        <summary>Review {rows.length} proposed team assignments</summary>
        <p>Check that each issue belongs in the team queue shown. Adding these expectations changes only your draft.</p>
        {business.map(q => {
          const issues = rows.filter(row => row.after.includes(q.id));
          return !!issues.length && <p key={q.id}><strong>{q.name}</strong> · {issues.map(r => r.key).join(", ")}</p>;
        })}
        <button onClick={() => remember(rows.map(row => ({
          issueId: row.id, queueId: proposedTeams(row)[0].id, expected: true,
        })))}>Add {rows.length} expectations to draft</button>
      </details>}
      <div className="segmented wrap" role="group" aria-label="Filter scan results">
        {Object.entries(groups).filter(([name, items]) => items.length || ["New gaps", "Rule violations", "Restored", "Unknown"].includes(name)).map(([name, items]) =>
          <button key={name} disabled={!items.length} aria-pressed={filter === name} onClick={() => setFilter(name)}>
            {name} {items.length}
        </button>)}
      </div>
      <PagedList key={filter} items={selected} render={row => <div key={row.id} className="change-row stack">
        <div className="row wrap">
          <IssueLookup issueKey={row.key} domain={policy.domain} start={start} />
          {row.issueTypeId === policy.domain.issueType.id && !row.unknownAfter.includes(change.queueId) &&
            (policy.regressions.some(r => r.issueId === row.id && r.queueId === change.queueId)
              ? <Badge>Expectation added</Badge>
              : <>
                {(added(row, change.queueId) || removed(row, change.queueId)) &&
                  <button onClick={() => remember([{ issueId: row.id, queueId: change.queueId, expected: row.before.includes(change.queueId) }], row.key)}>
                    Keep current membership
                  </button>}
                <button onClick={() => remember([{ issueId: row.id, queueId: change.queueId, expected: row.after.includes(change.queueId) }], row.key)}>
                  Remember proposed membership
                </button>
              </>)}
          {types.length > 1 && <span>{types.find(t => t.id === row.issueTypeId)?.name}</span>}
          <Badge tone={row.outcome === "New gap" ? "danger" : row.outcome === "Unknown" ? "warning" : "neutral"}>{row.outcome}</Badge>
          {row.before.includes(change.queueId) && !row.after.includes(change.queueId) && !row.unknownAfter.includes(change.queueId) && <Badge>Removed from selected queue</Badge>}
          {row.after.includes(change.queueId) && !row.before.includes(change.queueId) && !row.unknownBefore.includes(change.queueId) && <Badge>Added to selected queue</Badge>}
          {["New gap", "Existing gap", "Allowed absence"].includes(row.outcome) && fallback.some(q => row.after.includes(q.id)) && <Badge>Backup only</Badge>}
          {proposedTeams(row).length > 1 && <Badge>Team overlap</Badge>}
        </div>
        <div className="field-grid">
          <div><h3>Before</h3>{membership(row.before, row.unknownBefore)}</div>
          <div><h3>After</h3>{membership(row.after, row.unknownAfter)}</div>
        </div>
        {row.individual && <details><summary>Each filter change alone · original team queues</summary>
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
export type CandidateDraft = {
  policy: Policy; queueId: string; jql: string; settings?: ScanSettings;
  result?: CandidateResult; preview?: ImpactScan; review?: Review;
};

type Props = {
  policy: Policy;
  scope: string;
  draft?: CandidateDraft;
  setDraft: (draft: CandidateDraft) => void;
  editBilling: () => void;
  setupQueues: () => void;
  synthetic: boolean;
  item?: Witness;
  start: StartTask;
  stage: (id: string, jql: string) => void;
  recheck: (id: string, jql: string) => void;
  remember: (expectations: Policy["regressions"], key?: string) => void;
};

export function Candidate({ policy, draft, setDraft, editBilling, setupQueues, scope, synthetic, item, start, stage, recheck, remember }: Props) {
  const queueId = draft?.queueId ?? initialQueueFor(policy, item);
  const compiler = useCompiler();
  const { result, preview: scan, review } = draft?.policy === policy ? draft : {};
  const [openError, setOpenError] = useState(false);
  const settings: ScanSettings = draft?.settings ?? { extra: {}, disabled: [], options: {}, days: "" };
  const { extra, disabled, options, days } = settings;
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(v => v !== id) : [...ids, id];
  const business = policy.queues.filter(q => options.business?.includes(q.id) ?? (q.role === "business")).map(q => q.id);
  const needsTeams = !policy.queues.some(q => q.role === "business");
  const queue = policy.queues.find(q => q.id === queueId);
  const jql = draft?.jql ?? queue?.jql ?? "";
  const current = { policy, queueId, jql, settings, preview: scan, review };
  const update = (next: string, id = queueId) => {
    const edited = { policy, queueId: id, jql: next, settings: id === queueId ? settings : { ...settings, extra: {}, disabled: [] } };
    setDraft(edited);
    setOpenError(false);
    return edited;
  };
  const compare = (id: string, witness?: Witness) => start(witness ? "Checking the suggested fix" : "Comparing queue membership", async options => {
    let proposed: CandidateDraft = current;
    if (witness) {
      const next = await client.suggest(policy, id, witness);
      options.signal.throwIfAborted();
      if (!next) throw new Error("No suggested fix for this queue. Choose a queue below and edit its filter manually.");
      proposed = update(next, id);
      if (next.length > maxJqlLength || next === policy.queues.find(q => q.id === id)?.jql) return;
    } else setDraft(current);
    const comparison = await client.compare(policy, id, proposed.jql, options);
    options.signal.throwIfAborted();
    setDraft({ ...proposed, result: comparison });
    requestAnimationFrame(() => document.getElementById("comparison-summary")?.scrollIntoView({ block: "start" }));
  });
  const active = Object.fromEntries(Object.entries(extra).filter(([id]) => !disabled.includes(id) && policy.queues.some(q => q.id === id)));
  const combined = disabled.includes(queueId) || Object.keys(active).length || options.types?.length ||
      options.allowAbsence?.trim() || (options.scope ?? policy.scope) !== policy.scope ||
      policy.queues.some(q => business.includes(q.id) !== (q.role === "business"));
  const configure = (patch?: Partial<ScanSettings>) => {
    setDraft({ policy, queueId, jql, settings: { ...settings, ...patch }, result: patch || combined ? undefined : result });
  };
  const actionable = result?.safe && result.after.model.complete && result.after.model.status === "PASS_MODEL" &&
    !result.parseErrors.length && !result.expectationFailures.length && (result.outsideScopeCount ?? result.outsideScope.length) === 0 &&
    result.jiraStatus !== "JIRA_DISAGREES" && result.jiraStatus !== "PENDING_INDEX";
  const needsIssues = !synthetic && !actionable && result?.jiraStatus === "NOT_CHECKED" && !result.parseErrors.length &&
    result.after.model.complete && result.after.model.status === "PASS_MODEL" && !(result.outsideScopeCount ?? result.outsideScope.length);

  return (
    <div className="stack">
      <section className="panel stack">
        <div className="row between wrap">
          <h2>Which filter do you want to change?</h2>
          <Badge tone="info">Preview only</Badge>
        </div>
        {needsTeams && <Notice tone="warning">
          <p>Select the queues your team monitors before scanning for missed requests.</p>
          <button onClick={setupQueues}>Choose team queues</button>
        </Notice>}
        {item && <p>Selected case · <strong>{priorityName(policy.domain, item.fields.priorityId)}</strong> priority
          · Labels <strong>{labelName(item.fields)}</strong></p>}
        {!queue && item?.violations.some(v => v.kind === "coverage") && <div className="stack">
          <p>Choose the team that should see this request. QueueLab will suggest a filter and compare its impact without changing Jira.</p>
          <div className="row wrap">
            {policy.queues.filter(q => q.role === "business").map(q =>
              <button key={q.id} onClick={() => compare(q.id, item)}><WandSparkles />Suggest a fix for {q.name}</button>)}
          </div>
        </div>}
        <label>Queue to change
          <select value={queueId} onChange={event => {
            const next = policy.queues.find(q => q.id === event.target.value);
            update(next?.jql ?? "", next?.id ?? "");
          }}>
            <option value="">Select a queue</option>
            {policy.queues.map(q => <option key={q.id} value={q.id}>{q.name} · {queueRoles[q.role]}</option>)}
          </select>
        </label>
        {!queue && !item && <div className="row between wrap">
          <p className="muted">Pick a queue above to test a change to its filter, or try the Billing rules on five sample requests.</p>
          <button onClick={editBilling}>Edit Billing example</button>
        </div>}
        {queue && <>
          {draft && draft.policy !== policy && !result && <Notice tone="info">
            The policy changed. Your candidate JQL is preserved. Compare again to check its impact.
          </Notice>}
          <div className="field-grid diff">
            <div>
              <h3>{queue.kind === "native" ? "Current Jira JQL" : "Current draft JQL"} <CopyButton value={queue.jql} label="original JQL" /></h3>
              <code>{queue.jql}</code>
            </div>
            <div>
              <label>Candidate JQL
                <textarea rows={4} value={jql} onChange={event => update(event.target.value)} />
              </label>
              <JqlHint jql={jql} domain={policy.domain} compiler={compiler} />
            </div>
          </div>
          {jql.trim() && jql !== queue.jql && <JqlDiff before={queue.jql} after={jql} />}
          {jql.length > maxJqlLength && <Notice tone="warning">Shorten the candidate to {maxJqlLength} characters.</Notice>}
          <div className="row wrap end">
            {jql !== queue.jql && <button className="subtle" onClick={() => update(queue.jql)}>Reset filter</button>}
            {jql.trim() && jql !== queue.jql && !actionable && <CopyButton key={jql} value={jql} label="draft JQL" text="Copy draft" />}
            {item && item.violations.length > 0 && <button onClick={() => compare(queueId, item)}><WandSparkles />Suggest JQL</button>}
            {!synthetic && <button onClick={() => document.getElementById(scan ? "scan-summary" : "scan-settings")?.scrollIntoView()}>
              {scan ? "View last scan" : "Preview live impact"}
            </button>}
            <button className={result ? "" : "primary"} disabled={!jql.trim() || jql === queue.jql || jql.length > maxJqlLength}
              onClick={() => compare(queueId)}><GitCompareArrows />Compare candidate</button>
          </div>
          <p className="muted">{jql === queue.jql ? "Edit the candidate filter to compare it with the original."
            : "Draft only. Comparing or copying a filter leaves your Jira queues unchanged."}</p>
        </>}
      </section>
      {result && queue && <Changes result={result} domain={policy.domain} queueName={queue.name}>
        <section className="stack">
          <h2>Review & recheck · {queue.name} change only</h2>
          {!actionable && !needsIssues && <Notice tone="warning">Resolve the failures or incomplete checks before using this change.</Notice>}
          {needsIssues &&
            <div className="row wrap"><p className="grow">{scan
              ? "A scan shows which filters match. Confirm where the issues should go, then compare again."
              : "Scan visible issues, add your expected queue assignments, then compare again."}</p>
              <button className="primary" onClick={() => document.getElementById(scan ? "scan-summary" : "scan-settings")?.scrollIntoView()}>
                {scan ? "Review scan" : "Go to Jira scan"}
              </button>
            </div>}
          {actionable && <p>{queue.kind === "native" ? "Copy the JQL, edit this queue in Jira, then reload to compare the saved JQL and run the policy again."
            : "Use this change in your QueueLab draft to run another check. The Jira queue configuration stays unchanged."}</p>}
          <div className="row wrap">
            {actionable && <CopyButton value={jql} label="JQL" text="Copy JQL" />}
            <CopyButton text="Copy review summary" label="review summary" value={[
              `## ${policy.domain.project.key} / ${policy.domain.issueType.name} · ${queue.name}`,
              `Single filter · ${synthetic ? "Synthetic example" : "Jira project"} · ${actionable ? "Checks passed" : "Needs review"}`,
              `Model · ${result.after.model.status} / Jira · ${result.jiraStatus}`,
              `Failing cases · ${result.before.witnesses.length} → ${result.after.witnesses.length} / Outside scope · ${result.outsideScopeCount ?? result.outsideScope.length}`,
              `Original · ${queue.jql}`, `Proposed · ${jql}`,
              ...result.parseErrors, ...result.expectationFailures, ...result.after.model.unsupported, ...result.diagnostics,
              result.resultFingerprint && `Result fingerprint · ${result.resultFingerprint}`,
            ].filter(Boolean).join("\n\n")} />
            {queue.kind === "native" ? <>
              <button onClick={async () => {
                setOpenError(false);
                try {
                  const { router } = await import("@forge/bridge");
                  await router.open(`/jira/servicedesk/projects/${encodeURIComponent(policy.domain.project.key)}/queues`);
                } catch { setOpenError(true); }
              }}><ExternalLink />Open Jira queues</button>
              <button className={actionable ? "primary" : ""} onClick={() => { setDraft({ policy, queueId, jql, settings }); recheck(queueId, jql); }}><RefreshCw />Reload & recheck</button>
            </> : <button className={actionable ? "primary" : ""} disabled={!actionable} onClick={() => {
              setDraft(current);
              stage(queueId, jql);
            }}>Use in draft & check</button>}
          </div>
          {openError && <Notice tone="warning">Could not open Jira. Go to Queues in {policy.domain.project.key}.</Notice>}
        </section>
      </Changes>}
      {!synthetic && queue && <section className="panel stack" id="scan-settings">
        <h2>Scan visible Jira issues</h2>
        <DraftButtons key={queueId} scope={[scope, policy.id, "scan", queueId].join(":")} source={policy}
          draft={{ jql, settings }} restore={data => {
            setDraft({ policy, queueId, ...data });
            setOpenError(false);
          }} />
        <p>Preview all enabled changes together on {policy.domain.project.key} / {policy.domain.issueType.name}, including issues outside every queue. No IDs required.</p>
        <details><summary>Work types, scope and proposed team queues</summary>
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
          <p>Count as team queues after the change</p>
          {policy.queues.map(q => <label key={q.id} className="check"><input type="checkbox" checked={business.includes(q.id)}
            onChange={() => configure({ options: { ...options, business: toggle(business, q.id) } })} />{q.name} · {queueRoles[q.role]}</label>)}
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
          <button className="primary" disabled={needsTeams || (!disabled.includes(queueId) && (!jql.trim() || jql.length > maxJqlLength))} onClick={() => {
            configure();
            start("Scanning visible Jira issues", async ({ signal }) => {
              const next = await client.scan(policy, queueId, disabled.includes(queueId) ? queue.jql : jql,
                days ? Number(days) : undefined, active, options.business ? { ...options, business } : options);
              signal.throwIfAborted();
              setDraft({ policy, queueId, jql, settings, preview: next, result: combined ? undefined : result });
              requestAnimationFrame(() => document.getElementById("scan-summary")?.scrollIntoView({ block: "center" }));
            });
          }}>Scan issues</button>
        </div>
      </section>}
      {scan && <ImpactResults key={scan.runId} report={scan} policy={policy} start={start} remember={remember} review={review}
        setReview={review => setDraft({ policy, queueId, jql, settings, result, preview: scan, review })} />}
    </div>
  );
}
