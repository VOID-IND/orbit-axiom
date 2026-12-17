import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type RecordStore, type TestApp } from "@void-platform/testing";
import type { Mutation, RecordItem } from "@void-platform/sdk";
import { LIMITS } from "../../src/core/schema/limits";
import { canonicalSize } from "../../src/core/storage/canonical";
import {
  ConflictError, CorruptDocumentError, DocumentStore, NotFoundError, QuotaError, storageFromApp, type StorageApi,
} from "../../src/integrations/vdk/store";
import { chain, freshDoc, run, NOW } from "../core/helpers";

const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../void.manifest.json"), "utf8"));
const schema = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../../schemas", `${name}.json`), "utf8"));
const collections = manifest.storage.collections.map((c: { name: string; indexes?: string[] }) => ({ name: c.name, schema: schema(c.name), indexes: c.indexes }));

interface Harness {
  test: TestApp;
  store: DocumentStore;
  raw: Map<string, RecordItem[]>;
  batches: Mutation[][];
  storage: StorageApi;
  failWhen: { fn: ((changes: Mutation[]) => boolean) | null };
}

let current: Harness | undefined;
afterEach(() => current?.test.dispose());

function setup(options: { quota?: { records: number; bytes: number } } = {}): Harness {
  const raw = new Map<string, RecordItem[]>();
  const store: RecordStore = {
    load: (c) => structuredClone(raw.get(c) ?? []),
    save: (c, rows) => { raw.set(c, structuredClone(rows)); },
  };
  const test = createTestApp({ collections, store, quota: options.quota ?? manifest.storage.quota });
  const base = storageFromApp(test.app);
  const batches: Mutation[][] = [];
  const failWhen: Harness["failWhen"] = { fn: null };
  let n = 0;
  const storage: StorageApi = {
    ...base,
    batch: async (input) => {
      if (!input.dryRun) batches.push(input.changes);
      if (failWhen.fn?.(input.changes)) throw new Error("network dropped");
      return base.batch(input);
    },
  };
  const docStore = new DocumentStore({ storage, now: () => NOW, keys: () => `testkey${(n += 1).toString().padStart(6, "0")}` });
  current = { test, store: docStore, raw, batches, storage, failWhen };
  return current;
}

const rows = (h: Harness, c: string) => h.raw.get(c) ?? [];
const ops = (h: Harness, op: Mutation["op"], collection: string) => h.batches.flat().filter((m) => m.op === op && m.collection === collection).length;

describe("manifest", () => {
  it("targets platform API 1.2 with a consent-bound quota and indexed collections", () => {
    expect(manifest.platformApi.minimum).toBe("1.2.0");
    expect(manifest.storage.quota).toEqual({ records: 5000, bytes: 33554432 });
    expect(collections.find((c: { name: string }) => c.name === "documents").indexes).toEqual(["state"]);
  });
});

