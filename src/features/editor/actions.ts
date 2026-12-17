import { defaultRelationshipFor, getDiagramType, nodeTypeOf, relationshipTypeOf } from "../../diagram-types/registry";
import type { AxiomDocument, Placement } from "../../core/schema/document";
import type { Operation } from "../../core/commands/operations";

/** Element ids on the canvas are the ids of placements, annotations, charts and groups. Edge ids are route ids. */
export interface Selection {
  nodes: string[];
  edges: string[];
}

export const EMPTY_SELECTION: Selection = { nodes: [], edges: [] };

const kindOf = (id: string) => id.slice(0, 3);

/**
 * Delete from the canvas. A placement is removed, and its element goes too when this was its last placement.
 * A route removes its relationship when this was the relationship's only drawing; otherwise only the drawing goes.
 */
export function deleteSelection(doc: AxiomDocument, sel: Selection): unknown[] {
  const commands: unknown[] = [];
  const locked = new Set(doc.layers.filter(l => l.locked).map(l => l.id));
  const editable = new Set(sel.nodes.filter(id => {
    const item = doc.placements[id] ?? doc.annotations[id] ?? doc.charts[id];
    return item ? !locked.has(item.layerId) && !("locked" in item && item.locked) : !doc.groups[id]?.locked;
  }));
  const edges = new Set(sel.edges.filter(id => !locked.has(doc.routes[id]?.layerId ?? "")));
  const removedEntities = new Set<string>();
  for (const id of editable) {
    const kind = kindOf(id);
    if (kind === "plc") {
      const p = doc.placements[id];
      if (!p || p.locked) continue;
      const others = Object.values(doc.placements).filter((o) => o.entityId === p.entityId && o.id !== id && !editable.has(o.id));
      if (others.length === 0) {
        if (!removedEntities.has(p.entityId)) commands.push({ op: "entity.delete", id: p.entityId, cascade: true });
        removedEntities.add(p.entityId);
      } else commands.push({ op: "placement.delete", id });
    } else if (kind === "ann" && doc.annotations[id] && !doc.annotations[id]!.locked) commands.push({ op: "annotation.delete", id });
    else if (kind === "cht" && doc.charts[id]) commands.push({ op: "chart.delete", id });
    else if (kind === "grp" && doc.groups[id] && !doc.groups[id]!.locked) commands.push({ op: "group.delete", id });
  }
  const removedRels = new Set<string>();
  for (const id of edges) {
    const r = doc.routes[id];
    if (!r) continue;
    const rel = doc.relationships[r.relationshipId];
    if (!rel || removedEntities.has(rel.source.entityId) || removedEntities.has(rel.target.entityId)) continue;
    const otherRoutes = Object.values(doc.routes).filter((o) => o.relationshipId === r.relationshipId && o.id !== id && !edges.has(o.id));
    if (otherRoutes.length === 0) {
      if (!removedRels.has(rel.id)) commands.push({ op: "relationship.delete", id: rel.id });
      removedRels.add(rel.id);
    } else commands.push({ op: "route.delete", id });
  }
  return commands;
}

/** A self-contained copy of the selection: elements, their placements and the relationships among them. */
export interface ClipboardData {
  format: "axiom.clipboard";
  version: 1;
  docType: string;
  entities: AxiomDocument["entities"][string][];
  placements: Placement[];
  relationships: AxiomDocument["relationships"][string][];
  annotations: AxiomDocument["annotations"][string][];
}

export function copySelection(doc: AxiomDocument, sel: Selection): ClipboardData | null {
  const placements = sel.nodes.map((id) => doc.placements[id]).filter((p): p is Placement => Boolean(p));
  const annotations = sel.nodes.map((id) => doc.annotations[id]).filter(Boolean) as ClipboardData["annotations"];
  if (!placements.length && !annotations.length) return null;
  const entityIds = new Set(placements.map((p) => p.entityId));
  const relationships = Object.values(doc.relationships).filter((r) => entityIds.has(r.source.entityId) && entityIds.has(r.target.entityId));
  return {
    format: "axiom.clipboard", version: 1, docType: doc.type,
    entities: [...entityIds].map((id) => doc.entities[id]!).filter(Boolean), placements, relationships, annotations,
  };
}

/** Operations that paste clipboard data as new elements, offset from the originals. Each copy is independent. */
/** The temporary reference a pasted copy of `id` gets. Look it up in the batch result to find the new id. */
export const clipRef = (id: string) => `$${id.replace(/[^A-Za-z0-9]/g, "")}`.slice(0, 32);

