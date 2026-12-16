import { getDiagramType } from "../../diagram-types/registry";
import { AxiomDocumentSchema, CURRENT_SCHEMA_VERSION, type AxiomDocument } from "../schema/document";
import { randomIdGen, type IdGen } from "../schema/ids";

export interface CreateDocumentOptions {
  type: string;
  title: string;
  description?: string;
  workspaceId?: string | null;
  tags?: string[];
  folder?: string;
  ids?: IdGen;
  now?: () => string;
}

export class UnknownDiagramTypeError extends Error {
  constructor(readonly typeId: string) {
    super(`Diagram type "${typeId}" is not registered.`);
    this.name = "UnknownDiagramTypeError";
  }
}

export function createDocument(options: CreateDocumentOptions): AxiomDocument {
  const type = getDiagramType(options.type);
  if (!type) throw new UnknownDiagramTypeError(options.type);
  const ids = options.ids ?? randomIdGen();
  const now = (options.now ?? (() => new Date().toISOString()))();
  const pageId = ids.next("pag");
  const doc: AxiomDocument = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: ids.next("doc"),
    workspaceId: options.workspaceId ?? null,
    type: type.id,
    title: options.title.trim(),
    description: options.description ?? "",
    tags: options.tags ?? [],
    ...(options.folder ? { folder: options.folder } : {}),
    revision: 0,
    createdAt: now,
    updatedAt: now,
    pages: [{ id: pageId, name: "Page 1", order: 0 }],
    layers: [{ id: ids.next("lay"), pageId, name: "Layer 1", visible: true, locked: false, order: 0 }],
    entities: {},
    relationships: {},
    placements: {},
    routes: {},
    annotations: {},
    groups: {},
    datasets: {},
    charts: {},
    refs: {},
    layouts: { [pageId]: { ...type.defaultLayout } },
    view: { grid: { enabled: true, size: 16, snap: true } },
    appliedBatches: [],
  };
  return AxiomDocumentSchema.parse(doc);
}
