import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "@atlaskit/css-reset";
import "./styles.css";
import { App } from "./App";
import type { LoadedWorkspace } from "../../../packages/contracts/api";

export function mount(initialLoad: Promise<LoadedWorkspace>) {
  const root = createRoot(document.getElementById("root")!);
  flushSync(() => root.render(<App initialLoad={initialLoad} />));
}
