import type { LoadedWorkspace, Methods, ReportResponse } from "../contracts/api";
import type { EngineOptions, Fields, FixturePlan, ImpactScan, Policy, Witness } from "../contracts";
export { template } from "../contracts/template";

const local = import.meta.env.DEV && window.self === window.top;
async function bridge() {
  if (local) throw new Error("This operation needs a Jira Cloud test project.");
  const { makeInvoke } = await import("@forge/bridge");
  return makeInvoke<Methods>();
}

async function unpack<T extends object>(result: ReportResponse<T>): Promise<T> {
  if (!("gzip" in result)) return result;
  const bytes = Uint8Array.from(atob(result.gzip), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}

export async function load(issueTypeId?: string, fixtureRuns?: string[], checkSaved = false): Promise<LoadedWorkspace> {
  if (local) return (await import("./preview")).load();
  const key = "queuelab:default-policy";
  let defaultPolicyId: string | undefined;
  if (issueTypeId === undefined) {
    try { defaultPolicyId = sessionStorage.getItem(key) ?? undefined; } catch {}
  }
  const data = await unpack(await (await bridge())("load", { issueTypeId, fixtureRuns, checkSaved, defaultPolicyId }));
  if (issueTypeId === undefined && data.policy.id !== defaultPolicyId) {
    try { sessionStorage.setItem(key, data.policy.id); } catch {}
  }
  return data;
}

export async function save(policy: Policy) {
  if (local) return (await import("./preview")).save(policy);
  return (await bridge())("save", { policy });
}

export async function check(policy: Policy, options?: EngineOptions) {
  options?.signal?.throwIfAborted();
  if (local) return (await import("./preview")).check(policy, options);
  const result = await unpack(await (await bridge())("check", { policy }));
  options?.signal?.throwIfAborted();
  return result;
}

export async function compare(policy: Policy, queueId: string, jql: string, options?: EngineOptions) {
  options?.signal?.throwIfAborted();
  if (local) return (await import("./preview")).compare(policy, queueId, jql, options);
  const result = await unpack(await (await bridge())("compare", { policy, queueId, jql }));
  options?.signal?.throwIfAborted();
  return result;
}

export async function suggest(policy: Policy, queueId: string, witness: Witness) {
  const engine = await import("../engine");
  return engine.suggest(policy, queueId, witness);
}

export const scan = async (policy: Policy, queueId: string, jql: string, createdWithinDays?: number, extra?: Record<string, string>,
  options?: ImpactScan["options"]) => unpack(await (await bridge())("scan", { policy, queueId, jql, createdWithinDays, extra, options }));
export const reviewScan = async (policy: Policy, scan: ImpactScan) => unpack(await (await bridge())("reviewScan", { policy, scan }));
export const lookup = async (key: string, flow = false, selectIds?: string[]) =>
  unpack(await (await bridge())("lookup", { key, flow, selectIds }));
export async function resolveIssueKeys(refs: string[], issueTypeId: string) {
  const keys = [...new Set(refs.filter(ref => ref.includes("-")).map(ref => ref.toUpperCase()))];
  const ids = await (await bridge())("resolveIssueKeys", { keys, issueTypeId });
  const byKey = new Map(keys.map((key, i) => [key, ids[i]]));
  return refs.map(ref => byKey.get(ref.toUpperCase()) ?? ref);
}
export const migrationInputs = async (policy: Policy, requestTypes: boolean, key?: string, windowDays?: number) =>
  unpack(await (await bridge())("migrationInputs", { policy, requestTypes, key, windowDays }));
export const findCaseIssues = async (policy: Policy, fields: Fields) => (await bridge())("findCaseIssues", { policy, fields });
export const oracle = async (policy: Policy, issueIds: string[]) => unpack(await (await bridge())("oracle", { policy, issueIds }));
export const previewFixtures = async (policy: Policy, fields?: Fields, swap?: boolean) => (await bridge())("previewFixtures", { policy, fields, swap });
export const createFixture = async (plan: FixturePlan, index: number, confirmedProjectKey: string) =>
  (await bridge())("createFixture", { plan, index, confirmedProjectKey });
export const cleanupFixture = async (runId: string, index: number, confirmDeletedKey?: string) =>
  (await bridge())("cleanupFixture", { runId, index, confirmDeletedKey });
export const recoverFixture = async (runId: string, index: number, issueId: string) =>
  (await bridge())("recoverFixture", { runId, index, issueId });
