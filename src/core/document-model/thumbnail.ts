import type { AxiomDocument } from "../schema/document";

/**
 * A tiny geometric summary stored in the index record so the dashboard can draw previews without loading content.
 * It holds numbers only. The UI draws it as SVG shapes, so stored data can never inject markup.
 */
export interface Thumbnail {
  w: number;
  h: number;
  r: number[][];
  l: number[][];
}

const SIZE = 200;
const MAX_RECTS = 60;
const MAX_LINES = 80;

export function createThumbnail(doc: AxiomDocument): Thumbnail | undefined {
  const page = [...doc.pages].sort((a, b) => a.order - b.order)[0];
  if (!page) return undefined;
  const placements = Object.values(doc.placements)
    .filter((p) => p.pageId === page.id)
    .sort((a, b) => a.z - b.z || a.id.localeCompare(b.id))
    .slice(0, MAX_RECTS);
  if (placements.length === 0) return undefined;

  const minX = Math.min(...placements.map((p) => p.x));
  const minY = Math.min(...placements.map((p) => p.y));
  const maxX = Math.max(...placements.map((p) => p.x + p.w));
  const maxY = Math.max(...placements.map((p) => p.y + p.h));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const scale = SIZE / Math.max(width, height);
  const px = (v: number, min: number) => Math.round((v - min) * scale);

  const byEntity = new Map(placements.map((p) => [p.entityId, p]));
  const lines: number[][] = [];
  for (const route of Object.values(doc.routes)) {
    if (route.pageId !== page.id || lines.length >= MAX_LINES) continue;
    const rel = doc.relationships[route.relationshipId];
    const a = rel && byEntity.get(rel.source.entityId);
    const b = rel && byEntity.get(rel.target.entityId);
    if (!a || !b) continue;
    lines.push([px(a.x + a.w / 2, minX), px(a.y + a.h / 2, minY), px(b.x + b.w / 2, minX), px(b.y + b.h / 2, minY)]);
  }
  return {
    w: Math.max(1, Math.round(width * scale)),
    h: Math.max(1, Math.round(height * scale)),
    r: placements.map((p) => [px(p.x, minX), px(p.y, minY), Math.max(1, Math.round(p.w * scale)), Math.max(1, Math.round(p.h * scale))]),
    l: lines,
  };
}
