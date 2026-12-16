import type { Operation } from "../core/commands/operations";
import type { AxiomDocument, Entity, Relationship } from "../core/schema/document";
import type { Issue } from "../core/validation/issues";

/** A template element: a temporary reference, a type, a name and a position. */
export interface TNode {
  ref: string;
  type: string;
  name: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  attrs?: Record<string, unknown>;
  description?: string;
}

/** A template relationship between two template elements. */
export interface TEdge {
  type: string;
  from: string;
  to: string;
  label?: string;
  attrs?: Record<string, unknown>;
  direction?: "forward" | "both" | "none";
  routing?: "straight" | "curved" | "orthogonal";
}

/**
 * Operations for a template: every element is created and placed, every relationship is created and drawn.
 * They go through the same command engine as an edit, so a template can never build an invalid document.
 */
export function buildTemplate(nodes: TNode[], edges: TEdge[] = []): Operation[] {
  const ops: Operation[] = [];
  for (const n of nodes) {
    ops.push({ op: "entity.create", id: n.ref, value: { type: n.type, name: n.name, ...(n.attrs ? { attrs: n.attrs } : {}), ...(n.description ? { description: n.description } : {}) } });
    ops.push({ op: "placement.create", value: { entityId: n.ref, x: n.x, y: n.y, ...(n.w ? { w: n.w } : {}), ...(n.h ? { h: n.h } : {}) } });
  }
  edges.forEach((e, i) => {
    const ref = `$e${i}`;
    ops.push({
      op: "relationship.create", id: ref,
      value: { type: e.type, source: { entityId: e.from }, target: { entityId: e.to }, ...(e.label ? { label: e.label } : {}), ...(e.attrs ? { attrs: e.attrs } : {}), ...(e.direction ? { direction: e.direction } : {}) },
    });
    ops.push({ op: "route.create", value: { relationshipId: ref, ...(e.routing ? { routing: e.routing } : {}) } });
  });
  return ops;
}

// ── reading the model ──

export const entitiesOf = (doc: AxiomDocument, ...types: string[]): Entity[] =>
  Object.values(doc.entities).filter((e) => types.length === 0 || types.includes(e.type));

export const relationshipsOf = (doc: AxiomDocument, ...types: string[]): Relationship[] =>
  Object.values(doc.relationships).filter((r) => types.length === 0 || types.includes(r.type));

export function outgoing(doc: AxiomDocument, entityId: string, ...types: string[]): Relationship[] {
  return relationshipsOf(doc, ...types).filter((r) => r.source.entityId === entityId);
}

export function incoming(doc: AxiomDocument, entityId: string, ...types: string[]): Relationship[] {
  return relationshipsOf(doc, ...types).filter((r) => r.target.entityId === entityId);
}

/** Entities reachable from `starts` along relationships of the given types, following their direction. */
export function reachable(doc: AxiomDocument, starts: string[], ...types: string[]): Set<string> {
  const next = new Map<string, string[]>();
  for (const r of relationshipsOf(doc, ...types)) {
    next.set(r.source.entityId, [...(next.get(r.source.entityId) ?? []), r.target.entityId]);
    if (r.direction === "both") next.set(r.target.entityId, [...(next.get(r.target.entityId) ?? []), r.source.entityId]);
  }
  const seen = new Set(starts);
  const queue = [...starts];
  while (queue.length) {
    for (const n of next.get(queue.shift()!) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return seen;
}

/** One cycle along relationships of the given types, as entity ids, or null. */
export function findCycle(doc: AxiomDocument, ...types: string[]): string[] | null {
  const next = new Map<string, string[]>();
  for (const r of relationshipsOf(doc, ...types)) next.set(r.source.entityId, [...(next.get(r.source.entityId) ?? []), r.target.entityId]);
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 1);
    stack.push(id);
    for (const n of next.get(id) ?? []) {
      if (state.get(n) === 1) return stack.slice(stack.indexOf(n));
      if (!state.has(n)) { const found = visit(n); if (found) return found; }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const id of next.keys()) if (!state.has(id)) { const found = visit(id); if (found) return found; }
  return null;
}

/** Whether adding source → target along `types` would close a cycle. */
export function wouldCycle(doc: AxiomDocument, sourceId: string, targetId: string, ...types: string[]): boolean {
  return sourceId === targetId || reachable(doc, [targetId], ...types).has(sourceId);
}

export const names = (ids: string[], doc: AxiomDocument) => ids.map((id) => doc.entities[id]?.name ?? id).join(" → ");

/** Elements of the same types that share a name, reported once per extra copy. */
export function duplicateNames(doc: AxiomDocument, code: string, label: string, ...types: string[]): Issue[] {
  const seen = new Map<string, string>();
  const out: Issue[] = [];
  for (const e of entitiesOf(doc, ...types)) {
    const key = e.name.trim().toLowerCase();
    if (seen.has(key)) out.push({ code, severity: "error", kind: "entity", elementId: e.id, message: `Two ${label} are named "${e.name}".`, suggestion: "Rename one of them." });
    else seen.set(key, e.id);
  }
  return out;
}

type Rec = Record<string, unknown>;
export const listAttr = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => Boolean(x) && typeof x === "object" && !Array.isArray(x)) : []);
export const strAttr = (v: unknown): string => (typeof v === "string" ? v : "");

/** Height for a compartment element: a header plus rows of `row` pixels, within sensible bounds. */
export function rowsHeight(rows: number, sections = 1, header = 34, row = 18): number {
  return Math.min(1200, Math.max(56, header + sections * 8 + Math.max(1, rows) * row));
}
