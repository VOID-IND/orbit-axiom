import type { Draft } from "immer";
import { checkConnection, getDiagramType, nodeTypeOf, type DiagramType } from "../../diagram-types/registry";
import {
  AnnotationSchema, ChartSchema, DatasetSchema, EntitySchema, GroupSchema, RelationshipSchema, type AxiomDocument,
  type Entity, type Layer, type Placement,
} from "../schema/document";
import type { IdGen, IdPrefix } from "../schema/ids";
import { LIMITS } from "../schema/limits";
import type { Command } from "./operations";

/** A rule violation raised while applying one command. The transaction reports it with the command's index. */
export class CommandError extends Error {
  constructor(readonly code: string, message: string, readonly suggestion?: string) {
    super(message);
    this.name = "CommandError";
  }
}

export interface EngineContext {
  ids: IdGen;
  now: () => string;
}

type Doc = Draft<AxiomDocument>;

const fail = (code: string, message: string, suggestion?: string): never => {
  throw new CommandError(code, message, suggestion);
};

function need<T>(value: T | undefined, code: string, what: string): T {
  if (value === undefined) fail(code, `${what} does not exist.`);
  return value as T;
}

function newId(doc: Doc, ctx: EngineContext, prefix: IdPrefix, given: string | undefined, map: Record<string, unknown>): string {
  const id = given ?? ctx.ids.next(prefix);
  if (id in map) fail(`${prefix}.exists`, `An element with id ${id} already exists.`);
  return id;
}

function typeOf(doc: Doc): DiagramType {
  return getDiagramType(doc.type) ?? fail("type.unknown", `Diagram type "${doc.type}" is not available.`);
}

function firstPage(doc: Doc, given?: string): string {
  if (given) {
    if (!doc.pages.some((p) => p.id === given)) fail("page.missing", "That page does not exist.");
    return given;
  }
  return [...doc.pages].sort((a, b) => a.order - b.order)[0]!.id;
}

function firstLayer(doc: Doc, pageId: string, given?: string): string {
  const layers = doc.layers.filter((l) => l.pageId === pageId);
  if (given) {
    if (!layers.some((l) => l.id === given)) fail("layer.missing", "That layer is not on this page.");
    return given;
  }
  return [...layers].sort((a, b) => a.order - b.order)[0]?.id ?? fail("layer.none", "The page has no layer.");
}

function nextZ(doc: Doc, pageId: string): number {
  let z = -1;
  for (const p of Object.values(doc.placements)) if (p.pageId === pageId) z = Math.max(z, p.z);
  for (const a of Object.values(doc.annotations)) if (a.pageId === pageId) z = Math.max(z, a.z);
  for (const c of Object.values(doc.charts)) if (c.pageId === pageId) z = Math.max(z, c.z);
  return z + 1;
}

function stripUndefined<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
  return value;
}

/** Applies a patch where `null` removes an optional field and `undefined` leaves it alone. */
function patchInto(target: Record<string, unknown>, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete target[key];
    else target[key] = value;
  }
}

function removeRoutesOf(doc: Doc, relationshipId: string): void {
  for (const route of Object.values(doc.routes)) if (route.relationshipId === relationshipId) delete doc.routes[route.id];
}

/** After placements or relationships change, a route needs both elements placed on its page. Visual only, so it self-heals. */
function pruneRoutes(doc: Doc): void {
  const placed = new Map<string, Set<string>>();
  for (const p of Object.values(doc.placements)) {
    if (!placed.has(p.pageId)) placed.set(p.pageId, new Set());
    placed.get(p.pageId)!.add(p.entityId);
  }
  for (const route of Object.values(doc.routes)) {
    const rel = doc.relationships[route.relationshipId];
    const here = placed.get(route.pageId);
    if (!rel || !here?.has(rel.source.entityId) || !here.has(rel.target.entityId)) delete doc.routes[route.id];
  }
}

function checkRelationshipRules(doc: Doc, id: string, type: string, source: { entityId: string; portId?: string }, target: { entityId: string; portId?: string }): void {
  const a = need(doc.entities[source.entityId] as Entity | undefined, "relationship.source", "The source element");
  const b = need(doc.entities[target.entityId] as Entity | undefined, "relationship.target", "The target element");
  const result = checkConnection(doc as unknown as AxiomDocument, type, a, b, id);
  if (!result.ok) fail("relationship.rule", result.message, result.suggestion);
}

