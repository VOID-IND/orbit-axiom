import type { AxiomDocument } from "../schema/document";
import type { Issue } from "./issues";

/**
 * Structural invariants that every committed document satisfies. A transaction that breaks one is rejected
 * and nothing is applied. Diagram-type rules are separate and live in the registry.
 */
export function checkIntegrity(doc: AxiomDocument): Issue[] {
  const issues: Issue[] = [];
  const add = (code: string, message: string, kind: Issue["kind"], elementId?: string, suggestion?: string) =>
    issues.push({ code, severity: "error", message, kind, elementId, suggestion });

  const pages = new Set(doc.pages.map((p) => p.id));
  if (pages.size !== doc.pages.length) add("page.duplicate", "Two pages share an id.", "document");
  const layerPage = new Map<string, string>();
  for (const layer of doc.layers) {
    if (layerPage.has(layer.id)) add("layer.duplicate", "Two layers share an id.", "layer", layer.id);
    layerPage.set(layer.id, layer.pageId);
    if (!pages.has(layer.pageId)) add("layer.page", `Layer "${layer.name}" points at a missing page.`, "layer", layer.id);
  }
  for (const page of doc.pages) {
    if (![...layerPage.values()].includes(page.id)) add("page.layers", `Page "${page.name}" has no layer.`, "page", page.id, "Add a layer to the page.");
    if (!doc.layouts[page.id]) add("page.layout", `Page "${page.name}" has no layout settings.`, "page", page.id);
  }
  for (const pageId of Object.keys(doc.layouts)) if (!pages.has(pageId)) add("layout.page", "Layout settings point at a missing page.", "document", pageId);

  const keyed = <T extends { id: string }>(map: Record<string, T>, kind: NonNullable<Issue["kind"]>) => {
    for (const [key, value] of Object.entries(map)) if (key !== value.id) add(`${kind}.key`, `The ${kind} stored under ${key} has id ${value.id}.`, kind, key);
  };
  keyed(doc.entities, "entity");
  keyed(doc.relationships, "relationship");
  keyed(doc.placements, "placement");
  keyed(doc.routes, "route");
  keyed(doc.annotations, "annotation");
  keyed(doc.groups, "group");
  keyed(doc.datasets, "dataset");
  keyed(doc.charts, "chart");
  keyed(doc.refs, "ref");

  const sameLayerPage = (layerId: string, pageId: string) => layerPage.get(layerId) === pageId;

  for (const entity of Object.values(doc.entities)) {
    const ports = new Set<string>();
    for (const port of entity.ports) {
      if (ports.has(port.id)) add("entity.port.duplicate", `${entity.name} has two ports with the same id.`, "entity", entity.id);
      ports.add(port.id);
    }
  }

  for (const rel of Object.values(doc.relationships)) {
    for (const [end, label] of [[rel.source, "source"], [rel.target, "target"]] as const) {
      const entity = doc.entities[end.entityId];
      if (!entity) add("relationship.endpoint", `The ${label} of this relationship does not exist.`, "relationship", rel.id);
      else if (end.portId && !entity.ports.some((p) => p.id === end.portId)) add("relationship.port", `The ${label} port does not exist on ${entity.name}.`, "relationship", rel.id);
    }
  }

  const placed = new Map<string, Set<string>>(); // pageId -> entity ids placed there
  for (const p of Object.values(doc.placements)) {
    if (!doc.entities[p.entityId]) add("placement.entity", "A placement points at a missing entity.", "placement", p.id);
    if (!pages.has(p.pageId)) add("placement.page", "A placement points at a missing page.", "placement", p.id);
    else if (!sameLayerPage(p.layerId, p.pageId)) add("placement.layer", "A placement's layer is not on its page.", "placement", p.id);
    if (p.groupId) {
      const group = doc.groups[p.groupId];
      if (!group || group.pageId !== p.pageId) add("placement.group", "A placement's group is missing or on another page.", "placement", p.id);
    }
    if (!placed.has(p.pageId)) placed.set(p.pageId, new Set());
    placed.get(p.pageId)!.add(p.entityId);
  }

  const routed = new Set<string>();
  for (const r of Object.values(doc.routes)) {
    const rel = doc.relationships[r.relationshipId];
    if (!rel) {
      add("route.relationship", "A route points at a missing relationship.", "route", r.id);
      continue;
    }
    if (!pages.has(r.pageId) || !sameLayerPage(r.layerId, r.pageId)) add("route.page", "A route's page or layer is invalid.", "route", r.id);
    const here = placed.get(r.pageId);
    if (!here?.has(rel.source.entityId) || !here?.has(rel.target.entityId)) {
      add("route.endpoints", "A route needs both of its relationship's elements placed on the same page.", "route", r.id, "Place both elements on the page or remove the route.");
    }
    const key = `${r.relationshipId}|${r.pageId}`;
    if (routed.has(key)) add("route.duplicate", "A relationship is drawn twice on one page.", "route", r.id);
    routed.add(key);
  }

  for (const a of Object.values(doc.annotations)) {
    if (!pages.has(a.pageId) || !sameLayerPage(a.layerId, a.pageId)) add("annotation.page", "An annotation's page or layer is invalid.", "annotation", a.id);
    if (a.groupId && doc.groups[a.groupId]?.pageId !== a.pageId) add("annotation.group", "An annotation's group is missing or on another page.", "annotation", a.id);
  }

  for (const g of Object.values(doc.groups)) {
    if (!pages.has(g.pageId)) add("group.page", `Group "${g.name}" points at a missing page.`, "group", g.id);
    if (g.parentId) {
      const parent = doc.groups[g.parentId];
      if (!parent || parent.pageId !== g.pageId) add("group.parent", `Group "${g.name}" has a missing parent or one on another page.`, "group", g.id);
    }
    // Walk up the parents. More steps than groups means a cycle.
    let step = 0;
    let cursor: string | undefined = g.parentId;
    while (cursor && step <= Object.keys(doc.groups).length) {
      if (cursor === g.id) {
        add("group.cycle", `Group "${g.name}" is nested inside itself.`, "group", g.id);
        break;
      }
      cursor = doc.groups[cursor]?.parentId;
      step += 1;
    }
  }

  for (const c of Object.values(doc.charts)) {
    if (!doc.datasets[c.datasetId]) add("chart.dataset", "A chart points at a missing dataset.", "chart", c.id);
    if (!pages.has(c.pageId) || !sameLayerPage(c.layerId, c.pageId)) add("chart.page", "A chart's page or layer is invalid.", "chart", c.id);
  }
  for (const ref of Object.values(doc.refs)) {
    if (ref.entityId && !doc.entities[ref.entityId]) add("ref.entity", "A workspace reference points at a missing entity.", "ref", ref.id);
  }
  return issues;
}
