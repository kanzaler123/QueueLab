import { fingerprint, type Domain, type EngineOptions, type Fields, type JiraStatus } from "../../../packages/contracts";
import { engineVersion } from "../../../packages/contracts/run";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CheckCircle2, CircleX, Copy, Info, X } from "lucide-react";

type Tone = "success" | "danger" | "warning" | "info" | "neutral";

export const queueRoles = { business: "Team queue", fallback: "Backup", observer: "Observe only" };

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Notice({ tone, children }: { tone: Exclude<Tone, "neutral">; children: ReactNode }) {
  const Icon = { success: CheckCircle2, danger: CircleX, warning: AlertTriangle, info: Info }[tone];
  return (
    <div className={`notice ${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={18} />
      <div>{children}</div>
    </div>
  );
}

export function DraftButtons<T>({ scope, source, draft, restore }: {
  scope: string; source: unknown; draft: T; restore: (draft: T) => void;
}) {
  const [notice, setNotice] = useState("");
  const key = "queuelab:draft:" + scope;
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify({ draft, source: fingerprint([engineVersion, source]) }));
      setNotice("Draft saved in this browser.");
    } catch { setNotice("Browser storage unavailable."); }
  };
  const load = () => {
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? "null");
      if (!data?.draft || ![engineVersion, "0.7.0"].some(v => data.source === fingerprint([v, source]))) {
        setNotice("No matching draft for this source and version."); return;
      }
      restore(data.draft);
      setNotice("Draft restored. Check the predictions again.");
    } catch { setNotice("Could not read the saved draft."); }
  };
  return <div className="row wrap">
    <button onClick={save}>Save local draft</button><button onClick={load}>Restore local draft</button>
    {notice && <p>{notice}</p>}
  </div>;
}

export function CopyButton({ value, label, text }: { value: string; label: string; text?: string }) {
  const [state, setState] = useState<"copied" | "failed">();
  const copied = state === "copied";
  return <>
    <button
      type="button"
      className={text ? "" : "icon copy-inline"}
      aria-label={copied ? `Copied ${label}` : text ?? `Copy ${label}`}
      title={copied ? "Copied" : `Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("copied");
          setTimeout(() => setState(undefined), 1800);
        } catch { setState("failed"); }
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {text && (copied ? "Copied" : text)}
    </button>
    {state === "failed" && <label className="muted">Clipboard unavailable. Select and copy the text below.
      <textarea readOnly value={value} onFocus={e => e.target.select()} /></label>}
  </>;
}

export function Dialog({ title, children, close, wide }: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className={wide ? "wide" : undefined} onCancel={close} aria-labelledby={titleId}>
      <div className="row between">
        <h2 id={titleId}>{title}</h2>
        <button className="icon" onClick={close} aria-label="Close"><X size={20} /></button>
      </div>
      {children}
    </dialog>
  );
}

export function count(n: number, singular: string, plural = singular + "s") {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function SettingsTable({ before, after }: { before: object; after: object }) {
  function fields(source: object, prefix = ""): [string, string][] {
    return Object.entries(source).flatMap(([key, value]): [string, string][] => {
      const label = prefix + (Array.isArray(source) ? Number(key) + 1 : key.replace(/([a-z])([A-Z])/g, "$1 $2"));
      if (value && typeof value === "object" && Object.keys(value).length) return fields(value, label + " · ");
      return [[label, value === true ? "Yes" : value === false ? "No" : value === undefined ? "Unknown" : String(value ?? "") || "Empty"]];
    });
  }
  const a = new Map(fields(before)), b = new Map(fields(after));
  return <div className="scroll"><table className="settings-diff">
    <thead><tr><th>Setting</th><th>Original</th><th>Proposed</th></tr></thead>
    <tbody>{[...new Set([...a.keys(), ...b.keys()])].map(name =>
      <tr key={name} className={a.get(name) !== b.get(name) ? "selected-row" : ""}>
        <th scope="row">{name}</th><td>{a.get(name) ?? "—"}</td><td>{b.get(name) ?? "—"}</td>
      </tr>)}</tbody>
  </table></div>;
}

export function priorityName(domain: Domain, priority?: string | null) {
  if (priority === undefined) return "Unknown";
  if (priority === null) return "Empty";
  if (priority === "OTHER") return "Other";
  return domain.priorities.find(p => p.id === priority)?.name ?? `ID ${priority}`;
}

export function labelName(fields: Fields) {
  if (!fields.labels) return "Unknown";
  const labels = fields.otherLabel ? [...fields.labels, "Unlisted"] : fields.labels;
  return labels.join(" + ") || "Empty";
}

export function workflowName(domain: Domain, fields: Fields) {
  const status = domain.statuses?.find(s => s.id === fields.statusId)?.name ?? fields.statusId;
  const resolution = fields.resolutionId === undefined ? "" : fields.resolutionId === null ? "Unresolved" : "Resolved";
  const selects = Object.entries(fields.selectIds ?? {}).map(([id, value]) => {
    const field = domain.selects?.find(item => item.id === id);
    const option = value === null ? "Empty" : field?.options.find(item => item.id === value)?.name ?? value;
    return `${field?.name ?? "cf[" + id + "]"} · ${option}`;
  });
  return [status, resolution, ...selects].filter(Boolean).join(" · ");
}

export function JiraBadge({ status }: { status: JiraStatus }) {
  switch (status) {
    case "JIRA_CONFIRMED": return <Badge tone="success">Jira confirmed</Badge>;
    case "JIRA_DISAGREES": return <Badge tone="danger">Jira disagrees</Badge>;
    case "PENDING_INDEX": return <Badge tone="warning">Index pending</Badge>;
    case "NOT_CHECKED": return <Badge tone="warning">Jira unverified</Badge>;
  }
}

export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name + ".json";
  anchor.click();
  URL.revokeObjectURL(url);
}

export type StartTask = (
  title: string,
  task: (options: Required<Pick<EngineOptions, "signal" | "onProgress">> & { finish: (update: () => void) => void }) => Promise<void>,
  mode?: "write" | "batch",
) => void;
