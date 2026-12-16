import { AxiomDocumentSchema, CURRENT_SCHEMA_VERSION, type AxiomDocument } from "../schema/document";

export class UnsupportedVersionError extends Error {
  constructor(readonly found: unknown, readonly supported: number) {
    super(
      typeof found === "number" && found > supported
        ? `This document uses schema version ${found}, but this version of AXIOM reads up to ${supported}. Update AXIOM to open it.`
        : `This document has an unreadable schema version (${String(found)}).`,
    );
    this.name = "UnsupportedVersionError";
  }
}

type Raw = Record<string, unknown>;
/** A step turns version N into version N + 1. Steps must be pure and never throw for valid input. */
type Step = (raw: Raw) => Raw;

const steps = new Map<number, Step>();

/** Registers the step from `from` to `from + 1`. Version 1 is the first schema, so the table starts empty. */
export function registerMigration(from: number, step: Step): void {
  if (steps.has(from)) throw new Error(`A migration from version ${from} is already registered.`);
  steps.set(from, step);
}

export function unregisterMigration(from: number): void {
  steps.delete(from);
}

export interface MigrationResult {
  doc: AxiomDocument;
  from: number;
  migrated: boolean;
}

/** Brings stored data up to the current schema, then validates it. Newer data is refused rather than guessed at. */
export function migrateDocument(
  raw: unknown,
  current = CURRENT_SCHEMA_VERSION,
  parse: (value: unknown) => AxiomDocument = (value) => AxiomDocumentSchema.parse(value),
): MigrationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new UnsupportedVersionError(undefined, current);
  const from = (raw as Raw).schemaVersion;
  if (typeof from !== "number" || !Number.isInteger(from) || from < 1 || from > current) throw new UnsupportedVersionError(from, current);
  let working = raw as Raw;
  for (let version = from; version < current; version += 1) {
    const step = steps.get(version);
    if (!step) throw new Error(`No migration from schema version ${version} to ${version + 1}.`);
    working = { ...step(working), schemaVersion: version + 1 };
  }
  return { doc: parse(working), from, migrated: from !== current };
}

// Version 2 only adds the optional `published` flag on entities, so version 1 documents are valid as they are.
registerMigration(1, (raw) => raw);
