import { z } from "zod";
import type { BatchResult, JsonObject, Mutation, Quota, RecordItem, RecordPage } from "@void-platform/sdk";
import { createThumbnail, type Thumbnail } from "../../core/document-model/thumbnail";
import type { AxiomDocument } from "../../core/schema/document";
import { LIMITS } from "../../core/schema/limits";
import { randomIdGen, type IdGen } from "../../core/schema/ids";
import { canonicalSize } from "../../core/storage/canonical";
import {
  CorruptDocumentError, DocumentTooLargeError, decodeDocument, encodeDocument, type ChunkDraft,
} from "../../core/storage/codec";

export { CorruptDocumentError, DocumentTooLargeError };

export type DocumentState = "active" | "archived" | "trashed";

const ThumbnailSchema = z.object({
  w: z.number().int(), h: z.number().int(), r: z.array(z.array(z.number().int())), l: z.array(z.array(z.number().int())),
}).strict();

export const IndexRecordSchema = z.object({
  title: z.string().min(1).max(120),
  docId: z.string().max(64).optional(),
  description: z.string().max(500).optional(),
  kind: z.string().min(1).max(40),
  state: z.enum(["active", "archived", "trashed"]),
  favorite: z.boolean().optional(),
  tags: z.array(z.string()).max(12).optional(),
  folder: z.string().max(60).optional(),
  rev: z.number().int().min(0),
  schemaVersion: z.number().int().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  trashedAt: z.string().optional(),
  stats: z.object({
    pages: z.number().int().optional(), entities: z.number().int().optional(), relationships: z.number().int().optional(),
    datasets: z.number().int().optional(), bytes: z.number().int().optional(),
  }).strict().optional(),
  thumbnail: ThumbnailSchema.optional(),
  chunks: z.array(z.string()).max(LIMITS.maxChunksPerDocument),
}).strict();
export type IndexRecord = z.infer<typeof IndexRecordSchema>;

export interface DocumentSummary {
  /** The VOID record id. Lattice and deep links use this id. */
  id: string;
  /** The document's own stable id (doc_…). */
  docId?: string;
  title: string;
  description: string;
  kind: string;
  state: DocumentState;
  favorite: boolean;
  tags: string[];
  folder?: string;
  rev: number;
  createdAt: string;
  updatedAt: string;
  trashedAt?: string;
  stats: NonNullable<IndexRecord["stats"]>;
  thumbnail?: Thumbnail;
  /** Set when the index record cannot be read. The document can still be removed. */
  corrupt?: string;
}

export interface LoadedDocument {
  recordId: string;
  doc: AxiomDocument;
  /** Lattice record ids of published entities, by entity id. */
  published?: Record<string, string>;
  /** Set when the document saved but its published entities could not be updated in Lattice. */
  publishError?: string;
}

/** At most this many entities of one document appear in Lattice. */
export const MAX_PUBLISHED = 200;

export class ConflictError extends Error {
  constructor(message = "This document changed elsewhere since you opened it. Reload it to continue.") {
    super(message);
    this.name = "ConflictError";
  }
}

export class QuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaError";
  }
}

export class NotFoundError extends Error {
  constructor(what = "The document") {
    super(`${what} no longer exists.`);
    this.name = "NotFoundError";
  }
}

export interface Usage {
  records: number;
  bytes: number;
  maxRecords: number;
  maxBytes: number;
}

/**
 * The subset of the VOID 1.2 storage bridge the store uses. In the app it is `app.commands` plus `storage.get`.
 * Every write goes through `batch`, which is atomic and checks each record's revision inside Core's transaction.
 */
export interface StorageApi {
  get(collection: string, id: string): Promise<RecordItem>;
  query(input: { collection: string; where?: Record<string, string | number | boolean>; sort?: "updated" | "-updated" | "id" | "-id"; limit?: number; after?: string }): Promise<RecordPage>;
  batch(input: { key: string; dryRun?: boolean; changes: Mutation[] }): Promise<BatchResult>;
  quota(): Promise<Quota>;
}

const DOCS = "documents";
const CHUNKS = "chunks";
const HISTORY = "history";
/** Child records that make published entities visible in Lattice. Their parent is the document's index record. */
const ENTITIES = "entities";
/** Revision log entries kept per document. Older ones are removed on save. */
export const HISTORY_LIMIT = 30;