describe("creating and loading", () => {
  it("round-trips a document and keeps every record inside Core's size rule", async () => {
    const h = setup();
    const { recordId, doc: saved } = await h.store.create(chain(60));
    expect(saved.revision).toBe(1);
    expect((await h.store.load(recordId)).doc).toEqual(saved);
    for (const c of ["documents", "chunks"]) for (const r of rows(h, c)) expect(canonicalSize(r.data)).toBeLessThanOrEqual(LIMITS.recordBytes);
    expect(rows(h, "chunks").length).toBeGreaterThan(1);
    expect(rows(h, "documents")).toHaveLength(1);
  });

  it("keeps every batch inside Core's 32-change limit, even for large documents", async () => {
    const h = setup();
    await h.store.create(chain(800));
    expect(rows(h, "chunks").length).toBeGreaterThan(32);
    for (const b of h.batches) expect(b.length).toBeLessThanOrEqual(32);
    for (const b of h.batches) expect(canonicalSize(b)).toBeLessThan(256 * 1024);
  });

  it("lists index records, across pages, without loading any chunk", async () => {
    const h = setup();
    for (let i = 0; i < 55; i += 1) await h.store.create(freshDoc(`Doc ${i}`).doc);
    await h.store.create(chain(10, "Ten"));
    const list = await h.store.list();
    expect(list).toHaveLength(56);
    const ten = list.find((d) => d.title === "Ten")!;
    expect(ten.stats).toMatchObject({ pages: 1, entities: 10, relationships: 9 });
    expect(ten.thumbnail?.r).toHaveLength(10);
  });

  it("reports a missing document and a missing chunk clearly", async () => {
    const h = setup();
    await expect(h.store.load("00000000-0000-4000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
    const { recordId } = await h.store.create(chain(3));
    const [chunk] = rows(h, "chunks");
    h.raw.set("chunks", rows(h, "chunks").filter((r) => r.id !== chunk!.id));
    await expect(h.store.load(recordId)).rejects.toBeInstanceOf(CorruptDocumentError);
  });
});

describe("saving", () => {
  it("writes only changed chunks and swaps the index atomically with the removals", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(120));
    const count = rows(h, "chunks").length;
    const moved = run(doc, [{ op: "placement.move", ids: [Object.keys(doc.placements)[0]], dx: 25, dy: 0 }]);
    if (!moved.ok) throw new Error("expected ok");
    h.batches.length = 0;
    const saved = await h.store.save(recordId, moved.doc);
    expect(saved.doc.revision).toBe(2);
    expect(ops(h, "create", "chunks")).toBe(1);
    const swap = h.batches.find((b) => b.some((m) => m.op === "replace" && m.collection === "documents"))!;
    expect(swap.filter((m) => m.op === "remove" && m.collection === "chunks")).toHaveLength(1);
    expect(rows(h, "chunks").length).toBe(count);
    expect((await h.store.load(recordId)).doc).toEqual(saved.doc);
  });

  it("writes nothing new when the content is identical", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(10));
    h.batches.length = 0;
    await h.store.save(recordId, doc);
    expect(ops(h, "create", "chunks")).toBe(0);
    expect(ops(h, "remove", "chunks")).toBe(0);
  });

  it("lets exactly one of two concurrent saves win, and leaves no orphans", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(40));
    const first = Object.keys(doc.entities)[0]!;
    const edit = (name: string) => {
      const out = run(doc, [{ op: "entity.update", id: first, patch: { name } }]);
      if (!out.ok) throw new Error("expected ok");
      return out.doc;
    };
    const results = await Promise.allSettled([h.store.save(recordId, edit("Tab A")), h.store.save(recordId, edit("Tab B"))]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]!.reason).toBeInstanceOf(ConflictError);
    const stored = (await h.store.load(recordId)).doc;
    expect(["Tab A", "Tab B"]).toContain(stored.entities[first]!.name);
    expect(stored.revision).toBe(2);
    const referenced = new Set((rows(h, "documents")[0]!.data.chunks as string[]).map((t) => t.split("|")[0]));
    expect(rows(h, "chunks").filter((r) => !referenced.has(r.id))).toEqual([]);
  });

  it("rejects a stale revision before writing", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(5));
    await h.store.save(recordId, doc);
    h.batches.length = 0;
    await expect(h.store.save(recordId, doc)).rejects.toBeInstanceOf(ConflictError);
    expect(h.batches).toEqual([]);
  });

  it("keeps the old document readable when the index swap fails, and cleans up", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(30));
    const before = rows(h, "chunks").map((r) => r.id).sort();
    const edited = run(doc, [{ op: "entity.update", id: Object.keys(doc.entities)[0], patch: { name: "Never saved" } }]);
    if (!edited.ok) throw new Error("expected ok");
    h.failWhen.fn = (changes) => changes.some((m) => m.op === "replace" && m.collection === "documents");
    await expect(h.store.save(recordId, edited.doc)).rejects.toThrow("network dropped");
    h.failWhen.fn = null;
    expect(rows(h, "chunks").map((r) => r.id).sort()).toEqual(before);
    const reloaded = await h.store.load(recordId);
    expect(reloaded.doc.revision).toBe(1);
    expect(reloaded.doc.entities[Object.keys(doc.entities)[0]!]!.name).toBe("Element 0");
  });

  it("saves editor metadata changes into the index", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(3, "Old"));
    const renamed = run(doc, [{ op: "document.update", patch: { title: "New title", tags: ["a", "b"], folder: "Team" } }]);
    if (!renamed.ok) throw new Error("expected ok");
    await h.store.save(recordId, renamed.doc);
    expect((await h.store.list())[0]).toMatchObject({ title: "New title", tags: ["a", "b"], folder: "Team", rev: 2 });
  });
});

