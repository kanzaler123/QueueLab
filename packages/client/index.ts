import type { Methods } from "../contracts/api";
import type { EngineOptions, Fields, FixturePlan, Policy, Witness } from "../contracts";
export { template } from "../contracts/template";

const local = import.meta.env.DEV && window.self === window.top;
async function bridge() {
  if (local) throw new Error("This operation needs a Jira Cloud test project.");
  const { makeInvoke } = await import("@forge/bridge");
  return makeInvoke<Methods>();
}

export async function load(issueTypeId?: string, fixtureRuns?: string[]) {
  if (local) return (await import("./preview")).load();
  return (await bridge())("load", { issueTypeId, fixtureRuns });
}

export async function save(policy: Policy) {
  if (local) return (await import("./preview")).save(policy);
  return (await bridge())("save", { policy });
}

export async function check(policy: Policy, options?: EngineOptions) {
  options?.signal?.throwIfAborted();
  if (local) return (await import("./preview")).check(policy, options);
  const result = await (await bridge())("check", { policy });
  options?.signal?.throwIfAborted();
  return result;
}

export async function compare(policy: Policy, queueId: string, jql: string, options?: EngineOptions) {
  options?.signal?.throwIfAborted();
  if (local) return (await import("./preview")).compare(policy, queueId, jql, options);
  const result = await (await bridge())("compare", { policy, queueId, jql });
  options?.signal?.throwIfAborted();
  return result;
}

export async function suggest(policy: Policy, queueId: string, witness: Witness) {
  const engine = await import("../engine");
  return engine.suggest(policy, queueId, witness);
}

export const oracle = async (policy: Policy, issueIds: string[]) => (await bridge())("oracle", { policy, issueIds });
export const previewFixtures = async (policy: Policy, fields?: Fields) => (await bridge())("previewFixtures", { policy, fields });
export const createFixture = async (plan: FixturePlan, index: number, confirmedProjectKey: string) =>
  (await bridge())("createFixture", { plan, index, confirmedProjectKey });
export const cleanupFixture = async (runId: string, index: number) => (await bridge())("cleanupFixture", { runId, index });
export const recoverFixture = async (runId: string, index: number, issueId: string) =>
  (await bridge())("recoverFixture", { runId, index, issueId });
