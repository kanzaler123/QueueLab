import type {
  CandidateResult, CheckRun, Fields, Fixture, FixturePlan, OracleReport, Policy, Workspace,
} from "./index";

export type ReportResponse<T> = T | { gzip: string };

export type Methods = {
  load: (input: { issueTypeId?: string; fixtureRuns?: string[] }) => Workspace;
  save: (input: { policy: Policy }) => Policy;
  check: (input: { policy: Policy }) => ReportResponse<CheckRun>;
  compare: (input: { policy: Policy; queueId: string; jql: string }) => ReportResponse<CandidateResult>;
  oracle: (input: { policy: Policy; issueIds: string[] }) => ReportResponse<OracleReport>;
  previewFixtures: (input: { policy: Policy; fields?: Fields }) => FixturePlan;
  createFixture: (input: { plan: FixturePlan; index: number; confirmedProjectKey: string }) => Fixture;
  cleanupFixture: (input: { runId: string; index: number; confirmDeletedKey?: string }) => Fixture;
  recoverFixture: (input: { runId: string; index: number; issueId: string }) => Fixture;
};
