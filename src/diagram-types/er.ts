import type { Issue } from "../core/validation/issues";
import { buildTemplate, duplicateNames, entitiesOf, listAttr, relationshipsOf, rowsHeight, strAttr } from "./helpers";
import type { DiagramType, Marker } from "./registry";

export const CARDINALITIES = ["one", "zero-or-one", "many", "zero-or-many"] as const;
export type Cardinality = (typeof CARDINALITIES)[number];

const CROW: Record<Cardinality, Marker> = { one: "crow-one", "zero-or-one": "crow-zero-one", many: "crow-many", "zero-or-many": "crow-zero-many" };
const SHORT: Record<Cardinality, string> = { one: "1", "zero-or-one": "0..1", many: "1..*", "zero-or-many": "0..*" };
const isCard = (v: unknown): v is Cardinality => typeof v === "string" && (CARDINALITIES as readonly string[]).includes(v);

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface Column {
  name: string;
  type: string;
  pk?: boolean;
  fk?: boolean;
  nullable?: boolean;
  unique?: boolean;
  default?: string;
}

/** Columns of a table entity, with names trimmed. Malformed rows are skipped. */
export function columnsOf(attrs: Record<string, unknown>): Column[] {
  return listAttr(attrs.columns).filter((c) => strAttr(c.name).trim()).map((c) => ({
    name: strAttr(c.name).trim(), type: strAttr(c.type).trim(),
    pk: c.pk === true, fk: c.fk === true, nullable: c.nullable === true, unique: c.unique === true,
    ...(strAttr(c.default).trim() ? { default: strAttr(c.default).trim() } : {}),
  }));
}

/**
 * Entity-relationship diagrams. Tables hold their columns as attributes. A foreign key goes from the referencing
 * (child) table to the referenced (parent) table and records the columns and the cardinality of each end.
 */
