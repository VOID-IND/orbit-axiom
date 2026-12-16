import { useCallback, useEffect, useMemo, useState } from "react";
import { applyBatch } from "../../core/commands/batch";
import { transact } from "../../core/commands/transaction";
import { outline } from "../../core/document-model/selectors";
import type { AxiomDocument } from "../../core/schema/document";
import { exportNative } from "../../core/storage/native";
import { checkIntegrity } from "../../core/validation/integrity";
import { Icon } from "../../components/Icon";
import { Dialog } from "../../components/Dialog";
import { getDiagramType } from "../../diagram-types/registry";
import { ConflictError, CorruptDocumentError, NotFoundError, QuotaError } from "../../integrations/vdk/store";
import { READ_ONLY_HINT, useAxiom } from "./context";

type Status = { kind: "loading" } | { kind: "ready" } | { kind: "saving" } | { kind: "error"; message: string; recoverable: boolean };

/**
 * Structure view. It shows the stored document, page by page, and applies edits through the same command engine
 * and storage path the visual editor will use. It proves that saves, reloads and conflicts behave.
 */
export function DocumentView({ recordId, onBack }: { recordId: string; onBack: () => void }) {
  const { store, canWrite, notify, download } = useAxiom();
  const [doc, setDoc] = useState<AxiomDocument | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [pageId, setPageId] = useState<string>("");
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [json, setJson] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus({ kind: "loading" });
    try {
      const loaded = await store.load(recordId);
      setDoc(loaded.doc);
      setPageId((current) => (loaded.doc.pages.some((p) => p.id === current) ? current : [...loaded.doc.pages].sort((a, b) => a.order - b.order)[0]!.id));
      setStatus({ kind: "ready" });
    } catch (reason) {
      const message =
        reason instanceof NotFoundError ? "This diagram no longer exists."
        : reason instanceof CorruptDocumentError ? `${reason.message}${reason.detail?.[0] ? ` ${reason.detail[0]}` : ""}`
        : reason instanceof Error ? reason.message : "The diagram could not be opened.";
      setStatus({ kind: "error", message, recoverable: !(reason instanceof NotFoundError) });
    }
  }, [store, recordId]);

  useEffect(() => { void load(); }, [load]);

  const type = doc ? getDiagramType(doc.type) : undefined;
  useEffect(() => { if (type && !typeId) setTypeId(type.nodeTypes[0]?.id ?? ""); }, [type, typeId]);
  const entries = useMemo(() => (doc ? outline(doc) : []), [doc]);
  const page = entries.find((e) => e.pageId === pageId) ?? entries[0];
  const relationships = useMemo(() => (doc ? Object.values(doc.relationships) : []), [doc]);

  async function commit(commands: unknown[], success?: string) {
    if (!doc) return;
    const result = transact(doc, commands);
    if (!result.ok) return notify(result.errors[0]?.message ?? "That change is not allowed.", "error");
    setStatus({ kind: "saving" });
    try {
      const saved = await store.save(recordId, result.doc);
      setDoc(saved.doc);
      setStatus({ kind: "ready" });
      if (success) notify(success, "success");
    } catch (reason) {
      if (reason instanceof ConflictError) setStatus({ kind: "error", message: reason.message, recoverable: true });
      else if (reason instanceof QuotaError) { setStatus({ kind: "ready" }); notify(reason.message, "error"); }
      else { setStatus({ kind: "ready" }); notify(reason instanceof Error ? reason.message : "The change could not be saved.", "error"); }
    }
  }

  async function addAndPlace() {
    if (!doc || !page || !name.trim()) return;
    const count = Object.keys(doc.placements).length;
    const out = applyBatch(doc, {
      operations: [
        { op: "entity.create", id: "$e", value: { type: typeId, name: name.trim() } },
        { op: "placement.create", value: { entityId: "$e", pageId: page.pageId, x: (count % 5) * 220, y: Math.floor(count / 5) * 120 } },
      ],
    });
    if (!out.ok) return notify(out.errors[0]?.message ?? "That element cannot be added.", "error");
    setStatus({ kind: "saving" });
    try {
      const saved = await store.save(recordId, out.doc);
      setDoc(saved.doc);
      setName("");
      setStatus({ kind: "ready" });
    } catch (reason) {
      if (reason instanceof ConflictError) setStatus({ kind: "error", message: reason.message, recoverable: true });
      else { setStatus({ kind: "ready" }); notify(reason instanceof Error ? reason.message : "The change could not be saved.", "error"); }
    }
  }

  async function exportJson() {
    if (!doc) return;
    const text = exportNative(doc);
    const name = `${doc.title.replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "diagram"}.axiom.json`;
    try {
      const saved = await download(name, new TextEncoder().encode(text).buffer as ArrayBuffer);
      if (saved) notify(`Exported ${name}.`, "success");
    } catch {
      // Hosts without the download capability: show the text so it can be copied by hand.
      setJson(text);
    }
  }

  if (status.kind === "loading" && !doc) return <div className="viewer"><p role="status" className="muted pad">Opening diagram…</p></div>;
  if (status.kind === "error" && !doc) {
    return (
      <div className="viewer">
        <button type="button" className="btn" onClick={onBack}><Icon name="back" size={14} />Back</button>
        <div className="error-box" role="alert"><span>{status.message}</span>{status.recoverable && <button type="button" className="btn" onClick={() => void load()}>Try again</button>}</div>
      </div>
    );
  }
  if (!doc) return null;
  const issues = checkIntegrity(doc);

  return (
    <div className="viewer">
      <header className="viewer-head">
        <button type="button" className="btn" onClick={onBack}><Icon name="back" size={14} />Diagrams</button>
        <div className="viewer-title">
          <h1 className="page-title" title={doc.title}>{doc.title}</h1>
          <p className="meta"><span>{type?.name ?? doc.type}</span><span aria-hidden="true">·</span><span>Revision {doc.revision}</span><span aria-hidden="true">·</span>
            <span role="status" aria-live="polite" data-status={status.kind}>{status.kind === "saving" ? "Saving…" : status.kind === "error" ? "Not saved" : "Saved"}</span></p>
        </div>
        <div className="toolbar-actions">
          <button type="button" className="btn" onClick={() => void exportJson()}><Icon name="import" size={14} />Export</button>
        </div>
      </header>

      {status.kind === "error" && (
        <div className="error-box" role="alert"><span>{status.message}</span><button type="button" className="btn" onClick={() => void load()}>Reload latest</button></div>
      )}

      <div className="viewer-body">
        <section aria-label="Pages" className="panel">
          <h2 className="section-title">Pages</h2>
          <ul className="nav">
            {entries.map((e) => (
              <li key={e.pageId}><button type="button" className="nav-item" aria-current={e.pageId === page?.pageId ? "page" : undefined} onClick={() => setPageId(e.pageId)}><span>{e.pageName}</span><span className="count">{e.entities.length}</span></button></li>
            ))}
          </ul>
          <dl className="stats">
            <div><dt>Elements</dt><dd>{Object.keys(doc.entities).length}</dd></div>
            <div><dt>Relationships</dt><dd>{relationships.length}</dd></div>
            <div><dt>Datasets</dt><dd>{Object.keys(doc.datasets).length}</dd></div>
          </dl>
          <p className={issues.length ? "danger-text small" : "muted small"}>{issues.length ? `${issues.length} structural problem(s).` : "Structure is consistent."}</p>
        </section>

        <section aria-label="Elements" className="panel grow">
          <h2 className="section-title">Elements on {page?.pageName}</h2>
          {canWrite ? (
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void addAndPlace(); }}>
              <label className="sr-only" htmlFor="el-name">Element name</label>
              <input id="el-name" className="input" placeholder="Element name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
              <label className="sr-only" htmlFor="el-type">Element type</label>
              <select id="el-type" className="input" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                {type?.nodeTypes.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
              <button type="submit" className="btn primary" disabled={!name.trim() || status.kind === "saving"}><Icon name="plus" size={14} />Add</button>
            </form>
          ) : <p className="muted small">{READ_ONLY_HINT}</p>}
          {page && page.entities.length === 0 ? (
            <p className="muted pad">No elements on this page yet.</p>
          ) : (
            <table className="table">
              <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Links</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {page?.entities.map((e) => (
                  <tr key={e.id}>
                    <th scope="row">{e.name}</th><td>{e.type}</td><td>{e.relationships}</td>
                    <td className="right">
                      <button type="button" className="icon-btn" disabled={!canWrite || status.kind === "saving"} title={canWrite ? `Remove ${e.name}` : READ_ONLY_HINT} aria-label={`Remove ${e.name}`}
                        onClick={() => void commit([{ op: "entity.delete", id: e.id, cascade: true }], `Removed ${e.name}.`)}><Icon name="trash" size={14} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section aria-label="Relationships" className="panel">
          <h2 className="section-title">Relationships</h2>
          {relationships.length === 0 ? <p className="muted small">None yet.</p> : (
            <ul className="rel-list">
              {relationships.slice(0, 200).map((r) => (
                <li key={r.id}>{doc.entities[r.source.entityId]?.name ?? "?"} <span className="muted">{r.direction === "none" ? "—" : r.direction === "both" ? "↔" : "→"} {r.type}</span> {doc.entities[r.target.entityId]?.name ?? "?"}</li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <p className="muted small pad">This is the structure view. The visual canvas arrives in the next milestone and uses the same document, commands and storage.</p>

      {json !== null && (
        <Dialog title="Native document JSON" width={640} onClose={() => setJson(null)} actions={<button type="button" className="btn" onClick={() => setJson(null)}>Close</button>}>
          <p className="muted small">This VOID host cannot save files. Select the text below and copy it.</p>
          <textarea className="input code" readOnly rows={12} value={json} onFocus={(e) => e.target.select()} data-autofocus />
        </Dialog>
      )}
    </div>
  );
}
