import type { Rule } from "./flow";
import type { Option, SelectField } from "../contracts";

type StatusFilter = { type: string; value: string };
type Component = {
  type: string;
  children?: unknown[];
  conditions?: unknown[];
  value?: { changeType?: string; fields?: { value: string }[]; actions?: unknown[];
    fromStatus?: StatusFilter[]; toStatus?: StatusFilter[];
    jql?: string; destinationStatus?: { id?: string }; operations?: {
    field?: { value?: string }; type?: string; value?: { value?: string } | string;
  }[]; advancedFields?: string };
};

export function importRule(text: string, statuses: Option[] = [], selects: SelectField[] = []) {
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed?.rules)) throw new Error("Select an automation export with a rules array.");
  return parsed.rules.map((entry: { trigger?: Component; components?: Component[]; canOtherRuleTrigger?: boolean } | null, i: number) => {
    const name = "Imported rule " + (i + 1);
    const skipped: string[] = [];
    const trigger = entry && typeof entry === "object" ? entry.trigger : undefined;
    const config = trigger?.value;
    const event: Pick<Rule, "trigger" | "field" | "from" | "to"> = { trigger: "Created" };
    if (trigger?.conditions?.length || trigger?.children?.length) skipped.push("Nested trigger conditions");
    if (trigger?.type === "jira.issue.field.changed") {
      const field = config?.fields?.[0]?.value;
      if (config?.changeType !== "ANY_CHANGE" || config.actions?.length || config.fields?.length !== 1
        || (field !== "priority" && field !== "labels" && !selects.some(f => "customfield_" + f.id === field))) {
        skipped.push("Unsupported field change restrictions");
      } else { event.trigger = "Field changed"; event.field = field as Rule["field"]; }
    } else if (trigger?.type === "jira.issue.event.trigger:transitioned") {
      event.trigger = "Status changed";
      const resolve = (list?: (StatusFilter | null)[]) => {
        if (list === undefined || (Array.isArray(list) && !list.length)) return;
        if (!Array.isArray(list)) { skipped.push("Unsupported trigger status filter"); return; }
        const item = list[0];
        if (!item || typeof item !== "object") { skipped.push("Multiple or unknown trigger statuses"); return; }
        const matches = statuses.filter(s => item.type === "NAME" ? s.name === item.value : item.type === "ID" && s.id === item.value);
        if (list.length === 1 && matches.length === 1) return matches[0].id;
        skipped.push("Multiple or unknown trigger statuses");
      };
      event.from = resolve(config?.fromStatus);
      event.to = resolve(config?.toStatus);
    } else if (trigger?.type !== "jira.issue.event.trigger:created") {
      skipped.push(trigger?.type ?? "Missing trigger");
    }
    const conditions: string[] = [];
    let action: Rule["action"] | undefined;
    let value = "";
    const components = Array.isArray(entry?.components) ? entry.components : [];
    for (const component of components) {
      if (!component || typeof component !== "object") { skipped.push("Unknown component"); continue; }
      const data = component.value;
      const op = Array.isArray(data?.operations) && data.operations.length === 1 ? data.operations[0] : undefined;
      if (action || component.children?.length || component.conditions?.length || data?.advancedFields) skipped.push(component.type ?? "Unknown component");
      else if (component.type === "jira.jql.condition" && typeof data?.jql === "string") conditions.push("(" + data.jql + ")");
      else if (component.type === "jira.issue.transition" && data?.destinationStatus?.id && !data.operations?.length) {
        action = "Transition";
        value = String(data.destinationStatus.id);
      } else if (component.type === "jira.issue.edit" && op?.type === "SET") {
        const field = op.field?.value;
        const v = op.value;
        value = typeof v === "string" ? v : v && typeof v === "object" && typeof v.value === "string" ? v.value : "";
        if (field === "priority") action = "Priority";
        else if (selects.some(f => "customfield_" + f.id === field && f.options.some(o => o.id === value))) {
          action = field as Rule["action"];
        } else skipped.push("Unsupported field or option");
      } else skipped.push(component.type ?? "Unknown component");
    }
    if (!action || !/^\d+$/.test(value)) skipped.push("Missing supported action or numeric destination");
    const rule: Rule = { name, enabled: false, ...event, cascading: entry?.canOtherRuleTrigger === true, when: conditions.join(" AND "),
      action: action ?? "Transition", value };
    return { name, skipped, rule };
  }) as { name: string; skipped: string[]; rule: Rule }[];
}
