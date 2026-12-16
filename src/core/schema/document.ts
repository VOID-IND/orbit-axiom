import { z } from "zod";
import { LIMITS } from "./limits";
import { ID_PATTERN } from "./ids";

/** Version 2 added `published` on entities. */
export const CURRENT_SCHEMA_VERSION = 2;

// ── primitives ────────────────────────────────────────────────────────────────────────────────────────────────────

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export const JsonSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.null(), z.boolean(), z.number().finite(), z.string().max(10_000), z.array(JsonSchema).max(1000), z.record(JsonSchema)]),
);

export const Id = z.string().regex(ID_PATTERN, "Expected a stable id such as ent_k3j9x0a2b7qz.");
/** Identifier of a node or relationship type inside a diagram type, for example `service` or `uml.class`. */
export const TypeId = z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/, "Use lowercase letters, digits, dots, dashes and underscores.");
const Name = z.string().trim().min(1).max(LIMITS.nameLength);
const Text = z.string().max(LIMITS.textLength);
const Coord = z.number().finite().min(-1_000_000).max(1_000_000);
const Dimension = z.number().finite().min(1).max(100_000);

export const PointSchema = z.object({ x: Coord, y: Coord }).strict();
export type Point = z.infer<typeof PointSchema>;

const Color = z.string().regex(/^(#[0-9a-fA-F]{3,8}|var\(--void-[a-z-]+\)|transparent|none)$/, "Use #hex, transparent, none or a --void-* variable.");

/** Visual style only. Style never carries meaning. */
export const StyleSchema = z
  .object({
    fill: Color,
    stroke: Color,
    strokeWidth: z.number().min(0).max(32),
    strokeStyle: z.enum(["solid", "dashed", "dotted"]),
    textColor: Color,
    fontSize: z.number().min(6).max(200),
    fontWeight: z.enum(["normal", "medium", "bold"]),
    textAlign: z.enum(["left", "center", "right"]),
    opacity: z.number().min(0).max(1),
    cornerRadius: z.number().min(0).max(200),
    arrowStart: z.enum(["none", "arrow", "open", "diamond", "diamond-filled", "circle", "crow-one", "crow-many"]),
    arrowEnd: z.enum(["none", "arrow", "open", "diamond", "diamond-filled", "circle", "crow-one", "crow-many"]),
  })
  .partial()
  .strict();
export type Style = z.infer<typeof StyleSchema>;

// ── pages and layers ──────────────────────────────────────────────────────────────────────────────────────────────

export const PageSchema = z.object({ id: Id, name: Name, order: z.number().int().min(0) }).strict();
export const LayerSchema = z
  .object({ id: Id, pageId: Id, name: Name, visible: z.boolean(), locked: z.boolean(), order: z.number().int().min(0) })
  .strict();

// ── semantic model ────────────────────────────────────────────────────────────────────────────────────────────────

export const PortSchema = z
  .object({
    id: Id,
    name: z.string().trim().min(1).max(60),
    direction: z.enum(["in", "out", "inout"]),
    dataType: z.string().max(40).optional(),
  })
  .strict();

const Attrs = z.record(JsonSchema).refine((v) => Object.keys(v).length <= 64, "At most 64 attributes.");

export const EntitySchema = z
  .object({
    id: Id,
    type: TypeId,
    name: Name,
    description: Text.optional(),
    ports: z.array(PortSchema).max(LIMITS.maxPortsPerEntity),
    attrs: Attrs,
    /** Shown in VOID Lattice as its own linkable element. */
    published: z.boolean().optional(),
  })
  .strict();

export const EndpointSchema = z.object({ entityId: Id, portId: Id.optional() }).strict();

export const RelationshipSchema = z
  .object({
    id: Id,
    type: TypeId,
    source: EndpointSchema,
    target: EndpointSchema,
    direction: z.enum(["forward", "both", "none"]),
    label: z.string().max(200).optional(),
    attrs: Attrs,
  })
  .strict();

// ── visual model ──────────────────────────────────────────────────────────────────────────────────────────────────

export const PlacementSchema = z
  .object({
    id: Id,
    entityId: Id,
    pageId: Id,
    layerId: Id,
    groupId: Id.optional(),
    x: Coord,
    y: Coord,
    w: Dimension,
    h: Dimension,
    rotation: z.number().min(-360).max(360).optional(),
    locked: z.boolean().optional(),
    z: z.number().int().min(0),
    style: StyleSchema,
  })
  .strict();

export const RouteSchema = z
  .object({
    id: Id,
    relationshipId: Id,
    pageId: Id,
    layerId: Id,
    routing: z.enum(["straight", "curved", "orthogonal"]),
    waypoints: z.array(PointSchema).max(LIMITS.maxWaypoints),
    style: StyleSchema,
  })
  .strict();

export const AnnotationSchema = z
  .object({
    id: Id,
    pageId: Id,
    layerId: Id,
    groupId: Id.optional(),
    kind: z.enum(["text", "note", "rect", "ellipse", "line"]),
    x: Coord,
    y: Coord,
    w: Dimension,
    h: Dimension,
    points: z.array(PointSchema).max(LIMITS.maxWaypoints).optional(),
    text: Text.optional(),
    locked: z.boolean().optional(),
    z: z.number().int().min(0),
    style: StyleSchema,
  })
  .strict();

export const GroupSchema = z
  .object({ id: Id, pageId: Id, parentId: Id.optional(), name: Name, collapsed: z.boolean(), locked: z.boolean() })
  .strict();

// ── data ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export const ColumnSchema = z
  .object({
    id: Id,
    name: z.string().trim().min(1).max(60),
    type: z.enum(["string", "number", "boolean", "date"]),
    unit: z.string().max(20).optional(),
    format: z.string().max(40).optional(),
  })
  .strict();

const Cell = z.union([z.string().max(1000), z.number().finite(), z.boolean(), z.null()]);

export const DatasetSchema = z
  .object({
    id: Id,
    name: Name,
    columns: z.array(ColumnSchema).max(LIMITS.maxColumns),
    rows: z.array(z.array(Cell).max(LIMITS.maxColumns)).max(LIMITS.maxRowsPerDataset),
  })
  .strict()
  .superRefine((dataset, ctx) => {
    dataset.rows.forEach((row, index) => {
      if (row.length !== dataset.columns.length) {
        ctx.addIssue({ code: "custom", path: ["rows", index], message: `Row has ${row.length} cells but there are ${dataset.columns.length} columns.` });
      }
    });
  });

export const ChartSchema = z
  .object({
    id: Id,
    pageId: Id,
    layerId: Id,
    datasetId: Id,
    title: z.string().max(120).optional(),
    x: Coord,
    y: Coord,
    w: Dimension,
    h: Dimension,
    spec: z.record(JsonSchema),
    z: z.number().int().min(0),
  })
  .strict();

// ── workspace references and configuration ────────────────────────────────────────────────────────────────────────

export const RefSchema = z
  .object({
    id: Id,
    kind: z.enum(["project", "research", "task", "event", "record"]),
    targetId: z.string().min(1).max(80),
    label: z.string().max(120).optional(),
    role: z.string().max(40).optional(),
    entityId: Id.optional(),
  })
  .strict();

export const LayoutConfigSchema = z
  .object({
    algorithm: z.enum(["layered", "tree", "radial", "circular", "force", "grid"]),
    direction: z.enum(["down", "right", "up", "left"]),
    spacing: z.number().min(0).max(1000),
  })
  .strict();

export const ViewConfigSchema = z
  .object({ grid: z.object({ enabled: z.boolean(), size: z.number().int().min(2).max(200), snap: z.boolean() }).strict() })
  .strict();

const Dict = <T extends z.ZodTypeAny>(item: T, max: number) =>
  z.record(Id, item).refine((value) => Object.keys(value).length <= max, `At most ${max} items.`);

export const AppliedBatchSchema = z.object({ key: z.string().min(1).max(80), revision: z.number().int().min(0), at: z.string().max(32) }).strict();

export const AxiomDocumentSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    id: Id,
    workspaceId: z.string().max(64).nullable(),
    type: TypeId,
    title: z.string().trim().min(1).max(LIMITS.titleLength),
    description: z.string().max(500),
    tags: z.array(z.string().trim().min(1).max(32)).max(LIMITS.maxTags),
    folder: z.string().max(60).optional(),
    revision: z.number().int().min(0),
    createdAt: z.string().max(32),
    updatedAt: z.string().max(32),

    pages: z.array(PageSchema).min(1).max(LIMITS.maxPages),
    layers: z.array(LayerSchema).min(1).max(LIMITS.maxPages * LIMITS.maxLayersPerPage),

    entities: Dict(EntitySchema, LIMITS.maxEntities),
    relationships: Dict(RelationshipSchema, LIMITS.maxRelationships),

    placements: Dict(PlacementSchema, LIMITS.maxPlacements),
    routes: Dict(RouteSchema, LIMITS.maxRoutes),
    annotations: Dict(AnnotationSchema, LIMITS.maxAnnotations),
    groups: Dict(GroupSchema, LIMITS.maxGroups),

    datasets: Dict(DatasetSchema, LIMITS.maxDatasets),
    charts: Dict(ChartSchema, LIMITS.maxCharts),

    refs: Dict(RefSchema, LIMITS.maxRefs),
    layouts: z.record(Id, LayoutConfigSchema),
    view: ViewConfigSchema,
    appliedBatches: z.array(AppliedBatchSchema).max(LIMITS.maxAppliedBatches),
  })
  .strict();

