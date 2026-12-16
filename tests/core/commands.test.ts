import { applyPatches } from "immer";
import { describe, expect, it } from "vitest";
import { checkIntegrity } from "../../src/core/validation/integrity";
import { listDiagramTypes } from "../../src/diagram-types/registry";
import { batch, freshDoc, run } from "./helpers";

const entity = (name: string, id?: string) => ({ op: "entity.create", ...(id ? { id } : {}), value: { type: "node", name } });

function twoLinked() {
  const { doc } = freshDoc();
  const out = batch(doc, {
    operations: [
      { op: "entity.create", id: "$a", value: { type: "node", name: "A" } },
      { op: "entity.create", id: "$b", value: { type: "node", name: "B" } },
      { op: "placement.create", value: { entityId: "$a", x: 0, y: 0 } },
      { op: "placement.create", value: { entityId: "$b", x: 300, y: 0 } },
      { op: "relationship.create", id: "$r", value: { type: "link", source: { entityId: "$a" }, target: { entityId: "$b" } } },
      { op: "route.create", value: { relationshipId: "$r" } },
    ],
  });
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return { doc: out.doc, refs: Object.fromEntries(Object.entries(out.created).map(([k, v]) => [k.slice(1), v])) as Record<string, string> };
}

describe("document creation", () => {
  it("starts valid with one page, one layer and the type's default layout", () => {
    const { doc } = freshDoc("Hello");
    expect(doc.pages).toHaveLength(1);
    expect(doc.layers).toHaveLength(1);
    expect(doc.revision).toBe(0);
    expect(doc.layouts[doc.pages[0]!.id]).toEqual({ algorithm: "layered", direction: "right", spacing: 48 });
    expect(checkIntegrity(doc)).toEqual([]);
  });

  it("registers the generic type", () => {
    expect(listDiagramTypes().map((t) => t.id)).toContain("generic");
  });
});