function instantiatePorts(ctx: EngineContext, ports: Array<{ id?: string; name: string; direction: "in" | "out" | "inout"; dataType?: string }>) {
  return ports.map((p) => stripUndefined({ id: p.id ?? ctx.ids.next("prt"), name: p.name, direction: p.direction, dataType: p.dataType }));
}

function deleteEntity(doc: Doc, id: string, cascade: boolean): void {
  need(doc.entities[id] as Entity | undefined, "entity.missing", "The element");
  const placements = Object.values(doc.placements).filter((p) => p.entityId === id);
  const rels = Object.values(doc.relationships).filter((r) => r.source.entityId === id || r.target.entityId === id);
  const refs = Object.values(doc.refs).filter((r) => r.entityId === id);
  if (!cascade && (placements.length || rels.length || refs.length)) {
    fail("entity.has-dependents", `"${doc.entities[id]!.name}" is used by ${placements.length} placement(s), ${rels.length} relationship(s) and ${refs.length} reference(s).`, "Delete with cascade to remove them too.");
  }
  for (const rel of rels) {
    removeRoutesOf(doc, rel.id);
    delete doc.relationships[rel.id];
  }
  for (const p of placements) delete doc.placements[p.id];
  for (const ref of refs) delete doc.refs[ref.id];
  delete doc.entities[id];
}

function contentOfLayer(doc: Doc, layerId: string): number {
  return (
    Object.values(doc.placements).filter((p) => p.layerId === layerId).length +
    Object.values(doc.routes).filter((r) => r.layerId === layerId).length +
    Object.values(doc.annotations).filter((a) => a.layerId === layerId).length +
    Object.values(doc.charts).filter((c) => c.layerId === layerId).length
  );
}

function removeLayerContent(doc: Doc, layerId: string): void {
  for (const p of Object.values(doc.placements)) if (p.layerId === layerId) delete doc.placements[p.id];
  for (const r of Object.values(doc.routes)) if (r.layerId === layerId) delete doc.routes[r.id];
  for (const a of Object.values(doc.annotations)) if (a.layerId === layerId) delete doc.annotations[a.id];
  for (const c of Object.values(doc.charts)) if (c.layerId === layerId) delete doc.charts[c.id];
}

