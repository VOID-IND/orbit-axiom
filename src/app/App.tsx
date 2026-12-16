import { useEffect, useMemo, useReducer, useState } from "react";
import { useVoid } from "@void-platform/sdk/react";
import { DocumentStore, storageFromApp } from "../integrations/vdk/store";
import { AxiomProvider, type AxiomContext } from "../features/document-manager/context";
import { DocumentManager } from "../features/document-manager/DocumentManager";
import { DocumentView } from "../features/document-manager/DocumentView";

type Route = { name: "home" } | { name: "doc"; id: string };

export function App() {
  const app = useVoid();
  const [route, setRoute] = useState<Route>({ name: "home" });
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  // Permission changes arrive as events. Re-render so write controls follow them.
  useEffect(() => app.on("context", () => rerender()), [app]);

  const store = useMemo(() => new DocumentStore({ storage: storageFromApp(app) }), [app]);

  // Lattice opens an app record with context.params.record. Open it when it is one of our documents.
  const deepLink = app.context.params?.record;
  useEffect(() => {
    if (deepLink) setRoute({ name: "doc", id: deepLink });
  }, [deepLink]);
  const value: AxiomContext = {
    store,
    canWrite: app.context.canWrite,
    workspaceId: app.context.workspaceId,
    surface: app.context.module.type,
    notify: (message, tone = "info") => { void app.ui.toast(message.slice(0, 200), tone).catch(() => undefined); },
    download: (name, bytes) => app.host.download(name, bytes),
  };

  if (app.context.capabilitiesVersion !== 2) {
    return <p className="danger-text pad">AXIOM needs VOID platform API 1.2 or later. Ask a workspace manager to update VOID.</p>;
  }

  return (
    <AxiomProvider value={value}>
      <a className="skip-link" href="#main">Skip to content</a>
      {route.name === "home"
        ? <DocumentManager onOpen={(id) => setRoute({ name: "doc", id })} />
        : <DocumentView key={route.id} recordId={route.id} onBack={() => setRoute({ name: "home" })} />}
    </AxiomProvider>
  );
}
