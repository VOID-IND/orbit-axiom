import type { DocumentSummary } from "../../integrations/vdk/store";

export type ViewId = "all" | "recent" | "favorites" | "templates" | "archived" | "trash";
export type SortKey = "updated" | "name" | "created" | "type";

export interface Filters {
  query: string;
  kind: string;
  tag: string;
  folder: string;
  /** Only documents changed in the last N days. 0 means any time. */
  withinDays: number;
}

export const NO_FILTERS: Filters = { query: "", kind: "", tag: "", folder: "", withinDays: 0 };

const RECENT_LIMIT = 12;

export function inView(docs: DocumentSummary[], view: ViewId): DocumentSummary[] {
  switch (view) {
    case "all": return docs.filter((d) => d.state === "active");
    case "favorites": return docs.filter((d) => d.state === "active" && d.favorite);
    case "archived": return docs.filter((d) => d.state === "archived");
    case "trash": return docs.filter((d) => d.state === "trashed");
    case "recent":
      return docs.filter((d) => d.state === "active").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_LIMIT);
    case "templates": return [];
  }
}

export function matchesQuery(doc: DocumentSummary, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [doc.title, doc.description, doc.kind, doc.folder ?? "", ...doc.tags].some((field) => field.toLowerCase().includes(q));
}

export function applyFilters(docs: DocumentSummary[], filters: Filters, now = Date.now()): DocumentSummary[] {
  const cutoff = filters.withinDays > 0 ? now - filters.withinDays * 86_400_000 : 0;
  return docs.filter(
    (d) =>
      matchesQuery(d, filters.query) &&
      (!filters.kind || d.kind === filters.kind) &&
      (!filters.tag || d.tags.includes(filters.tag)) &&
      (!filters.folder || d.folder === filters.folder) &&
      (!cutoff || Date.parse(d.updatedAt) >= cutoff),
  );
}

export function sortDocuments(docs: DocumentSummary[], key: SortKey): DocumentSummary[] {
  const copy = [...docs];
  const byName = (a: DocumentSummary, b: DocumentSummary) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
  switch (key) {
    case "name": return copy.sort(byName);
    case "created": return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byName(a, b));
    case "type": return copy.sort((a, b) => a.kind.localeCompare(b.kind) || byName(a, b));
    case "updated": return copy.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || byName(a, b));
  }
}

export interface Facets {
  kinds: string[];
  tags: Array<{ name: string; count: number }>;
  folders: Array<{ name: string; count: number }>;
}

export function facetsOf(docs: DocumentSummary[]): Facets {
  const tags = new Map<string, number>();
  const folders = new Map<string, number>();
  const kinds = new Set<string>();
  for (const d of docs) {
    kinds.add(d.kind);
    for (const t of d.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
    if (d.folder) folders.set(d.folder, (folders.get(d.folder) ?? 0) + 1);
  }
  const list = (m: Map<string, number>) => [...m].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  return { kinds: [...kinds].sort(), tags: list(tags), folders: list(folders) };
}

export function countsByView(docs: DocumentSummary[]): Record<ViewId, number> {
  return {
    all: inView(docs, "all").length,
    recent: Math.min(RECENT_LIMIT, inView(docs, "all").length),
    favorites: inView(docs, "favorites").length,
    templates: 0,
    archived: inView(docs, "archived").length,
    trash: inView(docs, "trash").length,
  };
}

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Date.parse(iso) - now;
  if (Number.isNaN(diff)) return "";
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "narrow" });
  if (abs < 60_000) return "just now";
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), "day");
  return new Date(iso).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" });
}
