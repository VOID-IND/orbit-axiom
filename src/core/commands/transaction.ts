import { enablePatches, produceWithPatches, type Draft, type Patch } from "immer";
import { ZodError } from "zod";
import { LIMITS } from "../schema/limits";
import { randomIdGen, type IdGen } from "../schema/ids";
import type { AxiomDocument } from "../schema/document";
import { checkIntegrity } from "../validation/integrity";
import { applyCommand, CommandError } from "./engine";
import { CommandSchema, type Command } from "./operations";

enablePatches();

export interface TransactionError {
  /** Index of the failing command, or -1 for a document-level problem. */
  index: number;
  code: string;
  message: string;
  suggestion?: string;
  path?: string;
}

export interface ChangeSummary {
  created: Record<string, number>;
  updated: Record<string, number>;
  deleted: Record<string, number>;
}

export type TransactResult =
  | { ok: true; doc: AxiomDocument; patches: Patch[]; inverse: Patch[]; changed: boolean; summary: ChangeSummary }
  | { ok: false; errors: TransactionError[] };

export interface TransactOptions {
  ids?: IdGen;
  now?: () => string;
  /** Runs inside the same draft after all commands, before integrity checks. Used by batches to record idempotency keys. */
  finalize?: (draft: Draft<AxiomDocument>) => void;
}

const MAPS = ["entities", "relationships", "placements", "routes", "annotations", "groups", "datasets", "charts", "refs"] as const;
const LISTS = ["pages", "layers"] as const;

/** Counts created, updated and deleted elements by comparing structurally shared documents. */
export function summarize(before: AxiomDocument, after: AxiomDocument): ChangeSummary {
  const summary: ChangeSummary = { created: {}, updated: {}, deleted: {} };
  const bump = (bucket: Record<string, number>, kind: string) => { bucket[kind] = (bucket[kind] ?? 0) + 1; };
  for (const key of MAPS) {
    const a = before[key] as Record<string, unknown>;
    const b = after[key] as Record<string, unknown>;
    if (a === b) continue;
    for (const id of Object.keys(b)) {
      if (!(id in a)) bump(summary.created, key);
      else if (a[id] !== b[id]) bump(summary.updated, key);
    }
    for (const id of Object.keys(a)) if (!(id in b)) bump(summary.deleted, key);
  }
  for (const key of LISTS) {
    const a = new Map<string, unknown>(before[key].map((x) => [x.id, x]));
    const b = new Map<string, unknown>(after[key].map((x) => [x.id, x]));
    for (const [id, item] of b) {
      if (!a.has(id)) bump(summary.created, key);
      else if (a.get(id) !== item) bump(summary.updated, key);
    }
    for (const id of a.keys()) if (!b.has(id)) bump(summary.deleted, key);
  }
  const meta = (["title", "description", "tags", "folder", "view"] as const).some((k) => before[k] !== after[k]);
  if (meta) bump(summary.updated, "document");
  return summary;
}

function zodErrors(index: number, error: ZodError): TransactionError[] {
  return error.issues.slice(0, 5).map((issue) => ({
    index,
    code: "command.invalid",
    message: issue.message,
    path: issue.path.join("."),
  }));
}

/**
 * Applies commands as one atomic unit. Either every command succeeds and the document stays consistent, or the
 * original document is returned untouched along with structured errors.
 */
export function transact(doc: AxiomDocument, commands: unknown[], options: TransactOptions = {}): TransactResult {
  const ids = options.ids ?? randomIdGen();
  const now = options.now ?? (() => new Date().toISOString());

  const parsed: Command[] = [];
  const errors: TransactionError[] = [];
  commands.forEach((raw, index) => {
    const result = CommandSchema.safeParse(raw);
    if (result.success) parsed.push(result.data);
    else errors.push(...zodErrors(index, result.error));
  });
  if (errors.length) return { ok: false, errors };

  let failure: TransactionError | null = null;
  let patches: Patch[] = [];
  let inverse: Patch[] = [];
  let next: AxiomDocument;
  try {
    [next, patches, inverse] = produceWithPatches(doc, (draft) => {
      for (let index = 0; index < parsed.length; index += 1) {
        try {
          applyCommand(draft, parsed[index]!, { ids, now });
        } catch (error) {
          if (error instanceof CommandError) {
            failure = { index, code: error.code, message: error.message, suggestion: error.suggestion };
            return;
          }
          if (error instanceof ZodError) {
            failure = { index, code: "command.invalid", message: error.issues[0]?.message ?? "Invalid value.", path: error.issues[0]?.path.join(".") };
            return;
          }
          throw error;
        }
      }
      options.finalize?.(draft);
    });
  } catch (error) {
    return { ok: false, errors: [{ index: -1, code: "engine.error", message: error instanceof Error ? error.message : "The engine failed." }] };
  }
  if (failure) return { ok: false, errors: [failure] };

  const changed = patches.length > 0;
  if (!changed) return { ok: true, doc, patches, inverse, changed: false, summary: { created: {}, updated: {}, deleted: {} } };

  const integrity = checkIntegrity(next);
  if (integrity.length) {
    return {
      ok: false,
      errors: integrity.slice(0, 10).map((issue) => ({ index: -1, code: issue.code, message: issue.message, suggestion: issue.suggestion })),
    };
  }
  return { ok: true, doc: next, patches, inverse, changed, summary: summarize(doc, next) };
}

export { LIMITS };
