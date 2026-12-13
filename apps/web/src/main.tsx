import { createRoot } from "react-dom/client";
import "@atlaskit/css-reset";
import "./styles.css";
import { App } from "./App";

if (window.self !== window.top) {
  import("@forge/bridge").then(({ view }) => view.theme?.enable?.()).catch(() => undefined);
}

createRoot(document.getElementById("root")!).render(<App />);
