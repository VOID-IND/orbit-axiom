import type { Operation } from "../core/commands/operations";
import type { AxiomDocument } from "../core/schema/document";
import { columnsOf, type Column } from "../diagram-types/er";
import { rowsHeight } from "../diagram-types/helpers";

export type Dialect = "postgres" | "mysql" | "sqlite";
export const DIALECT_NAMES: Record<Dialect, string> = { postgres: "PostgreSQL", mysql: "MySQL", sqlite: "SQLite" };

const RESERVED = new Set(["user", "order", "group", "table", "select", "from", "where", "index", "key", "primary", "references", "check", "default", "limit", "offset", "desc", "asc", "column", "constraint", "unique", "to", "by", "values", "insert", "update", "delete", "grant", "all", "and", "or", "not", "null", "true", "false", "case", "when", "end", "range"]);

function quote(name: string, dialect: Dialect): string {
  if (/^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name)) return name;
  return dialect === "mysql" ? `\`${name.replace(/`/g, "``")}\`` : `"${name.replace(/"/g, '""')}"`;
}

const TYPE_MAP: Record<Dialect, Record<string, string>> = {
  postgres: {},
  mysql: { timestamptz: "DATETIME", timestamp: "DATETIME", uuid: "CHAR(36)", jsonb: "JSON", json: "JSON", bytea: "BLOB", serial: "INT AUTO_INCREMENT", bigserial: "BIGINT AUTO_INCREMENT", boolean: "BOOLEAN", text: "TEXT" },
  sqlite: { timestamptz: "TEXT", timestamp: "TEXT", uuid: "TEXT", jsonb: "TEXT", json: "TEXT", boolean: "INTEGER", bytea: "BLOB", serial: "INTEGER", bigserial: "INTEGER", bigint: "INTEGER", varchar: "TEXT" },
};

/** Maps a column type to the dialect where AXIOM knows an equivalent; otherwise keeps it as written. */
export function mapType(type: string, dialect: Dialect): string {
  const t = type.trim() || "text";
  const base = t.toLowerCase().replace(/\(.*$/, "").trim();
  const mapped = TYPE_MAP[dialect][base];
  return mapped ?? t;
}

/** One line of SQL from user text: no line breaks or statement separators. */
const oneLine = (s: string) => s.replace(/[\r\n;]+/g, " ").trim();

/**
 * CREATE TABLE statements for the tables in a document. Parents come before children; foreign keys that form a
 * cycle are added afterwards with ALTER TABLE (except in SQLite, which allows forward references).
 */
export function exportSql(doc: AxiomDocument, dialect: Dialect): string {
  const tables = Object.values(doc.entities).filter((e) => e.type === "table").sort((a, b) => a.name.localeCompare(b.name));
  const fks = Object.values(doc.relationships).filter((r) => r.type === "fk");
  const parents = new Map<string, Set<string>>(tables.map((t) => [t.id, new Set<string>()]));
  for (const r of fks) if (r.source.entityId !== r.target.entityId) parents.get(r.source.entityId)?.add(r.target.entityId);
  // Depth-first topological order; back edges are the deferred keys.
  const order: string[] = [];
  const state = new Map<string, 1 | 2>();
  const deferred = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const p of parents.get(id) ?? []) {
      if (state.get(p) === 1) { for (const r of fks) if (r.source.entityId === id && r.target.entityId === p) deferred.add(r.id); }
      else if (!state.has(p)) visit(p);
    }
    state.set(id, 2);
    order.push(id);
  };
  for (const t of tables) if (!state.has(t.id)) visit(t.id);

  const q = (n: string) => quote(n, dialect);
  const fkClause = (r: (typeof fks)[number]) => {
    const target = doc.entities[r.target.entityId]!;
    const from = String(r.attrs.fromColumn ?? "").trim();
    const to = String(r.attrs.toColumn ?? "").trim();
    if (!from || !to) return null;
    const onDelete = typeof r.attrs.onDelete === "string" && r.attrs.onDelete !== "no action" ? ` ON DELETE ${r.attrs.onDelete.toUpperCase()}` : "";
    return `FOREIGN KEY (${q(from)}) REFERENCES ${q(target.name)} (${q(to)})${onDelete}`;
  };

  const out: string[] = [`-- ${DIALECT_NAMES[dialect]} schema exported from AXIOM: ${oneLine(doc.title)}`, `-- Views, comments and diagram layout are not included.`, ""];
  if (dialect === "sqlite") out.push("PRAGMA foreign_keys = ON;", "");
  const later: string[] = [];
  for (const id of order) {
    const t = doc.entities[id]!;
    const cols = columnsOf(t.attrs);
    const lines = cols.map((c: Column) => {
      const parts = [q(c.name), mapType(c.type, dialect)];
      if (!c.nullable || c.pk) parts.push("NOT NULL");
      if (c.default) parts.push(`DEFAULT ${oneLine(c.default)}`);
      if (c.unique && !c.pk) parts.push("UNIQUE");
      return `  ${parts.join(" ")}`;
    });
    const pk = cols.filter((c) => c.pk).map((c) => q(c.name));
    if (pk.length) lines.push(`  PRIMARY KEY (${pk.join(", ")})`);
    for (const r of fks.filter((f) => f.source.entityId === id)) {
      const clause = fkClause(r);
      if (!clause) continue;
      if (deferred.has(r.id) && dialect !== "sqlite") later.push(`ALTER TABLE ${q(t.name)} ADD ${clause};`);
      else lines.push(`  ${clause}`);
    }
    const comment = typeof t.attrs.comment === "string" && t.attrs.comment.trim() ? `-- ${oneLine(t.attrs.comment)}\n` : "";
    out.push(`${comment}CREATE TABLE ${q(t.name)} (\n${lines.join(",\n")}\n);`, "");
  }
  if (later.length) out.push(...later, "");
  return out.join("\n");
}

