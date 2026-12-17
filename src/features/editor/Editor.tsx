import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useVoid } from "@void-platform/sdk/react";
import { ReactFlowProvider, useReactFlow, useViewport } from "@xyflow/react";
import type { AxiomDocument, LayoutConfig } from "../../core/schema/document";
import { canonicalJson } from "../../core/storage/canonical";
import { exportNative } from "../../core/storage/native";
import { validateDocument } from "../../core/validation/run";
import { Dialog } from "../../components/Dialog";
import { Icon } from "../../components/Icon";
import { Menu } from "../../components/Menu";
import { Spinner } from "../../components/Spinner";
import { useFullscreen } from "../../components/useFullscreen";
import { getDiagramType } from "../../diagram-types/registry";
import { CorruptDocumentError, NotFoundError, type LoadedDocument } from "../../integrations/vdk/store";
import { computeLayout, type LayoutAlgorithm } from "../../layout";
import { EditorSession, parseRecovery, type SaveState } from "../../state/session";
import { READ_ONLY_HINT, useAxiom } from "../document-manager/context";
import { clipRef, copySelection, createElementOps, deleteSelection, EMPTY_SELECTION, freeSpot, groupSelection, pasteOperations, zOrder, type ClipboardData, type Selection } from "./actions";
import { Canvas } from "./Canvas";
import { SequenceView } from "./SequenceView";
import { PictureDialog } from "./PictureDialog";
import { pageSvg } from "../../formats/picture";
import { ImportDialog } from "./ImportDialog";
import { exportersFor, FIDELITY_TEXT, importersFor, type Importer } from "../../formats";
import { CommandPalette, SHORTCUTS, type PaletteAction } from "./CommandPalette";
import { DEFAULT_PREFS, EditorProvider, type EditorContextValue, type Prefs } from "./EditorContext";
import { Inspector } from "./Inspector";
import { Library } from "./Library";
import { HistoryPanel, PagesPanel, ValidationPanel } from "./SidePanels";

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string; recoverable: boolean }
  | { kind: "ready"; session: EditorSession; recovered: AxiomDocument | null };

interface EditorProps {
  recordId: string;
  /** Preloaded document from a just-completed create/import, skipping a redundant reload. */
  initialDoc?: LoadedDocument;
  /** An element to select once the diagram opens (a Lattice or deep link). */
  focusElement?: string;
  onBack: () => void;
  onOpen: (recordId: string, initial?: LoadedDocument) => void;
}

/** Loads a document, offers unsaved changes from an earlier session, and hosts the editor. */
export function Editor({ recordId, initialDoc, focusElement, onBack, onOpen }: EditorProps) {
  const { store, notify, prefs } = useAxiom();
  const app = useVoid();
  const makeSession = useCallback((loaded: LoadedDocument) => new EditorSession({
    store, recordId: loaded.recordId, doc: loaded.doc, published: loaded.published, onError: (m) => notify(m, "error"),
    recovery: {
      get: () => prefs.get("recovery"),
      set: (v) => prefs.set("recovery", v as Record<string, unknown>),
      clear: () => prefs.clear("recovery"),
    },
  }), [store, prefs, notify]);
  const [load, setLoad] = useState<Load>(() => (
    initialDoc && initialDoc.recordId === recordId
      ? { kind: "ready", session: makeSession(initialDoc), recovered: null }
      : { kind: "loading" }
  ));
  const generation = useRef(0);
  const usedInitial = useRef(Boolean(initialDoc && initialDoc.recordId === recordId));

  const open = useCallback(async () => {
    const mine = ++generation.current;
    setLoad({ kind: "loading" });
    try {
      const [loaded, slot] = await Promise.all([
        store.load(recordId),
        prefs.get("recovery").catch(() => null),
      ]);
      const recovered = parseRecovery(slot, recordId, loaded.doc.revision);
      const differs = recovered && canonicalJson({ ...recovered, updatedAt: "" }) !== canonicalJson({ ...loaded.doc, updatedAt: "" });
      if (mine !== generation.current) return;
      const session = makeSession(loaded);
      setLoad({ kind: "ready", session, recovered: differs ? recovered : null });
    } catch (reason) {
      if (mine !== generation.current) return;
      const message =
        reason instanceof NotFoundError ? "This diagram no longer exists."
        : reason instanceof CorruptDocumentError ? `${reason.message}${reason.detail?.[0] ? ` ${reason.detail[0]}` : ""}`
        : reason instanceof Error ? reason.message : "The diagram could not be opened.";
      setLoad({ kind: "error", message, recoverable: !(reason instanceof NotFoundError) });
    }
  }, [store, recordId, prefs, makeSession]);

  useEffect(() => {
    if (usedInitial.current) {
      usedInitial.current = false;
      return;
    }
    void open();
  }, [open]);

  const session = load.kind === "ready" ? load.session : null;

  // Silently stay in sync when external changes arrive while there are no unsaved edits.
  useEffect(() => {
    if (!session) return;
    return app.on("records-changed", () => {
      if (session.getSnapshot().save !== "saved") return;
      void store.currentRevision(recordId).then((remoteRev) => {
        if (remoteRev !== null && remoteRev !== session.document.revision && session.getSnapshot().save === "saved") {
          void open();
        }
      });
    });
  }, [app, session, store, recordId, open]);

  // Leaving the editor saves pending edits first. A conflicted session has nothing it may save.
  useEffect(() => {
    if (!session) return;
    const flush = () => { void session.save(); };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      void session.save().finally(() => session.dispose());
    };
  }, [session]);

  if (load.kind === "loading") return <div className="loading-screen" role="status"><Spinner size={18} /><span>Opening diagram…</span></div>;
  if (load.kind === "error") {
    return (
      <div className="editor-msg">
        <div className="error-box" role="alert"><span>{load.message}</span>{load.recoverable && <button type="button" className="btn" onClick={() => void open()}>Try again</button>}</div>
        <button type="button" className="btn" onClick={onBack}><Icon name="back" size={14} />Back to diagrams</button>
      </div>
    );
  }
  return (
    <ReactFlowProvider>
      <EditorShell key={load.session.recordId + generation.current} session={load.session} recovered={load.recovered} focusElement={focusElement}
        onBack={async () => { await load.session.save(); onBack(); }} onReload={() => void open()} onOpen={onOpen} />
    </ReactFlowProvider>
  );
}

