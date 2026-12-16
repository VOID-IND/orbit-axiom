import { CURRENT_SCHEMA_VERSION } from "../../src/core/schema/document";
import { describe, expect, it } from "vitest";
import { createThumbnail } from "../../src/core/document-model/thumbnail";
import { registerMigration, unregisterMigration, migrateDocument, UnsupportedVersionError } from "../../src/core/migrations";
import { AxiomDocumentSchema } from "../../src/core/schema/document";
import { LIMITS } from "../../src/core/schema/limits";
import { canonicalJson, canonicalSize, contentHash } from "../../src/core/storage/canonical";
import { CorruptDocumentError, DocumentTooLargeError, decodeDocument, encodeDocument, ItemTooLargeError, packPart } from "../../src/core/storage/codec";
import { ImportError, exportNative, importNative } from "../../src/core/storage/native";
import { sequentialIdGen } from "../../src/core/schema/ids";
import { batch, chain, freshDoc, run } from "./helpers";

describe("canonical size matches VOID Core", () => {
  // Expected values come from Python: len(json.dumps(v, sort_keys=True, separators=(",", ":"), allow_nan=False)).
  it.each([
    ["ascii", { b: 1, a: "hello" }, 19],
    ["unicode", { t: "café ☕ 日本語" }, 43],
    ["emoji", { t: "😀" }, 20],
    ["controls", { t: 'a\nb\t"c"\\ \u0001 \u007f' }, 35],
    ["nested", { z: [1, 2.5, true, null, { y: "é" }], a: {} }, 45],
  ])("%s", (_name, value, bytes) => {
    expect(canonicalSize(value)).toBe(bytes);
  });

  it("sorts keys and ignores undefined fields", () => {
    expect(canonicalJson({ b: 1, a: undefined, c: [undefined] })).toBe('{"b":1,"c":[null]}');
  });

  it("produces stable hashes", () => {
    expect(contentHash("abc")).toBe(contentHash("abc"));
    expect(contentHash("abc")).not.toBe(contentHash("abd"));
    expect(contentHash("x")).toHaveLength(16);
  });
});

describe("chunk packing", () => {
  const items = (n: number, pad = 0) => Array.from({ length: n }, (_, i) => ({ k: "entity", v: { id: `ent_${String(i).padStart(12, "0")}`, name: `Element ${i}`, pad: "x".repeat(pad) } }));

  it("keeps every chunk inside the limit, including text that escapes to six bytes per character", () => {
    const heavy = Array.from({ length: 300 }, (_, i) => ({ k: "entity", v: { id: `ent_${String(i).padStart(12, "0")}`, name: "日本語の名前".repeat(8) } }));
    const chunks = packPart("doc_000000000001", "sem", heavy);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(canonicalSize(chunk)).toBeLessThanOrEqual(LIMITS.chunkBytes);
    expect(chunks.flatMap((c) => c.items)).toHaveLength(300);
  });

  it("changes only the chunk that holds an edited item", () => {
    const base = packPart("doc_000000000001", "sem", items(400));
    const edited = items(400);
    edited[137]!.v.name = "Edited";
    const next = packPart("doc_000000000001", "sem", edited);
    expect(next.length).toBe(base.length);
    const changed = next.filter((c, i) => c.hash !== base[i]!.hash);
    expect(changed).toHaveLength(1);
  });

  it("refuses an item that cannot fit in any chunk", () => {
    expect(() => packPart("doc_000000000001", "sem", [{ k: "entity", v: { id: "ent_000000000001", blob: "x".repeat(LIMITS.chunkBytes) } }])).toThrow(ItemTooLargeError);
  });

  it("packs nothing for an empty part", () => {
    expect(packPart("doc_000000000001", "sem", [])).toEqual([]);
  });
});

