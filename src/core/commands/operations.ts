import { z } from "zod";
import {
  AnnotationSchema, ChartSchema, ColumnSchema, DatasetSchema, EntitySchema, GroupSchema, Id, JsonSchema, LayerSchema, LayoutConfigSchema,
  PageSchema, PlacementSchema, PortSchema, RefSchema, RelationshipSchema, RouteSchema, StyleSchema, ViewConfigSchema,
} from "../schema/document";

/**
 * Every persistent change to a document is one of these commands. The editor, importers, templates and agents all
 * submit them to the same transaction engine, so every caller gets the same validation and the same history.
 */

const createOf = <S extends z.AnyZodObject, K extends string>(kind: K, value: S) =>
  z.object({ op: z.literal(`${kind}.create`), id: Id.optional(), value }).strict();
const updateOf = <S extends z.AnyZodObject, K extends string>(kind: K, patch: S) =>
  z.object({ op: z.literal(`${kind}.update`), id: Id, patch }).strict();
const deleteOf = <K extends string>(kind: K) => z.object({ op: z.literal(`${kind}.delete`), id: Id }).strict();
const deleteCascade = <K extends string>(kind: K) =>
  z.object({ op: z.literal(`${kind}.delete`), id: Id, cascade: z.boolean().optional() }).strict();

const NewPort = PortSchema.omit({ id: true }).extend({ id: Id.optional() }).strict();

// Fields that the engine fills in when the caller leaves them out are optional on create.
const EntityCreate = EntitySchema.omit({ id: true, ports: true, attrs: true }).extend({
  ports: z.array(NewPort).optional(),
  attrs: EntitySchema.shape.attrs.optional(),
}).strict();
const EntityPatch = z.object({
  name: EntitySchema.shape.name.optional(),
  description: EntitySchema.shape.description,
  attrs: EntitySchema.shape.attrs.optional(),
  ports: z.array(NewPort).optional(),
  published: z.boolean().optional(),
}).strict();

const RelationshipCreate = RelationshipSchema.omit({ id: true, direction: true, attrs: true }).extend({
  direction: RelationshipSchema.shape.direction.optional(),
  attrs: RelationshipSchema.shape.attrs.optional(),
}).strict();
const RelationshipPatch = z.object({
  type: RelationshipSchema.shape.type.optional(),
  label: z.string().max(200).nullable().optional(),
  direction: RelationshipSchema.shape.direction.optional(),
  attrs: RelationshipSchema.shape.attrs.optional(),
  source: RelationshipSchema.shape.source.optional(),
  target: RelationshipSchema.shape.target.optional(),
}).strict();

const PlacementCreate = PlacementSchema.omit({ id: true }).extend({
  pageId: Id.optional(), layerId: Id.optional(), w: PlacementSchema.shape.w.optional(), h: PlacementSchema.shape.h.optional(),
  z: PlacementSchema.shape.z.optional(), style: StyleSchema.optional(),
}).strict();
const PlacementPatch = z.object({
  x: PlacementSchema.shape.x.optional(), y: PlacementSchema.shape.y.optional(), w: PlacementSchema.shape.w.optional(),
  h: PlacementSchema.shape.h.optional(), rotation: z.number().min(-360).max(360).nullable().optional(),
  locked: z.boolean().optional(), groupId: Id.nullable().optional(), layerId: Id.optional(),
  style: StyleSchema.optional(), z: PlacementSchema.shape.z.optional(),
}).strict();

const RouteCreate = RouteSchema.omit({ id: true }).extend({
  pageId: Id.optional(), layerId: Id.optional(), routing: RouteSchema.shape.routing.optional(),
  waypoints: RouteSchema.shape.waypoints.optional(), style: StyleSchema.optional(),
}).strict();
const RoutePatch = z.object({
  routing: RouteSchema.shape.routing.optional(), waypoints: RouteSchema.shape.waypoints.optional(),
  style: StyleSchema.optional(), layerId: Id.optional(),
}).strict();

const AnnotationCreate = AnnotationSchema.omit({ id: true }).extend({
  pageId: Id.optional(), layerId: Id.optional(), z: AnnotationSchema.shape.z.optional(), style: StyleSchema.optional(),
}).strict();
const AnnotationPatch = z.object({
  x: AnnotationSchema.shape.x.optional(), y: AnnotationSchema.shape.y.optional(), w: AnnotationSchema.shape.w.optional(),
  h: AnnotationSchema.shape.h.optional(), points: AnnotationSchema.shape.points, text: AnnotationSchema.shape.text,
  locked: z.boolean().optional(), groupId: Id.nullable().optional(), layerId: Id.optional(),
  style: StyleSchema.optional(), z: AnnotationSchema.shape.z.optional(),
}).strict();

