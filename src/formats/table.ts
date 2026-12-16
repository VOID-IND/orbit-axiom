import {checkInput} from "../core/storage/input";
import type { Dataset } from "../core/schema/document";
import { LIMITS } from "../core/schema/limits";

/** A table parsed from text, ready to become a dataset. Cells are typed per column. */
export interface ParsedTable {
  columns: Array<{ name: string; type: "string" | "number" | "boolean" | "date" }>;
  rows: Array<Array<string | number | boolean | null>>;
  /** Things the user should know, such as truncated rows. */
  notes: string[];
}

export class TableImportError extends Error {}

const MAX_TEXT = 4 * 1024 * 1024;
const MAX_CELL = 1000;

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF. Detects `,` `;` or tab from the first line. */
export function parseCsv(text: string): string[][] {
  if (text.length > MAX_TEXT) throw new TableImportError("The file is larger than 4 MB.");
  const src = text.replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"].map((d) => [d, first.slice(0,65536).split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) { if(row.length>=256) throw new TableImportError("Too many fields in a row."); row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
    if (rows.length > LIMITS.maxRowsPerDataset + 1) break;
  }
  if (quoted) throw new TableImportError("A quoted field is not closed.");
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

const NUMBER = /^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][-+]?\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

function inferType(values: string[]): ParsedTable["columns"][number]["type"] {
  const present = values.map((v) => v.trim()).filter((v) => v !== "");
  if (!present.length) return "string";
  if (present.every((v) => NUMBER.test(v) && Number.isFinite(Number(v.replace(/,/g,""))) && /\d/.test(v))) return "number";
  if (present.every((v) => /^(true|false|yes|no)$/i.test(v))) return "boolean";
  if (present.every((v) => DATE.test(v))) return "date";
  return "string";
}

function convert(v: string, type: ParsedTable["columns"][number]["type"]): string | number | boolean | null {
  const t = v.trim();
  if (t === "") return null;
  if (type === "number") return Number(t.replace(/,/g, ""));
  if (type === "boolean") return /^(true|yes)$/i.test(t);
  return t.slice(0, MAX_CELL);
}

/** Turns header + rows of strings into typed columns, within dataset limits. */
export function tableFromCells(cells: string[][], hasHeader = true): ParsedTable {
  if (cells.length === 0) throw new TableImportError("The text has no rows.");
  const notes: string[] = [];
  const width = Math.min(LIMITS.maxColumns, cells.reduce((max,row)=>Math.max(max,row.length),0));
  if (cells.reduce((max,row)=>Math.max(max,row.length),0) > LIMITS.maxColumns) notes.push(`Only the first ${LIMITS.maxColumns} columns were kept.`);
  const header = hasHeader ? cells[0]! : [];
  let body = hasHeader ? cells.slice(1) : cells;
  if (body.length > LIMITS.maxRowsPerDataset) { notes.push(`Only the first ${LIMITS.maxRowsPerDataset} rows were kept.`); body = body.slice(0, LIMITS.maxRowsPerDataset); }
  const used = new Set<string>();
  const columns = Array.from({ length: width }, (_, i) => {
    let name = (header[i] ?? "").trim().slice(0, 60) || `Column ${i + 1}`;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${(header[i] ?? `Column ${i + 1}`).trim().slice(0, 55)} ${n}`;
    used.add(name.toLowerCase());
    return { name, type: inferType(body.map((r) => r[i] ?? "")) };
  });
  const rows = body.map((r) => columns.map((c, i) => convert(r[i] ?? "", c.type)));
  return { columns, rows, notes };
}

/** JSON as an array of objects, an array of arrays with a header row, or `{ columns, rows }`. */
export function parseJsonTable(text: string): ParsedTable {
  if (text.length > MAX_TEXT) throw new TableImportError("The file is larger than 4 MB.");
  let value: unknown;
  try { value = JSON.parse(text); checkInput(value); } catch { throw new TableImportError("The text is not valid JSON."); }
  const rows = Array.isArray(value) ? value : (value as {rows?:unknown} | null)?.rows;
  if(Array.isArray(rows)&&rows.length>LIMITS.maxRowsPerDataset+1) throw new TableImportError("Too many JSON rows.");
  const str = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  if (Array.isArray(value) && value.every((r) => r && typeof r === "object" && !Array.isArray(r))) {
    const keys = [...new Set(value.flatMap((r) => Object.keys(r as object)))];
    if(keys.length>LIMITS.maxColumns) throw new TableImportError("Too many JSON columns.");
    return tableFromCells([keys, ...value.map((r) => keys.map((k) => Object.hasOwn(r,k)?str((r as Record<string, unknown>)[k]):""))]);
  }
  if (Array.isArray(value) && value.every(Array.isArray)) return tableFromCells(value.map((r) => (r as unknown[]).map(str)));
  if (value && typeof value === "object" && Array.isArray((value as { rows?: unknown }).rows)) {
    const v = value as { columns?: unknown; rows: unknown[] };
    const header = Array.isArray(v.columns) ? v.columns.map((c) => (c && typeof c === "object" ? str((c as { name?: unknown }).name) : str(c))) : [];
    return tableFromCells([header, ...v.rows.filter(Array.isArray).map((r) => (r as unknown[]).map(str))], header.length > 0);
  }
  throw new TableImportError("Use an array of objects, an array of rows, or { columns, rows }.");
}

/** Guesses the format from the first character. */
export function parseTable(text: string): ParsedTable {
  const t = text.trimStart();
  return t.startsWith("[") || t.startsWith("{") ? parseJsonTable(text) : tableFromCells(parseCsv(text));
}

/** CSV text for a dataset. Fields with delimiters, quotes or line breaks are quoted; formulas are neutralised. */
export function datasetToCsv(ds: Dataset): string {
  const field = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    // Spreadsheet formula injection: prefix cells that a spreadsheet would evaluate.
    if (typeof v === "string" && /^\s*[=+\-@\t\r\n]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [ds.columns.map((c) => field(c.name)).join(","), ...ds.rows.map((r) => r.map(field).join(","))].join("\r\n") + "\r\n";
}