describe("document codec", () => {
  it("round-trips a document exactly", () => {
    const doc = chain(40);
    const { chunks, index } = encodeDocument({ ...doc, revision: 3 });
    const back = decodeDocument({ index: { ...index, rev: 3 }, chunks });
    expect(back).toEqual({ ...doc, revision: 3 });
    expect(AxiomDocumentSchema.safeParse(back).success).toBe(true);
  });

  it("separates meaning, drawing and data into different chunks", () => {
    const doc = chain(5);
    const keys = new Set(encodeDocument(doc).chunks.map((c) => c.key));
    expect(keys.has("doc")).toBe(true);
    expect(keys.has("sem")).toBe(true);
    expect([...keys].some((k) => k.startsWith("pg:"))).toBe(true);
  });

  it("moving an element rewrites drawing chunks only, not the semantic model", () => {
    const doc = chain(30);
    const before = encodeDocument(doc).chunks;
    const [placementId] = Object.keys(doc.placements);
    const moved = run(doc, [{ op: "placement.move", ids: [placementId], dx: 10, dy: 0 }]);
    if (!moved.ok) throw new Error("expected ok");
    const after = encodeDocument(moved.doc).chunks;
    const hash = (list: typeof before, key: string) => list.filter((c) => c.key === key).map((c) => c.hash).join();
    expect(hash(after, "sem")).toBe(hash(before, "sem"));
    expect(hash(after, "doc")).toBe(hash(before, "doc"));
    expect(after.filter((c) => c.key.startsWith("pg:")).map((c) => c.hash).join()).not.toBe(before.filter((c) => c.key.startsWith("pg:")).map((c) => c.hash).join());
  });

  it("stores large datasets in row blocks and restores them in order", () => {
    const { doc } = freshDoc();
    const rows = Array.from({ length: 3000 }, (_, i) => [`row ${i}`, i, i % 2 === 0]);
    const out = batch(doc, {
      operations: [{ op: "dataset.create", id: "$d", value: { name: "Big", columns: [{ name: "label", type: "string" }, { name: "n", type: "number" }, { name: "even", type: "boolean" }], rows } }],
    });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    const { chunks, index } = encodeDocument(out.doc);
    for (const chunk of chunks) expect(canonicalSize(chunk)).toBeLessThanOrEqual(LIMITS.chunkBytes);
    const back = decodeDocument({ index, chunks });
    const dataset = Object.values(back.datasets)[0]!;
    expect(dataset.rows).toHaveLength(3000);
    expect(dataset.rows[2999]).toEqual(["row 2999", 2999, false]);
    expect(dataset.rows[1500]![0]).toBe("row 1500");
  });

  it("fails loudly on a missing metadata chunk or inconsistent content", () => {
    const doc = chain(3);
    const { chunks, index } = encodeDocument(doc);
    expect(() => decodeDocument({ index, chunks: chunks.filter((c) => c.key !== "doc") })).toThrow(CorruptDocumentError);
    expect(() => decodeDocument({ index, chunks: chunks.filter((c) => c.key !== "sem") })).toThrow(CorruptDocumentError);
  });

  it("refuses a document that needs more chunks than the index can list", () => {
    let { doc } = freshDoc();
    const ids = sequentialIdGen(200000);
    for (let batchNo = 0; batchNo < 10; batchNo += 1) {
      const operations = Array.from({ length: 500 }, (_, i) => ({ op: "entity.create", value: { type: "node", name: `E${batchNo}-${i}`, attrs: { pad: "p".repeat(900) } } }));
      const out = batch(doc, { operations }, ids);
      if (!out.ok) throw new Error(JSON.stringify(out.errors));
      doc = out.doc;
    }
    expect(Object.keys(doc.entities)).toHaveLength(5000);
    expect(() => encodeDocument(doc)).toThrow(DocumentTooLargeError);
  });
});

