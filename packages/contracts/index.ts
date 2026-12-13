import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const maxJqlLength = 4096;

export function fingerprint(value: unknown): string {
  const json = JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
      : item,
  );
  return bytesToHex(sha256(new TextEncoder().encode(json)));
}

export type Option = { id: string; name: string };
export type StatusCategory = { id: string; key: string; name: string };
export type StatusOption = Option & { category?: StatusCategory };
export type SelectField = Option & { options: Option[] };
export type Domain = {
  project: Option & { key: string };
  issueType: Option;
  issueTypes?: Option[];
  statuses?: StatusOption[];
  selects?: SelectField[];
  priorities: Option[];
  includeEmptyPriority: boolean;
  complete: boolean;
  assumptions: string[];
};

export type Fields = {
  projectId?: string;
  issueTypeId?: string;
  statusId?: string;
  resolutionId?: string | null;
  selectIds?: Record<string, string | null>;
  priorityId?: string | null;
  labels?: string[];
  otherLabel?: boolean;
};

export type Issue = { id: string; key: string; fields: Fields };
export type Queue = {
  id: string;
  name: string;
  kind: "native" | "draft";
  role: "business" | "fallback" | "observer";
  jql: string;
};
export type Target = { when: string; queueId: string; expected: boolean };
export type Regression = { issueId: string; queueId: string; expected: boolean };
export type Policy = {
  id: string;
  name: string;
  revision: number;
  serviceDeskId: string;
  domain: Domain;
  scope: string;
  queues: Queue[];
  coverage: boolean;
  requireFallback: boolean;
  exclusive: string[][];
  targets: Target[];
  regressions: Regression[];
  sourceFingerprint: string;
  createdBy?: string;
  modifiedBy?: string;
};

export type Truth = boolean | "unknown";
export type Evaluation = { match: Truth; reasons: string[] };
export type Violation = {
  kind: "coverage" | "overlap" | "target" | "fallback";
  message: string;
  queueIds: string[];
};
export type JiraStatus = "JIRA_CONFIRMED" | "JIRA_DISAGREES" | "PENDING_INDEX" | "NOT_CHECKED";
export type Witness = {
  fields: Fields;
  matches: Record<string, Evaluation>;
  violations: Violation[];
  fallbackOnly: boolean;
  jiraStatus: JiraStatus;
  fixtureId?: string;
};
export type Model = {
  status: "PASS_MODEL" | "FAIL_MODEL" | "UNKNOWN";
  complete: boolean;
  exploredStates: number;
  totalStates: number;
  compressed?: boolean;
  concreteStates?: number;
  assumptions: string[];
  unsupported: string[];
};
export type Analysis = {
  model: Model;
  domainFingerprint: string;
  witnesses: Witness[];
  states: Witness[];
};
export type EngineOptions = {
  maxStates?: number;
  maxOutsideScope?: number;
  compress?: "auto" | "always" | "never";
  signal?: AbortSignal;
  onProgress?: (explored: number, total: number) => void;
};
export type Comparison = {
  before: Analysis;
  after: Analysis;
  added: Fields[];
  removed: Fields[];
  outsideScope: Fields[];
  outsideScopeCount?: number;
  newFailures: Witness[];
  resolved: Witness[];
  safe: boolean;
};
export type History = {
  status: "COMPLETE_FOR_SCOPE" | "PARTIAL" | "DENIED" | "SOURCE_CHANGED";
  observedIssueCount: number;
  expectationFailures: string[];
};
export type CheckRun = Analysis & {
  jiraStatus: JiraStatus;
  policyFingerprint: string;
  schemaVersion: string;
  engineVersion: string;
  runId: string;
  policyId: string;
  policyRevision: number;
  sourceFingerprint: string;
  actorAccountId: string;
  observedFrom: string;
  observedUntil: string;
  history: History;
  validity: "CURRENT" | "STALE";
  diagnostics: string[];
};

export type CandidateResult = Comparison & {
  resultFingerprint?: string;
  observedIssueCount?: number;
  parseErrors: string[];
  jiraStatus: JiraStatus;
  addedIssueIds: string[];
  removedIssueIds: string[];
  expectationFailures: string[];
  diagnostics: string[];
};
export type FixtureCase = { priorityId: string; labels: string[] };
export type FixturePlan = {
  runId: string;
  projectKey: string;
  issueTypeId: string;
  cases: FixtureCase[];
};
export type Fixture = FixtureCase & {
  issueTypeId: string;
  runId: string;
  index: number;
  status: "RESERVED" | "CREATED" | "DELETING" | "DELETED";
  deletionConfirmedByAdmin?: true;
  summary: string;
  issueId?: string;
  key?: string;
};
export type Workspace = {
  mode: "synthetic" | "jira";
  policy: Policy;
  nativeQueues: Queue[];
  issueTypes: Option[];
  canEdit: boolean;
  canCreate: boolean;
  notices: string[];
  fixtures: Fixture[];
};
export type OracleRow = {
  jql: string;
  name: string;
  queue?: Pick<Queue, "id" | "kind" | "role">;
  errors: string[];
  cells: { issueId: string; local: Truth; jira: Truth; reasons: string[] }[];
};
export type OracleReport = {
  engineVersion: string;
  policyId: string;
  policyRevision: number;
  policyFingerprint: string;
  matrixCases: number;
  domain: Domain;
  issues: Issue[];
  rows: OracleRow[];
  status: JiraStatus;
  differences: number;
  unknown: number;
  diagnostics: string[];
  observedAt: string;
  sourceFingerprint: string;
};
