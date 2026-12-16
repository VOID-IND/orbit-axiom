import type { AxiomDocument, Placement } from "../schema/document";

export interface DocumentStats {
  pages: number;
  entities: number;
  relationships: number;
  datasets: number;
}

export function documentStats(doc: AxiomDocument): DocumentStats {
  return {
    pages: doc.pages.length,
    entities: Object.keys(doc.entities).length,
    relationships: Object.keys(doc.relationships).length,
    datasets: Object.keys(doc.datasets).length,
  };
}

export function placementsOnPage(doc: AxiomDocument, pageId: string): Placement[] {
  return Object.values(doc.placements)
    .filter((p) => p.pageId === pageId)
    .sort((a, b) => a.z - b.z || a.id.localeCompare(b.id));
}

export function placementsOfEntity(doc: AxiomDocument, entityId: string): Placement[] {
  return Object.values(doc.placements).filter((p) => p.entityId === entityId);
}

export function relationshipsOfEntity(doc: AxiomDocument, entityId: string) {
  return Object.values(doc.relationships).filter((r) => r.source.entityId === entityId || r.target.entityId === entityId);
}

export interface OutlineEntry {
  pageId: string;
  pageName: string;
  entities: Array<{ id: string; name: string; type: string; relationships: number }>;
}

/** Page-by-page outline used by the document view, search and screen readers. */
export function outline(doc: AxiomDocument): OutlineEntry[] {
  const degree = new Map<string, number>();
  for (const r of Object.values(doc.relationships)) {
    degree.set(r.source.entityId, (degree.get(r.source.entityId) ?? 0) + 1);
    degree.set(r.target.entityId, (degree.get(r.target.entityId) ?? 0) + 1);
  }
  return [...doc.pages]
    .sort((a, b) => a.order - b.order)
    .map((page) => {
      const seen = new Set<string>();
      const entities: OutlineEntry["entities"] = [];
      for (const p of placementsOnPage(doc, page.id)) {
        if (seen.has(p.entityId)) continue;
        seen.add(p.entityId);
        const e = doc.entities[p.entityId];
        if (e) entities.push({ id: e.id, name: e.name, type: e.type, relationships: degree.get(e.id) ?? 0 });
      }
      return { pageId: page.id, pageName: page.name, entities };
    });
}
