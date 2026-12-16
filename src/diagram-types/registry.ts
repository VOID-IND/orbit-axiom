import type { Operation } from "../core/commands/operations";
import type { AxiomDocument, Entity, LayoutConfig } from "../core/schema/document";
import type { IdGen } from "../core/schema/ids";
import type { Issue } from "../core/validation/issues";

/** How an element is drawn. Renderers and exporters read this, so a type never ships its own drawing code. */
export type Shape =
  | "rect" | "rounded" | "pill" | "ellipse" | "circle" | "diamond" | "parallelogram" | "cylinder" | "document"
  | "hexagon" | "actor" | "note" | "frame" | "cloud" | "queue" | "table" | "class" | "text";

export type Marker = "none" | "arrow" | "open" | "triangle" | "diamond" | "diamond-filled" | "circle" | "crow-one" | "crow-many" | "crow-zero-one" | "crow-zero-many";

/** A form field for a structured attribute. The inspector renders it; the type's validators check the values. */
export type ScalarField = {
  key: string;
  label: string;
  kind: "text" | "textarea" | "number" | "boolean" | "select";
  options?: readonly string[];
  placeholder?: string;
  help?: string;
};
export type ListField = { key: string; label: string; kind: "list"; item: readonly ScalarField[]; addLabel: string; help?: string };
export type AttrField = ScalarField | ListField;

export interface NodeTypeDef {
  id: string;
  name: string;
  category: string;
  description?: string;
  defaultSize: { w: number; h: number };
  shape: Shape;
  /** Short glyph text drawn in the corner, for example "DB" or "λ". Never an emoji. */
  badge?: string;
  /** Containers render behind other elements and can hold them. */
  container?: boolean;
  /** Attributes created with a new element of this type. */
  defaultAttrs?: Record<string, unknown>;
  /** Search words for the element library. */
  keywords?: string[];
  /** Structured attributes edited in the inspector. */
  fields?: readonly AttrField[];
  /** Ports created with a new entity of this type. */
  defaultPorts?: Array<{ name: string; direction: "in" | "out" | "inout"; dataType?: string }>;
  /** Height that fits the element's rows, for tables and classes. Applied when its fields change. */
  autoHeight?(entity: Entity): number;
  /** A large value drawn under the name, for key figures. */
  figure?(entity: Entity): { value: string; caption?: string };
}

export interface RelationshipTypeDef {
  id: string;
  name: string;
  /** Direction applied when none is given. */
  defaultDirection: "forward" | "both" | "none";
  /** Entity types allowed as source and target. `*` allows any. */
  sources: readonly string[] | "*";
  targets: readonly string[] | "*";
  allowSelf: boolean;
  allowParallel: boolean;
  /** Drawing defaults. Users can still restyle a single route. */
  line?: "solid" | "dashed" | "dotted";
  markerStart?: Marker;
  markerEnd?: Marker;
  routing?: "straight" | "curved" | "orthogonal";
  /** Attributes created with a new relationship of this type, for example a default cardinality. */
  defaultAttrs?: Record<string, unknown>;
  description?: string;
  fields?: readonly AttrField[];
  /** Text drawn on the line before the label, for example «include». */
  stereotype?: string;
  /** Markers that depend on attributes, such as crow's feet from cardinality. They win over markerStart and markerEnd. */
  markersFromAttrs?(attrs: Record<string, unknown>): { start?: Marker; end?: Marker };
  /** Small labels at each end of the line, such as multiplicities. */
  endLabels?(attrs: Record<string, unknown>): { source?: string; target?: string };
  /** A dashed line when this returns true, for example a non-identifying relationship. */
  dashedFromAttrs?(attrs: Record<string, unknown>): boolean;
}

export type RuleResult = { ok: true } | { ok: false; message: string; suggestion?: string };

export interface Template {
  id: string;
  name: string;
  description: string;
  /** Operations that build the starting content. They run through the normal command engine. */
  build(ids: IdGen): Operation[];
}

export type Validator = (doc: AxiomDocument) => Issue[];

export interface DiagramType {
  id: string;
  name: string;
  category: string;
  description: string;
  nodeTypes: NodeTypeDef[];
  relationshipTypes: RelationshipTypeDef[];
  /** Extra connection rules on top of the source and target type lists. */
  checkConnection?(source: Entity, target: Entity, relationship: RelationshipTypeDef, doc: AxiomDocument): RuleResult;
  validators: Validator[];
  defaultLayout: LayoutConfig;
  templates: Template[];
  /** A dedicated renderer replaces the graph canvas, for example sequence diagrams. */
  view?: "canvas" | "sequence";
  /** Read-only exports that this type supports, by exporter id. */
  exports?: string[];
  /** Tab on a selected element adds a connected child of this type, as in mind maps and flowcharts. */
  quickChild?: { nodeType: string; relationship: string; direction: "right" | "down" };
  /** Charts and datasets can be inserted from the library. */
  charts?: boolean;
}

