import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "@void-platform/testing";
import { applyPatches } from "immer";
import { computeLayout, overlaps, traversalOrder, layoutGraph } from "../../src/layout";
import { EditorSession, diffPatches, parseRecovery } from "../../src/state/session";
import { DocumentStore, storageFromApp } from "../../src/integrations/vdk/store";
import { chain, freshDoc, run } from "./helpers";

const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../void.manifest.json"), "utf8"));
const collections = manifest.storage.collections.map((c: { name: string; schemaPath: string; indexes?: string[] }) => ({
  name: c.name, indexes: c.indexes, schema: JSON.parse(readFileSync(join(import.meta.dirname, "../..", c.schemaPath), "utf8")),
}));

let t: TestApp | undefined;
afterEach(() => t?.dispose());
function store() {
  t = createTestApp({ collections, quota: manifest.storage.quota });
  let n = 0;
  return new DocumentStore({ storage: storageFromApp(t.app), keys: () => `k${(n += 1).toString().padStart(9, "0")}` });
}

describe("editor session", () => {
  it("undoes and redoes steps and labels them", () => {
    const { doc } = freshDoc();
    const s = new EditorSession({ store: {} as DocumentStore, recordId: "r", doc, autosaveMs: 0 });
    const out = s.applyOperations({ operations: [{ op: "entity.create", id: "$a", value: { type: "node", name: "A" } }, { op: "placement.create", value: { entityId: "$a", x: 0, y: 0 } }] });
    expect(out.ok).toBe(true);
    expect(s.getSnapshot()).toMatchObject({ canUndo: true, canRedo: false, save: "dirty" });
    expect(s.getSnapshot().undoLabel).toContain("added 1 entity");
    s.undo();
    expect(Object.keys(s.document.entities)).toHaveLength(0);
    s.redo();
    expect(Object.keys(s.document.entities)).toHaveLength(1);
  });

  it("replaces the whole document as one undoable step and keeps id and revision", () => {
    const { doc } = freshDoc();
    const s = new EditorSession({ store: {} as DocumentStore, recordId: "r", doc, autosaveMs: 0 });
    const out = run(doc, [{ op: "document.update", patch: { title: "Restored" } }]);
    if (!out.ok) throw new Error("setup failed");
    const next = out.doc;
    expect(s.replaceDocument({ ...next, id: "doc_other0000000", revision: 99 }, "Restore revision 1")).toBe(true);
    expect(s.document).toMatchObject({ title: "Restored", id: doc.id, revision: doc.revision });
    expect(s.getSnapshot()).toMatchObject({ undoLabel: "Restore revision 1", save: "dirty" });
    s.undo();
    expect(s.document.title).toBe(doc.title);
  });
  it("rejects invalid edits without creating an undo step", () => {
    const { doc } = freshDoc();
    const s = new EditorSession({ store: {} as DocumentStore, recordId: "r", doc, autosaveMs: 0 });
    expect(s.apply([{ op: "entity.delete", id: "ent_zzzzzzzzzzzz" }]).ok).toBe(false);
    expect(s.getSnapshot().canUndo).toBe(false);
  });

  it("saves, logs the revision with its inverse patches, and restores an older revision", async () => {
    const st = store();
    const { recordId, doc } = await st.create(chain(4, "Hist"));
    const s = new EditorSession({ store: st, recordId, doc, autosaveMs: 0 });
    const first = Object.keys(doc.entities)[0]!;
    s.apply([{ op: "entity.update", id: first, patch: { name: "Renamed once" } }], "Rename");
    await s.save();
    s.apply([{ op: "entity.update", id: first, patch: { name: "Renamed twice" } }], "Rename again");
    await s.save();
    expect(s.getSnapshot().save).toBe("saved");
    expect(s.document.revision).toBe(3);
    const log = await st.history(doc.id);
    expect(log.map((e) => [e.rev, e.summary, e.restorable])).toEqual([[3, "Rename again", true], [2, "Rename", true]]);
    // Restore revision 1 by applying the inverse patches newest first.
    const steps = await st.patchesBackTo(doc.id, 3, 1);
    let restored = s.document;
    for (const patches of steps) restored = applyPatches(restored, patches as never);
    expect(restored.entities[first]!.name).toBe("Element 0");
  });

  it("keeps edits made while a save is in flight", async () => {
    const st = store();
    const { recordId, doc } = await st.create(chain(3));
    const s = new EditorSession({ store: st, recordId, doc, autosaveMs: 0 });
    const id = Object.keys(doc.entities)[0]!;
    s.apply([{ op: "entity.update", id, patch: { name: "One" } }]);
    const saving = s.save();
    s.apply([{ op: "entity.update", id, patch: { name: "Two" } }]);
    await saving;
    await s.save();
    expect(s.getSnapshot().save).toBe("saved");
    expect((await st.load(recordId)).doc.entities[id]!.name).toBe("Two");
  });

  it("enters a conflict state instead of overwriting another tab, and saves a copy on request", async () => {
    const st = store();
    const { recordId, doc } = await st.create(chain(3, "Shared"));
    const a = new EditorSession({ store: st, recordId, doc, autosaveMs: 0 });
    const b = new EditorSession({ store: st, recordId, doc, autosaveMs: 0 });
    const id = Object.keys(doc.entities)[0]!;
    a.apply([{ op: "entity.update", id, patch: { name: "A" } }]);
    b.apply([{ op: "entity.update", id, patch: { name: "B" } }]);
    await a.save();
    await b.save();
    expect(b.getSnapshot().save).toBe("conflict");
    expect(b.apply([{ op: "entity.update", id, patch: { name: "C" } }]).ok).toBe(false);
    const copyId = await b.saveAsCopy();
    expect((await st.load(copyId)).doc.entities[id]!.name).toBe("B");
    expect((await st.load(recordId)).doc.entities[id]!.name).toBe("A");
  });

  it("writes and recognizes a recovery snapshot of unsaved edits", async () => {
    const { doc } = freshDoc();
    let slot: unknown = null;
    const recovery = { get: async () => slot, set: async (v: unknown) => { slot = v; }, clear: async () => { slot = null; } };
    const s = new EditorSession({ store: {} as DocumentStore, recordId: "rec1", doc, autosaveMs: 0, recovery });
    s.apply([{ op: "document.update", patch: { title: "Unsaved title" } }]);
    await new Promise((r) => setTimeout(r, 0));
    const recovered = parseRecovery(slot, "rec1", doc.revision);
    expect(recovered?.title).toBe("Unsaved title");
    expect(parseRecovery(slot, "other", doc.revision)).toBeNull();
    expect(parseRecovery(slot, "rec1", doc.revision + 1)).toBeNull();
  });

  it("diffs two documents into patches that replay exactly", () => {
    const before = chain(5);
    const after = run(before, [{ op: "entity.update", id: Object.keys(before.entities)[2], patch: { name: "Changed" } }, { op: "page.create", value: { name: "Two" } }]);
    if (!after.ok) throw new Error("expected ok");
    const { patches, inverse } = diffPatches(before, after.doc);
    expect(applyPatches(before, patches)).toEqual(after.doc);
    expect(applyPatches(after.doc, inverse)).toEqual(before);
  });
});

