import { describe, expect, it } from "vitest";
import { OPERATION_NAMES } from "../../src/core/commands/operations";
import { LIMITS } from "../../src/core/schema/limits";
import { batch, freshDoc } from "./helpers";
import { genericDiagramType } from "../../src/diagram-types/generic";
import { sequentialIdGen } from "../../src/core/schema/ids";

describe("batch operations", () => {
  it("builds a diagram from temporary references in one atomic request", () => {
    const { doc } = freshDoc();
    const out = batch(doc, { operations: genericDiagramType.templates[1]!.build(sequentialIdGen()) });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(Object.keys(out.doc.entities)).toHaveLength(3);
    expect(Object.keys(out.doc.routes)).toHaveLength(2);
    expect(Object.keys(out.created).sort()).toEqual(["$a", "$b", "$c", "$r1", "$r2"]);
    expect(out.created.$a).toMatch(/^ent_[a-z0-9]{12}$/);
    expect(out.summary.created).toMatchObject({ entities: 3, placements: 3, relationships: 2, routes: 2 });
  });

  it("dry run validates and previews without changing the document", () => {
    const { doc } = freshDoc();
    const out = batch(doc, { operations: genericDiagramType.templates[1]!.build(sequentialIdGen()), dryRun: true });
    expect(out.ok && out.dryRun && out.doc === doc).toBe(true);
    if (out.ok) expect(out.summary.created.entities).toBe(3);
  });

  it("rolls back everything when one operation fails", () => {
    const { doc } = freshDoc();
    const out = batch(doc, {
      operations: [
        { op: "entity.create", id: "$a", value: { type: "node", name: "A" } },
        { op: "relationship.create", value: { type: "link", source: { entityId: "$a" }, target: { entityId: "ent_zzzzzzzzzzzz" } } },
      ],
    });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors[0]).toMatchObject({ index: 1, code: "relationship.target" });
    expect(Object.keys(doc.entities)).toHaveLength(0);
  });

  it("rejects a reference used before it is defined and a reference defined twice", () => {
    const { doc } = freshDoc();
    const early = batch(doc, { operations: [{ op: "placement.create", value: { entityId: "$later", x: 0, y: 0 } }, { op: "entity.create", id: "$later", value: { type: "node", name: "L" } }] });
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.errors[0]).toMatchObject({ code: "ref.unknown", index: 0 });
    const twice = batch(doc, { operations: [{ op: "entity.create", id: "$x", value: { type: "node", name: "1" } }, { op: "entity.create", id: "$x", value: { type: "node", name: "2" } }] });
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.errors[0]!.code).toBe("ref.duplicate");
  });

  it("never rewrites free text that looks like a reference", () => {
    const { doc } = freshDoc();
    const out = batch(doc, { operations: [{ op: "entity.create", id: "$a", value: { type: "node", name: "$a costs $5", description: "$a", attrs: { id: "$a", note: "$a" } } }] });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const entity = Object.values(out.doc.entities)[0]!;
    expect(entity.name).toBe("$a costs $5");
    expect(entity.description).toBe("$a");
    expect(entity.attrs).toEqual({ id: "$a", note: "$a" });
  });

  it("detects a stale base revision", () => {
    const { doc } = freshDoc();
    const out = batch({ ...doc, revision: 4 }, { baseRevision: 3, operations: [{ op: "document.update", patch: { title: "X" } }] });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors[0]).toMatchObject({ code: "revision.conflict" });
  });

  it("applies a batch once per idempotency key", () => {
    const { doc } = freshDoc();
    const first = batch(doc, { idempotencyKey: "agent-run-1", operations: [{ op: "entity.create", value: { type: "node", name: "Once" } }] });
    if (!first.ok) throw new Error("expected ok");
    const retry = batch(first.doc, { idempotencyKey: "agent-run-1", operations: [{ op: "entity.create", value: { type: "node", name: "Once" } }] });
    expect(retry.ok && retry.duplicate && retry.doc === first.doc).toBe(true);
    expect(Object.keys(first.doc.entities)).toHaveLength(1);
  });

  it("does not record the key on a dry run, and bounds the key list", () => {
    const { doc } = freshDoc();
    const dry = batch(doc, { idempotencyKey: "k", dryRun: true, operations: [{ op: "entity.create", value: { type: "node", name: "x" } }] });
    expect(dry.ok && dry.doc.appliedBatches).toEqual([]);
    let current = doc;
    for (let i = 0; i < LIMITS.maxAppliedBatches + 5; i += 1) {
      const out = batch(current, { idempotencyKey: `key-${i}`, operations: [{ op: "document.update", patch: { description: `d${i}` } }] });
      if (!out.ok) throw new Error("expected ok");
      current = out.doc;
    }
    expect(current.appliedBatches).toHaveLength(LIMITS.maxAppliedBatches);
    expect(current.appliedBatches[0]!.key).toBe("key-5");
  });

  it("enforces the batch size limit and rejects malformed input", () => {
    const { doc } = freshDoc();
    const many = Array.from({ length: LIMITS.maxBatchOperations + 1 }, () => ({ op: "document.update", patch: { description: "x" } }));
    const big = batch(doc, { operations: many });
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.errors[0]!.code).toBe("batch.too-large");
    expect(batch(doc, { operations: [] }).ok).toBe(false);
    expect(batch(doc, { operations: ["entity.create"] }).ok).toBe(false);
    expect(batch(doc, { operations: [{ op: "document.update", patch: { title: "x" } }], idempotencyKey: "bad key!" }).ok).toBe(false);
  });

  it("does not treat unknown or extra fields as valid", () => {
    const { doc } = freshDoc();
    expect(batch(doc, { operations: [{ op: "entity.create", value: { type: "node", name: "x", evil: true } }] }).ok).toBe(false);
    expect(batch(doc, { operations: [{ op: "entity.create", value: { type: "node", name: "x" }, extra: 1 }] }).ok).toBe(false);
  });

  it("documents every operation the editor can perform", () => {
    expect(OPERATION_NAMES).toEqual(expect.arrayContaining([
      "document.update", "layout.set", "page.create", "layer.create", "entity.create", "entity.update", "entity.delete",
      "relationship.create", "relationship.update", "placement.create", "placement.move", "route.create", "annotation.create",
      "group.create", "dataset.create", "chart.create", "ref.create",
    ]));
    expect(new Set(OPERATION_NAMES).size).toBe(OPERATION_NAMES.length);
  });
});