const types = new Map<string, DiagramType>();

export function registerDiagramType(type: DiagramType): void {
  if (types.has(type.id)) throw new Error(`Diagram type "${type.id}" is already registered.`);
  const nodeIds = new Set<string>();
  for (const node of type.nodeTypes) {
    if (nodeIds.has(node.id)) throw new Error(`Duplicate node type "${node.id}" in "${type.id}".`);
    nodeIds.add(node.id);
  }
  for (const rel of type.relationshipTypes) {
    for (const list of [rel.sources, rel.targets]) {
      if (list !== "*") for (const id of list) if (!nodeIds.has(id)) throw new Error(`Relationship "${rel.id}" in "${type.id}" names unknown node type "${id}".`);
    }
  }
  types.set(type.id, type);
}

export function getDiagramType(id: string): DiagramType | undefined {
  return types.get(id);
}

export function listDiagramTypes(): DiagramType[] {
  return [...types.values()];
}

export function nodeTypeOf(type: DiagramType, id: string): NodeTypeDef | undefined {
  return type.nodeTypes.find((n) => n.id === id);
}

export function relationshipTypeOf(type: DiagramType, id: string): RelationshipTypeDef | undefined {
  return type.relationshipTypes.find((r) => r.id === id);
}

/** Applies the type lists, self and parallel rules and the type's own check. */
export function checkConnection(doc: AxiomDocument, relTypeId: string, source: Entity, target: Entity, ignoreRelationshipId?: string): RuleResult {
  const type = getDiagramType(doc.type);
  if (!type) return { ok: false, message: `Diagram type "${doc.type}" is not available.` };
  const rel = relationshipTypeOf(type, relTypeId);
  if (!rel) return { ok: false, message: `"${relTypeId}" is not a relationship type of ${type.name}.`, suggestion: `Use one of: ${type.relationshipTypes.map((r) => r.id).join(", ")}.` };
  const allows = (list: readonly string[] | "*", id: string) => list === "*" || list.includes(id);
  if (!allows(rel.sources, source.type)) return { ok: false, message: `${rel.name} cannot start at a ${source.type}.`, suggestion: rel.sources === "*" ? undefined : `Allowed sources: ${rel.sources.join(", ")}.` };
  if (!allows(rel.targets, target.type)) return { ok: false, message: `${rel.name} cannot end at a ${target.type}.`, suggestion: rel.targets === "*" ? undefined : `Allowed targets: ${rel.targets.join(", ")}.` };
  if (source.id === target.id && !rel.allowSelf) return { ok: false, message: `${rel.name} cannot connect an element to itself.` };
  if (!rel.allowParallel) {
    for (const other of Object.values(doc.relationships)) {
      if (other.id !== ignoreRelationshipId && other.type === rel.id && other.source.entityId === source.id && other.target.entityId === target.id) {
        return { ok: false, message: `${source.name} already has a ${rel.name} to ${target.name}.` };
      }
    }
  }
  return type.checkConnection?.(source, target, rel, doc) ?? { ok: true };
}


/** The first relationship type whose rules allow source → target, used when the user draws a connection. */
export function defaultRelationshipFor(doc: AxiomDocument, source: Entity, target: Entity): RelationshipTypeDef | undefined {
  const type = getDiagramType(doc.type);
  return type?.relationshipTypes.find((rel) => checkConnection(doc, rel.id, source, target).ok);
}

/** Node types that can be the target of some relationship from `source`, for quick-create menus. */
export function compatibleTargets(doc: AxiomDocument, source: Entity): Array<{ node: NodeTypeDef; rel: RelationshipTypeDef }> {
  const type = getDiagramType(doc.type);
  if (!type) return [];
  const out: Array<{ node: NodeTypeDef; rel: RelationshipTypeDef }> = [];
  for (const node of type.nodeTypes) {
    const probe: Entity = { id: "ent_probeprobepr", type: node.id, name: node.name, ports: [], attrs: {} };
    const rel = type.relationshipTypes.find((r) => {
      const allows = (list: readonly string[] | "*", id: string) => list === "*" || list.includes(id);
      if (!allows(r.sources, source.type) || !allows(r.targets, node.id)) return false;
      return type.checkConnection?.(source, probe, r, doc)?.ok ?? true;
    });
    if (rel) out.push({ node, rel });
  }
  return out;
}
