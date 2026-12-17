import { useEffect, useMemo, useRef, useState } from "react";
import { createDocument } from "../../core/document-model/create";
import { applyBatch } from "../../core/commands/batch";
import { randomIdGen } from "../../core/schema/ids";
import { ImportError, importNative } from "../../core/storage/native";
import { Icon, type IconName } from "../../components/Icon";
import { Menu, type MenuItem } from "../../components/Menu";
import { Spinner } from "../../components/Spinner";
import { Thumbnail } from "../../components/Thumbnail";
import { useFullscreen } from "../../components/useFullscreen";
import { getDiagramType, listDiagramTypes } from "../../diagram-types/registry";
import type { DocumentSummary, LoadedDocument } from "../../integrations/vdk/store";
import { READ_ONLY_HINT, useAxiom } from "./context";
import { Dialog } from "../../components/Dialog";
import {
  NO_FILTERS, applyFilters, countsByView, facetsOf, inView, relativeTime, sortDocuments, type Filters, type SortKey, type ViewId,
} from "./filter";
import { useDocuments } from "./useDocuments";

const VIEWS: Array<{ id: ViewId; label: string; icon: IconName }> = [
  { id: "all", label: "All diagrams", icon: "grid" },
  { id: "recent", label: "Recent", icon: "clock" },
  { id: "favorites", label: "Favorites", icon: "star" },
  { id: "templates", label: "Templates", icon: "template" },
  { id: "archived", label: "Archived", icon: "archive" },
  { id: "trash", label: "Trash", icon: "trash" },
];

const kindName = (id: string) => getDiagramType(id)?.name ?? id;

type Prompt =
  | { kind: "new"; template?: { type: string; template: string } }
  | { kind: "rename"; doc: DocumentSummary }
  | { kind: "folder"; doc: DocumentSummary }
  | { kind: "tags"; doc: DocumentSummary }
  | { kind: "delete"; doc: DocumentSummary }
  | { kind: "empty-trash"; docs: DocumentSummary[] };

