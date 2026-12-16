import { useMemo, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { getDiagramType } from "../../diagram-types/registry";
import { shapePath } from "../../renderers/shapes";
import { Icon } from "../../components/Icon";
import { createElementOps } from "./actions";
import { useApply, useEditor, useSnapshot } from "./EditorContext";

const ANNOTATIONS = [
  { kind: "note", name: "Sticky note", w: 180, h: 110 },
  { kind: "text", name: "Text", w: 200, h: 40 },
  { kind: "rect", name: "Rectangle (visual only)", w: 200, h: 120 },
  { kind: "ellipse", name: "Ellipse (visual only)", w: 160, h: 100 },
] as const;

/** Searchable element library. Click to insert at the centre of the view, or drag onto the canvas. */
export function Library() {
  const { doc } = useSnapshot();
  const { canWrite, pageId, setSelection } = useEditor();
  const { operations } = useApply();
  const flow = useReactFlow();
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const type = getDiagramType(doc.type);
  const q = query.trim().toLowerCase();
  const items = useMemo(() => (type?.nodeTypes ?? []).filter((n) => !q || `${n.name} ${n.category} ${n.description ?? ""} ${(n.keywords ?? []).join(" ")}`.toLowerCase().includes(q)), [type, q]);
  const groups = useMemo(() => {
    const map = new Map<string, typeof items>();
    for (const item of items) map.set(item.category, [...(map.get(item.category) ?? []), item]);
    return [...map];
  }, [items]);

  const center = () => {
    const el = document.querySelector(".canvas-wrap")?.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: (el?.left ?? 0) + (el?.width ?? 800) / 2, y: (el?.top ?? 0) + (el?.height ?? 600) / 2 });
  };
  const insert = (typeId: string) => {
    const created = operations(createElementOps(doc, typeId, pageId, center(), undefined, true), "Add element");
    if (created?.$newp) setSelection({ nodes: [created.$newp], edges: [] });
    setRecent((r) => [typeId, ...r.filter((x) => x !== typeId)].slice(0, 6));
  };
  const insertAnnotation = (a: (typeof ANNOTATIONS)[number]) => {
    const c = center();
    operations([{ op: "annotation.create", id: "$a", value: { kind: a.kind, x: Math.round(c.x - a.w / 2), y: Math.round(c.y - a.h / 2), w: a.w, h: a.h, pageId, ...(a.kind === "note" || a.kind === "text" ? { text: a.kind === "note" ? "Note" : "Text" } : {}) } }], "Add annotation");
  };
  const tile = (n: NonNullable<typeof type>["nodeTypes"][number]) => (
    <li key={n.id}>
      <button type="button" className="lib-item" disabled={!canWrite} draggable={canWrite} title={n.description ?? n.name}
        onDragStart={(e) => { e.dataTransfer.setData("application/x-axiom-type", n.id); e.dataTransfer.effectAllowed = "copy"; }}
        onClick={() => insert(n.id)}>
        <svg width="28" height="20" viewBox="-1 -1 30 22" aria-hidden="true"><path d={shapePath(n.shape, 28, 20)} className="lib-shape" /></svg>
        <span>{n.name}</span>
      </button>
    </li>
  );
  const recentDefs = recent.map((id) => type?.nodeTypes.find((n) => n.id === id)).filter(Boolean) as NonNullable<typeof type>["nodeTypes"];

  return (
    <div className="library" aria-label="Element library">
      <div className="field search small-field">
        <Icon name="search" size={13} />
        <input type="search" aria-label="Search elements" placeholder="Search elements" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {!canWrite && <p className="muted small">Read-only: elements cannot be added.</p>}
      {!q && recentDefs.length > 0 && (
        <section><h3 className="lib-heading">Recent</h3><ul className="lib-grid">{recentDefs.map(tile)}</ul></section>
      )}
      {groups.map(([category, list]) => (
        <section key={category}><h3 className="lib-heading">{category}</h3><ul className="lib-grid">{list.map(tile)}</ul></section>
      ))}
      {!q && (
        <section>
          <h3 className="lib-heading">Annotations</h3>
          <ul className="lib-grid">
            {ANNOTATIONS.map((a) => (
              <li key={a.kind}><button type="button" className="lib-item" disabled={!canWrite} onClick={() => insertAnnotation(a)}>
                <svg width="28" height="20" viewBox="-1 -1 30 22" aria-hidden="true"><path d={shapePath(a.kind === "note" ? "note" : a.kind === "ellipse" ? "ellipse" : "rect", 28, 20)} className="lib-shape" strokeDasharray={a.kind === "text" ? "2 2" : undefined} /></svg>
                <span>{a.name}</span>
              </button></li>
            ))}
          </ul>
        </section>
      )}
      {items.length === 0 && <p className="muted small">No elements match "{query}".</p>}
    </div>
  );
}
