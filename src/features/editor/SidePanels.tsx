import { useEffect, useMemo, useState } from "react";
import { applyPatches, type Patch } from "immer";
import { outline } from "../../core/document-model/selectors";
import { validateDocument } from "../../core/validation/run";
import type { HistoryEntry } from "../../integrations/vdk/store";
import { relativeTime } from "../document-manager/filter";
import { useAxiom } from "../document-manager/context";
import { useApply, useEditor, useSnapshot } from "./EditorContext";

/** Pages, layers and an outline of the current page. The outline doubles as a screen-reader view of the diagram. */
export function PagesPanel() {
  const { doc } = useSnapshot();
  const { pageId, setPageId, canWrite, focus } = useEditor();
  const { apply, operations } = useApply();
  const pages = [...doc.pages].sort((a, b) => a.order - b.order);
  const layers = doc.layers.filter((l) => l.pageId === pageId).sort((a, b) => b.order - a.order);
  const entry = useMemo(() => outline(doc).find((o) => o.pageId === pageId), [doc, pageId]);
  const ro = !canWrite;
  return (
    <div className="panel-stack">
      <section aria-label="Pages">
        <div className="panel-head"><h3 className="lib-heading">Pages</h3>
          <button type="button" className="link-btn" disabled={ro} onClick={() => { const c = operations([{ op: "page.create", id: "$p", value: { name: `Page ${doc.pages.length + 1}` } }], "Add page"); if (c?.$p) setPageId(c.$p); }}>Add page</button>
        </div>
        <ul className="nav">
          {pages.map((p) => (
            <li key={p.id} className="row-with-action">
              <button type="button" className="nav-item" aria-current={p.id === pageId ? "page" : undefined} onClick={() => setPageId(p.id)}><span>{p.name}</span></button>
              {pages.length > 1 && <button type="button" className="icon-btn" disabled={ro} aria-label={`Delete page ${p.name}`} title="Delete page and its drawings"
                onClick={() => { if (apply([{ op: "page.delete", id: p.id, cascade: true }], "Delete page") && p.id === pageId) setPageId(pages.find((x) => x.id !== p.id)!.id); }}>×</button>}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Layers">
        <div className="panel-head"><h3 className="lib-heading">Layers</h3>
          <button type="button" className="link-btn" disabled={ro} onClick={() => apply([{ op: "layer.create", value: { pageId, name: `Layer ${layers.length + 1}` } }], "Add layer")}>Add layer</button>
        </div>
        <ul className="nav">
          {layers.map((l) => (
            <li key={l.id} className="layer-row">
              <span className="layer-name">{l.name}</span>
              <label className="check tiny"><input type="checkbox" checked={l.visible} disabled={ro} onChange={(e) => apply([{ op: "layer.update", id: l.id, patch: { visible: e.target.checked } }], e.target.checked ? "Show layer" : "Hide layer")} />Visible</label>
              <label className="check tiny"><input type="checkbox" checked={l.locked} disabled={ro} onChange={(e) => apply([{ op: "layer.update", id: l.id, patch: { locked: e.target.checked } }], e.target.checked ? "Lock layer" : "Unlock layer")} />Locked</label>
              {layers.length > 1 && <button type="button" className="icon-btn" disabled={ro} aria-label={`Delete layer ${l.name}`} onClick={() => apply([{ op: "layer.delete", id: l.id, cascade: true }], "Delete layer")}>×</button>}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Outline">
        <h3 className="lib-heading">Outline</h3>
        {!entry || entry.entities.length === 0 ? <p className="muted small">This page is empty.</p> : (
          <ul className="outline">
            {entry.entities.map((e) => {
              const p = Object.values(doc.placements).find((x) => x.entityId === e.id && x.pageId === pageId);
              return <li key={e.id}><button type="button" className="nav-item" onClick={() => p && focus(p.id)}><span>{e.name}</span><span className="count">{e.type}</span></button></li>;
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Problems with the document. Clicking one selects the affected element. Nothing is changed automatically. */
export function ValidationPanel() {
  const { doc } = useSnapshot();
  const { focus, setPageId } = useEditor();
  const issues = useMemo(() => validateDocument(doc), [doc]);
  const jump = (elementId?: string) => {
    if (!elementId) return;
    const p = doc.placements[elementId] ?? Object.values(doc.placements).find((x) => x.entityId === elementId);
    if (p) { setPageId(p.pageId); focus(p.id); return; }
    const rel = doc.relationships[elementId];
    const route = rel ? Object.values(doc.routes).find((r) => r.relationshipId === rel.id) : doc.routes[elementId];
    if (route) { setPageId(route.pageId); focus(route.id); }
  };
  if (issues.length === 0) return <p className="muted small pad-s">No problems found.</p>;
  return (
    <ul className="issue-list" aria-label={`${issues.length} validation issues`}>
      {issues.map((i, n) => (
        <li key={n} data-severity={i.severity}>
          <button type="button" className="issue-btn" onClick={() => jump(i.elementId)} disabled={!i.elementId}>
            <strong>{i.severity === "error" ? "Error" : i.severity === "warning" ? "Warning" : "Note"}</strong> {i.message}
            {i.suggestion && <span className="muted"> {i.suggestion}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The persisted revision log. Restoring creates a new revision, so it can itself be undone. */
export function HistoryPanel() {
  const { session, canWrite, notify } = useEditor();
  const { store } = useAxiom();
  const { doc, save } = useSnapshot();
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const docId = doc.id;
  const revision = doc.revision;
  useEffect(() => {
    let live = true;
    store.history(docId).then((e) => { if (live) setEntries(e); }, () => { if (live) setEntries([]); });
    return () => { live = false; };
  }, [store, docId, revision]);

  async function restore(target: number) {
    if (save !== "saved") return notify("Wait for the current changes to save, then restore.", "info");
    setBusy(true);
    try {
      const steps = await store.patchesBackTo(docId, revision, target);
      let restored = session.document;
      for (const patches of steps) restored = applyPatches(restored, patches as Patch[]);
      const out = session.replaceDocument({ ...restored, revision: session.document.revision, updatedAt: session.document.updatedAt }, `Restore revision ${target}`);
      if (!out) notify("That revision could not be restored.", "error");
      else notify(`Restored revision ${target}. Undo to go back.`, "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "That revision could not be restored.", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!entries) return <p className="muted small pad-s" role="status">Loading history…</p>;
  if (entries.length === 0) return <p className="muted small pad-s">No saved revisions yet. Each save adds one.</p>;
  return (
    <ul className="history-list">
      <li className="history-row current"><span>Revision {revision}</span><span className="muted small">current</span></li>
      {entries.map((e) => (
        <li key={e.id} className="history-row">
          <div><span>{e.summary}</span><span className="muted small"> · revision {e.rev} · <time dateTime={e.at}>{relativeTime(e.at)}</time></span></div>
          <button type="button" className="btn small-btn" disabled={!canWrite || busy || !e.restorable || e.rev - 1 < 1}
            title={e.restorable ? `Go back to revision ${e.rev - 1}` : "This change was too large to log, so earlier revisions cannot be restored."}
            onClick={() => void restore(e.rev - 1)}>Restore {e.rev - 1}</button>
        </li>
      ))}
    </ul>
  );
}