describe("organizing documents", () => {
  it("changes metadata and lifecycle without touching content", async () => {
    const h = setup();
    const { recordId } = await h.store.create(chain(5, "Plan"));
    h.batches.length = 0;
    await h.store.rename(recordId, "Roadmap");
    await h.store.setTags(recordId, ["q1", " q1 ", "infra"]);
    await h.store.setFolder(recordId, "Platform");
    await h.store.setFavorite(recordId, true);
    await h.store.setDescription(recordId, "Quarterly plan");
    expect(h.batches.flat().every((m) => m.collection === "documents")).toBe(true);
    expect((await h.store.list())[0]).toMatchObject({ title: "Roadmap", tags: ["q1", "infra"], folder: "Platform", favorite: true, description: "Quarterly plan", rev: 1 });
    await h.store.setFolder(recordId, null);
    await h.store.setFavorite(recordId, false);
    const [cleared] = await h.store.list();
    expect(cleared!.folder).toBeUndefined();
    expect(cleared!.favorite).toBe(false);
  });

  it("archives, trashes and restores", async () => {
    const h = setup();
    const { recordId } = await h.store.create(chain(2));
    expect((await h.store.setState(recordId, "archived")).state).toBe("archived");
    const trashed = await h.store.setState(recordId, "trashed");
    expect(trashed).toMatchObject({ state: "trashed", trashedAt: NOW });
    const restored = await h.store.setState(recordId, "active");
    expect(restored.state).toBe("active");
    expect(restored.trashedAt).toBeUndefined();
    await h.store.load(recordId);
  });

  it("validates titles", () => {
    const h = setup();
    expect(() => h.store.rename("x", "   ")).toThrow(RangeError);
    expect(() => h.store.rename("x", "y".repeat(121))).toThrow(RangeError);
  });

  it("duplicates into an independent document", async () => {
    const h = setup();
    const { recordId, doc } = await h.store.create(chain(20, "Original"));
    const copy = await h.store.duplicate(recordId);
    expect(copy.recordId).not.toBe(recordId);
    expect(copy.doc).toMatchObject({ title: "Copy of Original", revision: 1 });
    expect(copy.doc.id).not.toBe(doc.id);
    await h.store.delete(copy.recordId);
    expect((await h.store.load(recordId)).doc).toEqual(doc);
  });

  it("deletes the index and every chunk, even for large documents", async () => {
    const h = setup();
    const keep = await h.store.create(chain(10, "Keep"));
    const drop = await h.store.create(chain(800, "Drop"));
    await h.store.delete(drop.recordId);
    expect((await h.store.list()).map((d) => d.title)).toEqual(["Keep"]);
    expect([...new Set(rows(h, "chunks").map((r) => r.data.doc))]).toEqual([keep.doc.id]);
  });
});

