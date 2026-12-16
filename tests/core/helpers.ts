import { registerBuiltInTypes } from "../../src/diagram-types/generic";
import { createDocument } from "../../src/core/document-model/create";
import { applyBatch, type BatchRequest } from "../../src/core/commands/batch";
import { transact } from "../../src/core/commands/transaction";
import { sequentialIdGen } from "../../src/core/schema/ids";
import type { AxiomDocument } from "../../src/core/schema/document";

registerBuiltInTypes();

export const NOW = "2026-12-16T10:00:00.000Z";
export const now = () => NOW;

export function freshDoc(title = "Test") {
  const ids = sequentialIdGen(1000);
  return { doc: createDocument({ type: "generic", title, ids, now }), ids };
}

export function run(doc: AxiomDocument, commands: unknown[], ids = sequentialIdGen(5000)) {
  return transact(doc, commands, { ids, now });
}

export function batch(doc: AxiomDocument, request: BatchRequest, ids = sequentialIdGen(9000)) {
  return applyBatch(doc, request, { ids, now });
}

/** Builds a document with `count` elements in a row, each linked to the next. Splits into several batches. */
export function chain(count: number, title = "Chain") {
  const { doc: start, ids } = freshDoc(title);
  let doc = start;
  const created = new Map<number, { e: string; r?: string }>();
  for (let from = 0; from < count; from += 100) {
    const ops: unknown[] = [];
    for (let i = from; i < Math.min(count, from + 100); i += 1) {
      ops.push({ op: "entity.create", id: `$e${i}`, value: { type: "node", name: `Element ${i}`, attrs: { index: i } } });
      ops.push({ op: "placement.create", value: { entityId: `$e${i}`, x: i * 200, y: (i % 5) * 100 } });
    }
    const out = applyBatch(doc, { operations: ops }, { ids, now });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    doc = out.doc;
    for (let i = from; i < Math.min(count, from + 100); i += 1) created.set(i, { e: out.created[`$e${i}`]! });
  }
  for (let from = 1; from < count; from += 100) {
    const ops: unknown[] = [];
    for (let i = from; i < Math.min(count, from + 100); i += 1) {
      ops.push({ op: "relationship.create", id: `$r${i}`, value: { type: "link", source: { entityId: created.get(i - 1)!.e }, target: { entityId: created.get(i)!.e } } });
      ops.push({ op: "route.create", value: { relationshipId: `$r${i}` } });
    }
    const out = applyBatch(doc, { operations: ops }, { ids, now });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    doc = out.doc;
  }
  return doc;
}
