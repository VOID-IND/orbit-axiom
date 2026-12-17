import { createRoot } from "react-dom/client";
import { VoidProvider } from "@void-platform/sdk/react";
import { App } from "./app/App";
import { Spinner } from "./components/Spinner";
import { registerBuiltInTypes } from "./diagram-types/generic";
import "./styles/app.css";

registerBuiltInTypes();

createRoot(document.getElementById("root")!).render(
  <VoidProvider loading={<div className="loading-screen" role="status"><Spinner size={18} /><span>Connecting to workspace…</span></div>} fallback={(error) => <p className="danger-text pad">{error.message}</p>}>
    <App />
  </VoidProvider>,
);
