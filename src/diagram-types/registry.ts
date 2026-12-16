import type { Operation } from "../core/commands/operations";
import type { AxiomDocument, Entity, LayoutConfig } from "../core/schema/document";
import type { IdGen } from "../core/schema/ids";
import type { Issue } from "../core/validation/issues";

export interface NodeTypeDef {
  id: string;
  name: string;
  category: string;
  description?: string;
  defaultSize: { w: number; h: number };
  /** Ports created with a new entity of this type. */
  defaultPorts?: Array<{ name: string; direction: "in" | "out" | "inout"; dataType?: string }>;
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