const GroupCreate = GroupSchema.omit({ id: true }).extend({ collapsed: z.boolean().optional(), locked: z.boolean().optional(), pageId: Id.optional() }).strict();
const GroupPatch = z.object({
  name: GroupSchema.shape.name.optional(), collapsed: z.boolean().optional(), locked: z.boolean().optional(),
  parentId: Id.nullable().optional(),
}).strict();

const NewColumn = ColumnSchema.omit({ id: true }).extend({ id: Id.optional() }).strict();
const DatasetCreate = z.object({
  name: DatasetSchema.innerType().shape.name,
  columns: z.array(NewColumn).max(64),
  rows: DatasetSchema.innerType().shape.rows.optional(),
}).strict();
const DatasetPatch = z.object({
  name: DatasetSchema.innerType().shape.name.optional(),
  columns: z.array(NewColumn).max(64).optional(),
  rows: DatasetSchema.innerType().shape.rows.optional(),
}).strict();

const ChartCreate = ChartSchema.omit({ id: true }).extend({
  pageId: Id.optional(), layerId: Id.optional(), z: ChartSchema.shape.z.optional(),
}).strict();
const ChartPatch = z.object({
  title: z.string().max(120).nullable().optional(), x: ChartSchema.shape.x.optional(), y: ChartSchema.shape.y.optional(),
  w: ChartSchema.shape.w.optional(), h: ChartSchema.shape.h.optional(), spec: ChartSchema.shape.spec.optional(),
  datasetId: Id.optional(), z: ChartSchema.shape.z.optional(),
}).strict();

const RefCreate = RefSchema.omit({ id: true }).strict();
const RefPatch = z.object({ label: z.string().max(120).nullable().optional(), role: z.string().max(40).nullable().optional() }).strict();

const PageCreate = z.object({ name: PageSchema.shape.name, order: PageSchema.shape.order.optional() }).strict();
const PagePatch = z.object({ name: PageSchema.shape.name.optional(), order: PageSchema.shape.order.optional() }).strict();
const LayerCreate = z.object({
  pageId: Id, name: LayerSchema.shape.name, visible: z.boolean().optional(), locked: z.boolean().optional(), order: LayerSchema.shape.order.optional(),
}).strict();
const LayerPatch = z.object({
  name: LayerSchema.shape.name.optional(), visible: z.boolean().optional(), locked: z.boolean().optional(), order: LayerSchema.shape.order.optional(),
}).strict();

export const CommandSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("document.update"),
    patch: z.object({
      title: z.string().trim().min(1).max(120).optional(),
      description: z.string().max(500).optional(),
      tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
      folder: z.string().max(60).nullable().optional(),
      view: ViewConfigSchema.optional(),
    }).strict(),
  }).strict(),
  z.object({ op: z.literal("layout.set"), pageId: Id, config: LayoutConfigSchema }).strict(),
  createOf("page", PageCreate), updateOf("page", PagePatch), deleteCascade("page"),
  createOf("layer", LayerCreate), updateOf("layer", LayerPatch), deleteCascade("layer"),
  createOf("entity", EntityCreate), updateOf("entity", EntityPatch), deleteCascade("entity"),
  createOf("relationship", RelationshipCreate), updateOf("relationship", RelationshipPatch), deleteOf("relationship"),
  createOf("placement", PlacementCreate), updateOf("placement", PlacementPatch), deleteOf("placement"),
  z.object({ op: z.literal("placement.move"), ids: z.array(Id).min(1).max(1000), dx: z.number().finite(), dy: z.number().finite() }).strict(),
  createOf("route", RouteCreate), updateOf("route", RoutePatch), deleteOf("route"),
  createOf("annotation", AnnotationCreate), updateOf("annotation", AnnotationPatch), deleteOf("annotation"),
  createOf("group", GroupCreate), updateOf("group", GroupPatch), deleteOf("group"),
  createOf("dataset", DatasetCreate), updateOf("dataset", DatasetPatch), deleteCascade("dataset"),
  createOf("chart", ChartCreate), updateOf("chart", ChartPatch), deleteOf("chart"),
  createOf("ref", RefCreate), updateOf("ref", RefPatch), deleteOf("ref"),
]);

export type Command = z.infer<typeof CommandSchema>;
export type CommandOp = Command["op"];

/** Input form of a command: ids may be temporary names such as `$web` that a batch resolves. */
export type Operation = { op: string } & Record<string, unknown>;

export const OPERATION_NAMES: CommandOp[] = CommandSchema.options.map((option) => option.shape.op.value);
export { JsonSchema };
