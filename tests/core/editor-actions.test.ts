import { describe, expect, it } from "vitest";
import { align, copySelection, createElementOps, deleteSelection, freeSpot, groupSelection, pasteOperations, searchElements, zOrder } from "../../src/features/editor/actions";
import { checkIntegrity } from "../../src/core/validation/integrity";
import { batch, chain, run } from "./helpers";

const apply = (doc: ReturnType<typeof chain>, commands: unknown[]) => {
  const out = run(doc, commands);
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return out.doc;
};

describe("canvas delete", () => {
  it("deletes the element when its only placement goes, and the relationship when its only route goes", () => {
    const doc = chain(3);
    const [p0] = Object.keys(doc.placements);
    const after = apply(doc, deleteSelection(doc, { nodes: [p0!], edges: [] }));
    expect(Object.keys(after.entities)).toHaveLength(2);
    expect(Object.keys(after.relationships)).toHaveLength(1);
    const [route] = Object.keys(after.routes);
    const noEdge = apply(after, deleteSelection(after, { nodes: [], edges: [route!] }));
    expect(Object.keys(noEdge.relationships)).toHaveLength(0);
    expect(checkIntegrity(noEdge)).toEqual([]);
  });

  it("keeps the element when it is still placed on another page", () => {
    const doc = chain(2);
    const entity = Object.keys(doc.entities)[0]!;
    const withPage = apply(doc, [{ op: "page.create", id: "pag_000000000099", value: { name: "Two" } }, { op: "placement.create", value: { entityId: entity, pageId: "pag_000000000099", x: 0, y: 0 } }]);
    const p = Object.values(withPage.placements).find((x) => x.entityId === entity && x.pageId === doc.pages[0]!.id)!;
    const after = apply(withPage, deleteSelection(withPage, { nodes: [p.id], edges: [] }));
    expect(after.entities[entity]).toBeDefined();
  });

  it("never deletes locked items", () => {
    const doc = chain(2);
    const [p0] = Object.keys(doc.placements);
    const locked = apply(doc, [{ op: "placement.update", id: p0, patch: { locked: true } }]);
    expect(deleteSelection(locked, { nodes: [p0!], edges: [] })).toEqual([]);
  });
});

describe("clipboard", () => {
  it("pastes independent copies with internal relationships", () => {
    const doc = chain(3);
    const data = copySelection(doc, { nodes: Object.keys(doc.placements), edges: [] })!;
    const out = batch(doc, { operations: pasteOperations(doc, JSON.parse(JSON.stringify(data)), doc.pages[0]!.id) });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    expect(Object.keys(out.doc.entities)).toHaveLength(6);
    expect(Object.keys(out.doc.relationships)).toHaveLength(4);
    expect(Object.keys(out.doc.routes)).toHaveLength(4);
    expect(checkIntegrity(out.doc)).toEqual([]);
  });

  it("returns nothing for an empty selection or foreign data", () => {
    const doc = chain(2);
    expect(copySelection(doc, { nodes: [], edges: [] })).toBeNull();
    expect(pasteOperations(doc, { format: "x" } as never, doc.pages[0]!.id)).toEqual([]);
  });
});

describe("arrangement", () => {
  it("aligns and distributes", () => {
    const doc = chain(3);
    const ids = Object.keys(doc.placements);
    const left = apply(doc, align(doc, { nodes: ids, edges: [] }, "top"));
    expect(new Set(Object.values(left.placements).map((p) => p.y)).size).toBe(1);
    const spread = apply(doc, align(doc, { nodes: ids, edges: [] }, "distribute-x"));
    const xs = Object.values(spread.placements).map((p) => p.x).sort((a, b) => a - b);
    expect(xs[1]! - xs[0]!).toBe(xs[2]! - xs[1]!);
  });

  it("changes z-order without touching other properties", () => {
    const doc = chain(3);
    const ids = Object.keys(doc.placements);
    const front = apply(doc, zOrder(doc, { nodes: [ids[0]!], edges: [] }, "front"));
    expect(front.placements[ids[0]!]!.z).toBe(2);
    const back = apply(front, zOrder(front, { nodes: [ids[0]!], edges: [] }, "back"));
    expect(back.placements[ids[0]!]!.z).toBe(0);
  });

  it("groups and ungroups", () => {
    const doc = chain(3);
    const ids = Object.keys(doc.placements);
    const out = batch(doc, { operations: groupSelection(doc, { nodes: ids.slice(0, 2), edges: [] }) });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    const group = Object.keys(out.doc.groups)[0]!;
    expect(Object.values(out.doc.placements).filter((p) => p.groupId === group)).toHaveLength(2);
    const ungrouped = apply(out.doc, [{ op: "group.delete", id: group }]);
    expect(Object.values(ungrouped.placements).every((p) => !p.groupId)).toBe(true);
  });
});

describe("creation and search", () => {
  it("creates and connects an element in one step (quick-create)", () => {
    const doc = chain(1);
    const from = Object.keys(doc.entities)[0]!;
    const out = batch(doc, { operations: createElementOps(doc, "node", doc.pages[0]!.id, { x: 400, y: 100 }, { entityId: from }) });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    expect(Object.keys(out.doc.relationships)).toHaveLength(1);
    expect(Object.keys(out.doc.routes)).toHaveLength(1);
  });

  it("finds elements by name or type", () => {
    const doc = chain(12);
    expect(searchElements(doc, "element 1").map((r) => r.name)).toEqual(expect.arrayContaining(["Element 1", "Element 10", "Element 11"]));
    expect(searchElements(doc, "nothing")).toEqual([]);
  });
});

describe("insert placement", () => {
  it("moves a library insert to the nearest free spot instead of covering an element", () => {
    const doc = chain(3);
    const page = doc.pages[0]!.id;
    const p = Object.values(doc.placements)[1]!;
    const spot = freeSpot(doc, page, p.x, p.y, p.w, p.h);
    const overlapsAny = Object.values(doc.placements).some((b) => spot.x < b.x + b.w && b.x < spot.x + p.w && spot.y < b.y + b.h && b.y < spot.y + p.h);
    expect(overlapsAny).toBe(false);
    expect(Math.hypot(spot.x - p.x, spot.y - p.y)).toBeLessThan(400);
    expect(freeSpot(doc, page, 5000, 5000, 100, 50)).toEqual({ x: 5000, y: 5000 });
  });
});