export interface HistoryEntry {
  id: string;
  rev: number;
  at: string;
  summary: string;
  /** False when the change was too large to log, so revisions before it cannot be restored. */
  restorable: boolean;
}

/** What a save records in the revision log: patches that undo it. */
export interface SaveNote {
  summary: string;
  inverse: unknown[];
}
/** Core limits a batch to 32 changes and 256 KiB. Leave room for the envelope. */
const BATCH_CHANGES = 32;
const BATCH_BYTES = 200 * 1024;
/** Chunks younger than this are never treated as orphans, because a save may be about to reference them. */
const ORPHAN_GRACE_MS = 15 * 60 * 1000;

interface Ref {
  id: string;
  key: string;
  seq: number;
  hash: string;
  /** Record revision. Chunks are immutable, so this stays at the value Core returned on create. */
  rev: number;
}

const formatRef = (r: Ref) => `${r.id}|${r.key}|${r.seq}|${r.hash}|${r.rev}`;
function parseRef(text: string): Ref {
  const [id, key, seq, hash, rev] = text.split("|");
  if (!id || !key || seq === undefined || !hash) throw new CorruptDocumentError("The index lists a malformed chunk.");
  return { id, key, seq: Number(seq), hash, rev: rev === undefined ? 1 : Number(rev) };
}

type Code = string | undefined;
const codeOf = (error: unknown): Code => (error as { code?: string } | null)?.code;
const isConflict = (error: unknown) => codeOf(error) === "conflict" || /revision|stale/i.test(String((error as Error)?.message));
const isQuota = (error: unknown) => /quota/i.test(String((error as Error)?.message));
const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Lattice could not be updated.");

export interface StoreDeps {
  storage: StorageApi;
  now?: () => string;
  ids?: IdGen;
  /** Batch idempotency keys. Tests inject a deterministic source. */
  keys?: () => string;
}

/**
 * Persists documents in VOID extension storage as one small index record plus immutable content chunks.
 *
 * A save stages new chunks first. Nothing references them yet, so readers keep seeing the old revision. It then
 * swaps the index in one atomic batch that also requires the index's current revision and removes replaced chunks.
 * A concurrent save makes that batch fail as a whole. The staged chunks are then removed.
 */
export class DocumentStore {
  // Only use list metadata to start parallel reads. Always verify against a fresh index.
  private hints = new Map<string, string>();
  private quotaRead?: Promise<Usage>;
  private readonly now: () => string;
  private readonly key: () => string;

  constructor(private readonly deps: StoreDeps) {
    this.now = deps.now ?? (() => new Date().toISOString());
    this.key = deps.keys ?? (() => globalThis.crypto.randomUUID().replace(/-/g, ""));
  }

  private get storage() {
    return this.deps.storage;
  }

  // ── reading ────────────────────────────────────────────────────────────────────────────────────────────────────

  private summarize(item: RecordItem): DocumentSummary {
    const parsed = IndexRecordSchema.safeParse(item.data);
    if (!parsed.success) {
      const title = typeof item.data.title === "string" ? item.data.title : "Unreadable document";
      return {
        id: item.id, title, description: "", kind: "unknown", state: "active", favorite: false, tags: [], rev: 0,
        createdAt: item.created_at, updatedAt: item.updated_at, stats: {}, corrupt: "The index record is not valid.",
      };
    }
    const d = parsed.data;
    return {
      id: item.id, docId: d.docId, title: d.title, description: d.description ?? "", kind: d.kind, state: d.state, favorite: d.favorite ?? false,
      tags: d.tags ?? [], folder: d.folder, rev: d.rev, createdAt: d.createdAt, updatedAt: d.updatedAt, trashedAt: d.trashedAt,
      stats: d.stats ?? {}, thumbnail: d.thumbnail,
    };
  }

  private async *all(collection: string, where?: Record<string, string>): AsyncGenerator<RecordItem> {
    let after: string | undefined;
    for (;;) {
      const page = await this.storage.query({ collection, ...(where ? { where } : {}), sort: "id", limit: 50, ...(after ? { after } : {}) });
      yield* page.items;
      if (!page.next_cursor) return;
      after = page.next_cursor;
    }
  }