export function pasteOperations(doc: AxiomDocument, data: ClipboardData, pageId: string, offset = 32): Operation[] {
  if (data.format !== "axiom.clipboard" || data.version !== 1) return [];
  const type = getDiagramType(doc.type);
  const ops: Operation[] = [];
  const ref = clipRef;
  const allowed = new Set(data.entities.filter((e) => type && nodeTypeOf(type, e.type)).map((e) => e.id));
  for (const e of data.entities) {
    if (!allowed.has(e.id)) continue;
    ops.push({
      op: "entity.create", id: ref(e.id),
      value: { type: e.type, name: e.name, ...(e.description ? { description: e.description } : {}), attrs: e.attrs, ports: e.ports.map((p) => ({ id: ref(p.id), name: p.name, direction: p.direction, ...(p.dataType ? { dataType: p.dataType } : {}) })) },
    });
  }
  for (const p of data.placements) {
    if (!allowed.has(p.entityId)) continue;
    ops.push({ op: "placement.create", id: ref(p.id), value: { entityId: ref(p.entityId), pageId, x: p.x + offset, y: p.y + offset, w: p.w, h: p.h, style: p.style } });
  }
  for (const r of data.relationships) {
    if (!allowed.has(r.source.entityId) || !allowed.has(r.target.entityId) || !type || !relationshipTypeOf(type, r.type)) continue;
    const end = (e: typeof r.source) => ({ entityId: ref(e.entityId), ...(e.portId ? { portId: ref(e.portId) } : {}) });
    ops.push({ op: "relationship.create", id: ref(r.id), value: { type: r.type, source: end(r.source), target: end(r.target), direction: r.direction, ...(r.label ? { label: r.label } : {}), attrs: r.attrs } });
    ops.push({ op: "route.create", value: { relationshipId: ref(r.id), pageId } });
  }
  for (const a of data.annotations) {
    ops.push({ op: "annotation.create", id: ref(a.id), value: { kind: a.kind, x: a.x + offset, y: a.y + offset, w: a.w, h: a.h, ...(a.text ? { text: a.text } : {}), style: a.style, pageId } });
  }
  return ops;
}

export function zOrder(doc: AxiomDocument, sel: Selection, direction: "front" | "back" | "forward" | "backward"): unknown[] {
  const page = sel.nodes.map((id) => doc.placements[id]?.pageId ?? doc.annotations[id]?.pageId).find(Boolean);
  if (!page) return [];
  const items = [
    ...Object.values(doc.placements).filter((p) => p.pageId === page).map((p) => ({ id: p.id, z: p.z, op: "placement.update" })),
    ...Object.values(doc.annotations).filter((a) => a.pageId === page).map((a) => ({ id: a.id, z: a.z, op: "annotation.update" })),
  ].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
  const chosen = new Set(sel.nodes);
  let order = items.map((i) => i.id);
  if (direction === "front") order = [...order.filter((id) => !chosen.has(id)), ...order.filter((id) => chosen.has(id))];
  else if (direction === "back") order = [...order.filter((id) => chosen.has(id)), ...order.filter((id) => !chosen.has(id))];
  else {
    const step = direction === "forward" ? 1 : -1;
    const idx = (direction === "forward" ? [...order].reverse() : order).filter((id) => chosen.has(id));
    for (const id of idx) {
      const i = order.indexOf(id);
      const j = i + step;
      if (j < 0 || j >= order.length || chosen.has(order[j]!)) continue;
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  return order.flatMap((id, z) => (byId.get(id)!.z === z ? [] : [{ op: byId.get(id)!.op, id, patch: { z } }]));
}

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom" | "distribute-x" | "distribute-y";

export function align(doc: AxiomDocument, sel: Selection, how: Alignment): unknown[] {
  const items = sel.nodes.map((id) => doc.placements[id]).filter((p): p is Placement => Boolean(p) && !p!.locked);
  if (items.length < 2) return [];
  const minX = Math.min(...items.map((p) => p.x));
  const maxX = Math.max(...items.map((p) => p.x + p.w));
  const minY = Math.min(...items.map((p) => p.y));
  const maxY = Math.max(...items.map((p) => p.y + p.h));
  const out: unknown[] = [];
  const set = (p: Placement, patch: { x?: number; y?: number }) => {
    const x = Math.round(patch.x ?? p.x);
    const y = Math.round(patch.y ?? p.y);
    if (x !== p.x || y !== p.y) out.push({ op: "placement.update", id: p.id, patch: { x, y } });
  };
  if (how === "distribute-x" || how === "distribute-y") {
    if (items.length < 3) return [];
    const horizontal = how === "distribute-x";
    const sorted = [...items].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
    const total = sorted.reduce((s, p) => s + (horizontal ? p.w : p.h), 0);
    const gap = ((horizontal ? maxX - minX : maxY - minY) - total) / (sorted.length - 1);
    let cursor = horizontal ? minX : minY;
    for (const p of sorted) {
      set(p, horizontal ? { x: cursor } : { y: cursor });
      cursor += (horizontal ? p.w : p.h) + gap;
    }
    return out;
  }
  for (const p of items) {
    if (how === "left") set(p, { x: minX });
    if (how === "right") set(p, { x: maxX - p.w });
    if (how === "center") set(p, { x: (minX + maxX) / 2 - p.w / 2 });
    if (how === "top") set(p, { y: minY });
    if (how === "bottom") set(p, { y: maxY - p.h });
    if (how === "middle") set(p, { y: (minY + maxY) / 2 - p.h / 2 });
  }
  return out;
}

/** Wraps the selected placements and annotations in a new group. */
export function groupSelection(doc: AxiomDocument, sel: Selection, name = "Group"): Operation[] {
  const members = sel.nodes.filter((id) => doc.placements[id] || doc.annotations[id]);
  if (members.length < 2) return [];
  const pageId = doc.placements[members[0]!]?.pageId ?? doc.annotations[members[0]!]!.pageId;
  const ops: Operation[] = [{ op: "group.create", id: "$group", value: { name, pageId } }];
  for (const id of members) ops.push({ op: doc.placements[id] ? "placement.update" : "annotation.update", id, patch: { groupId: "$group" } });
  return ops;
}

/**
 * The free top-left position nearest to `x, y` for a box of `w × h` on the page, searched on rings of grid steps.
 * Falls back to `x, y` when the neighbourhood is full.
 */
export function freeSpot(doc: AxiomDocument, pageId: string, x: number, y: number, w: number, h: number, gap = 24): { x: number; y: number } {
  const boxes = [...Object.values(doc.placements), ...Object.values(doc.annotations)].filter((b) => b.pageId === pageId);
  const free = (px: number, py: number) => boxes.every((b) => px + w + gap <= b.x || b.x + b.w + gap <= px || py + h + gap <= b.y || b.y + b.h + gap <= py);
  if (free(x, y)) return { x, y };
  const step = Math.max(24, Math.round(Math.min(w, h) / 2));
  for (let ring = 1; ring <= 30; ring += 1) {
    let best: { x: number; y: number; d: number } | null = null;
    for (let i = -ring; i <= ring; i += 1) {
      for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]] as const) {
        const px = x + dx * step;
        const py = y + dy * step;
        const d = Math.hypot(dx, dy);
        if ((!best || d < best.d) && free(px, py)) best = { x: px, y: py, d };
      }
    }
    if (best) return { x: Math.round(best.x), y: Math.round(best.y) };
  }
  return { x, y };
}

