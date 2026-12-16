import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background, BackgroundVariant, ConnectionMode, Controls, MiniMap, ReactFlow, SelectionMode, applyNodeChanges, useReactFlow,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type OnConnectEnd, type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { AxiomDocument } from "../../core/schema/document";
import { issueCounts, validateDocument } from "../../core/validation/run";
import { checkConnection, defaultRelationshipFor, getDiagramType, nodeTypeOf, relationshipTypeOf } from "../../diagram-types/registry";
import { createElementOps } from "./actions";
import {guidesFor,type Guides} from "./guides";
import { EDGE_TYPES, MarkerDefs, type RouteData } from "./edges";
import { useApply, useEditor, useSnapshot } from "./EditorContext";
import { NODE_TYPES, type AnnotationData, type ElementData, type GroupData } from "./nodes";
import { QuickCreate } from "./QuickCreate";
import { ChartNode, type ChartData } from "./ChartView";

const CANVAS_NODE_TYPES = { ...NODE_TYPES, chart: ChartNode };

const portOf = (handle?: string | null) => (handle?.startsWith("p:") ? handle.slice(2) : undefined);

function hiddenLayers(doc: AxiomDocument) {
  return new Set(doc.layers.filter((l) => !l.visible).map((l) => l.id));
}
function lockedLayers(doc: AxiomDocument) {
  return new Set(doc.layers.filter((l) => l.locked).map((l) => l.id));
}