// ── import ──

export interface ParsedSchema {
  tables: Array<{ name: string; columns: Column[] }>;
  foreignKeys: Array<{ from: string; fromColumn: string; to: string; toColumn: string; onDelete?: string }>;
  notes: string[];
}

export class SqlImportError extends Error {}

const MAX_SQL = 1024 * 1024;
const MAX_TABLES = 500;

/** Removes comments, keeping quoted text intact, and splits into statements at top-level semicolons. */
function statements(sql: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!;
    const next = sql[i + 1];
    if (ch === "-" && next === "-") { while (i < sql.length && sql[i] !== "\n") i += 1; cur += " "; continue; }
    if (ch === "/" && next === "*") { const end = sql.indexOf("*/", i + 2); i = end < 0 ? sql.length : end + 1; cur += " "; continue; }
    if (ch === "'" || ch === '"' || ch === "`") {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === ch && sql[j + 1] !== ch)) j += sql[j] === ch ? 2 : 1;
      cur += sql.slice(i, j + 1);
      i = j;
      continue;
    }
    if (ch === ";") { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Splits at commas that are not inside parentheses or quotes. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  let quoteCh = "";
  for (const ch of s) {
    if (quoteCh) { cur += ch; if (ch === quoteCh) quoteCh = ""; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { quoteCh = ch; cur += ch; continue; }
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const IDENT_RE = String.raw`(?:"(?:[^"]|"")+"|\`(?:[^\`]|\`\`)+\`|\[[^\]]+\]|[A-Za-z_][\w$]*)`;
const QUALIFIED = String.raw`${IDENT_RE}(?:\s*\.\s*${IDENT_RE})?`;
const IDENT_G = new RegExp(IDENT_RE, "g");
/** The bare name of a possibly quoted, possibly schema-qualified identifier: `"public"."users"` → users. */
const unquote = (s: string) => {
  const parts = s.trim().match(IDENT_G);
  const t = (parts?.[parts.length - 1] ?? s).trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("`") && t.endsWith("`"))) return t.slice(1, -1).replace(/""/g, '"').replace(/``/g, "`");
  if (t.startsWith("[") && t.endsWith("]")) return t.slice(1, -1);
  return t;
};
const identList = (s: string) => splitTop(s).map(unquote);
const ON_DELETE = /ON\s+DELETE\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+NULL|SET\s+DEFAULT)/i;

