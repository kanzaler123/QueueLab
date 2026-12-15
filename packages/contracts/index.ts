import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const maxJqlLength = 4096;

const encoder = new TextEncoder();

function canonicalize(value: unknown): string | undefined {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "string") return JSON.stringify(value);
  if (type === "number") return Number.isFinite(value) ? String(value) : "null";
  if (type === "boolean") return value ? "true" : "false";
  if (type !== "object") return undefined;
  const obj = value as Record<string, unknown> & { toJSON?: () => unknown };
  if (typeof obj.toJSON === "function") return canonicalize(obj.toJSON());
  if (Array.isArray(value)) {
    const len = value.length;
    if (len === 0) return "[]";
    let out = "[";
    for (let i = 0; i < len; i++) {
      if (i > 0) out += ",";
      const item = canonicalize(value[i]);
      out += item === undefined ? "null" : item;
    }
    return out + "]";
  }
  const keys = Object.keys(obj);
  const len = keys.length;
  if (len === 0) return "{}";
  if (len > 1) keys.sort();
  let out = "{";
  let first = true;
  for (let i = 0; i < len; i++) {
    const k = keys[i];
    const v = canonicalize(obj[k]);
    if (v !== undefined) {
      if (!first) out += ",";
      first = false;
      out += JSON.stringify(k) + ":" + v;
    }
  }
  return out + "}";
}

export function fingerprint(value: unknown): string {
  const json = canonicalize(value);
  return bytesToHex(sha256(encoder.encode(json)));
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
export type RequestType = Option & { issueTypeId: string };
export type MigrationInputs = {
  requestTypes: RequestType[];
  observedAt: string;
  samples?: NonNullable<MigrationInputs["sample"]>[];
  diagnostics?: string[];
  total?: number;
  sample?: {
    issue: Issue;
    requestTypeId?: string;
    queues: { id: string; match: Truth; errors: string[] }[];
  };
};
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
export type SlaCycle = {
  start?: number; stop?: number; goalMs?: number; elapsedMs?: number; remainingMs?: number; breached?: boolean;
};
export type QueueLookup = {
  issue: Issue;
  issueType: string;
  requestTypeId?: string;
  metrics?: { id: string; name: string; cycle: string; remaining?: number; inHours?: boolean; running: Truth;
    active?: SlaCycle; completed?: SlaCycle[] }[];
  history?: { at: string; fields: string[]; fieldIds: string[]; fromStatus?: string; toStatus?: string;
    before?: Fields; after?: Fields;
    replay?: { name: string; before: Truth; after: Truth }[] }[];
  queues: (Pick<Queue, "id" | "name" | "jql"> & {
    listed: Truth; matched: Truth; local: Evaluation; errors: string[];
  })[];
  lastChange?: { at: string; fields: string[] };
  diagnostics: string[];
  observedAt: string;
  sourceFingerprint: string;
};
export type ImpactRow = {
  id: string;
  issueTypeId?: string;
  individual?: { queueId: string; covered: Truth }[];
  snapshot: string;
  key: string;
  before: string[];
  after: string[];
  unknownBefore: string[];
  unknownAfter: string[];
  unknownTargets: number[];
  outcome: "New gap" | "Still covered" | "Restored" | "Existing gap" | "Outside scope" | "Entered scope" | "Left scope" | "Allowed absence" | "Unknown";
  violations: string[];
};
export type ScanOptions = { scope?: string; types?: string[]; business?: string[]; allowAbsence?: string };
export type ImpactScan = {
  options?: ScanOptions;
  contexts?: Record<string, string>;
  failedTypes: number;
  runId: string;
  engineVersion: string;
  actorAccountId: string;
  policyId: string;
  policyRevision: number;
  policyFingerprint: string;
  sourceFingerprint: string;
  observedFrom: string;
  observedUntil: string;
  createdWithinDays?: number;
  change: { queueId: string; before: string; after: string };
  changes: { queueId: string; before: string; after: string }[];
  rows: ImpactRow[];
  diagnostics: string[];
};
export type NativeReview = {
  observedAt: string;
  rows: { id: string; actual: string[]; outcome: "Agrees" | "Differs" | "Unverified"; reasons: string[] }[];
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
  draftScope?: string;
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
