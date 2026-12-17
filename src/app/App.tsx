import { Suspense, lazy, useEffect, useMemo, useReducer, useState } from "react";
import { useVoid } from "@void-platform/sdk/react";
import { DocumentStore, storageFromApp, type LoadedDocument } from "../integrations/vdk/store";
import { latticeFromApp } from "../integrations/vdk/lattice";
import { AxiomProvider, type AxiomContext } from "../features/document-manager/context";
import { DocumentManager } from "../features/document-manager/DocumentManager";
import { Spinner } from "../components/Spinner";
import type { JsonObject } from "@void-platform/sdk";

const Editor = lazy(() => import("../features/editor/Editor").then((m) => ({ default: m.Editor })));

type Route = { name: "home" } | { name: "doc"; id: string; initial?: LoadedDocument };

export function App() {
  const app = useVoid();
  const [route, setRoute] = useState<Route>({ name: "home" });
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  // Permission changes arrive as events. Re-render so write controls follow them.
  useEffect(() => app.on("context", () => rerender()), [app]);

  const store = useMemo(() => new DocumentStore({ storage: storageFromApp(app) }), [app]);
  const lattice = useMemo(() => latticeFromApp(app), [app]);

  // Lattice opens an app record with context.params.record. Open it when it is one of our documents.
  const deepLink = app.context.params?.record;
  useEffect(() => {
    if (deepLink) setRoute({ name: "doc", id: deepLink });
  }, [deepLink]);
  const value = useMemo<AxiomContext>(() => ({
    store,
    canWrite: app.context.canWrite,
    workspaceId: app.context.workspaceId,
    surface: app.context.module.type,
    notify: (message, tone = "info") => { void app.ui.toast(message.slice(0, 200), tone).catch(() => undefined); },
    download: (name, bytes) => app.host.download(name, bytes),
    lattice,
    confirm: (message) => app.host.confirm(message).catch(() => false),
    prefs: {
      get: (slot) => app.prefs.get(slot),
      set: (slot, value) => app.prefs.set(value as JsonObject, slot),
      clear: (slot) => app.prefs.clear(slot),
    },
  }), [app, store, lattice, app.context.canWrite, app.context.workspaceId, app.context.module.type]);

  if (app.context.capabilitiesVersion !== 2) {
    return <p className="danger-text pad">AXIOM needs VOID platform API 1.2 or later. Ask a workspace manager to update VOID.</p>;
  }

  return (
    <AxiomProvider value={value}>
      <a className="skip-link" href="#main">Skip to content</a>
      {route.name === "home"
        ? <DocumentManager onOpen={(id, initial) => setRoute({ name: "doc", id, initial })} />
        : (
          <Suspense fallback={<div className="loading-screen" role="status"><Spinner size={18} /><span>Loading editor…</span></div>}>
            <Editor key={route.id} recordId={route.id} initialDoc={route.initial} focusElement={route.id === deepLink ? app.context.params?.element ?? undefined : undefined} onBack={() => setRoute({ name: "home" })} onOpen={(id, initial) => setRoute({ name: "doc", id, initial })} />
          </Suspense>
        )}
    </AxiomProvider>
  );
}
