import { useMemo, useState } from "react";
import { ArrowRight, Copy, ExternalLink, GitCompareArrows, RefreshCw, WandSparkles } from "lucide-react";
import * as client from "../../../packages/client";
import { maxJqlLength, type CandidateResult, type Domain, type Fields, type Policy, type Witness } from "../../../packages/contracts";
import { Badge, CopyButton, JiraBadge, Notice, count, labelName, priorityName, workflowName, type StartTask } from "./ui";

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

function Changes({ domain, result }: { domain: Domain; result: CandidateResult }) {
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
        <h2>Impact on the model</h2>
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
      {outsideTotal > 0 && <Notice tone="danger">This change would affect {count(outsideTotal, "request")} outside your scope.</Notice>}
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

function initialQueueFor(policy: Policy, item?: Witness): string {
  const first = item?.violations[0];
  if (!first) return "";
  if (first.queueIds.length === 1 && policy.queues.some(q => q.id === first.queueIds[0])) {
    return first.queueIds[0];
  }
  return "";
}

export type CandidateDraft = { policy: Policy; queueId: string; jql: string };

type Props = {
  policy: Policy;
  draft?: CandidateDraft;
  setDraft: (draft: CandidateDraft) => void;
  synthetic: boolean;
  item?: Witness;
  start: StartTask;
  stage: (id: string, jql: string) => void;
  recheck: (id: string, jql: string) => void;
};

export function Candidate({ policy, draft, setDraft, synthetic, item, start, stage, recheck }: Props) {
  const queueId = draft?.queueId ?? initialQueueFor(policy, item);
  const [result, setResult] = useState<CandidateResult>();
  const [copied, setCopied] = useState(false);
  const queue = policy.queues.find(q => q.id === queueId);
  const jql = draft?.jql ?? queue?.jql ?? "";
  const update = (next: string, id = queueId) => {
    setDraft({ policy, queueId: id, jql: next });
    setCopied(false);
    setResult(undefined);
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
              start("Comparing queue membership", async options => setResult(await client.compare(policy, queueId, jql, options)));
            }}><GitCompareArrows />Compare candidate</button>
          </div>
          <p className="muted">A suggestion can add missing cases or remove an exclusive overlap from the selected queue. Review the JQL and check its impact.</p>
        </>}
      </section>
      {result && queue && <>
        <Changes result={result} domain={policy.domain} />
        <section className="panel stack">
          <h2>Review & recheck</h2>
          {!actionable && <Notice tone="warning">Resolve the failures or incomplete checks before using this change.</Notice>}
          {!synthetic && !actionable && <p>In Policy, add regression issues for the affected cases and each target condition. Save the policy and compare again.</p>}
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
              <button className="primary" onClick={() => recheck(queueId, jql)}><RefreshCw />Reload & recheck</button>
            </> : <button className="primary" disabled={!actionable} onClick={() => stage(queueId, jql)}>Use in draft & check</button>}
          </div>
        </section>
      </>}
    </div>
  );
}