describe("quota", () => {
  it("refuses a save that would exceed the record limit before writing anything", async () => {
    const h = setup({ quota: { records: 6, bytes: 33554432 } });
    await h.store.create(chain(4, "First"));
    const before = (await h.store.usage()).records;
    h.batches.length = 0;
    await expect(h.store.create(chain(300, "Too big"))).rejects.toBeInstanceOf(QuotaError);
    expect(h.batches).toEqual([]);
    expect((await h.store.usage()).records).toBe(before);
  });

  it("refuses a save that would exceed the byte limit and says how much is free", async () => {
    const h = setup({ quota: { records: 5000, bytes: 20000 } });
    await expect(h.store.create(chain(120, "Large"))).rejects.toThrow(/MB/);
  });

  it("reports usage against the approved quota", async () => {
    const h = setup();
    await h.store.create(chain(10));
    const usage = await h.store.usage();
    expect(usage).toMatchObject({ maxRecords: 5000, maxBytes: 33554432 });
    expect(usage.records).toBe(rows(h, "documents").length + rows(h, "chunks").length);
  });
});

describe("repair", () => {
  it("removes old orphan chunks and spares recent ones", async () => {
    const h = setup();
    const { recordId } = await h.store.create(chain(10));
    const referenced = rows(h, "chunks").length;
    const orphan = async (tag: string) => (await h.storage.batch({ key: `orphan${tag}000`, changes: [{ op: "create", collection: "chunks", data: { doc: "doc_orphan000000", key: "sem", seq: 0, hash: tag.padEnd(16, "0"), items: [] } }] })).changes[0]!.id;
    const fresh = await orphan("fresh");
    const stale = await orphan("stale");
    h.raw.set("chunks", rows(h, "chunks").map((r) => (r.id === stale ? { ...r, created_at: "2026-01-01T00:00:00.000Z" } : r)));
    expect(await h.store.repair()).toEqual({ removed: 1, kept: 1 });
    const ids = rows(h, "chunks").map((r) => r.id);
    expect(ids).toContain(fresh);
    expect(ids).not.toContain(stale);
    expect(ids).toHaveLength(referenced + 1);
    await h.store.load(recordId);
  });
});

describe("Lattice publication", () => {
  const publish = (doc: ReturnType<typeof chain>, ids: string[], on = true) =>
    run(doc, ids.map((id) => ({ op: "entity.update", id, patch: { published: on } })));
  const ok = <T,>(out: { ok: true; doc: T } | { ok: false }) => { if (!out.ok) throw new Error("edit failed"); return out.doc; };

  it("keeps one child record per published element, renamed and removed with the document", async () => {
    const h = setup();
    const created = await h.store.create(chain(4, "Pub"));
    const [a, b] = Object.keys(created.doc.entities);
    const first = await h.store.save(created.recordId, ok(publish(created.doc, [a!, b!])));
    expect(Object.keys(first.published ?? {})).toEqual(expect.arrayContaining([a, b]));
    let rows = h.raw.get("entities") ?? [];
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.data.parentId === created.recordId && r.data.shared === true)).toBe(true);

    const renamed = ok(run(first.doc, [{ op: "entity.update", id: a!, patch: { name: "Renamed" } }, { op: "entity.update", id: b!, patch: { published: false } }]));
    const second = await h.store.save(created.recordId, renamed);
    rows = h.raw.get("entities") ?? [];
    expect(rows.map((r) => r.data.title)).toEqual(["Renamed"]);
    expect(second.published).toEqual({ [a!]: rows[0]!.id });
    expect(await h.store.entityForRecord(rows[0]!.id)).toEqual({ docId: created.doc.id, entityId: a });

    const reloaded = await h.store.load(created.recordId);
    expect(reloaded.published).toEqual({ [a!]: rows[0]!.id });
  });

  it("leaves published elements untouched when the document is trashed or archived, so Lattice links survive", async () => {
    const h = setup();
    const created = await h.store.create(chain(2, "Trash"));
    const id = Object.keys(created.doc.entities)[0]!;
    await h.store.save(created.recordId, ok(publish(created.doc, [id])));
    const before = structuredClone(h.raw.get("entities"));
    await h.store.setState(created.recordId, "trashed");
    await h.store.setState(created.recordId, "archived");
    await h.store.setState(created.recordId, "active");
    expect(h.raw.get("entities")).toEqual(before);
  });

  it("does not publish copies, and deletes child records with the document", async () => {
    const h = setup();
    const created = await h.store.create(chain(3, "Copy"));
    const saved = await h.store.save(created.recordId, ok(publish(created.doc, Object.keys(created.doc.entities))));
    const copy = await h.store.duplicate(created.recordId);
    expect(Object.values(copy.doc.entities).some((e) => e.published)).toBe(false);
    expect(h.raw.get("entities")).toHaveLength(3);
    await h.store.delete(saved.recordId);
    expect(h.raw.get("entities") ?? []).toHaveLength(0);
  });

  it("reports a failed publication without failing the save", async () => {
    const h = setup();
    const created = await h.store.create(chain(2, "Fail"));
    h.failWhen.fn = (changes) => changes.some((c) => c.collection === "entities");
    const out = await h.store.save(created.recordId, ok(publish(created.doc, [Object.keys(created.doc.entities)[0]!])));
    expect(out.doc.revision).toBe(2);
    expect(out.publishError).toMatch(/network/);
  });
});

