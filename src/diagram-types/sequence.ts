import type { AxiomDocument, Entity, Relationship } from "../core/schema/document";
import type { Issue } from "../core/validation/issues";
import type { Operation } from "../core/commands/operations";
import { entitiesOf } from "./helpers";
import type { DiagramType } from "./registry";

export const LIFELINES = ["participant", "actor", "boundary", "control", "store"] as const;
export const MESSAGES = ["sync", "async", "reply", "create"] as const;
export const FRAGMENT_KINDS = ["alt", "opt", "loop", "par", "critical", "break"] as const;

const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Lifelines ordered left to right by their first placement on the page. */
export function lifelinesOf(doc: AxiomDocument, pageId: string): Array<{ entity: Entity; placementId: string; x: number }> {
  const out: Array<{ entity: Entity; placementId: string; x: number }> = [];
  const seen = new Set<string>();
  for (const p of Object.values(doc.placements)) {
    const e = doc.entities[p.entityId];
    if (p.pageId !== pageId || !e || !(LIFELINES as readonly string[]).includes(e.type) || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push({ entity: e, placementId: p.id, x: p.x });
  }
  return out.sort((a, b) => a.x - b.x || a.entity.id.localeCompare(b.entity.id));
}

/** Messages drawn on the page, in order. Ties keep a stable order by id. */
export function messagesOf(doc: AxiomDocument, pageId: string): Array<{ rel: Relationship; routeId: string; order: number }> {
  const out: Array<{ rel: Relationship; routeId: string; order: number }> = [];
  for (const r of Object.values(doc.routes)) {
    const rel = doc.relationships[r.relationshipId];
    if (r.pageId !== pageId || !rel || !(MESSAGES as readonly string[]).includes(rel.type)) continue;
    out.push({ rel, routeId: r.id, order: num(rel.attrs.order, 0) });
  }
  return out.sort((a, b) => a.order - b.order || a.rel.id.localeCompare(b.rel.id));
}

/** Combined fragments on the page, outermost first. `from` and `to` are 1-based message positions. */
export function fragmentsOf(doc: AxiomDocument, pageId: string) {
  return Object.values(doc.placements).flatMap((p) => {
    const e = doc.entities[p.entityId];
    if (p.pageId !== pageId || e?.type !== "fragment") return [];
    return [{ entity: e, placementId: p.id, from: num(e.attrs.from, 1), to: num(e.attrs.to, 1), kind: typeof e.attrs.kind === "string" ? e.attrs.kind : "alt", condition: typeof e.attrs.condition === "string" ? e.attrs.condition : "", elseFrom: num(e.attrs.elseFrom, 0) }];
  }).sort((a, b) => a.from - b.from || b.to - a.to);
}

/** Operations that rewrite message orders to 1, 2, 3… in the given sequence of relationship ids. */
export function renumber(doc: AxiomDocument, relIds: string[]): unknown[] {
  return relIds.flatMap((id, i) => {
    const rel = doc.relationships[id];
    return rel && rel.attrs.order !== i + 1 ? [{ op: "relationship.update", id, patch: { attrs: { ...rel.attrs, order: i + 1 } } }] : [];
  });
}

const msg = (from: string, to: string, type: string, label: string, order: number): Operation[] => [
  { op: "relationship.create", id: `$m${order}`, value: { type, source: { entityId: from }, target: { entityId: to }, label, attrs: { order } } },
  { op: "route.create", value: { relationshipId: `$m${order}`, routing: "straight" } },
];
const lifeline = (ref: string, type: string, name: string, i: number): Operation[] => [
  { op: "entity.create", id: ref, value: { type, name } },
  { op: "placement.create", value: { entityId: ref, x: i * 200, y: 0 } },
];

/** Sequence diagrams: lifelines in order across, messages in order down, and combined fragments. */
export const sequenceType: DiagramType = {
  id: "sequence",
  name: "Sequence",
  category: "Software",
  description: "Participants exchanging ordered messages, with replies, activations and alt, opt and loop fragments.",
  view: "sequence",
  nodeTypes: [
    { id: "participant", name: "Participant", category: "Lifelines", defaultSize: { w: 140, h: 44 }, shape: "rect", keywords: ["object", "service", "component"] },
    { id: "actor", name: "Actor", category: "Lifelines", defaultSize: { w: 140, h: 44 }, shape: "actor", keywords: ["user", "person"] },
    { id: "boundary", name: "Boundary", category: "Lifelines", defaultSize: { w: 140, h: 44 }, shape: "rounded", badge: "UI", keywords: ["interface", "screen"] },
    { id: "control", name: "Controller", category: "Lifelines", defaultSize: { w: 140, h: 44 }, shape: "rounded", badge: "CTL", keywords: ["logic"] },
    { id: "store", name: "Data store", category: "Lifelines", defaultSize: { w: 140, h: 44 }, shape: "cylinder", keywords: ["database", "entity"] },
    { id: "fragment", name: "Fragment", category: "Fragments", description: "A box around a range of messages: alt, opt, loop, par, critical or break.", defaultSize: { w: 160, h: 40 }, shape: "frame",
      defaultAttrs: { kind: "opt", condition: "", from: 1, to: 1, elseFrom: 0 },
      fields: [
        { key: "kind", label: "Kind", kind: "select", options: FRAGMENT_KINDS },
        { key: "condition", label: "Guard", kind: "text", placeholder: "[condition]" },
        { key: "from", label: "First message", kind: "number" },
        { key: "to", label: "Last message", kind: "number" },
        { key: "elseFrom", label: "Else starts at message (alt only, 0 for none)", kind: "number" },
        { key: "elseCondition", label: "Else guard", kind: "text" },
      ] },
  ],
  relationshipTypes: [
    { id: "sync", name: "Synchronous call", defaultDirection: "forward", sources: [...LIFELINES], targets: [...LIFELINES], allowSelf: true, allowParallel: true, markerEnd: "arrow", routing: "straight",
      fields: [{ key: "order", label: "Order", kind: "number" }] },
    { id: "async", name: "Asynchronous message", defaultDirection: "forward", sources: [...LIFELINES], targets: [...LIFELINES], allowSelf: true, allowParallel: true, markerEnd: "open", routing: "straight",
      fields: [{ key: "order", label: "Order", kind: "number" }] },
    { id: "reply", name: "Reply", defaultDirection: "forward", sources: [...LIFELINES], targets: [...LIFELINES], allowSelf: false, allowParallel: true, line: "dashed", markerEnd: "open", routing: "straight",
      fields: [{ key: "order", label: "Order", kind: "number" }] },
    { id: "create", name: "Create", defaultDirection: "forward", sources: [...LIFELINES], targets: [...LIFELINES], allowSelf: false, allowParallel: false, line: "dashed", markerEnd: "open", routing: "straight", stereotype: "create",
      fields: [{ key: "order", label: "Order", kind: "number" }] },
  ],
  validators: [
    (doc) => {
      const issues: Issue[] = [];
      for (const page of doc.pages) {
        const messages = messagesOf(doc, page.id);
        const orders = messages.map((m) => m.order);
        const dup = orders.find((o, i) => orders.indexOf(o) !== i);
        if (dup !== undefined) issues.push({ code: "sequence.order-tie", severity: "info", kind: "page", elementId: page.id, message: `Two messages on ${page.name} share position ${dup}.`, suggestion: "Use Move up or Move down to set the order." });
        // A reply answers an earlier synchronous call in the opposite direction. Branches of an alt fragment may
        // each reply to the same call, so a call is not consumed by its first reply.
        const open: string[] = [];
        for (const m of messages) {
          const key = `${m.rel.source.entityId}>${m.rel.target.entityId}`;
          if (m.rel.type === "sync" && m.rel.source.entityId !== m.rel.target.entityId) open.push(key);
          if (m.rel.type === "reply") {
            const at = open.lastIndexOf(`${m.rel.target.entityId}>${m.rel.source.entityId}`);
            if (at < 0) issues.push({ code: "sequence.orphan-reply", severity: "warning", kind: "relationship", elementId: m.rel.id, message: `The reply from ${doc.entities[m.rel.source.entityId]?.name} has no earlier call to answer.`, suggestion: "Add the call first, or change this to an asynchronous message." });
          }
        }
        for (const f of fragmentsOf(doc, page.id)) {
          if (f.from > f.to) issues.push({ code: "sequence.fragment-range", severity: "error", kind: "entity", elementId: f.entity.id, message: `Fragment "${f.entity.name}" starts after it ends.`, suggestion: "Set the first message before the last." });
          else if (f.to > messages.length) issues.push({ code: "sequence.fragment-beyond", severity: "warning", kind: "entity", elementId: f.entity.id, message: `Fragment "${f.entity.name}" ends at message ${f.to}, but there are ${messages.length}.` });
          if (f.kind === "alt" && f.elseFrom && (f.elseFrom <= f.from || f.elseFrom > f.to)) issues.push({ code: "sequence.else-range", severity: "warning", kind: "entity", elementId: f.entity.id, message: `The else part of "${f.entity.name}" is outside the fragment.` });
        }
      }
      for (const e of entitiesOf(doc, ...LIFELINES)) {
        if (!Object.values(doc.relationships).some((r) => r.source.entityId === e.id || r.target.entityId === e.id)) issues.push({ code: "sequence.silent", severity: "info", kind: "entity", elementId: e.id, message: `"${e.name}" sends and receives no messages.` });
      }
      return issues;
    },
  ],
  defaultLayout: { algorithm: "grid", direction: "right", spacing: 60 },
  exports: ["mermaid", "plantuml"],
  templates: [
    { id: "blank", name: "Blank sequence diagram", description: "An empty page.", build: () => [] },
    {
      id: "checkout", name: "Checkout", description: "A browser, API, payment provider and database, with an alternative for a declined card.",
      build: () => [
        ...lifeline("$u", "actor", "Shopper", 0), ...lifeline("$w", "boundary", "Web app", 1), ...lifeline("$a", "control", "Orders API", 2),
        ...lifeline("$p", "participant", "Payments", 3), ...lifeline("$d", "store", "Database", 4),
        ...msg("$u", "$w", "sync", "Place order", 1), ...msg("$w", "$a", "sync", "POST /orders", 2), ...msg("$a", "$d", "sync", "insert order", 3),
        ...msg("$d", "$a", "reply", "order id", 4), ...msg("$a", "$p", "sync", "charge(card, amount)", 5), ...msg("$p", "$a", "reply", "approved", 6),
        ...msg("$p", "$a", "reply", "declined", 7), ...msg("$a", "$w", "reply", "201 Created", 8), ...msg("$w", "$u", "reply", "Confirmation", 9),
        { op: "entity.create", id: "$f", value: { type: "fragment", name: "Card result", attrs: { kind: "alt", condition: "card approved", from: 6, to: 7, elseFrom: 7, elseCondition: "declined" } } },
        { op: "placement.create", value: { entityId: "$f", x: 0, y: 80 } },
      ],
    },
  ],
};
