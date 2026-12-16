import { migrateDocument } from "../migrations";
import { documentStats } from "../document-model/selectors";
import type { AxiomDocument, Dataset } from "../schema/document";
import { LIMITS } from "../schema/limits";
import { checkIntegrity } from "../validation/integrity";
import { canonicalJson, canonicalSize, contentHash } from "./canonical";

/** One logical record inside a chunk. `k` names the kind, `v` is the value. */
export interface Item {
  k: string;
  v: Record<string, unknown>;
}

export interface ChunkDraft {
  doc: string;
  key: string;
  seq: number;
  hash: string;
  items: Item[];
}

export interface IndexFields {
  rev: number;
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
  title: string;
  description: string;
  kind: string;
  tags: string[];
  folder?: string;
  stats: { pages: number; entities: number; relationships: number; datasets: number; bytes: number };
}

export class ItemTooLargeError extends Error {
  constructor(readonly kind: string, readonly bytes: number, readonly limit: number) {
    super(`A ${kind} is ${bytes} bytes, above the ${limit} byte chunk limit.`);
    this.name = "ItemTooLargeError";
  }
}

export class DocumentTooLargeError extends Error {
  constructor(readonly chunks: number) {
    super(`The document needs ${chunks} chunks. A document can use at most ${LIMITS.maxChunksPerDocument}.`);
    this.name = "DocumentTooLargeError";
  }
}

export class CorruptDocumentError extends Error {
  constructor(message: string, readonly detail?: string[]) {
    super(message);
    this.name = "CorruptDocumentError";
  }
}

const byId = (a: Item, b: Item) => idOf(a).localeCompare(idOf(b));
const idOf = (item: Item) => String(item.v.id ?? `${item.v.dataset}:${String(item.v.from).padStart(8, "0")}`);

function bucketOf(id: string, buckets: number): number {
  return parseInt(contentHash(id).slice(0, 8), 16) % buckets;
}

/**
 * Spreads items over chunks by hashing each id into a bucket. A small edit changes one bucket, so one chunk is
 * rewritten. The bucket count only grows in powers of two, and only when a part outgrows its chunks.
 */
export function packPart(docId: string, key: string, items: Item[]): ChunkDraft[] {
  if (items.length === 0) return [];
  const overhead = canonicalSize({ doc: docId, key, seq: 1023, hash: "0".repeat(16), items: [] });
  const budget = LIMITS.chunkBytes - overhead;
  const sizes = new Map<Item, number>();
  let total = 0;
  for (const item of items) {
    const size = canonicalSize(item);
    if (size + 1 > budget) throw new ItemTooLargeError(item.k, size, budget);
    sizes.set(item, size + 1);
    total += size + 1;
  }
  let buckets = 1;
  while (buckets * budget * 0.6 < total && buckets < 1024) buckets *= 2;
  for (;;) {
    const filled: Item[][] = Array.from({ length: buckets }, () => []);
    const used = new Array<number>(buckets).fill(0);
    let overflow = false;
    for (const item of [...items].sort(byId)) {
      const b = bucketOf(idOf(item), buckets);
      filled[b]!.push(item);
      used[b]! += sizes.get(item)!;
      if (used[b]! > budget) overflow = true;
    }
    if (overflow && buckets < 1024) {
      buckets *= 2;
      continue;
    }
    if (overflow) throw new ItemTooLargeError(key, Math.max(...used), budget);
    return filled
      .map((list, seq) => ({ list, seq }))
      .filter(({ list }) => list.length > 0)
      .map(({ list, seq }) => ({ doc: docId, key, seq, hash: contentHash(canonicalJson({ key, seq, items: list })), items: list }));
  }
}

const ROW_BLOCK_BYTES = 6000;

function datasetItems(dataset: Dataset): Item[] {
  const items: Item[] = [{ k: "dataset", v: { id: dataset.id, name: dataset.name, columns: dataset.columns } }];
  let from = 0;
  let block: unknown[][] = [];
  let size = 0;
  const flush = () => {
    if (block.length) items.push({ k: "rows", v: { dataset: dataset.id, from, rows: block } });
  };
  dataset.rows.forEach((row, index) => {
    const rowSize = canonicalSize(row) + 1;
    if (rowSize > ROW_BLOCK_BYTES) throw new ItemTooLargeError("dataset row", rowSize, ROW_BLOCK_BYTES);
    if (size + rowSize > ROW_BLOCK_BYTES) {
      flush();
      from = index;
      block = [];
      size = 0;
    }
    block.push(row);
    size += rowSize;
  });
  flush();
  return items;
}

