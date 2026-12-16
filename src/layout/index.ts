import type { AxiomDocument, LayoutConfig, Placement } from "../core/schema/document";

export type LayoutAlgorithm = LayoutConfig["algorithm"];

export interface LayoutRequest {
  pageId: string;
  /** Only these placements move. Empty or undefined means every unlocked placement on the page. */
  placementIds?: string[];
  config: LayoutConfig;
}

export interface LayoutResult {
  /** Commands that move placements. Apply them as one transaction so the layout is a single undo step. */
  commands: Array<{ op: "placement.update"; id: string; patch: { x: number; y: number } }>;
  moved: number;
  skippedLocked: number;
}

interface Box {
  id: string;
  w: number;
  h: number;
}

interface Graph {
  nodes: Box[];
  edges: Array<{ id: string; source: string; target: string }>;
  origin: { x: number; y: number };
  skippedLocked: number;
}

const DIRECTION = { down: "DOWN", right: "RIGHT", up: "UP", left: "LEFT" } as const;

function layerLocked(doc: AxiomDocument, layerId: string): boolean {
  return doc.layers.find((l) => l.id === layerId)?.locked ?? false;
}

/** The placements a layout may move, and the relationships between them as drawn on the page. */
export function layoutGraph(doc: AxiomDocument, request: LayoutRequest): Graph {
  const onPage = Object.values(doc.placements).filter((p) => p.pageId === request.pageId);
  const wanted = request.placementIds?.length ? new Set(request.placementIds) : null;
  const candidates = onPage.filter((p) => !wanted || wanted.has(p.id));
  const movable = candidates.filter((p) => !p.locked && !layerLocked(doc, p.layerId));
  const skippedLocked = candidates.length - movable.length;
  const byEntity = new Map<string, Placement>();
  for (const p of movable) if (!byEntity.has(p.entityId)) byEntity.set(p.entityId, p);
  const ids = new Set(movable.map((p) => p.id));
  const edges: Graph["edges"] = [];
  const seen = new Set<string>();
  for (const route of Object.values(doc.routes)) {
    if (route.pageId !== request.pageId) continue;
    const rel = doc.relationships[route.relationshipId];
    if (!rel) continue;
    const a = byEntity.get(rel.source.entityId);
    const b = byEntity.get(rel.target.entityId);
    if (!a || !b || a.id === b.id || !ids.has(a.id) || !ids.has(b.id)) continue;
    const key = `${a.id}>${b.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ id: route.id, source: a.id, target: b.id });
  }
  const origin = movable.length
    ? { x: Math.min(...movable.map((p) => p.x)), y: Math.min(...movable.map((p) => p.y)) }
    : { x: 0, y: 0 };
  return { nodes: movable.map((p) => ({ id: p.id, w: p.w, h: p.h })), edges, origin, skippedLocked };
}

type Positions = Map<string, { x: number; y: number }>;

/** Rows and columns in reading order, ordered so connected elements stay near each other. */
export function gridLayout(graph: Graph, spacing: number): Positions {
  const order = traversalOrder(graph);
  const cols = Math.max(1, Math.ceil(Math.sqrt(order.length)));
  const cellW = Math.max(...graph.nodes.map((n) => n.w), 1) + spacing;
  const cellH = Math.max(...graph.nodes.map((n) => n.h), 1) + spacing;
  const out: Positions = new Map();
  order.forEach((node, i) => out.set(node.id, { x: (i % cols) * cellW, y: Math.floor(i / cols) * cellH }));
  return out;
}

/** Elements on one circle, in traversal order. The radius keeps neighbours from overlapping. */
export function circularLayout(graph: Graph, spacing: number): Positions {
  const order = traversalOrder(graph);
  const out: Positions = new Map();
  if (order.length === 1) {
    out.set(order[0]!.id, { x: 0, y: 0 });
    return out;
  }
  const perimeter = order.reduce((sum, n) => sum + Math.max(n.w, n.h) + spacing, 0);
  const r = Math.max(perimeter / (2 * Math.PI), 120);
  order.forEach((node, i) => {
    const angle = (2 * Math.PI * i) / order.length - Math.PI / 2;
    out.set(node.id, { x: r + r * Math.cos(angle) - node.w / 2, y: r + r * Math.sin(angle) - node.h / 2 });
  });
  return out;
}

/** Breadth-first order from each component's best root, so related elements end up adjacent. */
export function traversalOrder(graph: Graph): Box[] {
  const indeg = new Map(graph.nodes.map((n) => [n.id, 0]));
  const next = new Map<string, string[]>(graph.nodes.map((n) => [n.id, []]));
  const undirected = new Map<string, string[]>(graph.nodes.map((n) => [n.id, []]));
  for (const e of graph.edges) {
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
    next.get(e.source)?.push(e.target);
    undirected.get(e.source)?.push(e.target);
    undirected.get(e.target)?.push(e.source);
  }
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const roots = [...graph.nodes].sort((a, b) => (indeg.get(a.id)! - indeg.get(b.id)!) || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  const order: Box[] = [];
  for (const root of roots) {
    if (seen.has(root.id)) continue;
    const queue = [root.id];
    seen.add(root.id);
    while (queue.length) {
      const id = queue.shift()!;
      order.push(byId.get(id)!);
      for (const n of [...(next.get(id) ?? []), ...(undirected.get(id) ?? [])]) {
        if (!seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
  }
  return order;
}

type ElkModule = { default: new () => { layout(graph: unknown): Promise<{ children?: Array<{ id: string; x?: number; y?: number }> }> } };
let elk: Promise<ElkModule> | null = null;
/** ELK is large, so it is imported on first use. The bundled build runs in-thread without a Worker. */
function loadElk(): Promise<ElkModule> {
  elk ??= import("elkjs/lib/elk.bundled.js") as unknown as Promise<ElkModule>;
  return elk;
}

const ELK_ALGORITHM: Record<string, string> = { layered: "layered", tree: "mrtree", radial: "radial", force: "force" };

async function elkLayout(graph: Graph, config: LayoutConfig): Promise<Positions> {
  const { default: ELK } = await loadElk();
  const engine = new ELK();
  const spacing = String(config.spacing);
  const result = await engine.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": ELK_ALGORITHM[config.algorithm] ?? "layered",
      "elk.direction": DIRECTION[config.direction],
      "elk.spacing.nodeNode": spacing,
      "elk.layered.spacing.nodeNodeBetweenLayers": String(config.spacing * 1.5),
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.separateConnectedComponents": "true",
      "elk.spacing.componentComponent": String(config.spacing * 2),
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.randomSeed": "7",
    },
    children: graph.nodes.map((n) => ({ id: n.id, width: n.w, height: n.h })),
    edges: graph.edges.map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  const out: Positions = new Map();
  for (const child of result.children ?? []) out.set(child.id, { x: child.x ?? 0, y: child.y ?? 0 });
  return out;
}

/**
 * Computes a layout for the page or selection. Locked placements and placements on locked layers stay where they
 * are. The result is anchored at the moved set's original top-left corner, so a layout never jumps across the page.
 */
export async function computeLayout(doc: AxiomDocument, request: LayoutRequest): Promise<LayoutResult> {
  const graph = layoutGraph(doc, request);
  if (graph.nodes.length === 0) return { commands: [], moved: 0, skippedLocked: graph.skippedLocked };
  const { config } = request;
  const positions =
    config.algorithm === "grid" ? gridLayout(graph, config.spacing)
    : config.algorithm === "circular" ? circularLayout(graph, config.spacing)
    : await elkLayout(graph, config);
  const minX = Math.min(...[...positions.values()].map((p) => p.x));
  const minY = Math.min(...[...positions.values()].map((p) => p.y));
  const commands: LayoutResult["commands"] = [];
  for (const node of graph.nodes) {
    const p = positions.get(node.id);
    if (!p) continue;
    const x = Math.round(graph.origin.x + p.x - minX);
    const y = Math.round(graph.origin.y + p.y - minY);
    const current = doc.placements[node.id]!;
    if (current.x !== x || current.y !== y) commands.push({ op: "placement.update", id: node.id, patch: { x, y } });
  }
  return { commands, moved: commands.length, skippedLocked: graph.skippedLocked };
}

/** Counts overlapping pairs of placements on a page. Used by tests and the layout recommendation. */
export function overlaps(doc: AxiomDocument, pageId: string): number {
  const list = Object.values(doc.placements).filter((p) => p.pageId === pageId);
  let count = 0;
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i]!;
      const b = list[j]!;
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) count += 1;
    }
  }
  return count;
}