describe("layout", () => {
  it("lays out a page with ELK without overlaps and as one set of commands", async () => {
    const doc = chain(25);
    const pageId = doc.pages[0]!.id;
    const stacked = run(doc, Object.keys(doc.placements).map((id) => ({ op: "placement.update", id, patch: { x: 0, y: 0 } })));
    if (!stacked.ok) throw new Error("expected ok");
    expect(overlaps(stacked.doc, pageId)).toBeGreaterThan(0);
    for (const algorithm of ["layered", "tree", "force", "radial", "grid", "circular"] as const) {
      const result = await computeLayout(stacked.doc, { pageId, config: { algorithm, direction: "right", spacing: 40 } });
      const laid = run(stacked.doc, result.commands);
      if (!laid.ok) throw new Error(JSON.stringify(laid.errors));
      expect(overlaps(laid.doc, pageId), algorithm).toBe(0);
    }
  });

  it("orders a layered layout along the flow direction", async () => {
    const doc = chain(6);
    const pageId = doc.pages[0]!.id;
    const result = await computeLayout(doc, { pageId, config: { algorithm: "layered", direction: "right", spacing: 40 } });
    const laid = run(doc, result.commands);
    if (!laid.ok) throw new Error("expected ok");
    const xs = Object.values(laid.doc.placements).sort((a, b) => Number(laid.doc.entities[a.entityId]!.attrs.index) - Number(laid.doc.entities[b.entityId]!.attrs.index)).map((p) => p.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  });

  it("leaves locked placements and locked layers alone, and lays out a selection only", async () => {
    const doc = chain(6);
    const pageId = doc.pages[0]!.id;
    const [first, second] = Object.keys(doc.placements);
    const locked = run(doc, [{ op: "placement.update", id: first, patch: { locked: true, x: 999, y: 999 } }]);
    if (!locked.ok) throw new Error("expected ok");
    const result = await computeLayout(locked.doc, { pageId, config: { algorithm: "grid", direction: "right", spacing: 20 } });
    expect(result.skippedLocked).toBe(1);
    expect(result.commands.some((c) => c.id === first)).toBe(false);
    const only = await computeLayout(locked.doc, { pageId, placementIds: [second!], config: { algorithm: "grid", direction: "right", spacing: 20 } });
    expect(only.commands.every((c) => c.id === second)).toBe(true);
    const layerLocked = run(doc, [{ op: "layer.update", id: doc.layers[0]!.id, patch: { locked: true } }]);
    if (!layerLocked.ok) throw new Error("expected ok");
    expect((await computeLayout(layerLocked.doc, { pageId, config: { algorithm: "grid", direction: "right", spacing: 20 } })).moved).toBe(0);
  });

  it("anchors the result at the original top-left corner", async () => {
    const doc = chain(4);
    const pageId = doc.pages[0]!.id;
    const moved = run(doc, [{ op: "placement.move", ids: Object.keys(doc.placements), dx: 5000, dy: 3000 }]);
    if (!moved.ok) throw new Error("expected ok");
    const result = await computeLayout(moved.doc, { pageId, config: { algorithm: "layered", direction: "down", spacing: 40 } });
    const laid = run(moved.doc, result.commands);
    if (!laid.ok) throw new Error("expected ok");
    expect(Math.min(...Object.values(laid.doc.placements).map((p) => p.x))).toBe(5000);
    expect(Math.min(...Object.values(laid.doc.placements).map((p) => p.y))).toBe(3000);
  });

  it("keeps connected elements adjacent in traversal order", () => {
    const doc = chain(5);
    const graph = layoutGraph(doc, { pageId: doc.pages[0]!.id, config: { algorithm: "grid", direction: "right", spacing: 10 } });
    expect(traversalOrder(graph).map((n) => doc.entities[doc.placements[n.id]!.entityId]!.name)).toEqual(["Element 0", "Element 1", "Element 2", "Element 3", "Element 4"]);
  });

  it("lays out 500 elements quickly enough to stay interactive", async () => {
    const doc = chain(500);
    const pageId = doc.pages[0]!.id;
    const started = performance.now();
    const result = await computeLayout(doc, { pageId, config: { algorithm: "layered", direction: "right", spacing: 40 } });
    const ms = performance.now() - started;
    expect(result.moved).toBeGreaterThan(0);
    expect(ms).toBeLessThan(5000);
  });
});
