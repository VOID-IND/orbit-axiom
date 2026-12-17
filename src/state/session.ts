import { applyPatches, produceWithPatches, type Patch } from "immer";
import { applyBatch, type BatchRequest } from "../core/commands/batch";
import { transact, type ChangeSummary, type TransactionError } from "../core/commands/transaction";
import type { AxiomDocument } from "../core/schema/document";
import { randomIdGen, type IdGen } from "../core/schema/ids";
import { canonicalSize } from "../core/storage/canonical";
import { ConflictError, QuotaError, type DocumentStore } from "../integrations/vdk/store";

export type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";

interface Step {
  label: string;
  patches: Patch[];
  inverse: Patch[];
}

export interface SessionSnapshot {
  doc: AxiomDocument;
  save: SaveState;
  saveError: string;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  /** Increments on every change, for cheap memo keys. */
  version: number;
  /** Lattice record ids of published entities, by entity id, as of the last save. */
  published: Record<string, string>;
  /** Why publishing to Lattice failed on the last save, if it did. The document itself was saved. */
  publishError: string;
}

export interface RecoveryStore {
  get(): Promise<unknown>;
  set(value: unknown): Promise<void>;
  clear(): Promise<void>;
}

export interface SessionOptions {
  store: DocumentStore;
  recordId: string;
  doc: AxiomDocument;
  ids?: IdGen;
  /** Milliseconds of quiet before an autosave. 0 disables autosave (tests). */
  autosaveMs?: number;
  recovery?: RecoveryStore;
  onError?: (message: string) => void;
  /** Published entity records found when the document was loaded. */
  published?: Record<string, string>;
}

const UNDO_LIMIT = 200;
const RECOVERY_BYTES = 120 * 1024;

export type ApplyResult = { ok: true; created: Record<string, string>; summary: ChangeSummary } | { ok: false; errors: TransactionError[] };

const describe = (summary: ChangeSummary): string => {
  const parts: string[] = [];
  const say = (bucket: Record<string, number>, verb: string) => {
    for (const [kind, n] of Object.entries(bucket)) parts.push(`${verb} ${n} ${n === 1 ? kind.replace(/ies$/, "y").replace(/s$/, "") : kind}`);
  };
  say(summary.created, "added");
  say(summary.updated, "changed");
  say(summary.deleted, "removed");
  return parts.join(", ") || "No change";
};

/**
 * One open document. Every edit is a transaction: it becomes an undo step at once and is saved shortly after.
 * Undo history lives in memory. The persisted revision log is written by the store on each save.
 */
export class EditorSession {
  private doc: AxiomDocument;
  private saved: AxiomDocument;
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  /** Inverse patches since the last save, newest first. They become the revision log entry. */
  private pendingInverse: Patch[] = [];
  private pendingLabels: string[] = [];
  private state: SaveState = "saved";
  private error = "";
  private version = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: SessionSnapshot;
  private readonly ids: IdGen;
  private disposed = false;
  private published: Record<string, string>;
  private publishError = "";

  constructor(private readonly options: SessionOptions) {
    this.doc = options.doc;
    this.saved = options.doc;
    this.ids = options.ids ?? randomIdGen();
    this.published = options.published ?? {};
    this.snapshot = this.makeSnapshot();
  }

  get recordId() { return this.options.recordId; }
  get document() { return this.doc; }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = () => this.snapshot;

  private makeSnapshot(): SessionSnapshot {
    const top = this.undoStack[this.undoStack.length - 1];
    const next = this.redoStack[this.redoStack.length - 1];
    return {
      doc: this.doc, save: this.state, saveError: this.error, canUndo: Boolean(top), canRedo: Boolean(next),
      undoLabel: top?.label, redoLabel: next?.label, version: this.version, published: this.published, publishError: this.publishError,
    };
  }

  private emit() {
    this.version += 1;
    this.snapshot = this.makeSnapshot();
    for (const l of this.listeners) l();
  }

