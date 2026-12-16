import { useMemo, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { getDiagramType } from "../../diagram-types/registry";
import { shapePath } from "../../renderers/shapes";
import { Icon } from "../../components/Icon";
import { createElementOps } from "./actions";
import { CHART_KINDS, chartOps } from "../../diagram-types/charts";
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
    let at = center();
    let avoid = true;
    if (type?.view === "sequence") {
      // Participants line up left to right in insertion order.
      const xs = Object.values(doc.placements).filter((p) => p.pageId === pageId && doc.entities[p.entityId]?.type !== "fragment").map((p) => p.x + p.w);
      const def = type.nodeTypes.find((n) => n.id === typeId);
      at = { x: (xs.length ? Math.max(...xs) + 60 : 0) + (def?.defaultSize.w ?? 140) / 2, y: (def?.defaultSize.h ?? 44) / 2 };
      avoid = false;
    }
    const created = operations(createElementOps(doc, typeId, pageId, at, undefined, avoid), "Add element");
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
  const insertChart = (kind: (typeof CHART_KINDS)[number]) => {
    // Each new chart starts with its own sample dataset. Pick another dataset in the inspector to share data.
    const created = operations(chartOps(kind, center(), pageId), "Add chart");
    if (created?.$chart) setSelection({ nodes: [created.$chart], edges: [] });
  };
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
      {!q && type?.charts && (
        <section>
          <h3 className="lib-heading">Charts</h3>
          <ul className="lib-grid">
            {CHART_KINDS.map((k) => (
              <li key={k}><button type="button" className="lib-item" disabled={!canWrite} onClick={() => insertChart(k)} title={`Add a ${k} chart with sample data`}>
                <svg width="28" height="20" viewBox="0 0 28 20" aria-hidden="true" className="lib-chart">{CHART_ICON[k]}</svg>
                <span>{k[0]!.toUpperCase() + k.slice(1)} chart</span>
              </button></li>
            ))}
          </ul>
        </section>
      )}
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

const CHART_ICON: Record<string, React.ReactNode> = {
  bar: <path d="M3 18V10h4v8M10 18V4h4v14M17 18V8h4v10M1 18.5h26" />,
  line: <path d="M2 16l6-6 5 4 6-9 7 5M1 18.5h26" />,
  area: <path d="M2 18V14l6-6 5 4 6-8 7 5v9Z" />,
  waterfall: <path d="M2 18V12H8V18Z M10 12V5H16V12Z M18 5V2H24V5Z" />,
  step: <path d="M1 17H9V11H17V4H27" />,
  pareto: <path d="M2 18V4H8V18 M10 18V10H16V18 M18 18V14H24V18 M2 12L12 5L24 2" />,
  histogram: <path d="M2 18V14H8V6H14V2H20V10H26V18Z M8 14V18 M14 6V18 M20 10V18" />,
  pie: <path d="M14 2a8 8 0 1 0 8 8h-8Z M16 0.5a8 8 0 0 1 7.5 7.5H16Z" />,
  scatter: <path d="M5 14h.1M9 9h.1M13 12h.1M17 5h.1M21 8h.1M1 18.5h26" strokeWidth="2.4" strokeLinecap="round" />,
};