describe("transactions", () => {
  it("applies commands and defaults page, layer, size and z-order", () => {
    const { doc } = freshDoc();
    const result = run(doc, [entity("Service", "ent_aaaaaaaaaaaa"), { op: "placement.create", value: { entityId: "ent_aaaaaaaaaaaa", x: 10, y: 20 } }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [placement] = Object.values(result.doc.placements);
    expect(placement).toMatchObject({ x: 10, y: 20, w: 160, h: 64, z: 0, pageId: doc.pages[0]!.id, layerId: doc.layers[0]!.id });
    expect(result.summary.created).toEqual({ entities: 1, placements: 1 });
  });

  it("is atomic: a failing command leaves the document untouched", () => {
    const { doc } = freshDoc();
    const result = run(doc, [entity("Fine"), { op: "placement.create", value: { entityId: "ent_zzzzzzzzzzzz", x: 0, y: 0 } }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toMatchObject({ index: 1, code: "placement.entity" });
    expect(Object.keys(doc.entities)).toHaveLength(0);
  });

  it("reports every schema problem before applying anything", () => {
    const { doc } = freshDoc();
    const result = run(doc, [{ op: "entity.create", value: { type: "Bad Type", name: "" } }, { op: "nope" }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.map((e) => e.index)).toContain(0);
    expect(result.errors.map((e) => e.index)).toContain(1);
  });

  it("rejects unknown element types and says what is allowed", () => {
    const { doc } = freshDoc();
    const result = run(doc, [{ op: "entity.create", value: { type: "microservice", name: "X" } }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]!.suggestion).toContain("node");
  });

  it("returns the same document object when nothing changes", () => {
    const { doc } = freshDoc();
    const result = run(doc, [{ op: "document.update", patch: { title: doc.title } }]);
    expect(result.ok && result.doc === doc && !result.changed).toBe(true);
  });

  it("undoes and redoes through inverse patches", () => {
    const { doc, refs } = twoLinked();
    const result = run(doc, [{ op: "entity.update", id: refs.a, patch: { name: "Renamed" } }, { op: "placement.move", ids: Object.keys(doc.placements), dx: 5, dy: 5 }]);
    if (!result.ok) throw new Error("expected ok");
    expect(result.doc.entities[refs.a!]!.name).toBe("Renamed");
    const undone = applyPatches(result.doc, result.inverse);
    expect(undone).toEqual(doc);
    const redone = applyPatches(undone, result.patches);
    expect(redone).toEqual(result.doc);
  });
});

describe("relationships and routes", () => {
  it("keeps a relationship's identity when elements move", () => {
    const { doc, refs } = twoLinked();
    const placementIds = Object.keys(doc.placements);
    const moved = run(doc, [{ op: "placement.move", ids: placementIds, dx: 100, dy: 40 }]);
    if (!moved.ok) throw new Error("expected ok");
    expect(moved.doc.relationships[refs.r!]).toBe(doc.relationships[refs.r!]);
    expect(Object.keys(moved.doc.routes)).toEqual(Object.keys(doc.routes));
  });

  it("separates the semantic relationship from its drawn route", () => {
    const { doc, refs } = twoLinked();
    const [routeId] = Object.keys(doc.routes);
    const removed = run(doc, [{ op: "route.delete", id: routeId }]);
    if (!removed.ok) throw new Error("expected ok");
    expect(removed.doc.relationships[refs.r!]).toBeDefined();
    expect(Object.keys(removed.doc.routes)).toHaveLength(0);
  });

  it("removes a route automatically when an element leaves the page, but keeps the relationship", () => {
    const { doc, refs } = twoLinked();
    const placementOfA = Object.values(doc.placements).find((p) => p.entityId === refs.a)!;
    const out = run(doc, [{ op: "placement.delete", id: placementOfA.id }]);
    if (!out.ok) throw new Error("expected ok");
    expect(Object.keys(out.doc.routes)).toHaveLength(0);
    expect(out.doc.relationships[refs.r!]).toBeDefined();
    expect(checkIntegrity(out.doc)).toEqual([]);
  });

  it("reconnects a relationship and prunes routes that no longer fit", () => {
    const { doc, refs } = twoLinked();
    const added = run(doc, [entity("C", "ent_cccccccccccc")]);
    if (!added.ok) throw new Error("expected ok");
    const out = run(added.doc, [{ op: "relationship.update", id: refs.r, patch: { target: { entityId: "ent_cccccccccccc" } } }]);
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    expect(out.doc.relationships[refs.r!]!.target.entityId).toBe("ent_cccccccccccc");
    expect(Object.keys(out.doc.routes)).toHaveLength(0);
  });

  it("enforces connection rules from the diagram type", () => {
    const { doc, refs } = twoLinked();
    const duplicate = run(doc, [{ op: "relationship.create", value: { type: "contains", source: { entityId: refs.a }, target: { entityId: refs.b } } }, { op: "relationship.create", value: { type: "contains", source: { entityId: refs.a }, target: { entityId: refs.b } } }]);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.errors[0]).toMatchObject({ index: 1, code: "relationship.rule" });
    const self = run(doc, [{ op: "relationship.create", value: { type: "contains", source: { entityId: refs.a }, target: { entityId: refs.a } } }]);
    expect(self.ok).toBe(false);
  });

  it("allows parallel and self links where the type permits", () => {
    const { doc, refs } = twoLinked();
    const out = run(doc, [{ op: "relationship.create", value: { type: "link", source: { entityId: refs.a }, target: { entityId: refs.a } } }, { op: "relationship.create", value: { type: "link", source: { entityId: refs.a }, target: { entityId: refs.b } } }]);
    expect(out.ok).toBe(true);
  });

  it("rejects a port that does not exist", () => {
    const { doc, refs } = twoLinked();
    const out = run(doc, [{ op: "relationship.create", value: { type: "link", source: { entityId: refs.a, portId: "prt_000000000001" }, target: { entityId: refs.b } } }]);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors[0]!.code).toBe("relationship.port");
  });

  it("supports typed ports on elements", () => {
    const { doc } = freshDoc();
    const out = batch(doc, {
      operations: [
        { op: "entity.create", id: "$s", value: { type: "node", name: "Source", ports: [{ id: "$out", name: "events", direction: "out", dataType: "json" }] } },
        { op: "entity.create", id: "$t", value: { type: "node", name: "Sink", ports: [{ name: "in", direction: "in" }] } },
        { op: "relationship.create", value: { type: "link", source: { entityId: "$s", portId: "$out" }, target: { entityId: "$t" } } },
      ],
    });
    expect(out.ok).toBe(true);
    if (out.ok) expect(Object.values(out.doc.relationships)[0]!.source.portId).toBe(out.created.$out);
  });
});

describe("deletion safety", () => {
  it("refuses to delete an element in use unless cascade is set, and explains why", () => {
    const { doc, refs } = twoLinked();
    const blocked = run(doc, [{ op: "entity.delete", id: refs.a }]);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors[0]).toMatchObject({ code: "entity.has-dependents" });
    const cascaded = run(doc, [{ op: "entity.delete", id: refs.a, cascade: true }]);
    if (!cascaded.ok) throw new Error("expected ok");
    expect(cascaded.summary.deleted).toMatchObject({ entities: 1, placements: 1, relationships: 1, routes: 1 });
    expect(checkIntegrity(cascaded.doc)).toEqual([]);
  });

  it("never deletes the last page or layer", () => {
    const { doc } = freshDoc();
    expect(run(doc, [{ op: "page.delete", id: doc.pages[0]!.id }]).ok).toBe(false);
    expect(run(doc, [{ op: "layer.delete", id: doc.layers[0]!.id }]).ok).toBe(false);
  });

  it("protects pages and datasets that have content", () => {
    const { doc, refs } = twoLinked();
    const page = run(doc, [{ op: "page.create", value: { name: "Second" } }]);
    if (!page.ok) throw new Error("expected ok");
    expect(run(doc, [{ op: "page.delete", id: doc.pages[0]!.id }]).ok).toBe(false);
    void refs;
    const withData = run(page.doc, [
      { op: "dataset.create", id: "dts_000000000001", value: { name: "Sales", columns: [{ name: "Month", type: "string" }, { name: "Total", type: "number" }], rows: [["Jan", 10]] } },
    ]);
    if (!withData.ok) throw new Error(JSON.stringify(withData.errors));
    const chart = run(withData.doc, [{ op: "chart.create", value: { datasetId: "dts_000000000001", x: 0, y: 0, w: 400, h: 300, spec: { type: "bar" } } }]);
    if (!chart.ok) throw new Error(JSON.stringify(chart.errors));
    expect(run(chart.doc, [{ op: "dataset.delete", id: "dts_000000000001" }]).ok).toBe(false);
    const gone = run(chart.doc, [{ op: "dataset.delete", id: "dts_000000000001", cascade: true }]);
    expect(gone.ok && Object.keys(gone.doc.charts).length === 0).toBe(true);
  });

  it("ungroups members into the parent when a group is deleted", () => {
    const { doc } = twoLinked();
    const grouped = run(doc, [
      { op: "group.create", id: "grp_000000000001", value: { name: "Outer" } },
      { op: "group.create", id: "grp_000000000002", value: { name: "Inner", parentId: "grp_000000000001" } },
      { op: "placement.update", id: Object.keys(doc.placements)[0], patch: { groupId: "grp_000000000002" } },
    ]);
    if (!grouped.ok) throw new Error(JSON.stringify(grouped.errors));
    const out = run(grouped.doc, [{ op: "group.delete", id: "grp_000000000002" }]);
    if (!out.ok) throw new Error("expected ok");
    expect(Object.values(out.doc.placements).some((p) => p.groupId === "grp_000000000001")).toBe(true);
  });

  it("rejects group cycles", () => {
    const { doc } = freshDoc();
    const made = run(doc, [
      { op: "group.create", id: "grp_000000000001", value: { name: "A" } },
      { op: "group.create", id: "grp_000000000002", value: { name: "B", parentId: "grp_000000000001" } },
    ]);
    if (!made.ok) throw new Error("expected ok");
    const cycle = run(made.doc, [{ op: "group.update", id: "grp_000000000001", patch: { parentId: "grp_000000000002" } }]);
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) expect(cycle.errors[0]!.code).toBe("group.cycle");
  });

  it("cannot move a locked placement", () => {
    const { doc } = twoLinked();
    const id = Object.keys(doc.placements)[0]!;
    const locked = run(doc, [{ op: "placement.update", id, patch: { locked: true } }]);
    if (!locked.ok) throw new Error("expected ok");
    const out = run(locked.doc, [{ op: "placement.move", ids: [id], dx: 1, dy: 1 }]);
    expect(out.ok).toBe(false);
  });
});

describe("one element in several views", () => {
  it("places the same entity on two pages without duplicating its semantic record", () => {
    const { doc, refs } = twoLinked();
    const page = run(doc, [{ op: "page.create", id: "pag_000000000002", value: { name: "Overview" } }]);
    if (!page.ok) throw new Error("expected ok");
    const out = run(page.doc, [{ op: "placement.create", value: { entityId: refs.a, pageId: "pag_000000000002", x: 50, y: 50 } }]);
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    expect(Object.keys(out.doc.entities)).toHaveLength(2);
    expect(Object.values(out.doc.placements).filter((p) => p.entityId === refs.a)).toHaveLength(2);
  });
});

describe("relationship type changes", () => {
  it("changes the type in place, keeping the id, and still applies the rules", () => {
    const { doc, refs } = twoLinked();
    const changed = run(doc, [{ op: "relationship.update", id: refs.r, patch: { type: "contains" } }]);
    if (!changed.ok) throw new Error(JSON.stringify(changed.errors));
    expect(changed.doc.relationships[refs.r!]!.type).toBe("contains");
    expect(Object.values(changed.doc.routes)[0]!.relationshipId).toBe(refs.r);
    const self = run(doc, [{ op: "relationship.update", id: refs.r, patch: { type: "contains", target: { entityId: refs.a } } }]);
    expect(self.ok).toBe(false);
  });
});
