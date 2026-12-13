import type { Fields } from "../contracts";

export function representsCase(model: Fields, issue: Fields, referenced: string[]) {
  if (!model.labels || !issue.labels || issue.priorityId === undefined || model.priorityId !== issue.priorityId ||
    model.projectId !== issue.projectId || model.issueTypeId !== issue.issueTypeId) return false;
  if (model.statusId !== undefined && model.statusId !== issue.statusId) return false;
  if (Object.entries(model.selectIds ?? {}).some(([id, value]) => issue.selectIds?.[id] !== value)) return false;
  if (model.resolutionId !== undefined && (issue.resolutionId === undefined ||
    (model.resolutionId === null) !== (issue.resolutionId === null))) return false;
  const actual = new Set(issue.labels.map(label => label.toLowerCase()));
  return referenced.every(label => model.labels!.includes(label) === actual.has(label)) &&
    !!model.otherLabel === [...actual].some(label => !referenced.includes(label));
}