/** Applies one validated command to a draft. Throws CommandError when a rule is violated. */
export function applyCommand(doc: Doc, command: Command, ctx: EngineContext): void {
  switch (command.op) {
    case "document.update": {
      patchInto(doc as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "layout.set": {
      firstPage(doc, command.pageId);
      doc.layouts[command.pageId] = command.config;
      return;
    }

    // ── pages and layers ──
    case "page.create": {
      if (doc.pages.length >= LIMITS.maxPages) fail("page.limit", `A document can have at most ${LIMITS.maxPages} pages.`);
      const id = newId(doc, ctx, "pag", command.id, Object.fromEntries(doc.pages.map((p) => [p.id, 1])));
      const order = command.value.order ?? Math.max(-1, ...doc.pages.map((p) => p.order)) + 1;
      doc.pages.push({ id, name: command.value.name, order });
      doc.layers.push({ id: ctx.ids.next("lay"), pageId: id, name: "Layer 1", visible: true, locked: false, order: 0 });
      doc.layouts[id] = { ...typeOf(doc).defaultLayout };
      return;
    }
    case "page.update": {
      const page = need(doc.pages.find((p) => p.id === command.id), "page.missing", "The page");
      patchInto(page as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "page.delete": {
      need(doc.pages.find((p) => p.id === command.id), "page.missing", "The page");
      if (doc.pages.length === 1) fail("page.last", "A document needs at least one page.");
      const used =
        Object.values(doc.placements).filter((p) => p.pageId === command.id).length +
        Object.values(doc.annotations).filter((a) => a.pageId === command.id).length +
        Object.values(doc.charts).filter((c) => c.pageId === command.id).length +
        Object.values(doc.groups).filter((g) => g.pageId === command.id).length;
      if (used > 0 && !command.cascade) fail("page.has-content", `The page has ${used} element(s).`, "Delete with cascade to remove them too.");
      for (const p of Object.values(doc.placements)) if (p.pageId === command.id) delete doc.placements[p.id];
      for (const r of Object.values(doc.routes)) if (r.pageId === command.id) delete doc.routes[r.id];
      for (const a of Object.values(doc.annotations)) if (a.pageId === command.id) delete doc.annotations[a.id];
      for (const c of Object.values(doc.charts)) if (c.pageId === command.id) delete doc.charts[c.id];
      for (const g of Object.values(doc.groups)) if (g.pageId === command.id) delete doc.groups[g.id];
      doc.layers = doc.layers.filter((l) => l.pageId !== command.id);
      doc.pages = doc.pages.filter((p) => p.id !== command.id);
      delete doc.layouts[command.id];
      return;
    }
    case "layer.create": {
      firstPage(doc, command.value.pageId);
      if (doc.layers.filter((l) => l.pageId === command.value.pageId).length >= LIMITS.maxLayersPerPage) fail("layer.limit", `A page can have at most ${LIMITS.maxLayersPerPage} layers.`);
      const id = newId(doc, ctx, "lay", command.id, Object.fromEntries(doc.layers.map((l) => [l.id, 1])));
      const siblings = doc.layers.filter((l) => l.pageId === command.value.pageId);
      doc.layers.push({
        id, pageId: command.value.pageId, name: command.value.name, visible: command.value.visible ?? true,
        locked: command.value.locked ?? false, order: command.value.order ?? Math.max(-1, ...siblings.map((l) => l.order)) + 1,
      });
      return;
    }
    case "layer.update": {
      const layer = need(doc.layers.find((l) => l.id === command.id) as Layer | undefined, "layer.missing", "The layer");
      patchInto(layer as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "layer.delete": {
      const layer = need(doc.layers.find((l) => l.id === command.id), "layer.missing", "The layer");
      if (doc.layers.filter((l) => l.pageId === layer.pageId).length === 1) fail("layer.last", "A page needs at least one layer.");
      const used = contentOfLayer(doc, command.id);
      if (used > 0 && !command.cascade) fail("layer.has-content", `The layer has ${used} element(s).`, "Delete with cascade to remove them too.");
      removeLayerContent(doc, command.id);
      doc.layers = doc.layers.filter((l) => l.id !== command.id);
      return;
    }

    // ── semantic model ──
    case "entity.create": {
      if (Object.keys(doc.entities).length >= LIMITS.maxEntities) fail("entity.limit", `A document can have at most ${LIMITS.maxEntities} elements.`);
      const type = typeOf(doc);
      const def = nodeTypeOf(type, command.value.type);
      if (!def) fail("entity.type", `"${command.value.type}" is not an element type of ${type.name}.`, `Use one of: ${type.nodeTypes.map((n) => n.id).join(", ")}.`);
      const id = newId(doc, ctx, "ent", command.id, doc.entities);
      const ports = instantiatePorts(ctx, command.value.ports ?? (def!.defaultPorts ?? []));
      (doc.entities as Record<string, unknown>)[id] = EntitySchema.parse(stripUndefined({
        id, type: command.value.type, name: command.value.name, description: command.value.description,
        ports, attrs: command.value.attrs ?? {},
      }));
      return;
    }
    case "entity.update": {
      const entity = need(doc.entities[command.id] as Entity | undefined, "entity.missing", "The element");
      const { ports, ...rest } = command.patch;
      patchInto(entity as unknown as Record<string, unknown>, rest);
      if (ports) entity.ports = instantiatePorts(ctx, ports) as Entity["ports"];
      (doc.entities as Record<string, unknown>)[command.id] = EntitySchema.parse(JSON.parse(JSON.stringify(entity)));
      return;
    }
    case "entity.delete": return deleteEntity(doc, command.id, command.cascade ?? false);

    case "relationship.create": {
      if (Object.keys(doc.relationships).length >= LIMITS.maxRelationships) fail("relationship.limit", `A document can have at most ${LIMITS.maxRelationships} relationships.`);
      const id = newId(doc, ctx, "rel", command.id, doc.relationships);
      checkRelationshipRules(doc, id, command.value.type, command.value.source, command.value.target);
      const def = typeOf(doc).relationshipTypes.find((r) => r.id === command.value.type)!;
      (doc.relationships as Record<string, unknown>)[id] = RelationshipSchema.parse(stripUndefined({
        id, type: command.value.type, source: command.value.source, target: command.value.target,
        direction: command.value.direction ?? def.defaultDirection, label: command.value.label, attrs: command.value.attrs ?? {},
      }));
      return;
    }
    case "relationship.update": {
      const rel = need(doc.relationships[command.id], "relationship.missing", "The relationship");
      const { source, target, type, ...rest } = command.patch;
      const nextSource = source ?? rel.source;
      const nextTarget = target ?? rel.target;
      if (source || target || (type && type !== rel.type)) checkRelationshipRules(doc, rel.id, type ?? rel.type, nextSource, nextTarget);
      if (type) rel.type = type;
      patchInto(rel as unknown as Record<string, unknown>, rest);
      if (source) rel.source = source;
      if (target) rel.target = target;
      if (source || target) pruneRoutes(doc);
      return;
    }
    case "relationship.delete": {
      need(doc.relationships[command.id], "relationship.missing", "The relationship");
      removeRoutesOf(doc, command.id);
      delete doc.relationships[command.id];
      return;
    }

    // ── visual model ──
    case "placement.create": {
      if (Object.keys(doc.placements).length >= LIMITS.maxPlacements) fail("placement.limit", `A document can have at most ${LIMITS.maxPlacements} placements.`);
      const entity = need(doc.entities[command.value.entityId] as Entity | undefined, "placement.entity", "The element");
      const pageId = firstPage(doc, command.value.pageId);
      const layerId = firstLayer(doc, pageId, command.value.layerId);
      const size = nodeTypeOf(typeOf(doc), entity.type)?.defaultSize ?? { w: 160, h: 64 };
      const id = newId(doc, ctx, "plc", command.id, doc.placements);
      doc.placements[id] = stripUndefined({
        id, entityId: entity.id, pageId, layerId, groupId: command.value.groupId, x: command.value.x, y: command.value.y,
        w: command.value.w ?? size.w, h: command.value.h ?? size.h, rotation: command.value.rotation, locked: command.value.locked,
        z: command.value.z ?? nextZ(doc, pageId), style: command.value.style ?? {},
      }) as Placement;
      return;
    }
    case "placement.update": {
      const p = need(doc.placements[command.id], "placement.missing", "The placement");
      patchInto(p as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "placement.move": {
      for (const id of command.ids) {
        const p = need(doc.placements[id], "placement.missing", "A placement");
        if (p.locked) fail("placement.locked", `"${doc.entities[p.entityId]?.name ?? id}" is locked.`);
        p.x += command.dx;
        p.y += command.dy;
      }
      return;
    }
    case "placement.delete": {
      need(doc.placements[command.id], "placement.missing", "The placement");
      delete doc.placements[command.id];
      pruneRoutes(doc);
      return;
    }

    case "route.create": {
      if (Object.keys(doc.routes).length >= LIMITS.maxRoutes) fail("route.limit", `A document can have at most ${LIMITS.maxRoutes} routes.`);
      const rel = need(doc.relationships[command.value.relationshipId], "route.relationship", "The relationship");
      const pageId = firstPage(doc, command.value.pageId);
      const layerId = firstLayer(doc, pageId, command.value.layerId);
      if (Object.values(doc.routes).some((r) => r.relationshipId === rel.id && r.pageId === pageId)) fail("route.duplicate", "That relationship is already drawn on this page.");
      const id = newId(doc, ctx, "rte", command.id, doc.routes);
      doc.routes[id] = {
        id, relationshipId: rel.id, pageId, layerId, routing: command.value.routing ?? "orthogonal",
        waypoints: command.value.waypoints ?? [], style: command.value.style ?? {},
      };
      return;
    }
    case "route.update": {
      const r = need(doc.routes[command.id], "route.missing", "The route");
      patchInto(r as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "route.delete": {
      need(doc.routes[command.id], "route.missing", "The route");
      delete doc.routes[command.id];
      return;
    }

    case "annotation.create": {
      if (Object.keys(doc.annotations).length >= LIMITS.maxAnnotations) fail("annotation.limit", `A document can have at most ${LIMITS.maxAnnotations} annotations.`);
      const pageId = firstPage(doc, command.value.pageId);
      const layerId = firstLayer(doc, pageId, command.value.layerId);
      const id = newId(doc, ctx, "ann", command.id, doc.annotations);
      (doc.annotations as Record<string, unknown>)[id] = AnnotationSchema.parse(stripUndefined({
        ...command.value, id, pageId, layerId, z: command.value.z ?? nextZ(doc, pageId), style: command.value.style ?? {},
      }));
      return;
    }
    case "annotation.update": {
      const a = need(doc.annotations[command.id], "annotation.missing", "The annotation");
      patchInto(a as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "annotation.delete": {
      need(doc.annotations[command.id], "annotation.missing", "The annotation");
      delete doc.annotations[command.id];
      return;
    }

    case "group.create": {
      if (Object.keys(doc.groups).length >= LIMITS.maxGroups) fail("group.limit", `A document can have at most ${LIMITS.maxGroups} groups.`);
      const pageId = firstPage(doc, command.value.pageId);
      const id = newId(doc, ctx, "grp", command.id, doc.groups);
      (doc.groups as Record<string, unknown>)[id] = GroupSchema.parse(stripUndefined({
        id, pageId, parentId: command.value.parentId, name: command.value.name,
        collapsed: command.value.collapsed ?? false, locked: command.value.locked ?? false,
      }));
      return;
    }
    case "group.update": {
      const g = need(doc.groups[command.id], "group.missing", "The group");
      patchInto(g as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "group.delete": {
      const g = need(doc.groups[command.id], "group.missing", "The group");
      // Ungroup: members and child groups move up to this group's parent.
      for (const p of Object.values(doc.placements)) if (p.groupId === g.id) { if (g.parentId) p.groupId = g.parentId; else delete p.groupId; }
      for (const a of Object.values(doc.annotations)) if (a.groupId === g.id) { if (g.parentId) a.groupId = g.parentId; else delete a.groupId; }
      for (const child of Object.values(doc.groups)) if (child.parentId === g.id) { if (g.parentId) child.parentId = g.parentId; else delete child.parentId; }
      delete doc.groups[g.id];
      return;
    }

    // ── data ──
    case "dataset.create": {
      if (Object.keys(doc.datasets).length >= LIMITS.maxDatasets) fail("dataset.limit", `A document can have at most ${LIMITS.maxDatasets} datasets.`);
      const id = newId(doc, ctx, "dts", command.id, doc.datasets);
      const columns = command.value.columns.map((c) => stripUndefined({ ...c, id: c.id ?? ctx.ids.next("col") }));
      (doc.datasets as Record<string, unknown>)[id] = DatasetSchema.parse({ id, name: command.value.name, columns, rows: command.value.rows ?? [] });
      return;
    }
    case "dataset.update": {
      const d = need(doc.datasets[command.id], "dataset.missing", "The dataset");
      const { columns, ...rest } = command.patch;
      const next = { ...JSON.parse(JSON.stringify(d)), ...stripUndefined({ ...rest }) };
      if (columns) next.columns = columns.map((c) => stripUndefined({ ...c, id: c.id ?? ctx.ids.next("col") }));
      (doc.datasets as Record<string, unknown>)[command.id] = DatasetSchema.parse(next);
      return;
    }
    case "dataset.delete": {
      need(doc.datasets[command.id], "dataset.missing", "The dataset");
      const charts = Object.values(doc.charts).filter((c) => c.datasetId === command.id);
      if (charts.length && !command.cascade) fail("dataset.in-use", `${charts.length} chart(s) use this dataset.`, "Delete with cascade to remove them too.");
      for (const c of charts) delete doc.charts[c.id];
      delete doc.datasets[command.id];
      return;
    }
    case "chart.create": {
      if (Object.keys(doc.charts).length >= LIMITS.maxCharts) fail("chart.limit", `A document can have at most ${LIMITS.maxCharts} charts.`);
      need(doc.datasets[command.value.datasetId], "chart.dataset", "The dataset");
      const pageId = firstPage(doc, command.value.pageId);
      const layerId = firstLayer(doc, pageId, command.value.layerId);
      const id = newId(doc, ctx, "cht", command.id, doc.charts);
      (doc.charts as Record<string, unknown>)[id] = ChartSchema.parse(stripUndefined({ ...command.value, id, pageId, layerId, z: command.value.z ?? nextZ(doc, pageId) }));
      return;
    }
    case "chart.update": {
      const c = need(doc.charts[command.id], "chart.missing", "The chart");
      if (command.patch.datasetId) need(doc.datasets[command.patch.datasetId], "chart.dataset", "The dataset");
      patchInto(c as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "chart.delete": {
      need(doc.charts[command.id], "chart.missing", "The chart");
      delete doc.charts[command.id];
      return;
    }

    case "ref.create": {
      if (Object.keys(doc.refs).length >= LIMITS.maxRefs) fail("ref.limit", `A document can have at most ${LIMITS.maxRefs} references.`);
      const id = newId(doc, ctx, "ref", command.id, doc.refs);
      doc.refs[id] = { id, ...stripUndefined({ ...command.value }) } as AxiomDocument["refs"][string];
      return;
    }
    case "ref.update": {
      const r = need(doc.refs[command.id], "ref.missing", "The reference");
      patchInto(r as unknown as Record<string, unknown>, command.patch);
      return;
    }
    case "ref.delete": {
      need(doc.refs[command.id], "ref.missing", "The reference");
      delete doc.refs[command.id];
      return;
    }
  }
}
