import { createRoot } from "react-dom/client";
import "@atlaskit/css-reset";
import "./styles.css";
import { App } from "./App";
import type { LoadedWorkspace } from "../../../packages/contracts/api";

export function mount(initialLoad: Promise<LoadedWorkspace>) {
  createRoot(document.getElementById("root")!).render(<App initialLoad={initialLoad} />);
}