describe("migrations", () => {
  it("refuses documents from a newer version and unreadable versions", () => {
    const doc = chain(1);
    expect(() => migrateDocument({ ...doc, schemaVersion: CURRENT_SCHEMA_VERSION + 1 })).toThrow(UnsupportedVersionError);
    expect(() => migrateDocument({ ...doc, schemaVersion: "1" })).toThrow(UnsupportedVersionError);
    expect(() => migrateDocument(null)).toThrow(UnsupportedVersionError);
  });

  it("opens version 1 documents as version 2", () => {
    const out = migrateDocument({ ...chain(2), schemaVersion: 1 });
    expect(out).toMatchObject({ from: 1, migrated: true });
    expect(out.doc.schemaVersion).toBe(2);
  });

  it("runs registered steps in order and tags each step's version", () => {
    const base = CURRENT_SCHEMA_VERSION;
    registerMigration(base, (raw) => ({ ...raw, description: `${String(raw.description)}+1` }));
    registerMigration(base + 1, (raw) => ({ ...raw, description: `${String(raw.description)}+2` }));
    try {
      const out = migrateDocument({ ...chain(1), description: "d" }, base + 2, (raw) => raw as never);
      expect(out.doc.description).toBe("d+1+2");
      expect(out.doc.schemaVersion).toBe(base + 2);
      expect(out.migrated).toBe(true);
    } finally {
      unregisterMigration(base);
      unregisterMigration(base + 1);
    }
  });

  it("fails when a step is missing instead of skipping it", () => {
    expect(() => migrateDocument(chain(1), CURRENT_SCHEMA_VERSION + 1, (raw) => raw as never)).toThrow(/No migration/);
  });
});

describe("native format", () => {
  it("round-trips the editable structure with a fresh identity", () => {
    const doc = chain(12);
    const text = exportNative({ ...doc, revision: 9, workspaceId: "ws-1" });
    const back = importNative(text, { workspaceId: "ws-2" });
    expect(back.id).not.toBe(doc.id);
    expect(back.revision).toBe(0);
    expect(back.workspaceId).toBe("ws-2");
    expect({ ...back, id: doc.id, revision: 9, workspaceId: "ws-1", createdAt: doc.createdAt, updatedAt: doc.updatedAt }).toEqual({ ...doc, revision: 9, workspaceId: "ws-1" });
  });

  it("rejects foreign files, bad JSON, newer formats and oversized input", () => {
    expect(() => importNative("not json")).toThrow(ImportError);
    expect(() => importNative(JSON.stringify({ hello: 1 }))).toThrow(/not an AXIOM/);
    expect(() => importNative(JSON.stringify({ format: "axiom.document", formatVersion: 99, document: {} }))).toThrow(/Update AXIOM/);
    expect(() => importNative("x".repeat(9 * 1024 * 1024))).toThrow(/8 MB/);
  });

  it("rejects a document with a dangling reference", () => {
    const doc = chain(3);
    const broken = { ...doc, placements: { ...doc.placements } };
    const [id] = Object.keys(broken.placements);
    broken.placements[id!] = { ...broken.placements[id!]!, entityId: "ent_zzzzzzzzzzzz" };
    expect(() => importNative(exportNative(broken))).toThrow(ImportError);
  });

  it("does not run or fetch anything embedded in text fields", () => {
    const { doc } = freshDoc();
    const out = batch(doc, { operations: [{ op: "entity.create", value: { type: "node", name: "<img src=x onerror=alert(1)>", description: "<script>alert(1)</script>" } }] });
    if (!out.ok) throw new Error("expected ok");
    const back = importNative(exportNative(out.doc));
    expect(Object.values(back.entities)[0]!.name).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("thumbnails", () => {
  it("summarises the first page as numbers only", () => {
    const thumb = createThumbnail(chain(8))!;
    expect(thumb.r).toHaveLength(8);
    expect(thumb.l).toHaveLength(7);
    expect(Math.max(thumb.w, thumb.h)).toBe(200);
    expect(JSON.stringify(thumb)).not.toMatch(/[<>]/);
  });

  it("is absent for an empty document and bounded for a huge one", () => {
    expect(createThumbnail(freshDoc().doc)).toBeUndefined();
    const thumb = createThumbnail(chain(150))!;
    expect(thumb.r.length).toBeLessThanOrEqual(60);
    expect(thumb.l.length).toBeLessThanOrEqual(80);
    expect(canonicalSize(thumb)).toBeLessThan(3000);
  });
});