/** Derives xyflow nodes from the document. The document stays the source of truth. */
export function buildNodes(doc: AxiomDocument, pageId: string, selected: Set<string>, issues: Map<string, number>, canWrite: boolean): Node[] {
  const type = getDiagramType(doc.type);
  const hidden = hiddenLayers(doc);
  const locked = lockedLayers(doc);
  const nodes: Node[] = [];
  const bounds = new Map<string, { x1: number; y1: number; x2: number; y2: number }>();
  const grow = (groupId: string | undefined, x: number, y: number, w: number, h: number) => {
    let id = groupId;
    while (id) {
      const b = bounds.get(id) ?? { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
      bounds.set(id, { x1: Math.min(b.x1, x), y1: Math.min(b.y1, y), x2: Math.max(b.x2, x + w), y2: Math.max(b.y2, y + h) });
      id = doc.groups[id]?.parentId;
    }
  };
  for (const p of Object.values(doc.placements)) {
    if (p.pageId !== pageId || hidden.has(p.layerId)) continue;
    const entity = doc.entities[p.entityId];
    if (!entity) continue;
    const def = type ? nodeTypeOf(type, entity.type) : undefined;
    const isLocked = Boolean(p.locked) || locked.has(p.layerId);
    grow(p.groupId, p.x, p.y, p.w, p.h);
    nodes.push({
      id: p.id, type: "element", position: { x: p.x, y: p.y }, width: p.w, height: p.h,
      zIndex: def?.container ? p.z - 10000 : p.z, selected: selected.has(p.id), draggable: canWrite && !isLocked, connectable: canWrite && !isLocked,
      ariaLabel: `${def?.name ?? entity.type}: ${entity.name}`,
      data: { placement: p, entity, def, issues: (issues.get(entity.id) ?? 0) + (issues.get(p.id) ?? 0), locked: isLocked } satisfies ElementData,
    });
  }
  for (const a of Object.values(doc.annotations)) {
    if (a.pageId !== pageId || hidden.has(a.layerId)) continue;
    const isLocked = Boolean(a.locked) || locked.has(a.layerId);
    grow(a.groupId, a.x, a.y, a.w, a.h);
    nodes.push({
      id: a.id, type: "annotation", position: { x: a.x, y: a.y }, width: a.w, height: a.h, zIndex: a.z, selected: selected.has(a.id),
      draggable: canWrite && !isLocked, connectable: false, ariaLabel: `${a.kind}: ${a.text ?? ""}`.slice(0, 120),
      data: { annotation: a, locked: isLocked } satisfies AnnotationData,
    });
  }
  for (const c of Object.values(doc.charts)) {
    if (c.pageId !== pageId || hidden.has(c.layerId)) continue;
    const isLocked = locked.has(c.layerId);
    nodes.push({
      id: c.id, type: "chart", position: { x: c.x, y: c.y }, width: c.w, height: c.h, zIndex: c.z, selected: selected.has(c.id),
      draggable: canWrite && !isLocked, connectable: false, ariaLabel: `Chart: ${c.title ?? doc.datasets[c.datasetId]?.name ?? ""}`,
      data: { chart: c, dataset: doc.datasets[c.datasetId], locked: isLocked } satisfies ChartData,
    });
  }
  const PAD = 24;
  for (const g of Object.values(doc.groups)) {
    if (g.pageId !== pageId) continue;
    const b = bounds.get(g.id);
    if (!b || !Number.isFinite(b.x1)) continue;
    let depth = 0;
    for (let p = g.parentId; p; p = doc.groups[p]?.parentId) depth += 1;
    const pad = PAD - Math.min(depth, 3) * 6;
    nodes.push({
      id: g.id, type: "group", position: { x: b.x1 - pad, y: b.y1 - pad - 18 }, width: b.x2 - b.x1 + pad * 2, height: b.y2 - b.y1 + pad * 2 + 18,
      zIndex: -20000 + depth, selected: selected.has(g.id), draggable: canWrite && !g.locked, connectable: false, ariaLabel: `Group: ${g.name}`,
      data: { group: g, locked: g.locked } satisfies GroupData,
    });
  }
  return nodes;
}

export function buildEdges(doc: AxiomDocument, pageId: string, selected: Set<string>, issues: Map<string, number>, canWrite: boolean): Edge[] {
  const type = getDiagramType(doc.type);
  const hidden = hiddenLayers(doc);
  const locked=lockedLayers(doc);
  const placementOf = new Map<string, string>();
  for (const p of Object.values(doc.placements)) {
    if (p.pageId === pageId && !hidden.has(p.layerId) && !placementOf.has(p.entityId)) placementOf.set(p.entityId, p.id);
  }
  // Without ports, a route leaves and enters on the sides that face each other.
  const sides = (a: string, b: string): [string, string] => {
    const p = doc.placements[a]!;
    const q = doc.placements[b]!;
    const dx = q.x + q.w / 2 - (p.x + p.w / 2);
    const dy = q.y + q.h / 2 - (p.y + p.h / 2);
    if (Math.abs(dx) * 0.8 >= Math.abs(dy)) return dx >= 0 ? ["r", "l"] : ["l", "r"];
    return dy >= 0 ? ["b", "t"] : ["t", "b"];
  };
  const edges: Edge[] = [];
  for (const r of Object.values(doc.routes)) {
    if (r.pageId !== pageId || hidden.has(r.layerId)) continue;
    const rel = doc.relationships[r.relationshipId];
    if (!rel) continue;
    const source = placementOf.get(rel.source.entityId);
    const target = placementOf.get(rel.target.entityId);
    if (!source || !target) continue;
    const def = type ? relationshipTypeOf(type, rel.type) : undefined;
    edges.push({
      id: r.id, type: "route", source, target,
      sourceHandle: rel.source.portId ? `p:${rel.source.portId}` : doc.entities[rel.source.entityId]!.ports.length ? undefined : sides(source, target)[0],
      targetHandle: rel.target.portId ? `p:${rel.target.portId}` : doc.entities[rel.target.entityId]!.ports.length ? undefined : sides(source, target)[1],
      selected: selected.has(r.id), reconnectable: canWrite && !locked.has(r.layerId), ariaLabel: `${def?.name ?? rel.type} from ${doc.entities[rel.source.entityId]?.name} to ${doc.entities[rel.target.entityId]?.name}`,
      data: { editable: canWrite && !locked.has(r.layerId), route: r, relationship: rel, def, issues: issues.get(rel.id) ?? 0 } satisfies RouteData,
    });
  }
  return edges;
}

export function Canvas({ onViewport }: { onViewport?: (v: Viewport) => void }) {
  const { session, canWrite, pageId, selection, setSelection, notify, prefs, actions } = useEditor();
  const { doc } = useSnapshot();
  const { apply, operations } = useApply();
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const [quick, setQuick] = useState<null | { x: number; y: number; flow: { x: number; y: number }; from: { entityId: string; portId?: string } }>(null);

  const issues = useMemo(() => issueCounts(validateDocument(doc)), [doc]);
  const selectedNodes = useMemo(() => new Set(selection.nodes), [selection.nodes]);
  const selectedEdges = useMemo(() => new Set(selection.edges), [selection.edges]);
  const derived = useMemo(() => buildNodes(doc, pageId, selectedNodes, issues, canWrite), [doc, pageId, selectedNodes, issues, canWrite]);
  const edges = useMemo(() => buildEdges(doc, pageId, selectedEdges, issues, canWrite), [doc, pageId, selectedEdges, issues, canWrite]);

  // Live positions during a drag are local. They are committed as one command when the drag ends.
  const [guides,setGuides]=useState<Guides>({});
  const [nodes, setNodes] = useState<Node[]>(derived);
  useEffect(() => setNodes(derived), [derived]);
  // Selection follows only the select changes xyflow emits for user input (click, box select). Reacting to
  // onSelectionChange instead loops, because xyflow also reports selection while it syncs controlled props.
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const applySelect = useCallback((kind: "nodes" | "edges", changes: Array<{ type: string; id?: string; selected?: boolean }>) => {
    const select = changes.filter((c): c is { type: "select"; id: string; selected: boolean } => c.type === "select");
    if (!select.length) return;
    const current = selectionRef.current;
    const set = new Set(current[kind]);
    for (const c of select) { if (c.selected) set.add(c.id); else set.delete(c.id); }
    const list = [...set];
    if (list.join() === current[kind].join()) return;
    const next = { ...current, [kind]: list };
    selectionRef.current = next;
    setSelection(next);
  }, [setSelection]);
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    applySelect("nodes", changes);
    const live = changes.filter((c) => c.type === "position" || c.type === "dimensions");
    if (live.length) setNodes((ns) => applyNodeChanges(live, ns));
  }, [applySelect]);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => applySelect("edges", changes), [applySelect]);
  const [menu, setMenu] = useState<null | { x: number; y: number; kind: "node" | "edge" | "pane"; flow: { x: number; y: number } }>(null);
  const openMenu = useCallback((event: React.MouseEvent | MouseEvent, kind: "node" | "edge" | "pane", id?: string) => {
    event.preventDefault();
    const rect = wrapper.current!.getBoundingClientRect();
    const cur = selectionRef.current;
    if (kind === "node" && id && !cur.nodes.includes(id)) { selectionRef.current = { nodes: [id], edges: [] }; setSelection(selectionRef.current); }
    if (kind === "edge" && id && !cur.edges.includes(id)) { selectionRef.current = { nodes: [], edges: [id] }; setSelection(selectionRef.current); }
    setQuick(null);
    setMenu({ x: event.clientX - rect.left, y: event.clientY - rect.top, kind, flow: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) });
  }, [setSelection, flow]);

  const placementOf = useCallback((nodeId: string) => session.document.placements[nodeId], [session]);

  const onNodeDragStop = useCallback((_: unknown, _node: Node, dragged: Node[]) => {
    setGuides({});
    const current = session.document;
    const commands: unknown[] = [];
    const moveGroup = (groupId: string, dx: number, dy: number) => {
      const members = new Set<string>([groupId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const g of Object.values(current.groups)) if (g.parentId && members.has(g.parentId) && !members.has(g.id)) { members.add(g.id); grew = true; }
      }
      const ids = Object.values(current.placements).filter((p) => p.groupId && members.has(p.groupId) && !p.locked).map((p) => p.id);
      if (ids.length) commands.push({ op: "placement.move", ids, dx, dy });
      for (const a of Object.values(current.annotations)) if (a.groupId && members.has(a.groupId) && !a.locked) commands.push({ op: "annotation.update", id: a.id, patch: { x: a.x + dx, y: a.y + dy } });
    };
    for (const n of dragged) {
      const x = Math.round(n.position.x);
      const y = Math.round(n.position.y);
      const p = current.placements[n.id];
      if (p && (p.x !== x || p.y !== y)) commands.push({ op: "placement.update", id: n.id, patch: { x, y } });
      const a = current.annotations[n.id];
      if (a && (a.x !== x || a.y !== y)) commands.push({ op: "annotation.update", id: n.id, patch: { x, y } });
      const c = current.charts[n.id];
      if (c && (c.x !== x || c.y !== y)) commands.push({ op: "chart.update", id: n.id, patch: { x, y } });
      if (current.groups[n.id]) {
        const before = derived.find((d) => d.id === n.id);
        if (before) moveGroup(n.id, x - Math.round(before.position.x), y - Math.round(before.position.y));
      }
    }
    if (commands.length && !apply(commands, dragged.length > 1 ? `Move ${dragged.length} items` : "Move")) setNodes(derived);
  }, [session, apply, derived]);

  const isValidConnection = useCallback((c: Connection | Edge) => {
    const d = session.document;
    const a = d.entities[placementOf(c.source)?.entityId ?? ""];
    const b = d.entities[placementOf(c.target)?.entityId ?? ""];
    return Boolean(a && b && defaultRelationshipFor(d, a, b));
  }, [session, placementOf]);

  const onConnect = useCallback((c: Connection) => {
    const d = session.document;
    const a = d.entities[placementOf(c.source)?.entityId ?? ""];
    const b = d.entities[placementOf(c.target)?.entityId ?? ""];
    if (!a || !b) return;
    const rel = defaultRelationshipFor(d, a, b);
    if (!rel) return notify(`${a.name} cannot connect to ${b.name} in this diagram type.`, "error");
    operations([
      { op: "relationship.create", id: "$r", value: { type: rel.id, source: { entityId: a.id, ...(portOf(c.sourceHandle) ? { portId: portOf(c.sourceHandle) } : {}) }, target: { entityId: b.id, ...(portOf(c.targetHandle) ? { portId: portOf(c.targetHandle) } : {}) }, ...(rel.defaultAttrs ? { attrs: rel.defaultAttrs } : {}) } },
      { op: "route.create", value: { relationshipId: "$r", pageId, ...(rel.routing ? { routing: rel.routing } : {}) } },
    ], `Connect ${a.name} to ${b.name}`);
  }, [session, placementOf, operations, pageId, notify]);

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    if (state.isValid || !state.fromNode || !canWrite) return;
    const target = event.target as Element | null;
    if (!target?.classList?.contains("react-flow__pane")) return;
    const p = placementOf(state.fromNode.id);
    if (!p) return;
    const point = "changedTouches" in event ? event.changedTouches[0]! : (event as MouseEvent);
    const rect = wrapper.current!.getBoundingClientRect();
    setQuick({
      x: point.clientX - rect.left, y: point.clientY - rect.top, flow: flow.screenToFlowPosition({ x: point.clientX, y: point.clientY }),
      from: { entityId: p.entityId, ...(portOf(state.fromHandle?.id) ? { portId: portOf(state.fromHandle?.id) } : {}) },
    });
  }, [canWrite, placementOf, flow]);

  const onReconnect = useCallback((old: Edge, c: Connection) => {
    const d = session.document;
    const route = d.routes[old.id];
    const rel = route && d.relationships[route.relationshipId];
    if (!rel) return;
    const source = placementOf(c.source);
    const target = placementOf(c.target);
    if (!source || !target) return;
    const a = d.entities[source.entityId]!;
    const b = d.entities[target.entityId]!;
    const ok = checkConnection(d, rel.type, a, b, rel.id);
    if (!ok.ok) return notify(ok.message, "error");
    // The relationship keeps its id. Its route stays drawn because both new ends are on this page.
    apply([{ op: "relationship.update", id: rel.id, patch: {
      source: { entityId: a.id, ...(portOf(c.sourceHandle) ? { portId: portOf(c.sourceHandle) } : {}) },
      target: { entityId: b.id, ...(portOf(c.targetHandle) ? { portId: portOf(c.targetHandle) } : {}) },
    } }], "Reconnect");
  }, [session, placementOf, apply, notify]);

  const onDrop = useCallback((event: React.DragEvent) => {
    const typeId = event.dataTransfer.getData("application/x-axiom-type");
    if (!typeId) return;
    event.preventDefault();
    const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    operations(createElementOps(session.document, typeId, pageId, at), "Add element");
  }, [flow, operations, session, pageId]);

  const grid = doc.view.grid;
  return (
    <div className="canvas-wrap" ref={wrapper} onDragOver={(e) => { if (e.dataTransfer.types.includes("application/x-axiom-type")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }} onDrop={onDrop}>
      <MarkerDefs />
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={CANVAS_NODE_TYPES} edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onNodeDragStop={onNodeDragStop}
        onNodeDrag={(_,node,group)=>setGuides(group.length===1?guidesFor(node,derived,flow.getZoom()):{})}
        onConnect={onConnect} onConnectEnd={onConnectEnd} isValidConnection={isValidConnection} onReconnect={onReconnect}
        connectionMode={ConnectionMode.Loose} nodesConnectable={canWrite} nodesDraggable={canWrite} edgesReconnectable={canWrite}
        deleteKeyCode={null} selectionKeyCode="Shift" multiSelectionKeyCode={["Meta", "Control"]} selectionOnDrag={false}
        selectionMode={SelectionMode.Partial} panOnScroll zoomOnPinch panOnDrag={[0, 1]} selectNodesOnDrag={false}
        snapToGrid={grid.snap} snapGrid={[grid.size, grid.size]} minZoom={0.05} maxZoom={4} fitView fitViewOptions={{ padding: 0.2, maxZoom: 1.2 }}
        disableKeyboardA11y onlyRenderVisibleElements elevateEdgesOnSelect proOptions={{ hideAttribution: true }}
        onNodeContextMenu={(e, n) => openMenu(e, "node", n.id)} onEdgeContextMenu={(e, ed) => openMenu(e, "edge", ed.id)} onPaneContextMenu={(e) => openMenu(e, "pane")}
        onMoveEnd={(_, v) => onViewport?.(v)} onMoveStart={() => setMenu(null)} onPaneClick={() => { setQuick(null); setMenu(null); }}
        defaultEdgeOptions={{ type: "route" }} connectionRadius={28} colorMode="system"
        aria-label="Diagram canvas"
      >
        {grid.enabled && <Background variant={BackgroundVariant.Dots} gap={grid.size} size={1} className="ax-bg" />}
        {prefs.minimap && <MiniMap pannable zoomable className="ax-minimap" ariaLabel="Minimap" nodeStrokeWidth={1} maskColor="var(--ax-minimap-mask)" />}
        <Controls showInteractive={false} className="ax-controls" />
      </ReactFlow>
      {guides.x !== undefined && <div aria-hidden className="ax-guide" style={{left:guides.x*flow.getZoom()+flow.getViewport().x,top:0,height:"100%",width:1}}/>}
      {guides.y !== undefined && <div aria-hidden className="ax-guide" style={{top:guides.y*flow.getZoom()+flow.getViewport().y,left:0,width:"100%",height:1}}/>}
      {menu && <ContextMenu {...menu} actions={actions} onClose={() => setMenu(null)}
        onAdd={(typeId) => { const c = operations(createElementOps(session.document, typeId, pageId, menu.flow), "Add element"); if (c?.$newp) setSelection({ nodes: [c.$newp], edges: [] }); }} />}
      {quick && (
        <QuickCreate x={quick.x} y={quick.y} from={quick.from}
          onPick={(typeId) => { operations(createElementOps(session.document, typeId, pageId, quick.flow, quick.from), "Add connected element"); setQuick(null); }}
          onClose={() => setQuick(null)} />
      )}
    </div>
  );
}