export type Page = z.infer<typeof PageSchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type Port = z.infer<typeof PortSchema>;
export type Entity = z.infer<typeof EntitySchema>;
export type Endpoint = z.infer<typeof EndpointSchema>;
export type Relationship = z.infer<typeof RelationshipSchema>;
export type Placement = z.infer<typeof PlacementSchema>;
export type Route = z.infer<typeof RouteSchema>;
export type Annotation = z.infer<typeof AnnotationSchema>;
export type Group = z.infer<typeof GroupSchema>;
export type Column = z.infer<typeof ColumnSchema>;
export type Dataset = z.infer<typeof DatasetSchema>;
export type Chart = z.infer<typeof ChartSchema>;
export type Ref = z.infer<typeof RefSchema>;
export type LayoutConfig = z.infer<typeof LayoutConfigSchema>;
export type ViewConfig = z.infer<typeof ViewConfigSchema>;
export type AxiomDocument = z.infer<typeof AxiomDocumentSchema>;

/** The kinds of item that live in a document's id-keyed maps or arrays, keyed as the commands name them. */
export const COLLECTION_KEYS = {
  entity: "entities",
  relationship: "relationships",
  placement: "placements",
  route: "routes",
  annotation: "annotations",
  group: "groups",
  dataset: "datasets",
  chart: "charts",
  ref: "refs",
} as const;
export type MapKind = keyof typeof COLLECTION_KEYS;
