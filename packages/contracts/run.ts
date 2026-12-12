import type { Analysis, CheckRun, History, Policy } from "./index";

export function report(policy: Policy, analysis: Analysis, actorAccountId: string,
  observedFrom: string, history: History, diagnostics: string[]): CheckRun {
  return {
    ...analysis,
    schemaVersion: "1", engineVersion: "0.1.0",
    runId: crypto.randomUUID(), policyId: policy.id, policyRevision: policy.revision,
    sourceFingerprint: policy.sourceFingerprint, actorAccountId, observedFrom,
    observedUntil: new Date().toISOString(), history, diagnostics,
    validity: history.status === "SOURCE_CHANGED" ? "STALE" : "CURRENT",
  };
}