let clipboard: ClipboardData | null = null;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

function useNarrow(query = "(max-width: 720px)") {
  const [narrow, setNarrow] = useState(() => typeof matchMedia !== "undefined" && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

const SAVE_TEXT: Record<SaveState, string> = { saved: "Saved", dirty: "Unsaved changes", saving: "Saving…", conflict: "Not saved: conflict", error: "Not saved" };
const LAYOUTS: Array<[LayoutAlgorithm, string]> = [["layered", "Layered"], ["tree", "Tree"], ["radial", "Radial"], ["circular", "Circular"], ["force", "Force-directed"], ["grid", "Grid"]];
type LeftTab = "library" | "pages" | "problems" | "history";

function fileName(title: string, ext: string) {
  const base=title.replace(/[^A-Za-z0-9 _-]+/g,"").trim().replace(/\s+/g,"-").slice(0,60);
  return "axiom-"+(base||"diagram")+"."+ext;
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
}

function EditorShell({ session, recovered, focusElement, onBack, onReload, onOpen }: {
  session: EditorSession; recovered: AxiomDocument | null; focusElement?: string;
  onBack: () => void; onReload: () => void; onOpen: (recordId: string, initial?: LoadedDocument) => void;
}) {
  const { canWrite, notify, download, confirm, prefs: slots } = useAxiom();
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { doc } = snap;
  const flow = useReactFlow();
  const narrow = useNarrow();
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen();
  const type = getDiagramType(doc.type);
  const pages = useMemo(() => [...doc.pages].sort((a, b) => a.order - b.order), [doc.pages]);

  const [pageId, setPageIdState] = useState(() => {
    const target = focusElement && (doc.placements[focusElement] ?? Object.values(doc.placements).find((p) => p.entityId === focusElement));
    return target ? target.pageId : pages[0]!.id;
  });
  const [selection, setSelectionState] = useState<Selection>(EMPTY_SELECTION);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const [leftTab, setLeftTab] = useState<LeftTab>("library");
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [recovery, setRecovery] = useState(recovered);
  const [exportText, setExportText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pasteCount = useRef(0);

  // Preferences are per user. They load once and save shortly after a change.
  const prefsLoaded = useRef(false);
  useEffect(() => {
    slots.get("preferences").then((v) => {
      const editor = v?.editor;
      if (editor && typeof editor === "object") setPrefsState((p) => ({ ...p, ...(editor as Partial<Prefs>) }));
    }, () => undefined).finally(() => { prefsLoaded.current = true; });
  }, [slots]);
  useEffect(() => {
    if (!prefsLoaded.current) return;
    const t = setTimeout(() => void slots.set("preferences", { editor: { ...prefs } }).catch(() => undefined), 500);
    return () => clearTimeout(t);
  }, [prefs, slots]);
  const setPrefs = useCallback((next: Partial<Prefs>) => setPrefsState((p) => ({ ...p, ...next })), []);

  const setPageId = useCallback((id: string) => {
    setPageIdState(id);
    setSelectionState(EMPTY_SELECTION);
    setEditingId(null);
    setTimeout(() => void flow.fitView({ padding: 0.2, maxZoom: 1.2, duration: 160 }), 40);
  }, [flow]);
  const setSelection = useCallback((sel: Selection) => setSelectionState(sel), []);

  // The page can disappear through undo or a restore. Fall back to the first page.
  useEffect(() => { if (!doc.pages.some((p) => p.id === pageId)) setPageIdState(pages[0]!.id); }, [doc.pages, pages, pageId]);
  // Drop selected ids that no longer exist.
  useEffect(() => {
    const alive = (id: string) => Boolean(doc.placements[id] || doc.annotations[id] || doc.groups[id] || doc.charts[id]);
    const nodes = selection.nodes.filter(alive);
    const edges = selection.edges.filter((id) => doc.routes[id]);
    if (nodes.length !== selection.nodes.length || edges.length !== selection.edges.length) setSelectionState({ nodes, edges });
  }, [doc, selection]);

  const focus = useCallback((id: string) => {
    const d = session.document;
    const route = d.routes[id];
    if (route) {
      const rel = d.relationships[route.relationshipId];
      const ends = Object.values(d.placements).filter((p) => p.pageId === route.pageId && (p.entityId === rel?.source.entityId || p.entityId === rel?.target.entityId)).map((p) => ({ id: p.id }));
      setSelectionState({ nodes: [], edges: [id] });
      setTimeout(() => void flow.fitView({ nodes: ends, padding: 0.5, maxZoom: 1.2, duration: 200 }), 60);
      return;
    }
    setSelectionState({ nodes: [id], edges: [] });
    setTimeout(() => void flow.fitView({ nodes: [{ id }], padding: 0.6, maxZoom: 1.2, duration: 200 }), 60);
  }, [session, flow]);

  // Lattice opens a published element with its record id. Map it back to the entity, then frame its placement.
  const { store } = useAxiom();
  useEffect(() => {
    if (!focusElement) return;
    let live = true;
    const show = (entityOrPlacement: string) => {
      const d = session.document;
      const p = d.placements[entityOrPlacement] ?? Object.values(d.placements).find((x) => x.entityId === entityOrPlacement);
      if (!p) return false;
      if (p.pageId !== pageId) setPageId(p.pageId);
      focus(p.id);
      return true;
    };
    if (show(focusElement)) return;
    const fromMap = Object.entries(session.getSnapshot().published).find(([, rid]) => rid === focusElement)?.[0];
    if (fromMap && show(fromMap)) return;
    void store.entityForRecord(focusElement).then((found) => {
      if (!live) return;
      if (!found || found.docId !== session.document.id || !show(found.entityId)) notify("That element is no longer in this diagram.", "info");
    });
    return () => { live = false; };
  }, [focusElement]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = useCallback((commands: unknown[], label: string) => {
    if (!canWrite) { notify(READ_ONLY_HINT, "error"); return false; }
    if (commands.length === 0) return false;
    const out = session.apply(commands, label);
    if (!out.ok) notify(out.errors[0]?.message ?? "That change is not allowed.", "error");
    return out.ok;
  }, [canWrite, session, notify]);
  const operations = useCallback((ops: unknown[], label: string) => {
    if (!canWrite) { notify(READ_ONLY_HINT, "error"); return null; }
    if (ops.length === 0) return null;
    const out = session.applyOperations({ operations: ops }, label);
    if (!out.ok) { notify(out.errors[0]?.message ?? "That change is not allowed.", "error"); return null; }
    return out.created;
  }, [canWrite, session, notify]);

  // ── actions ──
  const runLayout = useCallback(async (algorithm?: LayoutAlgorithm, onlySelection = false) => {
    if (!canWrite) return notify(READ_ONLY_HINT, "error");
    const d = session.document;
    const base: LayoutConfig = d.layouts[pageId] ?? type?.defaultLayout ?? { algorithm: "layered", direction: "right", spacing: 60 };
    const config: LayoutConfig = { ...base, ...(algorithm ? { algorithm } : {}) };
    const placementIds = onlySelection ? selection.nodes.filter((id) => d.placements[id]) : undefined;
    if (onlySelection && !placementIds?.length) return notify("Select elements to lay out.", "info");
    setBusy(true);
    try {
      const result = await computeLayout(d, { pageId, placementIds, config });
      const commands: unknown[] = algorithm && algorithm !== base.algorithm ? [{ op: "layout.set", pageId, config }] : [];
      if (result.moved === 0 && commands.length === 0) notify("The layout is already up to date.", "info");
      else if (apply([...commands, ...result.commands], `Auto layout (${config.algorithm})`)) setTimeout(() => void flow.fitView({ padding: 0.2, maxZoom: 1.2, duration: 200 }), 40);
      if (result.skippedLocked) notify(`${result.skippedLocked} locked element${result.skippedLocked === 1 ? " was" : "s were"} left in place.`, "info");
    } catch (error) {
      notify(error instanceof Error ? `Layout failed: ${error.message}` : "Layout failed.", "error");
    } finally {
      setBusy(false);
    }
  }, [canWrite, session, pageId, type, selection, apply, flow, notify]);

  const copy = useCallback((cut = false) => {
    const data = copySelection(session.document, selection);
    if (!data) return;
    clipboard = data;
    pasteCount.current = 0;
    void navigator.clipboard?.writeText(JSON.stringify(data)).catch(() => undefined);
    if (cut && apply(deleteSelection(session.document, selection), "Cut")) setSelectionState(EMPTY_SELECTION);
  }, [session, selection, apply]);

  const paste = useCallback((data: ClipboardData | null = clipboard) => {
    if (!data) return;
    if (data.docType !== session.document.type) notify("Elements that this diagram type does not support were skipped.", "info");
    pasteCount.current += 1;
    const created = operations(pasteOperations(session.document, data, pageId, 32 * pasteCount.current), "Paste");
    if (!created) return;
    const nodes = [...data.placements, ...data.annotations].map((x) => created[clipRef(x.id)]).filter((id): id is string => Boolean(id));
    setSelectionState({ nodes, edges: [] });
  }, [session, pageId, operations, notify]);

  const duplicate = useCallback(() => {
    const data = copySelection(session.document, selection);
    if (!data) return;
    const created = operations(pasteOperations(session.document, data, pageId, 24), "Duplicate");
    if (created) setSelectionState({ nodes: [...data.placements, ...data.annotations].map((x) => created[clipRef(x.id)]).filter((id): id is string => Boolean(id)), edges: [] });
  }, [session, selection, pageId, operations]);

  const remove = useCallback(() => {
    if (!canWrite) return;
    const commands = deleteSelection(session.document, selection);
    if (!commands.length) {
      if (selection.nodes.length || selection.edges.length) notify("Unlock the selection or its layer before deleting.", "info");
      return;
    }
    if (apply(commands, "Delete")) setSelectionState(EMPTY_SELECTION);
  }, [session, selection, apply, notify, canWrite]);

  const selectAll = useCallback(() => {
    const d = session.document;
    const hidden = new Set(d.layers.filter((l) => !l.visible).map((l) => l.id));
    setSelectionState({
      nodes: [...Object.values(d.placements), ...Object.values(d.annotations), ...Object.values(d.charts)].filter((x) => x.pageId === pageId && !hidden.has(x.layerId)).map((x) => x.id),
      edges: Object.values(d.routes).filter((r) => r.pageId === pageId && !hidden.has(r.layerId)).map((r) => r.id),
    });
  }, [session, pageId]);

  const group = useCallback(() => {
    const created = operations(groupSelection(session.document, selection), "Group");
    if (created?.$group) setSelectionState({ nodes: [created.$group], edges: [] });
  }, [session, selection, operations]);

  const ungroup = useCallback(() => {
    const d = session.document;
    const ids = selection.nodes.filter((id) => d.groups[id]);
    if (ids.length && apply(ids.map((id) => ({ op: "group.delete", id })), "Ungroup")) setSelectionState(EMPTY_SELECTION);
  }, [session, selection, apply]);

  /** Tab: add a connected child next to the selected element, select it and start renaming (mind maps, flowcharts). */
  const addChild = useCallback(() => {
    const d = session.document;
    const quick = type?.quickChild;
    const p = selection.nodes.length === 1 ? d.placements[selection.nodes[0]!] : undefined;
    if (!quick || !p) return false;
    const def = type!.nodeTypes.find((n) => n.id === quick.nodeType);
    if (!def) return false;
    const siblings = Object.values(d.relationships).filter((r) => r.type === quick.relationship && r.source.entityId === p.entityId).length;
    const guess = quick.direction === "right"
      ? { x: p.x + p.w + 80, y: p.y + siblings * (def.defaultSize.h + 20) }
      : { x: p.x + siblings * (def.defaultSize.w + 40), y: p.y + p.h + 64 };
    const spot = freeSpot(d, pageId, guess.x, guess.y, def.defaultSize.w, def.defaultSize.h);
    const created = operations(createElementOps(d, quick.nodeType, pageId, { x: spot.x + def.defaultSize.w / 2, y: spot.y + def.defaultSize.h / 2 }, { entityId: p.entityId }), "Add child");
    if (created?.$newp) { setSelectionState({ nodes: [created.$newp], edges: [] }); setEditingId(created.$newp); }
    return true;
  }, [session, type, selection, pageId, operations]);

  const nudge = useCallback((dx: number, dy: number) => {
    const d = session.document;
    const ids = selection.nodes.filter((id) => d.placements[id] && !d.placements[id]!.locked);
    const commands: unknown[] = ids.length ? [{ op: "placement.move", ids, dx, dy }] : [];
    for (const id of selection.nodes) {
      const a = d.annotations[id];
      if (a && !a.locked) commands.push({ op: "annotation.update", id, patch: { x: a.x + dx, y: a.y + dy } });
    }
    apply(commands, "Move");
  }, [session, selection, apply]);

  const exportText_ = useCallback(async (text: string, ext: string) => {
    const name = fileName(session.document.title,ext.endsWith("json")?"json":"txt");
    try {
      if (await download(name, new TextEncoder().encode(text).buffer as ArrayBuffer)) notify(`Exported ${name}.`, "success");
      else setExportText(text);
    } catch {
      setExportText(text); // Hosts without downloads: show the text so it can be copied.
    }
  }, [session, download, notify]);
  const exportJson = useCallback(() => exportText_(exportNative(session.document), "axiom.json"), [exportText_, session]);
  const [picture,setPicture]=useState<ReturnType<typeof pageSvg>>();
  const preview=useCallback(()=>{
    try{setPicture(pageSvg(session.document,pageId));}
    catch(e){notify(e instanceof Error?e.message:"Export failed.","error");}
  },[session,pageId,notify]);
  const exporters = useMemo(() => exportersFor(type?.exports), [type]);
  const importers = useMemo(() => importersFor(doc.type), [doc.type]);
  const [importing, setImporting] = useState<Importer | null>(null);
  const runImport = useCallback((importer: Importer, text: string): string | null => {
    const d = session.document;
    const wasEmpty = !Object.values(d.placements).some((p) => p.pageId === pageId);
    let result: ReturnType<Importer["run"]>;
    try { result = importer.run(d, text, pageId); } catch (e) { return e instanceof Error ? e.message : "The text could not be read."; }
    if (result.operations.length === 0) return "Nothing new to import.";
    const out = session.applyOperations({ operations: result.operations }, `Import ${importer.label}`);
    if (!out.ok) return out.errors[0]?.message ?? "The import is not valid.";
    notify([result.summary, ...result.notes].join(" "), "success");
    if (wasEmpty) void runLayout();
    else setTimeout(() => void flow.fitView({ padding: 0.2, duration: 200 }), 40);
    return null;
  }, [session, pageId, notify, runLayout, flow]);

  const saveAsCopy = useCallback(async () => {
    try {
      const id = await session.saveAsCopy();
      notify("Saved your version as a new diagram.", "success");
      onOpen(id);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The copy could not be saved.", "error");
    }
  }, [session, notify, onOpen]);

  const togglePanel = useCallback((side: "left" | "right") => {
    if (narrow) setDrawer((d) => (d === side ? null : side));
    else setPrefs(side === "left" ? { left: !prefs.left } : { right: !prefs.right });
  }, [narrow, prefs, setPrefs]);
  const showLeft = useCallback((tab: LeftTab) => {
    setLeftTab(tab);
    if (narrow) setDrawer("left");
    else setPrefs({ left: true });
  }, [narrow, setPrefs]);
  const focusMode = !prefs.left && !prefs.right;

  const selected = selection.nodes.length + selection.edges.length;
  const hasGroup = selection.nodes.some((id) => doc.groups[id]);
  const actions: PaletteAction[] = useMemo(() => [
    { id: "undo", label: snap.undoLabel ? `Undo ${snap.undoLabel}` : "Undo", shortcut: `${MOD}Z`, disabled: !snap.canUndo || !canWrite, run: () => session.undo() },
    { id: "redo", label: snap.redoLabel ? `Redo ${snap.redoLabel}` : "Redo", shortcut: `⇧${MOD}Z`, disabled: !snap.canRedo || !canWrite, run: () => session.redo() },
    { id: "save", label: "Save now", shortcut: `${MOD}S`, disabled: !canWrite, run: () => void session.save() },
    ...LAYOUTS.map(([id, name]) => ({ id: `layout-${id}`, label: `Auto layout: ${name}`, disabled: !canWrite, run: () => void runLayout(id) })),
    { id: "layout-sel", label: "Auto layout selection", disabled: !canWrite || selection.nodes.length < 2, run: () => void runLayout(undefined, true) },
    { id: "fit", label: "Fit to screen", shortcut: "⇧1", run: () => void flow.fitView({ padding: 0.2, duration: 200 }) },
    { id: "select-all", label: "Select all on page", shortcut: `${MOD}A`, run: selectAll },
    { id: "copy", label: "Copy", shortcut: `${MOD}C`, disabled: selection.nodes.length === 0, run: () => copy() },
    { id: "cut", label: "Cut", shortcut: `${MOD}X`, disabled: !canWrite || selection.nodes.length === 0, run: () => copy(true) },
    { id: "paste", label: "Paste", shortcut: `${MOD}V`, disabled: !canWrite || !clipboard, run: () => paste() },
    { id: "rename", label: "Rename", shortcut: "Enter", disabled: !canWrite || selection.nodes.length !== 1 || !(doc.placements[selection.nodes[0]!] || doc.annotations[selection.nodes[0]!]), run: () => setEditingId(selection.nodes[0]!) },
    { id: "front", label: "Bring to front", disabled: !canWrite || selection.nodes.length === 0, run: () => apply(zOrder(session.document, selection, "front"), "Bring to front") },
    { id: "back", label: "Send to back", disabled: !canWrite || selection.nodes.length === 0, run: () => apply(zOrder(session.document, selection, "back"), "Send to back") },
    { id: "lock", label: "Lock or unlock", disabled: !canWrite || selection.nodes.length === 0, run: () => {
      const d = session.document;
      const ps = selection.nodes.map((id) => d.placements[id]).filter((p): p is NonNullable<typeof p> => Boolean(p));
      const lock = ps.some((p) => !p.locked);
      apply(ps.map((p) => ({ op: "placement.update", id: p.id, patch: { locked: lock } })), lock ? "Lock" : "Unlock");
    } },
    { id: "hide-route", label: "Hide connection on this page", disabled: !canWrite || selection.edges.length === 0, run: () => { if (apply(selection.edges.map((id) => ({ op: "route.delete", id })), "Hide on page")) setSelectionState(EMPTY_SELECTION); } },
    { id: "add-child", label: "Add child", shortcut: "Tab", disabled: !canWrite || !type?.quickChild || selection.nodes.length !== 1 || !doc.placements[selection.nodes[0]!], run: () => { addChild(); } },
    { id: "duplicate", label: "Duplicate selection", shortcut: `${MOD}D`, disabled: !canWrite || selected === 0, run: duplicate },
    { id: "group", label: "Group selection", shortcut: `${MOD}G`, disabled: !canWrite || selection.nodes.length < 2, run: group },
    { id: "ungroup", label: "Ungroup", shortcut: `⇧${MOD}G`, disabled: !canWrite || !hasGroup, run: ungroup },
    { id: "delete", label: "Delete selection", shortcut: "Delete", disabled: !canWrite || selected === 0, run: remove },
    { id: "add-page", label: "Add page", disabled: !canWrite, run: () => { const c = operations([{ op: "page.create", id: "$p", value: { name: `Page ${doc.pages.length + 1}` } }], "Add page"); if (c?.$p) setPageId(c.$p); } },
    ...pages.filter((p) => p.id !== pageId).map((p) => ({ id: `page-${p.id}`, label: `Go to page: ${p.name}`, run: () => setPageId(p.id) })),
    { id: "problems", label: "Show problems", run: () => showLeft("problems") },
    { id: "history", label: "Show revision history", run: () => showLeft("history") },
    { id: "library", label: "Show element library", run: () => showLeft("library") },
    { id: "grid", label: doc.view.grid.enabled ? "Hide grid" : "Show grid", disabled: !canWrite, run: () => apply([{ op: "document.update", patch: { view: { grid: { ...doc.view.grid, enabled: !doc.view.grid.enabled } } } }], "Grid") },
    { id: "minimap", label: prefs.minimap ? "Hide minimap" : "Show minimap", run: () => setPrefs({ minimap: !prefs.minimap }) },
    { id: "focus", label: focusMode ? "Show panels" : "Focus mode (hide panels)", run: () => setPrefs(focusMode ? { left: true, right: true } : { left: false, right: false }) },
    { id: "fullscreen", label: isFullscreen ? "Exit fullscreen" : "Enter fullscreen", run: () => void toggleFullscreen() },
    { id:"export-page",label:"Export PNG, SVG, PDF or JPEG preview",run:preview },
    { id: "export-json", label: "Export AXIOM JSON", run: () => void exportJson() },
    ...exporters.map((x) => ({ id: `export-${x.id}`, label: `Export ${x.label}`, run: () => { const text = x.run(session.document); if (text !== null) void exportText_(text, x.ext); else notify(`Nothing to export as ${x.label}.`, "info"); } })),
    ...importers.map((i) => ({ id: `import-${i.id}`, label: `Import ${i.label}`, disabled: !canWrite, run: () => setImporting(i) })),
    { id: "shortcuts", label: "Keyboard shortcuts", shortcut: "?", run: () => setShortcuts(true) },
  ], [preview, exporters, importers, exportText_, addChild, type, copy, paste, snap, canWrite, session, runLayout, flow, selectAll, duplicate, group, ungroup, remove, operations, doc, pages, pageId, setPageId, showLeft, apply, prefs, setPrefs, focusMode, exportJson, selected, selection, hasGroup]);

  // ── keyboard ──
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keys.current = (e: KeyboardEvent) => {
    if (palette || shortcuts || exportText !== null || document.querySelector("[aria-modal='true']")) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && k === "k") { e.preventDefault(); setPalette(true); return; }
    if (mod && k === "s") { e.preventDefault(); void session.save(); return; }
    if (e.defaultPrevented || isTyping(e.target) || editingId) return;
    if ((e.target as HTMLElement)?.closest?.("button, a, [role=menu], [role=separator]") && !mod) return;
    const target = e.target as HTMLElement | null;
    const focusedEdge=target?.closest?.(".react-flow__edge")?.getAttribute("data-id");
    if(focusedEdge && (k==="enter"||k===" ")){e.preventDefault();setSelectionState({nodes:[],edges:[focusedEdge]});return;}
    const focusedNode = target?.closest?.(".react-flow__node")?.getAttribute("data-id");
    const step = (doc.view.grid.snap ? doc.view.grid.size : 1) * (e.shiftKey ? 4 : 1);
    const run = (fn: () => void) => { e.preventDefault(); fn(); };
    if (mod && k === "z") return run(() => (e.shiftKey ? session.redo() : session.undo()));
    if (mod && k === "y") return run(() => session.redo());
    if (mod && k === "c") return run(() => copy());
    if (mod && k === "x") return run(() => copy(true));
    if (mod && k === "v") return run(() => paste());
    if (mod && k === "d") return run(duplicate);
    if (mod && k === "a") return run(selectAll);
    if (mod && k === "g") return run(e.shiftKey ? ungroup : group);
    if (mod) return;
    if (k === "delete" || k === "backspace") return run(remove);
    if (k === "tab" && (target===document.body || !!focusedNode) && !e.shiftKey && canWrite && type?.quickChild && selection.nodes.length === 1 && doc.placements[selection.nodes[0]!]) return run(() => { addChild(); });
    if (k === "escape") return run(() => setSelectionState(EMPTY_SELECTION));
    if (k === "?") return run(() => setShortcuts(true));
    if (e.shiftKey && (e.code === "Digit1" || k === "!")) return run(() => void flow.fitView({ padding: 0.2, duration: 200 }));
    if (e.shiftKey && k === "l") return run(() => void runLayout());
    if (k === "+" || k === "=") return run(() => void flow.zoomIn({ duration: 120 }));
    if (k === "-" || k === "_") return run(() => void flow.zoomOut({ duration: 120 }));
    if ((k === "enter" || k === " ") && focusedNode && !selection.nodes.includes(focusedNode)) return run(() => setSelectionState({ nodes: [focusedNode], edges: [] }));
    if (k === "enter" && selection.nodes.length === 1 && canWrite) {
      const id = selection.nodes[0]!;
      if (doc.placements[id] || doc.annotations[id]) return run(() => setEditingId(id));
    }
    const arrows: Record<string, [number, number]> = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    if (arrows[k] && selection.nodes.length && canWrite) return run(() => nudge(...arrows[k]!));
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const problems = useMemo(() => validateDocument(doc), [doc]);
  const errors = problems.filter((p) => p.severity === "error").length;

  const ctx: EditorContextValue = {
    session, canWrite, pageId, setPageId, selection, setSelection, focus, notify, prefs, setPrefs,
    openPalette: () => setPalette(true), openShortcuts: () => setShortcuts(true), editingId, setEditingId, actions,
  };

  const leftOpen = narrow ? drawer === "left" : prefs.left;
  const rightOpen = narrow ? drawer === "right" : prefs.right;
  const leftPanel = (
    <aside className={`side side-left${narrow ? " drawer" : ""}`} aria-label="Library and document panels" style={narrow ? undefined : ({ "--ax-w": `${prefs.leftWidth}px` } as React.CSSProperties)}>
      <div className="tabs" role="tablist" aria-label="Panels">
        {([["library", "Library"], ["pages", "Pages"], ["problems", problems.length ? `Problems ${problems.length}` : "Problems"], ["history", "History"]] as Array<[LeftTab, string]>).map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={leftTab === id} aria-controls={`tabpanel-${id}`} className="tab" onClick={() => setLeftTab(id)}>{label}</button>
        ))}
      </div>
      {!narrow && <Resizer side="left" width={prefs.leftWidth} onChange={(leftWidth) => setPrefs({ leftWidth })} />}
      <div className="side-body" role="tabpanel" id={`tabpanel-${leftTab}`} aria-labelledby={`tab-${leftTab}`}>
        {leftTab === "library" && <Library />}
        {leftTab === "pages" && <PagesPanel />}
        {leftTab === "problems" && <ValidationPanel />}
        {leftTab === "history" && <HistoryPanel />}
      </div>
    </aside>
  );

  return (
    <EditorProvider value={ctx}>
      <div className={`editor${focusMode ? " focus-mode" : ""}`} data-save={snap.save}>
        <header className="editor-head">
          <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to diagrams" title="Back to diagrams"><Icon name="back" /></button>
          <button type="button" className="icon-btn" onClick={() => togglePanel("left")} aria-pressed={leftOpen} aria-label={leftOpen ? "Hide left panel" : "Show left panel"} title="Library, pages, problems and history"><Icon name="sidebar" /></button>
          <div className="editor-title">
            <h1 className="page-title" title={doc.title}>{doc.title}</h1>
            <span className="muted small hide-narrow">{type?.name ?? doc.type}</span>
          </div>
          <span className="save-state" role="status" aria-live="polite" data-status={snap.save}>{SAVE_TEXT[snap.save]}</span>
          {snap.save === "error" && <button type="button" className="btn small-btn" onClick={() => void session.save()}>Retry</button>}
          <div className="head-actions">
            {selected > 0 && canWrite && <button type="button" className="btn danger selection-delete" onClick={remove}
              aria-label="Delete selection" title="Delete selection (Delete or Backspace)">
              <Icon name="trash" /><span className="hide-narrow">Delete</span>
            </button>}
            <button type="button" className="icon-btn" disabled={!snap.canUndo || !canWrite} onClick={() => session.undo()} aria-label={snap.undoLabel ? `Undo ${snap.undoLabel}` : "Undo"} title={`Undo (${MOD}Z)`}><Icon name="undo" /></button>
            <button type="button" className="icon-btn" disabled={!snap.canRedo || !canWrite} onClick={() => session.redo()} aria-label={snap.redoLabel ? `Redo ${snap.redoLabel}` : "Redo"} title={`Redo (⇧${MOD}Z)`}><Icon name="redo" /></button>
            <Menu label="Auto layout" align="end" trigger={<><Icon name="layout" size={14} /><span className="hide-narrow">{busy ? "Laying out…" : "Layout"}</span></>}
              items={[
                ...LAYOUTS.map(([id, name]) => ({ label: name, onSelect: () => void runLayout(id), disabled: !canWrite || busy })),
                { label: "Lay out selection only", onSelect: () => void runLayout(undefined, true), disabled: !canWrite || busy || selection.nodes.length < 2, separatorBefore: true },
              ]} />
            <button type="button" className={`btn${errors ? " has-errors" : ""}`} onClick={() => showLeft("problems")} title="Validation problems"
              aria-label={problems.length ? `${problems.length} problem${problems.length === 1 ? "" : "s"}, ${errors} error${errors === 1 ? "" : "s"}` : "No problems"}>
              <Icon name="check" size={14} /><span>{problems.length}</span>
            </button>
            {importers.length > 0 && canWrite && (
              <Menu label="Import" align="end" trigger={<><Icon name="import" size={14} /><span className="hide-narrow">Import</span></>}
                items={importers.map((i) => ({ label: `${i.label}…`, onSelect: () => setImporting(i) }))} />
            )}
            <Menu label="Export" align="end" trigger={<><Icon name="export" size={14} /><span className="hide-narrow">Export</span></>}
              items={[
                { label: "AXIOM JSON (everything)", onSelect: () => void exportJson() },
                { label:"PNG, SVG, PDF or JPEG preview…",onSelect:preview },
                ...exporters.map((x, i) => ({
                  label: `${x.label} (${FIDELITY_TEXT[x.fidelity].split(";")[0]!.toLowerCase()})`, separatorBefore: i === 0,
                  onSelect: () => { const text = x.run(session.document); if (text === null) notify(`This diagram has nothing to export as ${x.label}.`, "info"); else void exportText_(text, x.ext); },
                })),
              ]} />
            <button type="button" className="icon-btn" onClick={() => setPalette(true)} aria-label="Command palette" title={`Command palette (${MOD}K)`}><Icon name="search" /></button>
            <button type="button" className="icon-btn" onClick={() => void toggleFullscreen()} aria-pressed={isFullscreen} aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"} title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}><Icon name={isFullscreen ? "minimize" : "maximize"} /></button>
            <button type="button" className="icon-btn" onClick={() => togglePanel("right")} aria-pressed={rightOpen} aria-label={rightOpen ? "Hide inspector" : "Show inspector"} title="Inspector"><Icon name="inspector" /></button>
          </div>
        </header>

        {!canWrite && <div className="banner" role="note">{READ_ONLY_HINT} You can view, search and export this diagram.</div>}
        {snap.save === "conflict" && (
          <div className="banner danger" role="alert">
            <span>Someone saved a newer version of this diagram. Your recent changes are still on screen but not saved.</span>
            <span className="banner-actions">
              <button type="button" className="btn small-btn" onClick={() => void session.overwrite().catch((e) => notify(e instanceof Error ? e.message : "Could not save.", "error"))}>Keep mine &amp; save</button>
              <button type="button" className="btn small-btn" onClick={() => void saveAsCopy()}>Save mine as a copy</button>
              <button type="button" className="btn small-btn" onClick={async () => { if (await confirm("Reload the latest version? Your unsaved changes will be lost.")) onReload(); }}>Reload latest</button>
            </span>
          </div>
        )}
        {recovery && canWrite && (
          <div className="banner" role="alert">
            <span>Unsaved changes from your last session were found for this diagram.</span>
            <span className="banner-actions">
              <button type="button" className="btn small-btn" onClick={() => { if (session.replaceDocument(recovery, "Restore unsaved changes")) notify("Restored your unsaved changes.", "success"); setRecovery(null); }}>Restore</button>
              <button type="button" className="btn small-btn" onClick={() => { void slots.clear("recovery").catch(() => undefined); setRecovery(null); }}>Discard</button>
            </span>
          </div>
        )}

        <div className="editor-body">
          {leftOpen && leftPanel}
          <main id="main" className="editor-canvas" aria-label={`Canvas, page ${pages.find((p) => p.id === pageId)?.name ?? ""}`}>
            {isFullscreen && (
              <button type="button" className="btn small-btn fullscreen-exit" onClick={() => toggleFullscreen()} aria-label="Exit fullscreen" title="Exit fullscreen">
                <Icon name="minimize" size={14} /><span>Exit fullscreen</span>
              </button>
            )}
            {type?.view === "sequence" ? <SequenceView /> : <Canvas />}
            {type?.view !== "sequence" && [...Object.values(doc.placements), ...Object.values(doc.annotations), ...Object.values(doc.charts)].every((p) => p.pageId !== pageId) && (
              <div className="canvas-empty" aria-hidden={!canWrite}>
                <p>{canWrite ? "This page is empty. Add elements from the library, or drag one onto the canvas." : "This page is empty."}</p>
                {canWrite && <button type="button" className="btn small-btn" onClick={() => showLeft("library")}>Open library</button>}
              </div>
            )}
          </main>
          {rightOpen && <aside className={`side side-right${narrow ? " drawer" : ""}`} aria-label="Inspector panel" style={narrow ? undefined : ({ "--ax-w": `${prefs.rightWidth}px` } as React.CSSProperties)}>
            {!narrow && <Resizer side="right" width={prefs.rightWidth} onChange={(rightWidth) => setPrefs({ rightWidth })} />}<Inspector /></aside>}
          {narrow && drawer && <button type="button" className="drawer-scrim" aria-label="Close panel" onClick={() => setDrawer(null)} />}
        </div>

        <StatusBar pages={pages} pageId={pageId} setPageId={setPageId} selected={selected} prefs={prefs} setPrefs={setPrefs} onShortcuts={() => setShortcuts(true)} />
      </div>

      {palette && <CommandPalette actions={actions} onClose={() => setPalette(false)} />}
      {shortcuts && (
        <Dialog title="Keyboard shortcuts" width={520} onClose={() => setShortcuts(false)} actions={<button type="button" className="btn" onClick={() => setShortcuts(false)} data-autofocus>Close</button>}>
          <dl className="shortcut-list">
            {SHORTCUTS.map(([what, keys]) => <div key={what}><dt>{what}</dt><dd><kbd>{isMac ? keys : keys.replace(/⌘/g, "Ctrl+")}</kbd></dd></div>)}
          </dl>
        </Dialog>
      )}
      {picture && <PictureDialog page={picture} name={fileName(doc.title,"png").slice(0,-4)} onClose={()=>setPicture(undefined)} />}
      {importing && <ImportDialog importer={importing} onClose={() => setImporting(null)} onImport={(text) => runImport(importing, text)} />}
      {exportText !== null && (
        <Dialog title="Exported text" width={640} onClose={() => setExportText(null)} actions={<button type="button" className="btn" onClick={() => setExportText(null)}>Close</button>}>
          <p className="muted small">This VOID host cannot save files. Select the text below and copy it.</p>
          <textarea className="input code" readOnly rows={12} value={exportText} onFocus={(e) => e.target.select()} data-autofocus />
        </Dialog>
      )}
    </EditorProvider>
  );
}

function StatusBar({ pages, pageId, setPageId, selected, prefs, setPrefs, onShortcuts }: {
  pages: AxiomDocument["pages"]; pageId: string; setPageId: (id: string) => void; selected: number;
  prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; onShortcuts: () => void;
}) {
  const { zoom } = useViewport();
  const flow = useReactFlow();
  return (
    <footer className="statusbar">
      <label className="status-page">
        <span className="sr-only">Page</span>
        <select className="input" value={pageId} onChange={(e) => setPageId(e.target.value)} aria-label="Current page">
          {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <span className="muted small" aria-live="polite">{selected ? `${selected} selected` : ""}</span>
      <span className="spacer" />
      <button type="button" className="btn small-btn" onClick={() => void flow.zoomOut({ duration: 120 })} aria-label="Zoom out">−</button>
      <button type="button" className="btn small-btn zoom" onClick={() => void flow.zoomTo(1, { duration: 120 })} title="Reset zoom to 100%" aria-label={`Zoom ${Math.round(zoom * 100)}%. Reset to 100%`}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="btn small-btn" onClick={() => void flow.zoomIn({ duration: 120 })} aria-label="Zoom in">+</button>
      <button type="button" className="btn small-btn" onClick={() => void flow.fitView({ padding: 0.2, duration: 200 })}>Fit</button>
      <button type="button" className="btn small-btn hide-narrow" aria-pressed={prefs.minimap} onClick={() => setPrefs({ minimap: !prefs.minimap })}>Minimap</button>
      <button type="button" className="btn small-btn hide-narrow" onClick={onShortcuts} aria-label="Keyboard shortcuts">?</button>
    </footer>
  );
}

const MIN_PANEL = 196;
const MAX_PANEL = 480;

/** A drag handle on a panel's inner edge. Arrow keys resize by 16 px for keyboard users. */
function Resizer({ side, width, onChange }: { side: "left" | "right"; width: number; onChange: (w: number) => void }) {
  const clamp = (w: number) => Math.round(Math.min(MAX_PANEL, Math.max(MIN_PANEL, w)));
  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const panel = (e.currentTarget as HTMLElement).parentElement!;
    const w0 = panel.getBoundingClientRect().width;
    const move = (ev: PointerEvent) => onChange(clamp(w0 + (side === "left" ? ev.clientX - x0 : x0 - ev.clientX)));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className={`resizer resizer-${side}`} role="separator" aria-orientation="vertical" aria-label={side === "left" ? "Resize left panel" : "Resize inspector"}
      aria-valuemin={MIN_PANEL} aria-valuemax={MAX_PANEL} aria-valuenow={width} tabIndex={0} onPointerDown={start}
      onDoubleClick={() => onChange(side === "left" ? DEFAULT_PREFS.leftWidth : DEFAULT_PREFS.rightWidth)}
      onKeyDown={(e) => {
        const grow = side === "left" ? "ArrowRight" : "ArrowLeft";
        const shrink = side === "left" ? "ArrowLeft" : "ArrowRight";
        if (e.key === grow) { e.preventDefault(); e.stopPropagation(); onChange(clamp(width + 16)); }
        if (e.key === shrink) { e.preventDefault(); e.stopPropagation(); onChange(clamp(width - 16)); }
      }} />
  );
}