  async list(): Promise<DocumentSummary[]> {
    const out: DocumentSummary[] = [];
    for await (const item of this.all(DOCS)) out.push(this.summarize(item));
    this.hints = new Map(out.flatMap(d => d.docId ? [[d.id, d.docId] as const] : []));
    return out;
  }

  private async readIndex(recordId: string): Promise<{ item: RecordItem; index: IndexRecord; revision: number }> {
    let item: RecordItem;
    try {
      item = await this.storage.get(DOCS, recordId);
    } catch (error) {
      if (codeOf(error) === "not_found") throw new NotFoundError();
      throw error;
    }
    const parsed = IndexRecordSchema.safeParse(item.data);
    if (!parsed.success) throw new CorruptDocumentError("The document index is not valid.", parsed.error.issues.slice(0, 3).map((i) => i.message));
    return { item, index: parsed.data, revision: item.revision ?? 1 };
  }

  private async readChunks(docId: string) {
    const values = new Map<string, RecordItem>();
    for await (const row of this.all(CHUNKS, { doc: docId })) {
      values.set(row.id, row);
      if (values.size >= LIMITS.maxChunksPerDocument) break;
    }
    return values;
  }

  async currentRevision(recordId: string): Promise<number | null> {
    try {
      const { index } = await this.readIndex(recordId);
      return index.rev;
    } catch {
      return null;
    }
  }

  async load(recordId: string): Promise<LoadedDocument> {
    const hint = this.hints.get(recordId);
    const preload = hint && this.readChunks(hint).catch(() => undefined);
    const publishedHint = hint && this.publishedMap(hint).catch(() => ({}));
    const { index } = await this.readIndex(recordId);
    if (index.state === "trashed") throw new Error("This diagram is in Trash. Restore it before opening.");
    const publishedPromise = index.docId && hint === index.docId ? publishedHint :
      index.docId && this.publishedMap(index.docId).catch(() => ({}));
    const rows = hint && hint === index.docId ? await preload :
      index.docId && index.chunks.length > 1 ? await this.readChunks(index.docId) : undefined;
    const chunks: ChunkDraft[] = [];
    // Match exact immutable IDs only. Queries can include newer staged chunks or miss a concurrent save.
    for (const text of index.chunks) {
      const ref = parseRef(text);
      try {
        const row = (rows && rows.get(ref.id)) || await this.storage.get(CHUNKS, ref.id);
        const chunk = row.data as unknown as ChunkDraft;
        if ((index.docId && chunk.doc !== index.docId) || chunk.key !== ref.key || chunk.seq !== ref.seq || chunk.hash !== ref.hash)
          throw new CorruptDocumentError("Chunk does not match its index.");
        chunks.push(chunk);
      } catch (error) {
        if (codeOf(error) === "not_found") throw new CorruptDocumentError(`A content chunk (${ref.key}) is missing.`);
        throw error;
      }
    }
    const doc = decodeDocument({ index, chunks });
    const published = publishedPromise ? await publishedPromise : await this.publishedMap(doc.id).catch(() => ({}));
    return { recordId, doc, published };
  }

  // ── Lattice publication ────────────────────────────────────────────────────────────────────────────────────────

  private async entityRecords(docId: string): Promise<RecordItem[]> {
    const rows: RecordItem[] = [];
    for await (const item of this.all(ENTITIES, { doc: docId })) rows.push(item);
    return rows;
  }