describe("library latency and lifecycle", () => {
  it("uses two writes for a starter, then one indexed chunk query instead of per-chunk calls", async () => {
    const h = setup();
    const calls: string[] = [];
    const {get,query,quota} = h.storage;
    h.storage.get = (c,id) => { calls.push("get "+c); return get(c,id); };
    h.storage.query = input => { calls.push("query "+input.collection); return query(input); };
    h.storage.quota = () => { calls.push("quota"); return quota(); };
    const created = await h.store.create(chain(3));
    expect(h.batches).toHaveLength(2);
    expect(calls).toEqual([]);
    await h.store.list();
    calls.length = 0;
    expect((await h.store.load(created.recordId)).doc).toEqual(created.doc);
    expect(calls.sort()).toEqual(["get documents","query chunks","query entities"]);
  });

  it("prevents stale edits in trash and refuses a stale purge after restore", async () => {
    const h = setup();
    const {recordId,doc} = await h.store.create(chain(3));
    await h.store.setState(recordId,"trashed");
    await expect(h.store.load(recordId)).rejects.toThrow(/Trash/);
    await expect(h.store.save(recordId,doc)).rejects.toBeInstanceOf(ConflictError);
    await h.store.setState(recordId,"active");
    await expect(h.store.delete(recordId,true)).rejects.toBeInstanceOf(ConflictError);
    expect((await h.store.load(recordId)).doc).toEqual(doc);
  });

  it("purges a damaged document even if a chunk was already removed", async () => {
    const h = setup();
    const {recordId} = await h.store.create(chain(3));
    await h.store.setState(recordId,"trashed");
    h.raw.set("chunks",rows(h,"chunks").slice(1));
    await h.store.delete(recordId,true);
    expect(await h.store.list()).toEqual([]);
    expect(rows(h,"chunks")).toEqual([]);
  });

  it("keeps published children on a failed delete and allows a retry", async () => {
    const h = setup();
    const {recordId,doc} = await h.store.create(chain(3));
    const out = run(doc, Object.keys(doc.entities).map(id => ({op: "entity.update", id, patch: {published:true}})));
    if (!out.ok) throw new Error("Could not prepare publication");
    await h.store.save(recordId, out.doc);
    await h.store.setState(recordId,"trashed");
    h.failWhen.fn = changes => changes.some(c => c.op==="remove" && c.collection==="documents");
    await expect(h.store.delete(recordId,true)).rejects.toThrow("network dropped");
    expect(rows(h,"entities")).toHaveLength(3);
    expect((await h.store.list())[0]?.state).toBe("trashed");
    h.failWhen.fn = null;
    await h.store.delete(recordId,true);
    expect(await h.store.list()).toEqual([]);
    expect(rows(h,"entities")).toEqual([]);
    expect(rows(h,"chunks")).toEqual([]);
  });
});
