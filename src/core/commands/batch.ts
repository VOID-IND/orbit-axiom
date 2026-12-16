import type { AxiomDocument } from "../schema/document";
import type { IdGen, IdPrefix } from "../schema/ids";
import { randomIdGen, TEMP_REF_PATTERN } from "../schema/ids";
import { LIMITS } from "../schema/limits";
import { transact, type ChangeSummary, type TransactionError } from "./transaction";

export interface BatchRequest {
  operations: unknown[];
  /** Persisted revision the caller based the batch on. A different revision is a conflict. */
  baseRevision?: number;
  /** A repeated key returns the earlier outcome without applying the batch again. */
  idempotencyKey?: string;
  /** Validate and preview without changing the document. */
  dryRun?: boolean;
}

export type BatchResult =
  | {
      ok: true;
      dryRun: boolean;
      duplicate: boolean;
      doc: AxiomDocument;
      applied: number;
      /** Temporary reference names mapped to the ids they became. */
      created: Record<string, string>;
      summary: ChangeSummary;
      baseRevision: number;
    }
  | { ok: false; errors: TransactionError[] };

// Keys whose string values are ids. Everything else (names, labels, text, attrs) is data and never rewritten.
const ID_KEYS = new Set(["id", "entityId", "pageId", "layerId", "groupId", "parentId", "relationshipId", "datasetId", "portId", "ids"]);
// Free-form content is never inspected for temporary references.
const DATA_KEYS = new Set(["attrs", "spec", "rows", "text", "label", "name", "description", "title", "unit", "format", "dataType", "targetId", "role"]);
const PREFIX_BY_KIND: Record<string, IdPrefix> = {
  page: "pag", layer: "lay", entity: "ent", relationship: "rel", placement: "plc", route: "rte",
  annotation: "ann", group: "grp", dataset: "dts", chart: "cht", ref: "ref",
};

class RefError extends Error {
  constructor(readonly code: string, message: string, readonly index: number) {
    super(message);
  }
}

function substitute(value: unknown, refs: Map<string, string>, index: number, key?: string): unknown {
  if (Array.isArray(value)) return value.map((item) => substitute(item, refs, index, key));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = DATA_KEYS.has(k) ? v : substitute(v, refs, index, k);
    return out;
  }
  if (typeof value === "string" && key && ID_KEYS.has(key) && TEMP_REF_PATTERN.test(value)) {
    const id = refs.get(value);
    if (!id) throw new RefError("ref.unknown", `${value} is used before it is defined.`, index);
    return id;
  }
  return value;
}

/** Defines the temporary names that a create command introduces (its own `id` and nested port ids). */
function define(op: Record<string, unknown>, refs: Map<string, string>, ids: IdGen, index: number): void {
  const name = typeof op.op === "string" ? op.op : "";
  const kind = name.endsWith(".create") ? name.slice(0, -".create".length) : undefined;
  if (!kind) return;
  const claim = (given: unknown, prefix: IdPrefix): string | undefined => {
    if (typeof given !== "string" || !TEMP_REF_PATTERN.test(given)) return undefined;
    if (refs.has(given)) throw new RefError("ref.duplicate", `${given} is defined twice.`, index);
    const id = ids.next(prefix);
    refs.set(given, id);
    return id;
  };
  if (kind in PREFIX_BY_KIND) claim(op.id, PREFIX_BY_KIND[kind]!);
  const value = op.value as Record<string, unknown> | undefined;
  if (value && Array.isArray(value.ports)) for (const port of value.ports) if (port && typeof port === "object") claim((port as Record<string, unknown>).id, "prt");
  if (value && Array.isArray(value.columns)) for (const col of value.columns) if (col && typeof col === "object") claim((col as Record<string, unknown>).id, "col");
}

/**
 * Applies a list of operations atomically. This is the same engine the editor uses, so agents, importers and
 * templates cannot create states the editor could not.
 */
export function applyBatch(doc: AxiomDocument, request: BatchRequest, options: { ids?: IdGen; now?: () => string } = {}): BatchResult {
  const ids = options.ids ?? randomIdGen();
  const now = options.now ?? (() => new Date().toISOString());
  const fail = (error: TransactionError): BatchResult => ({ ok: false, errors: [error] });

  if (!Array.isArray(request.operations) || request.operations.length === 0) return fail({ index: -1, code: "batch.empty", message: "A batch needs at least one operation." });
  if (request.operations.length > LIMITS.maxBatchOperations) {
    return fail({ index: -1, code: "batch.too-large", message: `A batch can hold at most ${LIMITS.maxBatchOperations} operations.`, suggestion: "Split it into several batches." });
  }
  if (request.idempotencyKey !== undefined && !/^[A-Za-z0-9._:-]{1,80}$/.test(request.idempotencyKey)) {
    return fail({ index: -1, code: "batch.key", message: "The idempotency key must be 1 to 80 letters, digits or . _ : -." });
  }
  const earlier = request.idempotencyKey ? doc.appliedBatches.find((b) => b.key === request.idempotencyKey) : undefined;
  if (earlier) {
    return { ok: true, dryRun: false, duplicate: true, doc, applied: 0, created: {}, summary: { created: {}, updated: {}, deleted: {} }, baseRevision: doc.revision };
  }
  if (request.baseRevision !== undefined && request.baseRevision !== doc.revision) {
    return fail({
      index: -1, code: "revision.conflict",
      message: `The document is at revision ${doc.revision}, but the batch was based on ${request.baseRevision}.`,
      suggestion: "Read the document again, then rebuild the batch.",
    });
  }

  const refs = new Map<string, string>();
  const commands: unknown[] = [];
  try {
    request.operations.forEach((raw, index) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new RefError("operation.invalid", "An operation must be an object.", index);
      define(raw as Record<string, unknown>, refs, ids, index);
      commands.push(substitute(raw, refs, index));
    });
  } catch (error) {
    if (error instanceof RefError) return fail({ index: error.index, code: error.code, message: error.message });
    throw error;
  }

  const result = transact(doc, commands, {
    ids, now,
    finalize: (draft) => {
      if (!request.idempotencyKey || request.dryRun) return;
      draft.appliedBatches.push({ key: request.idempotencyKey, revision: doc.revision, at: now() });
      while (draft.appliedBatches.length > LIMITS.maxAppliedBatches) draft.appliedBatches.shift();
    },
  });
  if (!result.ok) return { ok: false, errors: result.errors };
  return {
    ok: true,
    dryRun: Boolean(request.dryRun),
    duplicate: false,
    doc: request.dryRun ? doc : result.doc,
    applied: commands.length,
    created: Object.fromEntries(refs),
    summary: result.summary,
    baseRevision: doc.revision,
  };
}