/** Parses CREATE TABLE and ALTER TABLE … FOREIGN KEY statements. Other statements are skipped and noted. */
export function parseSql(sql: string): ParsedSchema {
  if (sql.length > MAX_SQL) throw new SqlImportError("The SQL is larger than 1 MB.");
  const tables: ParsedSchema["tables"] = [];
  const foreignKeys: ParsedSchema["foreignKeys"] = [];
  const skipped = new Map<string, number>();
  const createRe = new RegExp(String.raw`^CREATE\s+(?:(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP|TEMPORARY)\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QUALIFIED})\s*\(([\s\S]*)\)[^)]*$`, "i");
  const alterRe = new RegExp(String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?(${QUALIFIED})\s+ADD\s+(?:CONSTRAINT\s+${IDENT_RE}\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+(${QUALIFIED})\s*\(([^)]*)\)([\s\S]*)$`, "i");
  for (const stmt of statements(sql)) {
    const create = createRe.exec(stmt);
    if (create) {
      if (tables.length >= MAX_TABLES) { skipped.set("tables beyond 500", (skipped.get("tables beyond 500") ?? 0) + 1); continue; }
      const name = unquote(create[1]!);
      const columns: Column[] = [];
      const pk = new Set<string>();
      for (const part of splitTop(create[2]!)) {
        const tableConstraint = /^(?:CONSTRAINT\s+\S+\s+)?(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|KEY|INDEX|EXCLUDE)\b/i.exec(part);
        if (tableConstraint) {
          const kind = tableConstraint[1]!.toUpperCase().replace(/\s+/g, " ");
          if (kind === "PRIMARY KEY") { const m = /\(([^)]*)\)/.exec(part); if (m) for (const c of identList(m[1]!)) pk.add(c.toLowerCase()); }
          else if (kind === "FOREIGN KEY") {
            const m = new RegExp(String.raw`FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+(${QUALIFIED})\s*\(([^)]*)\)`, "i").exec(part);
            if (m) {
              const from = identList(m[1]!);
              const to = identList(m[3]!);
              from.forEach((f, i) => foreignKeys.push({ from: name, fromColumn: f, to: unquote(m[2]!), toColumn: to[i] ?? to[0] ?? "id", onDelete: ON_DELETE.exec(part)?.[1]?.toLowerCase().replace(/\s+/g, " ") }));
              if (from.length > 1) skipped.set("composite foreign keys (drawn as one line per column)", (skipped.get("composite foreign keys (drawn as one line per column)") ?? 0) + 1);
            }
          } else if (kind === "UNIQUE") {
            const m = /\(([^)]*)\)/.exec(part);
            const cols = m ? identList(m[1]!) : [];
            if (cols.length === 1) { const c = columns.find((x) => x.name.toLowerCase() === cols[0]!.toLowerCase()); if (c) c.unique = true; }
            else skipped.set("multi-column unique constraints", (skipped.get("multi-column unique constraints") ?? 0) + 1);
          } else skipped.set(`${kind.toLowerCase()} constraints`, (skipped.get(`${kind.toLowerCase()} constraints`) ?? 0) + 1);
          continue;
        }
        const col = new RegExp(String.raw`^(${IDENT_RE})\s+([\s\S]*)$`).exec(part);
        if (!col) continue;
        const colName = unquote(col[1]!);
        const rest = col[2]!;
        const typeMatch = /^([A-Za-z_][\w ]*?(?:\s*\([^)]*\))?(?:\s*\[\])?)(?=\s+(?:NOT|NULL|PRIMARY|UNIQUE|DEFAULT|REFERENCES|CHECK|CONSTRAINT|GENERATED|COLLATE|AUTO_INCREMENT|AUTOINCREMENT|IDENTITY)\b|\s*$)/i.exec(rest.trim());
        const type = (typeMatch?.[1] ?? rest.split(/\s+/)[0] ?? "").trim();
        const isPk = /\bPRIMARY\s+KEY\b/i.test(rest);
        if (isPk) pk.add(colName.toLowerCase());
        const def = /\bDEFAULT\s+('(?:[^']|'')*'|\([^)]*\)|[^\s,]+(?:\([^)]*\))?)/i.exec(rest)?.[1];
        columns.push({ name: colName.slice(0, 120), type: type.slice(0, 60), pk: isPk, fk: false, nullable: !/\bNOT\s+NULL\b/i.test(rest) && !isPk, unique: /\bUNIQUE\b/i.test(rest), ...(def ? { default: def.slice(0, 200) } : {}) });
        const ref = new RegExp(String.raw`\bREFERENCES\s+(${QUALIFIED})\s*(?:\(([^)]*)\))?`, "i").exec(rest);
        if (ref) foreignKeys.push({ from: name, fromColumn: colName, to: unquote(ref[1]!), toColumn: ref[2] ? identList(ref[2])[0]! : "id", onDelete: ON_DELETE.exec(rest)?.[1]?.toLowerCase().replace(/\s+/g, " ") });
      }
      for (const c of columns) if (pk.has(c.name.toLowerCase())) { c.pk = true; c.nullable = false; }
      tables.push({ name: name.slice(0, 120), columns: columns.slice(0, 200) });
      continue;
    }
    const alter = alterRe.exec(stmt);
    if (alter) {
      const from = identList(alter[2]!);
      const to = identList(alter[4]!);
      from.forEach((f, i) => foreignKeys.push({ from: unquote(alter[1]!), fromColumn: f, to: unquote(alter[3]!), toColumn: to[i] ?? to[0] ?? "id", onDelete: ON_DELETE.exec(alter[5]!)?.[1]?.toLowerCase().replace(/\s+/g, " ") }));
      continue;
    }
    const kind = /^\s*(\w+(?:\s+\w+)?)/.exec(stmt)?.[1]?.toUpperCase() ?? "statement";
    skipped.set(`${kind} statements`, (skipped.get(`${kind} statements`) ?? 0) + 1);
  }
  // Keys may reference tables outside the script; the caller resolves them against the diagram.
  const tableNames = new Set(tables.map((t) => t.name.toLowerCase()));
  const kept = foreignKeys.filter((f) => tableNames.has(f.from.toLowerCase()));
  for (const fk of kept) {
    const t = tables.find((x) => x.name.toLowerCase() === fk.from.toLowerCase());
    const c = t?.columns.find((x) => x.name.toLowerCase() === fk.fromColumn.toLowerCase());
    if (c) c.fk = true;
  }
  if (tables.length === 0) throw new SqlImportError("No CREATE TABLE statements were found.");
  const notes = [...skipped].map(([what, n]) => `Skipped ${n} ${what}.`);
  return { tables, foreignKeys: kept, notes };
}

/**
 * Operations that add parsed tables to a page in a grid, with their foreign keys. Tables whose name is already
 * in the document are left alone, and foreign keys to them still connect.
 */
export function sqlOperations(doc: AxiomDocument, schema: ParsedSchema, pageId: string, origin = { x: 0, y: 0 }): { operations: Operation[]; added: number; existing: number; keys: number; unresolved: number } {
  const ops: Operation[] = [];
  const byName = new Map<string, string>();
  for (const e of Object.values(doc.entities)) if (e.type === "table") byName.set(e.name.toLowerCase(), e.id);
  let added = 0;
  let existing = 0;
  const cols = Math.max(1, Math.ceil(Math.sqrt(schema.tables.length)));
  schema.tables.forEach((t) => {
    const key = t.name.toLowerCase();
    if (byName.has(key)) { existing += 1; return; }
    const ref = `$t${added}`;
    byName.set(key, ref);
    const h = rowsHeight(t.columns.length);
    ops.push({ op: "entity.create", id: ref, value: { type: "table", name: t.name, attrs: { columns: t.columns.map((c) => ({ default: "", ...c })) } } });
    ops.push({ op: "placement.create", value: { entityId: ref, pageId, x: origin.x + (added % cols) * 300, y: origin.y + Math.floor(added / cols) * 260, w: 240, h } });
    added += 1;
  });
  let keys = 0;
  let unresolved = 0;
  schema.foreignKeys.forEach((fk, i) => {
    const from = byName.get(fk.from.toLowerCase());
    const to = byName.get(fk.to.toLowerCase());
    if (!from || !to) { unresolved += 1; return; }
    // A key between two tables that were already in the diagram is left to the diagram.
    if (!from.startsWith("$") && !to.startsWith("$")) return;
    keys += 1;
    const fromTable = schema.tables.find((t) => t.name.toLowerCase() === fk.from.toLowerCase());
    const nullable = fromTable?.columns.find((c) => c.name.toLowerCase() === fk.fromColumn.toLowerCase())?.nullable ?? false;
    const unique = fromTable?.columns.find((c) => c.name.toLowerCase() === fk.fromColumn.toLowerCase())?.unique ?? false;
    const pkCols = fromTable?.columns.filter((c) => c.pk).map((c) => c.name.toLowerCase()) ?? [];
    ops.push({
      op: "relationship.create", id: `$fk${i}`,
      value: { type: "fk", source: { entityId: from }, target: { entityId: to }, attrs: {
        fromColumn: fk.fromColumn, toColumn: fk.toColumn, sourceCardinality: unique ? "zero-or-one" : "zero-or-many", targetCardinality: nullable ? "zero-or-one" : "one",
        onDelete: fk.onDelete ?? "no action", identifying: pkCols.includes(fk.fromColumn.toLowerCase()),
      } },
    });
    ops.push({ op: "route.create", value: { relationshipId: `$fk${i}`, pageId, routing: "orthogonal" } });
  });
  return { operations: ops, added, existing, keys, unresolved };
}
