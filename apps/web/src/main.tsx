import { createRoot } from "react-dom/client";
import "@atlaskit/css-reset";
import "./styles.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