/**
 * Operations that create an element of `typeId`, place it, and optionally connect it from `from`.
 * With `avoidOverlap`, the element moves to the nearest free spot instead of covering another one.
 */
export function createElementOps(doc: AxiomDocument, typeId: string, pageId: string, at: { x: number; y: number }, from?: { entityId: string; portId?: string }, avoidOverlap = false): Operation[] {
  const type = getDiagramType(doc.type);
  const def = type && nodeTypeOf(type, typeId);
  if (!def) return [];
  const count = Object.values(doc.entities).filter((e) => e.type === typeId).length + 1;
  const { w, h } = def.defaultSize;
  const corner = { x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2) };
  const pos = avoidOverlap ? freeSpot(doc, pageId, corner.x, corner.y, w, h) : corner;
  const ops: Operation[] = [
    { op: "entity.create", id: "$new", value: { type: typeId, name: `${def.name} ${count}`, ...(def.defaultAttrs ? { attrs: def.defaultAttrs } : {}) } },
    { op: "placement.create", id: "$newp", value: { entityId: "$new", pageId, x: pos.x, y: pos.y } },
  ];
  if (from) {
    const source = doc.entities[from.entityId];
    const probe = { id: "ent_probeprobepr", type: typeId, name: def.name, ports: [], attrs: {} };
    const rel = source && defaultRelationshipFor(doc, source, probe);
    if (rel) {
      ops.push({ op: "relationship.create", id: "$rel", value: { type: rel.id, source: from, target: { entityId: "$new" }, ...(rel.defaultAttrs ? { attrs: rel.defaultAttrs } : {}) } });
      ops.push({ op: "route.create", value: { relationshipId: "$rel", pageId, ...(rel.routing ? { routing: rel.routing } : {}) } });
    }
  }
  return ops;
}

/** Elements matching a search, across all pages, for "jump to element". */
export function searchElements(doc: AxiomDocument, query: string, limit = 30) {
  const q = query.trim().toLowerCase();
  const out: Array<{ entityId: string; name: string; type: string; placementId?: string; pageId?: string }> = [];
  for (const e of Object.values(doc.entities)) {
    const hay = `${e.name} ${e.type} ${e.description ?? ""}`.toLowerCase();
    if (q && !hay.includes(q)) continue;
    const p = Object.values(doc.placements).find((x) => x.entityId === e.id);
    out.push({ entityId: e.id, name: e.name, type: e.type, placementId: p?.id, pageId: p?.pageId });
    if (out.length >= limit) break;
  }
  return out;
}