const MENUS: Record<"node" | "edge" | "pane", Array<string | "-">> = {
  node: ["rename", "add-child", "copy", "cut", "duplicate", "-", "group", "ungroup", "front", "back", "lock", "layout-sel", "-", "delete"],
  edge: ["hide-route", "-", "delete"],
  pane: ["paste", "select-all", "-", "fit", "layout-layered", "-", "add-page"],
};

/** Right-click menu. Items run the same actions as the palette, so they share labels, shortcuts and rules. */
function ContextMenu({ x, y, kind, actions, onClose, onAdd }: {
  x: number; y: number; kind: "node" | "edge" | "pane"; actions: import("./CommandPalette").PaletteAction[]; onClose: () => void; onAdd: (typeId: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { doc } = useSnapshot();
  const { canWrite } = useEditor();
  const byId = new Map(actions.map((a) => [a.id, a]));
  const type = getDiagramType(doc.type);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as globalThis.Node)) onClose(); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [onClose]);
  const items = MENUS[kind].map((id) => (id === "-" ? "-" : byId.get(id))).filter(Boolean) as Array<"-" | NonNullable<ReturnType<typeof byId.get>>>;
  const move = (e: React.KeyboardEvent, step: number) => {
    const list = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLElement);
    list[(i + step + list.length) % list.length]?.focus();
    e.preventDefault();
  };
  return (
    <div ref={ref} role="menu" aria-label="Canvas actions" className="menu-list ctx-menu" style={{ left: x, top: y }}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowDown") move(e, 1); if (e.key === "ArrowUp") move(e, -1); }}>
      {kind === "pane" && canWrite && type && type.nodeTypes.slice(0, 4).map((n) => (
        <button key={n.id} type="button" role="menuitem" className="menu-item" onClick={() => { onClose(); onAdd(n.id); }}><span>Add {n.name.toLowerCase()}</span></button>
      ))}
      {kind === "pane" && canWrite && <div className="menu-sep" role="separator" />}
      {items.map((item, i) => item === "-"
        ? (i > 0 && items[i - 1] !== "-" ? <div key={i} className="menu-sep" role="separator" /> : null)
        : (
          <button key={item.id} type="button" role="menuitem" className={`menu-item${item.id === "delete" ? " danger" : ""}`} disabled={item.disabled}
            onClick={() => { onClose(); item.run(); }}>
            <span>{item.label}</span>{item.shortcut && <kbd className="menu-kbd">{item.shortcut}</kbd>}
          </button>
        ))}
    </div>
  );
}
