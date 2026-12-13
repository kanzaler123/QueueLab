import { asUser, NeedsAuthenticationError, type RequestProductMethod, type Route } from "@forge/api";

export class JiraError extends Error {
  constructor(
    readonly code: "DENIED" | "PARTIAL" | "SOURCE_CHANGED" | "INVALID" | "RATE_LIMITED",
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function valid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new JiraError("INVALID", message);
}

export function complete(condition: unknown): asserts condition {
  if (!condition) throw new JiraError("PARTIAL", "Jira returned incomplete or inconsistent data.");
}

export function numeric(id: unknown): id is string {
  return typeof id === "string" && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
}

export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function mapConcurrent<T, R>(items: T[], concurrency: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

export class JiraHttp {
  private readonly deadline = Date.now() + 20_000;

  constructor(private readonly send: RequestProductMethod = (path, options) => asUser().requestJira(path, options)) {}

  protected async request<T>(path: Route, body?: object, write?: "create" | "delete"): Promise<T> {
    const method = write === "delete" ? "DELETE" : body ? "POST" : "GET";
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    const payload = body ? JSON.stringify(body) : undefined;
    for (let attempt = 0; ; attempt++) {
      const remaining = this.deadline - Date.now();
      const timeout = "Jira scan exceeded 20 seconds. Narrow the scope and retry.";
      if (remaining <= 0) throw new JiraError("PARTIAL", timeout);
      const signal = AbortSignal.timeout(remaining);
      let response;
      try {
        response = await this.send(path, { method, headers, body: payload, signal });
      } catch (error) {
        if (error instanceof NeedsAuthenticationError) throw error;
        throw new JiraError("PARTIAL", signal.aborted ? timeout : "The Jira request was interrupted.");
      }
      const { status } = response;
      if (status === 429) {
        const retry = response.headers.get("Retry-After");
        if (!write && attempt === 0 && retry && /^\d+$/.test(retry) && Number(retry) <= 2) {
          await wait(Number(retry) * 1000 + 100 + Math.random() * 200);
          continue;
        }
        throw new JiraError("RATE_LIMITED", retry && /^\d+$/.test(retry)
          ? `Jira rate limit reached. Retry after ${retry} seconds.`
          : "Jira rate limit reached. Retry later.", status);
      }
      if (!write && attempt === 0 && (status === 502 || status === 503 || status === 504)) {
        const delay = 250 + Math.random() * 150;
        if (this.deadline - Date.now() > delay + 500) {
          await wait(delay);
          continue;
        }
      }
      if ([401, 403, 404].includes(status)) {
        throw new JiraError("DENIED", "Jira access denied or resource unavailable.", status);
      }
      if (status !== (write === "create" ? 201 : write === "delete" ? 204 : 200)) {
        throw new JiraError(status === 400 ? "INVALID" : "PARTIAL", `Jira returned HTTP ${status}.`, status);
      }
      if (write === "delete") return undefined as T;
      const data = await response.json().catch(() => null);
      complete(data && typeof data === "object");
      return data;
    }
  }
}