  private record(label: string, patches: Patch[], inverse: Patch[]) {
    this.undoStack.push({ label, patches, inverse });
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.pendingInverse = [...inverse, ...this.pendingInverse];
    this.pendingLabels.push(label);
    this.markDirty();
  }

  private markDirty() {
    if (this.state !== "conflict") this.state = "dirty";
    this.emit();
    void this.writeRecovery();
    const delay = this.options.autosaveMs ?? 700;
    if (delay <= 0) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), delay);
  }

  /** Applies commands as one undoable step. */
  apply(commands: unknown[], label?: string): ApplyResult {
    if (this.state === "conflict") return { ok: false, errors: [{ index: -1, code: "conflict", message: "Resolve the save conflict first." }] };
    const result = transact(this.doc, commands, { ids: this.ids });
    if (!result.ok) return result;
    if (!result.changed) return { ok: true, created: {}, summary: result.summary };
    this.doc = result.doc;
    this.record(label ?? describe(result.summary), result.patches, result.inverse);
    return { ok: true, created: {}, summary: result.summary };
  }

  /** Applies a batch with temporary references as one undoable step. */
  applyOperations(request: Omit<BatchRequest, "baseRevision">, label?: string): ApplyResult {
    if (this.state === "conflict") return { ok: false, errors: [{ index: -1, code: "conflict", message: "Resolve the save conflict first." }] };
    const before = this.doc;
    const result = applyBatch(before, request, { ids: this.ids });
    if (!result.ok) return result;
    if (result.dryRun || result.doc === before) return { ok: true, created: result.created, summary: result.summary };
    const diff = diffPatches(before, result.doc);
    this.doc = result.doc;
    this.record(label ?? describe(result.summary), diff.patches, diff.inverse);
    return { ok: true, created: result.created, summary: result.summary };
  }

  /** Replaces the whole document as one undoable step (history restore, recovery, import). */
  replaceDocument(next: AxiomDocument, label: string): boolean {
    if (this.state === "conflict" || this.disposed) return false;
    const target = { ...next, id: this.doc.id, revision: this.doc.revision };
    const diff = diffPatches(this.doc, target);
    if (diff.patches.length === 0) return true;
    this.doc = applyPatches(this.doc, diff.patches);
    this.record(label, diff.patches, diff.inverse);
    return true;
  }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return;
    this.doc = applyPatches(this.doc, step.inverse);
    this.redoStack.push(step);
    this.pendingInverse = [...step.patches, ...this.pendingInverse];
    this.pendingLabels.push(`Undo ${step.label}`);
    this.markDirty();
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return;
    this.doc = applyPatches(this.doc, step.patches);
    this.undoStack.push(step);
    this.pendingInverse = [...step.inverse, ...this.pendingInverse];
    this.pendingLabels.push(`Redo ${step.label}`);
    this.markDirty();
  }

  /** Saves now. Concurrent calls share one save, and a change made during a save triggers another. */
  async save(): Promise<void> {
    clearTimeout(this.timer);
    if (this.disposed || this.state === "conflict") return;
    if (this.inflight) {
      await this.inflight;
      if (this.doc !== this.saved) return this.save();
      return;
    }
    if (this.doc === this.saved) {
      if (this.state !== "saved") { this.state = "saved"; this.emit(); }
      return;
    }
    const doc = this.doc;
    const inverse = this.pendingInverse;
    const labels = this.pendingLabels;
    this.pendingInverse = [];
    this.pendingLabels = [];
    this.state = "saving";
    this.emit();
    this.inflight = (async () => {
      try {
        const result = await this.options.store.save(this.recordId, { ...doc, revision: this.saved.revision }, {
          summary: summarizeLabels(labels), inverse: inverse as unknown[],
        });
        this.saved = result.doc;
        // Keep edits made during the save; carry the new revision and timestamp.
        this.doc = this.doc === doc ? result.doc : { ...this.doc, revision: result.doc.revision, updatedAt: result.doc.updatedAt };
        if (this.doc === result.doc) this.saved = this.doc;
        this.state = this.doc === this.saved ? "saved" : "dirty";
        this.error = "";
        if (result.published) this.published = result.published;
        if ((result.publishError ?? "") !== this.publishError) {
          this.publishError = result.publishError ?? "";
          if (this.publishError) this.options.onError?.(`Saved, but Lattice was not updated: ${this.publishError}`);
        }
        if (this.state === "saved") void this.options.recovery?.clear().catch(() => undefined);
      } catch (error) {
        this.pendingInverse = [...this.pendingInverse, ...inverse];
        this.pendingLabels = [...labels, ...this.pendingLabels];
        if (error instanceof ConflictError) {
          this.state = "conflict";
          this.error = error.message;
        } else {
          this.state = "error";
          this.error = error instanceof QuotaError ? error.message : error instanceof Error ? error.message : "The diagram could not be saved.";
          this.options.onError?.(this.error);
        }
      } finally {
        this.inflight = null;
        this.emit();
      }
    })();
    await this.inflight;
    if ((this.state as SaveState) === "dirty" && !this.disposed) return this.save();
  }

  /** After a conflict: keep the edits by saving them as a new document. */
  async saveAsCopy(): Promise<string> {
    const copy = await this.options.store.create({ ...this.doc, id: this.ids.next("doc"), title: `${this.doc.title} (my version)`.slice(0, 120), revision: 0, appliedBatches: [] });
    return copy.recordId;
  }

  /** After a conflict: save the current edits on top of the latest stored revision. */
  async overwrite(): Promise<void> {
    const remoteRev = await this.options.store.currentRevision(this.recordId);
    if (remoteRev === null) throw new Error("This diagram no longer exists.");
    this.saved = { ...this.saved, revision: remoteRev };
    this.state = "dirty";
    this.error = "";
    this.emit();
    return this.save();
  }

  private async writeRecovery() {
    const recovery = this.options.recovery;
    if (!recovery) return;
    const value = { recordId: this.recordId, baseRevision: this.saved.revision, doc: this.doc };
    if (canonicalSize(value) > RECOVERY_BYTES) return;
    await recovery.set(value).catch(() => undefined);
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.listeners.clear();
  }
}