/** Splits a document into named parts. Meaning, drawing and data change at different rates, so they are stored apart. */
export function partsOf(doc: AxiomDocument): Map<string, Item[]> {
  const parts = new Map<string, Item[]>();
  const push = (key: string, k: string, v: object) => {
    if (!parts.has(key)) parts.set(key, []);
    parts.get(key)!.push({ k, v: v as Record<string, unknown> });
  };
  push("doc", "meta", {
    id: "meta", docId: doc.id, schemaVersion: doc.schemaVersion, workspaceId: doc.workspaceId, type: doc.type,
    view: doc.view, appliedBatches: doc.appliedBatches,
  });
  for (const page of doc.pages) push("doc", "page", page);
  for (const layer of doc.layers) push("doc", "layer", layer);
  for (const [pageId, config] of Object.entries(doc.layouts)) push("doc", "layout", { id: pageId, config });
  for (const ref of Object.values(doc.refs)) push("doc", "ref", ref);
  for (const entity of Object.values(doc.entities)) push("sem", "entity", entity);
  for (const rel of Object.values(doc.relationships)) push("sem", "relationship", rel);
  const page = (pageId: string) => `pg:${pageId}`;
  for (const p of Object.values(doc.placements)) push(page(p.pageId), "placement", p);
  for (const r of Object.values(doc.routes)) push(page(r.pageId), "route", r);
  for (const a of Object.values(doc.annotations)) push(page(a.pageId), "annotation", a);
  for (const g of Object.values(doc.groups)) push(page(g.pageId), "group", g);
  for (const c of Object.values(doc.charts)) push(page(c.pageId), "chart", c);
  for (const dataset of Object.values(doc.datasets)) for (const item of datasetItems(dataset)) push("data", item.k, item.v);
  return parts;
}

export function encodeDocument(doc: AxiomDocument): { chunks: ChunkDraft[]; index: IndexFields } {
  const chunks: ChunkDraft[] = [];
  for (const [key, items] of partsOf(doc)) chunks.push(...packPart(doc.id, key, items));
  if (chunks.length > LIMITS.maxChunksPerDocument) throw new DocumentTooLargeError(chunks.length);
  const bytes = chunks.reduce((sum, chunk) => sum + canonicalSize(chunk), 0);
  return {
    chunks,
    index: {
      rev: doc.revision, schemaVersion: doc.schemaVersion, createdAt: doc.createdAt, updatedAt: doc.updatedAt, title: doc.title,
      description: doc.description, kind: doc.type, tags: doc.tags, ...(doc.folder ? { folder: doc.folder } : {}),
      stats: { ...documentStats(doc), bytes },
    },
  };
}

export interface DecodeInput {
  index: { rev: number; createdAt: string; updatedAt: string; title: string; description?: string; tags?: string[]; folder?: string };
  chunks: Array<Pick<ChunkDraft, "key" | "seq" | "items">>;
}

/** Rebuilds a document from stored chunks, migrates it to the current schema and checks its integrity. */
export function decodeDocument({ index, chunks }: DecodeInput): AxiomDocument {
  const items = new Map<string, Item[]>();
  for (const chunk of [...chunks].sort((a, b) => a.key.localeCompare(b.key) || a.seq - b.seq)) {
    for (const item of chunk.items) {
      if (!items.has(chunk.key)) items.set(chunk.key, []);
      items.get(chunk.key)!.push(item);
    }
  }
  const all = [...items.values()].flat();
  const meta = all.find((i) => i.k === "meta")?.v;
  if (!meta) throw new CorruptDocumentError("The document has no metadata chunk.");
  const pick = (kind: string) => all.filter((i) => i.k === kind).map((i) => i.v);
  const map = (kind: string) => Object.fromEntries(pick(kind).map((v) => [String(v.id), v]));

  const datasets: Record<string, Dataset> = {};
  for (const v of pick("dataset")) datasets[String(v.id)] = { ...(v as object), rows: [] } as unknown as Dataset;
  const rowBlocks = pick("rows").sort((a, b) => Number(a.from) - Number(b.from));
  for (const block of rowBlocks) {
    const target = datasets[String(block.dataset)];
    if (!target) throw new CorruptDocumentError("A dataset row block has no dataset.");
    target.rows.push(...(block.rows as Dataset["rows"]));
  }

  const raw = {
    schemaVersion: meta.schemaVersion,
    id: meta.docId,
    workspaceId: meta.workspaceId ?? null,
    type: meta.type,
    title: index.title,
    description: index.description ?? "",
    tags: index.tags ?? [],
    ...(index.folder ? { folder: index.folder } : {}),
    revision: index.rev,
    createdAt: index.createdAt,
    updatedAt: index.updatedAt,
    pages: pick("page"),
    layers: pick("layer"),
    entities: map("entity"),
    relationships: map("relationship"),
    placements: map("placement"),
    routes: map("route"),
    annotations: map("annotation"),
    groups: map("group"),
    datasets,
    charts: map("chart"),
    refs: map("ref"),
    layouts: Object.fromEntries(pick("layout").map((v) => [String(v.id), v.config])),
    view: meta.view,
    appliedBatches: meta.appliedBatches ?? [],
  };
  let doc: AxiomDocument;
  try {
    doc = migrateDocument(raw).doc;
  } catch (error) {
    if (error instanceof Error && error.name === "UnsupportedVersionError") throw error;
    const detail = error instanceof Error && "issues" in error ? (error as { issues: Array<{ path: Array<string | number>; message: string }> }).issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) : undefined;
    throw new CorruptDocumentError("The stored document does not match the schema.", detail);
  }
  const problems = checkIntegrity(doc);
  if (problems.length) throw new CorruptDocumentError("The stored document is inconsistent.", problems.slice(0, 5).map((p) => p.message));
  return doc;
}
