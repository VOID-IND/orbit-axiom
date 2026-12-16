import { createRoot } from "react-dom/client";
import { VoidProvider } from "@void-platform/sdk/react";
import { App } from "./app/App";
import { registerBuiltInTypes } from "./diagram-types/generic";
import "./styles/app.css";

registerBuiltInTypes();

createRoot(document.getElementById("root")!).render(
  <VoidProvider loading={<p className="muted pad">Connecting…</p>} fallback={(error) => <p className="danger-text pad">{error.message}</p>}>
    <App />
  </VoidProvider>,
);
