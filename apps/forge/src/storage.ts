import { kvs, WhereConditions } from "@forge/kvs";
import { fingerprint, type FixturePlan, type Policy } from "../../../packages/contracts";
import type { FixtureLedger, FixtureRecord } from "../../../packages/jira";
import { mapConcurrent } from "../../../packages/jira/http";

async function insert(key: string, value: Policy | FixtureRecord) {
  try {
    await kvs.set(key, value, { keyPolicy: "FAIL_IF_EXISTS" });
    return true;
  } catch (error) {
    if (await kvs.get(key)) return false;
    throw error;
  }
}

export class Storage implements FixtureLedger {
  private readonly prefix: string;

  constructor(projectId: string, actor: string) {
    this.prefix = `${projectId}:${fingerprint(actor)}`;
  }

  async latest(id: string) {
    const key = `policy:${id}`;
    const hint = (await kvs.get<number>(key)) ?? 0;
    let revision = hint;
    let policy = revision ? await kvs.get<Policy>(`${key}:${revision}`) : undefined;
    if (revision && !policy) throw new Error("Could not read the saved revision.");
    // A writer may have been interrupted between inserting the revision and advancing the hint.
    for (;;) {
      const next = await kvs.get<Policy>(`${key}:${revision + 1}`);
      if (!next) {
        if (revision > hint) await kvs.set(key, revision).catch(() => undefined);
        return policy;
      }
      policy = next;
      revision++;
    }
  }

  async save(policy: Policy) {
    const key = `policy:${policy.id}`;
    if (!await insert(`${key}:${policy.revision}`, policy)) {
      throw new Error("Revision conflict. Reload the policy before saving.");
    }
    const hint = (await kvs.get<number>(key)) ?? 0;
    if (policy.revision > hint) await kvs.set(key, policy.revision);
  }

  async preview(plan: FixturePlan) {
    await kvs.set(`plan:${this.prefix}:${plan.runId}`, { hash: fingerprint(plan), expires: Date.now() + 3_600_000 },
      { keyPolicy: "FAIL_IF_EXISTS", ttl: { value: 1, unit: "HOURS" } });
  }

  async verify(plan: FixturePlan) {
    const key = `plan:${this.prefix}:${plan.runId}`;
    const saved = await kvs.get<{ hash: string; expires: number }>(key);
    if (!saved || saved.expires <= Date.now() || saved.hash !== fingerprint(plan)) {
      throw new Error("Preview expired or changed. Preview these cases again.");
    }
  }

  private key(runId: string, index: number) {
    return `fixture:${this.prefix}:${runId}:${index}`;
  }

  get(runId: string, index: number) {
    return kvs.get<FixtureRecord>(this.key(runId, index));
  }

  reserve(record: FixtureRecord) {
    return insert(this.key(record.runId, record.index), record);
  }

  async put(record: FixtureRecord) {
    if (!record.issueId) throw new Error("Missing Jira issue ID.");
    const issueKey = `issue:${this.prefix}:${record.issueId}`;
    if (record.status === "DELETED") {
      await kvs.transact()
        .set(this.key(record.runId, record.index), record, undefined, { ttl: { value: 7, unit: "DAYS" } })
        .delete(issueKey)
        .execute();
      return;
    }
    await kvs.transact()
      .set(this.key(record.runId, record.index), record)
      .set(issueKey, { priorityId: record.priorityId, labels: record.labels })
      .execute();
  }

  async expected(ids: string[]) {
    const values = await mapConcurrent(ids, 10, id =>
      kvs.get<Pick<FixtureRecord, "labels" | "priorityId">>(`issue:${this.prefix}:${id}`));
    return new Map(values.flatMap((value, i) => value ? [[ids[i], value] as const] : []));
  }

  async fixtures(knownRuns: Set<string>) {
    const records: FixtureRecord[] = [];
    let cursor: string | undefined;
    do {
      const query = kvs.query().where("key", WhereConditions.beginsWith(`fixture:${this.prefix}:`)).limit(100);
      const page = await (cursor ? query.cursor(cursor) : query).getMany<FixtureRecord>();
      const current = await mapConcurrent(page.results, 10, ({ key, value }) =>
        value.status === "DELETED" ? Promise.resolve(value) : kvs.get<FixtureRecord>(key));
      for (const item of current) {
        if (!item) throw new Error("Could not verify a test issue record. Refresh the list and try again.");
        if (item.status !== "DELETED" || knownRuns.has(item.runId)) records.push(item);
      }
      cursor = page.nextCursor;
    } while (cursor);
    return records;
  }
}