function summarizeLabels(labels: string[]): string {
  if (labels.length === 0) return "Saved";
  if (labels.length === 1) return labels[0]!;
  return `${labels[labels.length - 1]} and ${labels.length - 1} earlier change${labels.length === 2 ? "" : "s"}`;
}

/** Patches between two documents that share structure. Used for batches, which return documents, not patches. */
export function diffPatches(before: AxiomDocument, after: AxiomDocument): { patches: Patch[]; inverse: Patch[] } {
  const [, patches, inverse] = produceWithPatches(before, (draft) => {
    const target = draft as unknown as Record<string, unknown>;
    for (const key of Object.keys(after) as Array<keyof AxiomDocument>) {
      if (before[key] !== after[key]) replaceDeep(target, key, before[key], after[key]);
    }
    for (const key of Object.keys(before)) if (!(key in after)) delete target[key];
  });
  return { patches, inverse };
}

function replaceDeep(parent: Record<string, unknown>, key: string, a: unknown, b: unknown) {
  const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  if (isRecord(a) && isRecord(b)) {
    const draft = parent[key] as Record<string, unknown>;
    for (const k of Object.keys(b)) if (a[k] !== b[k]) replaceDeep(draft, k, a[k], b[k]);
    for (const k of Object.keys(a)) if (!(k in b)) delete draft[k];
    return;
  }
  parent[key] = b;
}

/** Reads a recovery slot written by a session that closed with unsaved changes. */
export function parseRecovery(value: unknown, recordId: string, revision: number): AxiomDocument | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { recordId?: unknown; baseRevision?: unknown; doc?: unknown };
  if (v.recordId !== recordId || v.baseRevision !== revision || !v.doc || typeof v.doc !== "object") return null;
  return v.doc as AxiomDocument;
}