  /** Lattice record ids of a document's published entities, by entity id. */
  async publishedMap(docId: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const r of await this.entityRecords(docId)) if (r.data.shared === true && typeof r.data.entityId === "string") out[r.data.entityId] = r.id;
    return out;
  }

  /** The entity behind a Lattice record, for deep links from Lattice into the diagram. */
  async entityForRecord(recordId: string): Promise<{ docId: string; entityId: string } | null> {
    try {
      const item = await this.storage.get(ENTITIES, recordId);
      return typeof item.data.entityId === "string" && typeof item.data.doc === "string" ? { docId: item.data.doc, entityId: item.data.entityId } : null;
    } catch {
      return null;
    }
  }

  /**
   * Makes the document's `entities` child records match its published entities: creates, renames and removes
   * them. Core deletes a record's Lattice links when it stops being published, so records are only ever removed
   * for an unpublished or deleted element. Trash hides the projection without deleting any links.
   */
  async syncPublished(recordId: string, doc: AxiomDocument): Promise<Record<string, string>> {
    const wanted = Object.values(doc.entities).filter((e) => e.published === true).slice(0, MAX_PUBLISHED);
    const existing = await this.entityRecords(doc.id);
    if (wanted.length === 0 && existing.length === 0) return {};
    const byEntity = new Map<string, RecordItem>();
    const changes: Mutation[] = [];
    for (const r of existing) {
      const key = typeof r.data.entityId === "string" ? r.data.entityId : "";
      if (byEntity.has(key) || !key) changes.push({ op: "remove", collection: ENTITIES, id: r.id, revision: r.revision ?? 1 });
      else byEntity.set(key, r);
    }
    const keep = new Set<string>();
    for (const e of wanted) {
      const data = { parentId: recordId, doc: doc.id, entityId: e.id, title: e.name.slice(0, 120), kind: e.type, diagram: doc.title.slice(0, 120), shared: true };
      const current = byEntity.get(e.id);
      keep.add(e.id);
      if (!current) changes.push({ op: "create", collection: ENTITIES, data });
      else if (JSON.stringify(current.data) !== JSON.stringify(data)) changes.push({ op: "replace", collection: ENTITIES, id: current.id, revision: current.revision ?? 1, data });
    }
    for (const [entityId, r] of byEntity) if (!keep.has(entityId)) changes.push({ op: "remove", collection: ENTITIES, id: r.id, revision: r.revision ?? 1 });
    for (const group of this.group(changes)) await this.run(group);
    return changes.length ? this.publishedMap(doc.id) : Object.fromEntries([...byEntity].filter(([id]) => keep.has(id)).map(([id, r]) => [id, r.id]));
  }


  // ── writing ────────────────────────────────────────────────────────────────────────────────────────────────────

  usage(): Promise<Usage> {
    if (!this.quotaRead) this.quotaRead = this.readUsage().finally(() => { this.quotaRead = undefined; });
    return this.quotaRead;
  }

  private async readUsage(): Promise<Usage> {
    const { used, limits } = await this.storage.quota();
    return { records: used.records, bytes: used.bytes, maxRecords: limits.records, maxBytes: limits.bytes };
  }

  private async assertRoom(addRecords: number, addBytes: number): Promise<void> {
    const usage = await this.usage();
    if (usage.records + addRecords > usage.maxRecords) {
      throw new QuotaError(`This workspace's AXIOM storage is full: ${usage.records} of ${usage.maxRecords} records are used. Delete old documents and empty the trash.`);
    }
    if (usage.bytes + addBytes > usage.maxBytes) {
      const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
      throw new QuotaError(`This save needs ${mb(addBytes)} MB more, but only ${mb(Math.max(0, usage.maxBytes - usage.bytes))} MB of the ${mb(usage.maxBytes)} MB AXIOM storage is free. Delete old documents to make room.`);
    }
  }

  /** Splits mutations into batches that respect Core's change and size limits. */
  private group(changes: Mutation[]): Mutation[][] {
    const groups: Mutation[][] = [];
    let current: Mutation[] = [];
    let bytes = 0;
    for (const change of changes) {
      const size = canonicalSize(change);
      if (current.length && (current.length >= BATCH_CHANGES || bytes + size > BATCH_BYTES)) {
        groups.push(current);
        current = [];
        bytes = 0;
      }
      current.push(change);
      bytes += size;
    }
    if (current.length) groups.push(current);
    return groups;
  }

  private async run(changes: Mutation[]): Promise<BatchResult> {
    try {
      return await this.storage.batch({ key: this.key(), changes });
    } catch (error) {
      if (isQuota(error)) throw new QuotaError("The AXIOM storage quota for this workspace is full. Delete old documents to make room.");
      throw error;
    }
  }

  /** Creates chunk records. They are unreferenced until an index points at them. */
  private async stage(drafts: ChunkDraft[]): Promise<Ref[]> {
    const staged: Ref[] = [];
    try {
      for (const group of this.group(drafts.map((d) => ({ op: "create" as const, collection: CHUNKS, data: { ...d } as unknown as JsonObject })))) {
        const result = await this.run(group);
        result.changes.forEach((change, i) => {
          const draft = group[i]!.op === "create" ? (group[i] as { data: unknown }).data as ChunkDraft : undefined;
          if (draft && "revision" in change) staged.push({ id: change.id, key: draft.key, seq: draft.seq, hash: draft.hash, rev: change.revision });
        });
      }
      return staged;
    } catch (error) {
      await this.discard(staged);
      throw error;
    }
  }

  /** Best-effort removal of chunks. Anything left behind is found later by `repair`. */
  private async discard(refs: Ref[]): Promise<void> {
    for (const group of this.group(refs.map((r) => ({ op: "remove" as const, collection: CHUNKS, id: r.id, revision: r.rev })))) {
      try {
        await this.run(group);
      } catch (error) {
        // A missing record rolls back the entire batch. Isolate it so its siblings still get removed.
        if (group.length > 1 && (codeOf(error) === "not_found" || /not found/i.test(messageOf(error)))) {
          const subset = refs.filter(ref => group.some(m => m.op === "remove" && m.id === ref.id));
          const middle = Math.floor(subset.length / 2);
          await this.discard(subset.slice(0, middle));
          await this.discard(subset.slice(middle));
        }
      }
    }
  }

  private plan(drafts: ChunkDraft[], existing: Ref[]) {
    const reuse = new Map(existing.map((r) => [`${r.key}|${r.seq}|${r.hash}`, r]));
    const kept: Ref[] = [];
    const toWrite: ChunkDraft[] = [];
    for (const draft of drafts) {
      const sig = `${draft.key}|${draft.seq}|${draft.hash}`;
      const match = reuse.get(sig);
      if (match) {
        kept.push(match);
        reuse.delete(sig);
      } else toWrite.push(draft);
    }
    return { kept, toWrite, stale: [...reuse.values()] };
  }

  private indexFor(doc: AxiomDocument, base: Partial<IndexRecord> | undefined, chunks: Ref[], stats: IndexRecord["stats"]): IndexRecord {
    const thumbnail = createThumbnail(doc);
    const record: IndexRecord = {
      title: doc.title,
      docId: doc.id,
      ...(doc.description ? { description: doc.description } : {}),
      kind: doc.type,
      state: base?.state ?? "active",
      ...(base?.favorite ? { favorite: true } : {}),
      ...(doc.tags.length ? { tags: doc.tags } : {}),
      ...(doc.folder ? { folder: doc.folder } : {}),
      rev: doc.revision,
      schemaVersion: doc.schemaVersion,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      ...(base?.state === "trashed" ? { trashedAt: base.trashedAt ?? this.now() } : {}),
      stats,
      ...(thumbnail ? { thumbnail } : {}),
      chunks: chunks.map(formatRef),
    };
    if (canonicalSize(record) > LIMITS.recordBytes) throw new QuotaError("The document's index record is too large. Shorten its title, description or tags.");
    return record;
  }

  /** Creates a new document record. The document's revision becomes 1. */
  async create(doc: AxiomDocument, options: { state?: DocumentState } = {}): Promise<LoadedDocument> {
    const saved: AxiomDocument = { ...doc, revision: 1, updatedAt: this.now() };
    const { chunks: drafts, index: fields } = encodeDocument(saved);
    // The host enforces quota on every write. Preflight large imports before staging.
    if (drafts.length > 8 || this.quotaRead) await this.assertRoom(drafts.length + 1, drafts.reduce((sum, c) => sum + canonicalSize(c), 0) + 4096);
    const staged = await this.stage(drafts);
    try {
      const record = this.indexFor(saved, options.state ? { state: options.state } : undefined, staged, fields.stats);
      const result = await this.run([{ op: "create", collection: DOCS, data: record as unknown as JsonObject }]);
      const recordId = result.changes[0]!.id;
      if (!Object.values(saved.entities).some((e) => e.published)) return { recordId, doc: saved, published: {} };
      try {
        return { recordId, doc: saved, published: await this.syncPublished(recordId, saved) };
      } catch (error) {
        return { recordId, doc: saved, published: {}, publishError: messageOf(error) };
      }
    } catch (error) {
      await this.discard(staged);
      throw error;
    }
  }

  /**
   * Saves a new revision. Core rejects the swap when the index changed since `doc.revision` was loaded, so two
   * tabs can never overwrite each other silently.
   */
  async save(recordId: string, doc: AxiomDocument, note?: SaveNote): Promise<LoadedDocument> {
    const { index: before, revision } = await this.readIndex(recordId);
    if (before.state === "trashed") throw new ConflictError("This diagram is in Trash. Restore it or save a copy.");
    if (before.rev !== doc.revision) throw new ConflictError();
    const next: AxiomDocument = { ...doc, revision: doc.revision + 1, updatedAt: this.now() };
    const { chunks: drafts, index: fields } = encodeDocument(next);
    const { kept, toWrite, stale } = this.plan(drafts, before.chunks.map(parseRef));
    const added = toWrite.reduce((sum, c) => sum + canonicalSize(c), 0);
    // Replaced chunks are freed only after the swap, so the staged chunks must fit next to them.
    if (toWrite.length > 8) await this.assertRoom(toWrite.length, added);
    const staged = await this.stage(toWrite);
    const refs = [...kept, ...staged];
    const swap: Mutation = { op: "replace", collection: DOCS, id: recordId, revision, data: this.indexFor(next, before, refs, fields.stats) as unknown as JsonObject };
    const log = note ? this.historyRecord(next, note) : undefined;
    // The swap and as many removals as fit go in one atomic batch; the rest follow.
    const removals: Mutation[] = stale.map((r) => ({ op: "remove", collection: CHUNKS, id: r.id, revision: r.rev }));
    // The log entry commits with the index, so a revision is never saved without its undo record.
    const head = log ? [swap, log] : [swap];
    const room = Math.min(BATCH_CHANGES - head.length, removals.length);
    const fits = canonicalSize([...head, ...removals.slice(0, room)]) <= BATCH_BYTES ? room : 0;
    try {
      await this.run([...head, ...removals.slice(0, fits)]);
    } catch (error) {
      if (fits > 0 && isConflict(error)) {
        // A stale chunk removal can trigger a batch conflict even when the document index itself is unchanged.
        const latest = await this.readIndex(recordId).catch(() => null);
        if (latest && latest.index.rev === doc.revision) {
          try {
            await this.run(head);
            await this.discard(stale);
            const trim = log && this.trimHistory(next.id).catch(() => undefined);
            if (!Object.values(next.entities).some((e) => e.published) && !(await this.entityRecords(next.id)).length) {
              await trim;
              return { recordId, doc: next, published: {} };
            }
            try {
              const published = await this.syncPublished(recordId, next);
              await trim;
              return { recordId, doc: next, published };
            } catch (publishErr) {
              await trim;
              return { recordId, doc: next, published: {}, publishError: messageOf(publishErr) };
            }
          } catch (retryError) {
            await this.discard(staged);
            if (isConflict(retryError)) throw new ConflictError();
            throw retryError;
          }
        }
      }
      await this.discard(staged);
      if (isConflict(error)) throw new ConflictError();
      throw error;
    }
    if (fits < removals.length) await this.discard(stale.slice(fits));
    const trim = log && this.trimHistory(next.id).catch(() => undefined);
    // Publication follows the saved document. A failure here leaves the save intact and is reported.
    try {
      const [published] = await Promise.all([this.syncPublished(recordId, next), trim]);
      return { recordId, doc: next, published };
    } catch (error) {
      return { recordId, doc: next, publishError: messageOf(error) };
    }
  }

  private historyRecord(doc: AxiomDocument, note: SaveNote): Mutation {
    const base = { doc: doc.id, rev: doc.revision, at: doc.updatedAt, summary: note.summary.slice(0, 200) };
    const full = { ...base, patches: note.inverse };
    // A change too large for one record is logged without patches. Older revisions then stop being restorable.
    const data = canonicalSize(full) <= LIMITS.chunkBytes && note.inverse.length <= 2000 ? full : { ...base, patches: [], truncated: true };
    return { op: "create", collection: HISTORY, data: data as unknown as JsonObject };
  }

  private async historyRows(docId: string): Promise<RecordItem[]> {
    const rows: RecordItem[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await this.storage.query({ collection: HISTORY, where: { doc: docId }, sort: "id", limit: 50, ...(after ? { after } : {}) });
      rows.push(...page.items);
      if (!page.next_cursor) break;
      after = page.next_cursor;
    }
    return rows.sort((a, b) => Number(b.data.rev) - Number(a.data.rev));
  }

  private async trimHistory(docId: string): Promise<void> {
    const rows = await this.historyRows(docId);
    const old = rows.slice(HISTORY_LIMIT);
    for (const group of this.group(old.map((r) => ({ op: "remove" as const, collection: HISTORY, id: r.id, revision: r.revision ?? 1 })))) await this.run(group);
  }

  /** Newest first. Each entry can be undone only if it and every newer entry kept its patches. */
  async history(docId: string): Promise<HistoryEntry[]> {
    const rows = await this.historyRows(docId);
    let chain = true;
    return rows.map((r) => {
      chain = chain && r.data.truncated !== true;
      return { id: r.id, rev: Number(r.data.rev), at: String(r.data.at), summary: String(r.data.summary), restorable: chain };
    });
  }

  /** Inverse patches from the current revision back to `target`, newest first. Throws when the chain is broken. */
  async patchesBackTo(docId: string, current: number, target: number): Promise<unknown[][]> {
    const rows = await this.historyRows(docId);
    const out: unknown[][] = [];
    for (let rev = current; rev > target; rev -= 1) {
      const row = rows.find((r) => Number(r.data.rev) === rev);
      if (!row || row.data.truncated === true) throw new RangeError(`Revision ${target} can no longer be restored: the log for revision ${rev} is missing or was too large.`);
      out.push(row.data.patches as unknown[]);
    }
    return out;
  }

  /** Index-only change: rename, tags, folder, favorite or lifecycle state. Conditional on the index revision. */
  private async updateIndex(recordId: string, change: (index: IndexRecord) => IndexRecord): Promise<DocumentSummary> {
    const { item, index, revision } = await this.readIndex(recordId);
    const next = change({ ...index });
    if (canonicalSize(next) > LIMITS.recordBytes) throw new QuotaError("The document's index record is too large.");
    try {
      const result = await this.run([{ op: "replace", collection: DOCS, id: recordId, revision, data: next as unknown as JsonObject }]);
      const rev = result.changes[0] && "revision" in result.changes[0] ? result.changes[0].revision : revision + 1;
      return this.summarize({ ...item, revision: rev, data: next as unknown as JsonObject });
    } catch (error) {
      if (isConflict(error)) throw new ConflictError("This document changed elsewhere. Refresh and try again.");
      throw error;
    }
  }

  rename(recordId: string, title: string) {
    const clean = title.trim();
    if (!clean || clean.length > 120) throw new RangeError("A title needs 1 to 120 characters.");
    return this.updateIndex(recordId, (i) => ({ ...i, title: clean }));
  }

  setDescription(recordId: string, description: string) {
    return this.updateIndex(recordId, (i) => {
      const { description: _old, ...rest } = i;
      return description.trim() ? { ...rest, description: description.trim().slice(0, 500) } : rest;
    });
  }

  setTags(recordId: string, tags: string[]) {
    const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, LIMITS.maxTags);
    return this.updateIndex(recordId, (i) => {
      const { tags: _old, ...rest } = i;
      return clean.length ? { ...rest, tags: clean } : rest;
    });
  }

  setFolder(recordId: string, folder: string | null) {
    return this.updateIndex(recordId, (i) => {
      const { folder: _old, ...rest } = i;
      return folder?.trim() ? { ...rest, folder: folder.trim().slice(0, 60) } : rest;
    });
  }

  setFavorite(recordId: string, favorite: boolean) {
    return this.updateIndex(recordId, (i) => {
      const { favorite: _old, ...rest } = i;
      return favorite ? { ...rest, favorite: true } : rest;
    });
  }

  /** Lattice hides trashed parents and children until restore. Their links keep the same IDs. */
  setState(recordId: string, state: DocumentState) {
    return this.updateIndex(recordId, (i) => {
      const { trashedAt: _old, ...rest } = i;
      return state === "trashed" ? { ...rest, state, trashedAt: this.now() } : { ...rest, state };
    });
  }

  /** Copies a document into a new record with a fresh identity and revision. */
  async duplicate(recordId: string, title?: string): Promise<LoadedDocument> {
    const { doc } = await this.load(recordId);
    const ids = this.deps.ids ?? randomIdGen();
    const now = this.now();
    // A copy is not published: publishing it would show every published element in Lattice twice.
    const entities = Object.fromEntries(Object.entries(doc.entities).map(([id, e]) => {
      const { published: _published, ...rest } = e;
      return [id, rest];
    }));
    const copy: AxiomDocument = {
      ...doc, entities, id: ids.next("doc"), title: (title ?? `Copy of ${doc.title}`).slice(0, 120), revision: 0, createdAt: now, updatedAt: now, appliedBatches: [],
    };
    return this.create(copy);
  }

  /** Removes the document permanently. The index goes first, atomically with as many chunks as fit. */
  async delete(recordId: string, requireTrash = false): Promise<void> {
    let chunks: Ref[] = [];
    let revision: number;
    let docId: string | undefined;
    try {
      const read = await this.readIndex(recordId);
      if (requireTrash && read.index.state !== "trashed") throw new ConflictError("This diagram was restored. Refresh and try again.");
      // A damaged reference should not prevent purging an otherwise valid trash entry.
      chunks = read.index.chunks.flatMap(text => {
        try {
          const ref = parseRef(text);
          return Number.isSafeInteger(ref.rev) && ref.rev > 0 ? [ref] : [];
        } catch { return []; }
      });
      revision = read.revision;
      docId = read.index.docId;
    } catch (error) {
      if (error instanceof NotFoundError) return;
      if (requireTrash || !(error instanceof CorruptDocumentError)) throw error;
      revision = (await this.storage.get(DOCS, recordId)).revision ?? 1;
    }
    // Commit the revision-guarded parent removal before any cleanup outside the transaction.
    // Core cascades published children. Hosts without cascade may still return them afterwards.
    const parent: Mutation = { op: "remove", collection: DOCS, id: recordId, revision };
    const inline = chunks.slice(0, BATCH_CHANGES - 1);
    try {
      await this.run([parent, ...inline.map(r => ({ op: "remove" as const, collection: CHUNKS, id: r.id, revision: r.rev }))]);
    } catch (error) {
      if (isConflict(error)) throw new ConflictError("This document changed elsewhere. Refresh and try again.");
      if (codeOf(error) !== "not_found" && !/not found/i.test(messageOf(error))) throw error;
      // A missing chunk must not make damaged documents impossible to purge.
      const current = await this.readIndex(recordId).catch(e => {
        if (e instanceof NotFoundError) return null;
        throw e;
      });
      if (!current) return;
      if (current.revision !== revision) throw new ConflictError();
      await this.run([parent]);
      inline.length = 0;
    }
    this.hints.delete(recordId);
    const cleanup = async (collection: string) => {
      if (!docId) return;
      const rows = collection === HISTORY ? await this.historyRows(docId) : await this.entityRecords(docId);
      const changes = rows.filter(r => collection !== ENTITIES || r.data.parentId === recordId)
        .map(r => ({ op: "remove" as const, collection, id: r.id, revision: r.revision ?? 1 }));
      for (const group of this.group(changes)) await this.run(group);
    };
    await Promise.allSettled([this.discard(chunks.slice(inline.length)), cleanup(HISTORY), cleanup(ENTITIES)]);
  }

  /** Deletes chunk records that no index references. Recent chunks are spared, because a save may still be in flight. */
  async repair(): Promise<{ removed: number; kept: number }> {
    const referenced = new Set<string>();
    for await (const item of this.all(DOCS)) {
      const parsed = IndexRecordSchema.safeParse(item.data);
      if (parsed.success) for (const text of parsed.data.chunks) referenced.add(text.split("|")[0]!);
    }
    const cutoff = Date.now() - ORPHAN_GRACE_MS;
    const orphans: Ref[] = [];
    let kept = 0;
    for await (const item of this.all(CHUNKS)) {
      if (referenced.has(item.id)) continue;
      if (Date.parse(item.created_at) > cutoff) kept += 1;
      else orphans.push({ id: item.id, key: "", seq: 0, hash: "", rev: item.revision ?? 1 });
    }
    await this.discard(orphans);
    return { removed: orphans.length, kept };
  }
}

/** Adapts the SDK app to the store's storage interface. */
export function storageFromApp(app: {
  commands: { batch: StorageApi["batch"]; query: StorageApi["query"]; quota: StorageApi["quota"] };
  storage: { collection(name: string): { get(id: string): Promise<RecordItem> } };
}): StorageApi {
  return {
    get: (collection, id) => app.storage.collection(collection).get(id),
    query: (input) => app.commands.query(input),
    batch: (input) => app.commands.batch(input),
    quota: () => app.commands.quota(),
  };
}