export const erType: DiagramType = {
  id: "er",
  name: "Entity relationship",
  category: "Data",
  description: "Tables, columns, keys and foreign keys with crow's foot cardinality. Exports and imports SQL DDL.",
  nodeTypes: [
    {
      id: "table", name: "Table", category: "Schema", description: "A table with typed columns and keys.", defaultSize: { w: 240, h: 112 }, shape: "table",
      keywords: ["entity", "relation", "sql"],
      defaultAttrs: { columns: [{ name: "id", type: "bigint", pk: true, fk: false, nullable: false, unique: false, default: "" }] },
      autoHeight: (e) => rowsHeight(columnsOf(e.attrs).length),
      fields: [
        {
          key: "columns", label: "Columns", kind: "list", addLabel: "Add column", help: "Mark the primary key. Foreign keys are drawn as relationships.",
          item: [
            { key: "name", label: "Name", kind: "text" },
            { key: "type", label: "Type", kind: "text", placeholder: "text, integer, timestamp" },
            { key: "pk", label: "Primary key", kind: "boolean" },
            { key: "nullable", label: "Nullable", kind: "boolean" },
            { key: "unique", label: "Unique", kind: "boolean" },
            { key: "fk", label: "Foreign key", kind: "boolean" },
            { key: "default", label: "Default", kind: "text" },
          ],
        },
        { key: "schema", label: "Schema", kind: "text", placeholder: "public" },
        { key: "comment", label: "Comment", kind: "textarea" },
      ],
    },
    {
      id: "view", name: "View", category: "Schema", description: "A named query. Not exported as DDL.", defaultSize: { w: 220, h: 90 }, shape: "table", badge: "VIEW",
      keywords: ["query", "materialized"], defaultAttrs: { columns: [] },
      autoHeight: (e) => rowsHeight(columnsOf(e.attrs).length),
      fields: [
        { key: "columns", label: "Columns", kind: "list", addLabel: "Add column", item: [{ key: "name", label: "Name", kind: "text" }, { key: "type", label: "Type", kind: "text" }] },
        { key: "definition", label: "Definition", kind: "textarea", placeholder: "SELECT …" },
      ],
    },
  ],
  relationshipTypes: [
    {
      id: "fk", name: "Foreign key", defaultDirection: "forward", sources: ["table"], targets: ["table"], allowSelf: true, allowParallel: true,
      routing: "orthogonal", description: "The source table references the target table. The source end is usually many, the target end one.",
      defaultAttrs: { sourceCardinality: "zero-or-many", targetCardinality: "one", fromColumn: "", toColumn: "", onDelete: "no action", identifying: false },
      fields: [
        { key: "fromColumn", label: "Column in this table", kind: "text", placeholder: "for example author_id" },
        { key: "toColumn", label: "Referenced column", kind: "text", placeholder: "for example id" },
        { key: "sourceCardinality", label: "Referencing end", kind: "select", options: CARDINALITIES },
        { key: "targetCardinality", label: "Referenced end", kind: "select", options: CARDINALITIES },
        { key: "onDelete", label: "On delete", kind: "select", options: ["no action", "restrict", "cascade", "set null", "set default"] },
        { key: "identifying", label: "Identifying (part of the child's key)", kind: "boolean" },
      ],
      markersFromAttrs: (a) => ({ start: isCard(a.sourceCardinality) ? CROW[a.sourceCardinality] : "crow-zero-many", end: isCard(a.targetCardinality) ? CROW[a.targetCardinality] : "crow-one" }),
      endLabels: (a) => ({ source: strAttr(a.fromColumn) || undefined, target: strAttr(a.toColumn) || undefined }),
      dashedFromAttrs: (a) => a.identifying !== true,
    },
  ],
  validators: [
    (doc) => {
      const issues: Issue[] = [...duplicateNames(doc, "er.duplicate-table", "tables", "table", "view")];
      const tables = new Map(entitiesOf(doc, "table").map((t) => [t.id, columnsOf(t.attrs)]));
      for (const t of entitiesOf(doc, "table", "view")) {
        const cols = columnsOf(t.attrs);
        if (!IDENT.test(t.name)) issues.push({ code: "er.identifier", severity: "warning", kind: "entity", elementId: t.id, message: `"${t.name}" is not a plain SQL identifier.`, suggestion: "Use letters, digits and underscores. Exports will quote it." });
        if (t.type === "view") continue;
        if (cols.length === 0) issues.push({ code: "er.no-columns", severity: "warning", kind: "entity", elementId: t.id, message: `Table "${t.name}" has no columns.`, suggestion: "Add columns in the inspector." });
        else if (!cols.some((c) => c.pk)) issues.push({ code: "er.no-primary-key", severity: "warning", kind: "entity", elementId: t.id, message: `Table "${t.name}" has no primary key.`, suggestion: "Mark one or more columns as the primary key." });
        const seen = new Set<string>();
        for (const c of cols) {
          const key = c.name.toLowerCase();
          if (seen.has(key)) issues.push({ code: "er.duplicate-column", severity: "error", kind: "entity", elementId: t.id, message: `Table "${t.name}" has two columns named "${c.name}".`, suggestion: "Rename or remove one." });
          seen.add(key);
          if (!c.type) issues.push({ code: "er.column-type", severity: "warning", kind: "entity", elementId: t.id, message: `Column "${t.name}.${c.name}" has no type.`, suggestion: "Set a type such as text, integer or timestamp." });
          if (c.pk && c.nullable) issues.push({ code: "er.nullable-key", severity: "error", kind: "entity", elementId: t.id, message: `Primary key column "${t.name}.${c.name}" is nullable.`, suggestion: "Primary key columns cannot be null." });
        }
      }
      for (const r of relationshipsOf(doc, "fk")) {
        const from = doc.entities[r.source.entityId];
        const to = doc.entities[r.target.entityId];
        if (!from || !to) continue;
        const fromCol = strAttr(r.attrs.fromColumn).trim();
        const toCol = strAttr(r.attrs.toColumn).trim();
        const childCols = tables.get(from.id) ?? [];
        const parentCols = tables.get(to.id) ?? [];
        if (!fromCol || !toCol) {
          issues.push({ code: "er.fk-columns", severity: "warning", kind: "relationship", elementId: r.id, message: `The foreign key from "${from.name}" to "${to.name}" does not name its columns.`, suggestion: "Set the column in this table and the referenced column." });
          continue;
        }
        const child = childCols.find((c) => c.name.toLowerCase() === fromCol.toLowerCase());
        const parent = parentCols.find((c) => c.name.toLowerCase() === toCol.toLowerCase());
        if (!child) issues.push({ code: "er.fk-missing-column", severity: "error", kind: "relationship", elementId: r.id, message: `"${from.name}" has no column "${fromCol}".`, suggestion: `Add ${fromCol} to ${from.name}, or pick an existing column.` });
        if (!parent) issues.push({ code: "er.fk-missing-target", severity: "error", kind: "relationship", elementId: r.id, message: `"${to.name}" has no column "${toCol}".`, suggestion: `Reference a column of ${to.name}.` });
        else if (!parent.pk && !parent.unique) issues.push({ code: "er.fk-not-unique", severity: "warning", kind: "relationship", elementId: r.id, message: `"${to.name}.${toCol}" is neither a primary key nor unique.`, suggestion: "Most databases require a foreign key to reference a unique column." });
        if (child && parent && child.type && parent.type && child.type.toLowerCase() !== parent.type.toLowerCase()) {
          issues.push({ code: "er.fk-type", severity: "info", kind: "relationship", elementId: r.id, message: `"${from.name}.${fromCol}" is ${child.type} but "${to.name}.${toCol}" is ${parent.type}.`, suggestion: "Matching types avoid implicit casts." });
        }
        const sc = r.attrs.sourceCardinality;
        if (child && (sc === "one" || sc === "many") && child.nullable) issues.push({ code: "er.fk-optional", severity: "info", kind: "relationship", elementId: r.id, message: `"${from.name}.${fromCol}" is nullable, so the reference is optional.`, suggestion: "Set the referenced end to zero or one, or make the column NOT NULL." });
        if (r.attrs.onDelete === "set null" && child && !child.nullable) issues.push({ code: "er.set-null", severity: "error", kind: "relationship", elementId: r.id, message: `ON DELETE SET NULL needs "${from.name}.${fromCol}" to be nullable.` });
      }
      return issues;
    },
  ],
  defaultLayout: { algorithm: "layered", direction: "right", spacing: 72 },
  exports: ["sql-postgres", "sql-mysql", "sql-sqlite"],
  templates: [
    { id: "blank", name: "Blank schema", description: "An empty page.", build: () => [] },
    {
      id: "blog", name: "Blog schema", description: "Users, posts, comments and tags with a join table.",
      build: () => {
        const col = (name: string, type: string, extra: Partial<Column> = {}) => ({ name, type, pk: false, fk: false, nullable: false, unique: false, default: "", ...extra });
        const t = (ref: string, name: string, x: number, y: number, columns: ReturnType<typeof col>[]) => ({ ref, type: "table", name, x, y, w: 240, h: rowsHeight(columns.length), attrs: { columns } });
        const fk = (from: string, to: string, fromColumn: string, extra: Record<string, unknown> = {}) => ({
          type: "fk", from, to, attrs: { sourceCardinality: "zero-or-many", targetCardinality: "one", fromColumn, toColumn: "id", onDelete: "cascade", identifying: false, ...extra },
        });
        return buildTemplate([
          t("$users", "users", 0, 0, [col("id", "bigint", { pk: true }), col("email", "text", { unique: true }), col("name", "text"), col("created_at", "timestamptz", { default: "now()" })]),
          t("$posts", "posts", 340, 0, [col("id", "bigint", { pk: true }), col("author_id", "bigint", { fk: true }), col("title", "text"), col("body", "text"), col("published_at", "timestamptz", { nullable: true })]),
          t("$comments", "comments", 680, 0, [col("id", "bigint", { pk: true }), col("post_id", "bigint", { fk: true }), col("author_id", "bigint", { fk: true }), col("body", "text")]),
          t("$tags", "tags", 340, 240, [col("id", "bigint", { pk: true }), col("name", "text", { unique: true })]),
          t("$pt", "post_tags", 680, 240, [col("post_id", "bigint", { pk: true, fk: true }), col("tag_id", "bigint", { pk: true, fk: true })]),
        ], [
          fk("$posts", "$users", "author_id"),
          fk("$comments", "$posts", "post_id"),
          fk("$comments", "$users", "author_id"),
          fk("$pt", "$posts", "post_id", { identifying: true }),
          fk("$pt", "$tags", "tag_id", { identifying: true }),
        ]);
      },
    },
  ],
};

export const cardinalityLabel = (c: unknown) => (isCard(c) ? SHORT[c] : "");
