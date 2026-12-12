import type { Domain, Policy } from "./index";

export function projectScope(domain: Domain) {
  return `project = ${domain.project.id} AND issuetype = ${domain.issueType.id}`;
}

export function template(policy: Policy): Policy {
  const { domain } = policy;
  if (domain.priorities.length < 2) throw new Error("The guided draft needs two available priorities.");
  const scope = projectScope(domain);
  const selected = domain.priorities[0];
  const target = `priority = ${selected.id} AND labels = "VIP"`;
  return {
    ...policy, name: "Priority support", scope, coverage: true, requireFallback: true,
    queues: [
      { id: "draft-priority", kind: "draft", role: "business", name: "Priority support", jql: `${scope} AND ${target}` },
      { id: "draft-general", kind: "draft", role: "business", name: "General support", jql: `${scope} AND priority != ${selected.id}` },
      { id: "draft-all", kind: "draft", role: "fallback", name: "All requests", jql: scope },
    ],
    exclusive: [["draft-priority", "draft-general"]],
    targets: [
      { when: target, queueId: "draft-priority", expected: true },
      { when: target, queueId: "draft-general", expected: false },
    ],
    regressions: [],
  };
}