export function DocumentManager({ onOpen }: { onOpen: (recordId: string, initial?: LoadedDocument) => void }) {
  const { store, canWrite, surface, notify, workspaceId } = useAxiom();
  const { docs, usage, loading, error, refresh, mutate } = useDocuments();
  const [view, setView] = useState<ViewId>("all");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey>("updated");
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen((msg) => notify(msg, "info"));
  const fileInput = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // "/" jumps to search unless the user is already typing somewhere.
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      search.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const counts = useMemo(() => countsByView(docs), [docs]);
  const facets = useMemo(() => facetsOf(docs.filter((d) => d.state !== "trashed")), [docs]);
  const visible = useMemo(() => sortDocuments(applyFilters(inView(docs, view), filters), view === "recent" ? "updated" : sort), [docs, view, filters, sort]);
  const filtered = filters.query || filters.kind || filters.tag || filters.folder || filters.withinDays > 0;
  const types = listDiagramTypes();
  const writeHint = canWrite ? undefined : READ_ONLY_HINT;

  async function run<T>(label: string, work: () => Promise<T>, skipRefresh = false): Promise<T | undefined> {
    setBusy(true);
    try {
      const result = await work();
      if (!skipRefresh) void refresh();
      return result;
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : `${label} failed.`, "error");
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function create(title: string, typeId: string, templateId: string) {
    const type = getDiagramType(typeId);
    const template = type?.templates.find((t) => t.id === templateId);
    if (!type || !template) return notify("Choose a diagram type and template.", "error");
    const ids = randomIdGen();
    let doc = createDocument({ type: type.id, title, workspaceId, ids });
    const operations = template.build(ids);
    if (operations.length) {
      const built = applyBatch(doc, { operations }, { ids });
      if (!built.ok) return notify(`The template failed: ${built.errors[0]?.message ?? "unknown error"}`, "error");
      doc = built.doc;
    }
    const created = await run("Create", () => store.create(doc), true);
    if (created) {
      setPrompt(null);
      onOpen(created.recordId, created);
    }
  }

  async function importFile(file: File) {
    setImporting(true);
    try {
      const source = importNative(await file.text(), { workspaceId });
      // Publication is a workspace decision, never a permission inherited from a file.
      const entities = Object.fromEntries(Object.entries(source.entities).map(([id, {published: _published, ...entity}]) => [id,entity]));
      const doc = { ...source, entities };
      const created = await run("Import", () => store.create(doc), true);
      if (created) {
        notify(`Imported "${doc.title}".`, "success");
        onOpen(created.recordId, created);
      }
    } catch (reason) {
      const detail = reason instanceof ImportError && reason.detail?.length ? ` ${reason.detail[0]}` : "";
      notify(`${reason instanceof Error ? reason.message : "Import failed."}${detail}`, "error");
    } finally {
      setImporting(false);
    }
  }

  function actionsFor(doc: DocumentSummary): MenuItem[] {
    const write = !canWrite || busy;
    if (doc.state === "trashed") {
      return [
        { label: "Restore", icon: "restore", disabled: write, onSelect: () => void run("Restore", () => mutate(doc, "active", () => store.setState(doc.id, "active")), true) },
        { label: "Delete permanently", icon: "trash", danger: true, disabled: write, separatorBefore: true, onSelect: () => setPrompt({ kind: "delete", doc }) },
      ];
    }
    return [
      { label: "Open", icon: "diagram", onSelect: () => onOpen(doc.id) },
      { label: doc.favorite ? "Remove from favorites" : "Add to favorites", icon: "star", disabled: write, onSelect: () => void run("Favorite", () => store.setFavorite(doc.id, !doc.favorite)) },
      { label: "Rename", disabled: write, separatorBefore: true, onSelect: () => setPrompt({ kind: "rename", doc }) },
      { label: "Move to folder", icon: "folder", disabled: write, onSelect: () => setPrompt({ kind: "folder", doc }) },
      { label: "Edit tags", icon: "tag", disabled: write, onSelect: () => setPrompt({ kind: "tags", doc }) },
      { label: "Duplicate", icon: "copy", disabled: write, onSelect: () => void run("Duplicate", async () => { const copy = await store.duplicate(doc.id); notify(`Created "${copy.doc.title}".`, "success"); }) },
      doc.state === "archived"
        ? { label: "Restore from archive", icon: "restore", disabled: write, separatorBefore: true, onSelect: () => void run("Restore", () => mutate(doc, "active", () => store.setState(doc.id, "active")), true) }
        : { label: "Archive", icon: "archive", disabled: write, separatorBefore: true, onSelect: () => void run("Archive", () => mutate(doc, "archived", () => store.setState(doc.id, "archived")), true) },
      { label: "Move to trash", icon: "trash", danger: true, disabled: write, onSelect: () => void run("Trash", () => mutate(doc, "trashed", () => store.setState(doc.id, "trashed")), true) },
    ];
  }

  const trashed = inView(docs, "trash");
  const quotaPct = usage ? Math.min(100, Math.round((usage.bytes / usage.maxBytes) * 100)) : 0;
  const title = surface === "project.tab" ? "Project diagrams" : "Diagrams";

  return (
    <div className="manager">
      <nav className="sidebar" aria-label="Library">
        <div className="brand"><span className="brand-mark" aria-hidden="true" />AXIOM</div>
        <ul className="nav">
          {VIEWS.map((v) => (
            <li key={v.id}>
              <button type="button" className="nav-item" aria-current={view === v.id ? "page" : undefined} onClick={() => setView(v.id)}>
                <Icon name={v.icon} size={15} />
                <span>{v.label}</span>
                {v.id !== "templates" && counts[v.id] > 0 && <span className="count">{counts[v.id]}</span>}
              </button>
            </li>
          ))}
        </ul>
        {facets.folders.length > 0 && (
          <>
            <h3 className="nav-heading">Folders</h3>
            <ul className="nav">
              {facets.folders.map((f) => (
                <li key={f.name}>
                  <button type="button" className="nav-item" aria-pressed={filters.folder === f.name} onClick={() => { setView("all"); setFilters((p) => ({ ...p, folder: p.folder === f.name ? "" : f.name })); }}>
                    <Icon name="folder" size={15} /><span>{f.name}</span><span className="count">{f.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="sidebar-foot">
          <div className="quota" title="Records and storage this workspace's AXIOM library may use">
            <div className="quota-row"><span>Storage</span><span>{usage ? `${(usage.bytes / 1048576).toFixed(2)} of ${(usage.maxBytes / 1048576).toFixed(0)} MB` : "Checking…"}</span></div>
            <div className="bar" role="progressbar" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={quotaPct}><span style={{ width: `${quotaPct}%` }} data-high={quotaPct > 85} /></div>
            {usage && <div className="quota-row muted"><span>Records</span><span>{usage.records} of {usage.maxRecords}</span></div>}
          </div>
          <button type="button" className="link-btn" disabled={!canWrite || busy} title={writeHint} onClick={() => void run("Repair", async () => { const r = await store.repair(); notify(r.removed ? `Removed ${r.removed} unused chunk(s).` : "Nothing to clean up.", "success"); })}>
            Clean up storage
          </button>
        </div>
      </nav>

      <main aria-busy={busy} className="main" id="main">
        <header className="toolbar">
          <h1 className="page-title">{title}</h1>
          {busy && !prompt && <span className="muted small" role="status">Saving changes…</span>}
          <div className="toolbar-actions">
            <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importFile(f); }} />
            <button type="button" className="btn" disabled={!canWrite || busy} title={writeHint} onClick={() => fileInput.current?.click()}>{importing ? <><Spinner size={14} />Importing…</> : <><Icon name="import" size={14} />Import</>}</button>
            <button type="button" className="btn primary" disabled={!canWrite || busy} title={writeHint} onClick={() => setPrompt({ kind: "new" })}><Icon name="plus" size={14} />New diagram</button>
            <button type="button" className="icon-btn" onClick={() => void toggleFullscreen()} aria-pressed={isFullscreen} aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"} title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}><Icon name={isFullscreen ? "minimize" : "maximize"} /></button>
          </div>
        </header>

        {view !== "templates" && (
          <div className="filters" role="search">
            <div className="field search">
              <Icon name="search" size={14} />
              <input ref={search} type="search" aria-label="Search diagrams" placeholder="Search title, tag, folder or type  ( / )" value={filters.query} onChange={(e) => setFilters((p) => ({ ...p, query: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "Escape") setFilters((p) => ({ ...p, query: "" })); }} />
            </div>
            <label className="select"><span className="sr-only">Type</span>
              <select aria-label="Filter by type" value={filters.kind} onChange={(e) => setFilters((p) => ({ ...p, kind: e.target.value }))}>
                <option value="">All types</option>
                {facets.kinds.map((k) => <option key={k} value={k}>{kindName(k)}</option>)}
              </select>
            </label>
            <label className="select"><span className="sr-only">Tag</span>
              <select aria-label="Filter by tag" value={filters.tag} onChange={(e) => setFilters((p) => ({ ...p, tag: e.target.value }))}>
                <option value="">All tags</option>
                {facets.tags.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.count})</option>)}
              </select>
            </label>
            <label className="select"><span className="sr-only">Modified</span>
              <select aria-label="Filter by modified date" value={filters.withinDays} onChange={(e) => setFilters((p) => ({ ...p, withinDays: Number(e.target.value) }))}>
                <option value={0}>Any time</option><option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
              </select>
            </label>
            <label className="select"><span className="sr-only">Sort</span>
              <select aria-label="Sort by" value={sort} disabled={view === "recent"} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="updated">Recently modified</option><option value="name">Name</option><option value="created">Recently created</option><option value="type">Type</option>
              </select>
            </label>
            {filtered && <button type="button" className="link-btn" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
          </div>
        )}

        {view === "trash" && trashed.length > 0 && (
          <div className="notice">
            <span>Items in the trash can be restored. They count against this workspace's storage until deleted.</span>
            <button type="button" className="btn danger" disabled={!canWrite || busy} title={writeHint} onClick={() => setPrompt({ kind: "empty-trash", docs: trashed })}>Empty trash</button>
          </div>
        )}

        {error && (
          <div className="error-box" role="alert">
            <span>{error}</span>
            <button type="button" className="btn" onClick={() => void refresh()}>Try again</button>
          </div>
        )}

        {view === "templates" ? (
          <TemplateGallery canWrite={canWrite} hint={writeHint} onUse={(type, template) => setPrompt({ kind: "new", template: { type, template } })} />
        ) : loading ? (
          <div className="grid" aria-busy="true" aria-label="Loading diagrams">{[0, 1, 2, 3].map((i) => <div key={i} className="card skeleton" />)}</div>
        ) : visible.length === 0 ? (
          <EmptyState view={view} filtered={Boolean(filtered)} canWrite={canWrite} onCreate={() => setPrompt({ kind: "new" })} onClear={() => setFilters(NO_FILTERS)} onTemplates={() => setView("templates")} />
        ) : (
          <ul className="grid" aria-label={`${VIEWS.find((v) => v.id === view)?.label}, ${visible.length} diagram${visible.length === 1 ? "" : "s"}`}>
            {visible.map((doc) => (
              <li key={doc.id} className="card" data-state={doc.state}>
                <button type="button" className="card-open" onClick={() => (doc.state === "trashed" ? undefined : onOpen(doc.id))} disabled={doc.state === "trashed" || Boolean(doc.corrupt)} aria-label={`Open ${doc.title}`}>
                  <Thumbnail doc={doc} />
                </button>
                <div className="card-body">
                  <div className="card-title">
                    {doc.favorite && <span className="fav" title="Favorite"><Icon name="star" size={13} /><span className="sr-only">Favorite</span></span>}
                    <span className="name" title={doc.title}>{doc.title}</span>
                    <Menu label={`Actions for ${doc.title}`} items={actionsFor(doc)} />
                  </div>
                  <div className="meta">
                    <span>{kindName(doc.kind)}</span><span aria-hidden="true">·</span>
                    <span>{doc.stats.entities ?? 0} element{doc.stats.entities === 1 ? "" : "s"}</span><span aria-hidden="true">·</span>
                    <time dateTime={doc.updatedAt}>{relativeTime(doc.updatedAt)}</time>
                  </div>
                  {(doc.folder || doc.tags.length > 0) && (
                    <div className="chips">
                      {doc.folder && <span className="chip"><Icon name="folder" size={11} />{doc.folder}</span>}
                      {doc.tags.slice(0, 3).map((t) => <span key={t} className="chip">{t}</span>)}
                      {doc.tags.length > 3 && <span className="chip">+{doc.tags.length - 3}</span>}
                    </div>
                  )}
                  {doc.corrupt && <div className="meta danger-text">{doc.corrupt} Delete it from the menu.</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>

      {prompt?.kind === "new" && <NewDialog types={types} preset={prompt.template} busy={busy} onClose={() => setPrompt(null)} onCreate={create} />}
      {prompt?.kind === "rename" && (
        <TextDialog title="Rename diagram" label="Name" initial={prompt.doc.title} maxLength={120} busy={busy} onClose={() => setPrompt(null)}
          onSubmit={async (value) => { if (await run("Rename", () => store.rename(prompt.doc.id, value))) setPrompt(null); }} />
      )}
      {prompt?.kind === "folder" && (
        <TextDialog title="Move to folder" label="Folder name" hint="Leave empty to remove it from its folder." initial={prompt.doc.folder ?? ""} maxLength={60} allowEmpty busy={busy} onClose={() => setPrompt(null)}
          onSubmit={async (value) => { if (await run("Move", () => store.setFolder(prompt.doc.id, value))) setPrompt(null); }} />
      )}
      {prompt?.kind === "tags" && (
        <TextDialog title="Edit tags" label="Tags" hint="Separate tags with commas. Up to 12." initial={prompt.doc.tags.join(", ")} maxLength={400} allowEmpty busy={busy} onClose={() => setPrompt(null)}
          onSubmit={async (value) => { if (await run("Tag", () => store.setTags(prompt.doc.id, value.split(",")))) setPrompt(null); }} />
      )}
      {prompt?.kind === "delete" && (
        <ConfirmDialog title="Delete permanently?" confirm="Delete permanently" busy={busy} onClose={() => setPrompt(null)}
          onConfirm={async () => { setPrompt(null);
            await run("Delete", () => mutate(prompt.doc, "deleted", () => store.delete(prompt.doc.id, true)), true); }}>
          "{prompt.doc.title}" and all of its content will be removed. This cannot be undone.
        </ConfirmDialog>
      )}
      {prompt?.kind === "empty-trash" && (
        <ConfirmDialog title="Empty the trash?" confirm={`Delete ${prompt.docs.length} diagram${prompt.docs.length === 1 ? "" : "s"}`} busy={busy} onClose={() => setPrompt(null)}
          onConfirm={async () => { setPrompt(null);
            await run("Empty trash", async () => {
              for (const doc of prompt.docs) await mutate(doc, "deleted", () => store.delete(doc.id, true));
            }, true); }}>
          {prompt.docs.length} diagram{prompt.docs.length === 1 ? "" : "s"} will be removed permanently. This cannot be undone.
        </ConfirmDialog>
      )}
    </div>
  );
}

function EmptyState({ view, filtered, canWrite, onCreate, onClear, onTemplates }: {
  view: ViewId; filtered: boolean; canWrite: boolean; onCreate: () => void; onClear: () => void; onTemplates: () => void;
}) {
  if (filtered) {
    return (
      <div className="empty"><h2>No diagrams match</h2><p>Try a different search or remove a filter.</p><button type="button" className="btn" onClick={onClear}>Clear filters</button></div>
    );
  }
  const copy: Record<ViewId, { title: string; body: string }> = {
    all: { title: "No diagrams yet", body: "A diagram is a structured document. Every element and relationship is a typed record that people and agents can edit." },
    recent: { title: "Nothing opened recently", body: "Diagrams you change appear here." },
    favorites: { title: "No favorites", body: "Star a diagram from its menu to pin it here." },
    templates: { title: "", body: "" },
    archived: { title: "Nothing archived", body: "Archive diagrams you want to keep but not see every day." },
    trash: { title: "The trash is empty", body: "Deleted diagrams wait here until you remove them for good." },
  };
  const { title, body } = copy[view];
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{body}</p>
      {view === "all" && (
        <div className="empty-actions">
          <button type="button" className="btn primary" disabled={!canWrite} title={canWrite ? undefined : READ_ONLY_HINT} onClick={onCreate}><Icon name="plus" size={14} />New diagram</button>
          <button type="button" className="btn" onClick={onTemplates}>Browse templates</button>
        </div>
      )}
    </div>
  );
}

function TemplateGallery({ canWrite, hint, onUse }: { canWrite: boolean; hint?: string; onUse: (type: string, template: string) => void }) {
  const types = listDiagramTypes();
  return (
    <div className="templates">
      {types.map((type) => (
        <section key={type.id} aria-labelledby={`t-${type.id}`}>
          <h2 id={`t-${type.id}`} className="section-title">{type.name}<span className="muted"> · {type.category}</span></h2>
          <p className="muted">{type.description}</p>
          <ul className="grid">
            {type.templates.map((tpl) => (
              <li key={tpl.id} className="card template-card">
                <div className="card-body">
                  <div className="card-title"><span className="name">{tpl.name}</span></div>
                  <div className="meta">{tpl.description}</div>
                  <button type="button" className="btn" disabled={!canWrite} title={hint} onClick={() => onUse(type.id, tpl.id)}>Use template</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function NewDialog({ types, preset, busy, onClose, onCreate }: {
  types: ReturnType<typeof listDiagramTypes>; preset?: { type: string; template: string }; busy: boolean;
  onClose: () => void; onCreate: (title: string, type: string, template: string) => void;
}) {
  const [title, setTitle] = useState("Untitled diagram");
  const [typeId, setTypeId] = useState(preset?.type ?? types[0]?.id ?? "");
  const type = types.find((t) => t.id === typeId);
  const [templateId, setTemplateId] = useState(preset?.template ?? type?.templates[0]?.id ?? "");
  const valid = title.trim().length > 0 && title.length <= 120 && Boolean(type?.templates.some((t) => t.id === templateId));
  return (
    <Dialog title="New diagram" onClose={onClose}
      actions={<><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" form="new-diagram" className="btn primary" disabled={!valid || busy}>{busy ? <><Spinner size={14} />Creating…</> : "Create"}</button></>}>
      <form id="new-diagram" className="form" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) onCreate(title.trim(), typeId, templateId); }}>
        <label className="label">Name<input data-autofocus className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <label className="label">Type
          <select className="input" value={typeId} onChange={(e) => { setTypeId(e.target.value); setTemplateId(types.find((t) => t.id === e.target.value)?.templates[0]?.id ?? ""); }}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="label">Start from
          <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            {type?.templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <p className="muted small">{type?.templates.find((t) => t.id === templateId)?.description}</p>
      </form>
    </Dialog>
  );
}

function TextDialog({ title, label, hint, initial, maxLength, allowEmpty, busy, onClose, onSubmit }: {
  title: string; label: string; hint?: string; initial: string; maxLength: number; allowEmpty?: boolean; busy: boolean;
  onClose: () => void; onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const valid = allowEmpty || value.trim().length > 0;
  return (
    <Dialog title={title} onClose={onClose}
      actions={<><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" form="text-dialog" className="btn primary" disabled={!valid || busy}>{busy ? <><Spinner size={14} />Saving…</> : "Save"}</button></>}>
      <form id="text-dialog" className="form" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) onSubmit(value); }}>
        <label className="label">{label}<input data-autofocus className="input" value={value} maxLength={maxLength} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        {hint && <p className="muted small">{hint}</p>}
      </form>
    </Dialog>
  );
}

function ConfirmDialog({ title, confirm, busy, onClose, onConfirm, children }: {
  title: string; confirm: string; busy: boolean; onClose: () => void; onConfirm: () => void; children: React.ReactNode;
}) {
  return (
    <Dialog title={title} onClose={onClose}
      actions={<><button type="button" className="btn" disabled={busy} data-autofocus onClick={onClose}>Cancel</button><button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>{busy ? <><Spinner size={14} />Working…</> : confirm}</button></>}>
      <p>{children}</p>
    </Dialog>
  );
}
