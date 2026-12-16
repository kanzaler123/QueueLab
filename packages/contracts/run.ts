import { fingerprint, type Analysis, type CheckRun, type History, type JiraStatus, type Policy } from "./index";

export const engineVersion = "0.7.1";

export function report(policy: Policy, analysis: Analysis, actorAccountId: string,
  observedFrom: string, history: History, diagnostics: string[], jiraStatus: JiraStatus = "NOT_CHECKED"): CheckRun {
  return {
    ...analysis, jiraStatus, policyFingerprint: fingerprint(policy),
    schemaVersion: "1", engineVersion,
    runId: crypto.randomUUID(), policyId: policy.id, policyRevision: policy.revision,
    sourceFingerprint: policy.sourceFingerprint, actorAccountId, observedFrom,
    observedUntil: new Date().toISOString(), history, diagnostics,
    validity: history.status === "SOURCE_CHANGED" ? "STALE" : "CURRENT",
  };
}
