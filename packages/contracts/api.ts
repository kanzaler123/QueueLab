import type {
  CandidateResult, CheckRun, Fields, Fixture, FixturePlan, ImpactScan, MigrationInputs, NativeReview, OracleReport, Policy, QueueLookup, Workspace,
} from "./index";

export type ReportResponse<T> = T | { gzip: string };
export type LoadedWorkspace = Workspace & { initialRun?: CheckRun; checkError?: string };

export type Methods = {
  load: (input: { issueTypeId?: string; fixtureRuns?: string[]; checkSaved?: boolean; defaultPolicyId?: string }) => ReportResponse<LoadedWorkspace>;
  save: (input: { policy: Policy }) => Policy;
  check: (input: { policy: Policy }) => ReportResponse<CheckRun>;
  compare: (input: { policy: Policy; queueId: string; jql: string }) => ReportResponse<CandidateResult>;
  scan: (input: { policy: Policy; queueId: string; jql: string; createdWithinDays?: number; extra?: Record<string, string>;
    options?: ImpactScan["options"] }) => ReportResponse<ImpactScan>;
  reviewScan: (input: { policy: Policy; scan: ImpactScan }) => ReportResponse<NativeReview>;
  lookup: (input: { key: string; flow?: boolean; selectIds?: string[] }) => ReportResponse<QueueLookup>;
  resolveIssueKeys: (input: { keys: string[]; issueTypeId: string }) => string[];
  migrationInputs: (input: { policy: Policy; key?: string; requestTypes: boolean; windowDays?: number }) => ReportResponse<MigrationInputs>;
  findCaseIssues: (input: { policy: Policy; fields: Fields }) => { checked: number; keys: string[] };
  oracle: (input: { policy: Policy; issueIds: string[] }) => ReportResponse<OracleReport>;
  previewFixtures: (input: { policy: Policy; fields?: Fields; swap?: boolean }) => FixturePlan;
  createFixture: (input: { plan: FixturePlan; index: number; confirmedProjectKey: string }) => Fixture;
  cleanupFixture: (input: { runId: string; index: number; confirmDeletedKey?: string }) => Fixture;
  recoverFixture: (input: { runId: string; index: number; issueId: string }) => Fixture;
};
