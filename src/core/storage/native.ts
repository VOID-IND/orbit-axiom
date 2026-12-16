import {checkInput} from "./input";
import { migrateDocument } from "../migrations";
import type { AxiomDocument } from "../schema/document";
import { randomIdGen, type IdGen } from "../schema/ids";
import { checkIntegrity } from "../validation/integrity";

export const NATIVE_FORMAT = "axiom.document";
export const NATIVE_FORMAT_VERSION = 1;
export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

export class ImportError extends Error {
  constructor(message: string, readonly detail?: string[]) {
    super(message);
    this.name = "ImportError";
  }
}

/** Lossless export of the whole editable document, including semantic model, drawing and data. */
export function exportNative(doc: AxiomDocument): string {
  return JSON.stringify({ format: NATIVE_FORMAT, formatVersion: NATIVE_FORMAT_VERSION, exportedAt: new Date().toISOString(), document: doc }, null, 2);
}

export interface ImportOptions {
  ids?: IdGen;
  now?: () => string;
  workspaceId?: string | null;
}

/**
 * Reads a native export. The result is a new, unsaved document: it gets a fresh identity and revision 0, and it is
 * detached from the workspace it came from. Nothing in the file is executed or fetched.
 */
export function importNative(text: string, options: ImportOptions = {}): AxiomDocument {
  if (new TextEncoder().encode(text).byteLength > MAX_IMPORT_BYTES) throw new ImportError("The file is larger than 8 MB.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
    checkInput(parsed);
  } catch {
    throw new ImportError("The file is not valid JSON.");
  }
  const envelope = parsed as { format?: unknown; formatVersion?: unknown; document?: unknown };
  if (!envelope || typeof envelope !== "object" || envelope.format !== NATIVE_FORMAT) throw new ImportError("This is not an AXIOM document export.");
  if (typeof envelope.formatVersion !== "number" || envelope.formatVersion > NATIVE_FORMAT_VERSION) {
    throw new ImportError(`This export uses format version ${String(envelope.formatVersion)}. Update AXIOM to import it.`);
  }
  let doc: AxiomDocument;
  try {
    doc = migrateDocument(envelope.document).doc;
  } catch (error) {
    const issues = error instanceof Error && "issues" in error ? (error as { issues: Array<{ path: Array<string | number>; message: string }> }).issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) : undefined;
    throw new ImportError(error instanceof Error && error.name === "UnsupportedVersionError" ? error.message : "The document does not match the AXIOM schema.", issues);
  }
  const problems = checkIntegrity(doc);
  if (problems.length) throw new ImportError("The document is inconsistent.", problems.slice(0, 5).map((p) => p.message));
  const ids = options.ids ?? randomIdGen();
  const now = (options.now ?? (() => new Date().toISOString()))();
  return { ...doc, id: ids.next("doc"), workspaceId: options.workspaceId ?? null, revision: 0, createdAt: now, updatedAt: now, appliedBatches: [] };
}
