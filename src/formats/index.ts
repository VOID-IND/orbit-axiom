import type { Operation } from "../core/commands/operations";
import type { AxiomDocument } from "../core/schema/document";
import { DIALECT_NAMES, exportSql, parseSql, sqlOperations, type Dialect } from "./sql";
import {graphImports,graphExports,vega,vegaImport,jsonTable} from "./exchange";
import { datasetToCsv } from "./table";

/** How much of the diagram a format keeps. Shown next to every import and export. */
export type Fidelity = "lossless" | "structure" | "data" | "picture";
export const FIDELITY_TEXT: Record<Fidelity, string> = {
  lossless: "Everything, including layout",
  structure: "Partial structure; unsupported notation, styling and layout are omitted",
  data: "Data only",
  picture: "A picture; not editable",
};

export interface Exporter {
  id: string;
  label: string;
  fidelity: Fidelity;
  /** File name extension without the dot. */
  ext: string;
  /** Text to download. Returns null when the document has nothing this format can hold. */
  run(doc: AxiomDocument): string | null;
}

export interface Importer {
  id: string;
  label: string;
  fidelity: Fidelity;
  accept: string;
  placeholder: string;
  /** Operations that add the parsed content to `pageId`. Throws an Error with a readable message on bad input. */
  run(doc: AxiomDocument, text: string, pageId: string): { operations: Operation[]; summary: string; notes: string[] };
}

const sqlExporter = (dialect: Dialect): Exporter => ({
  id: `sql-${dialect}`, label: `SQL DDL (${DIALECT_NAMES[dialect]})`, fidelity: "structure", ext: "sql",
  run: (doc) => (Object.values(doc.entities).some((e) => e.type === "table") ? exportSql(doc, dialect) : null),
});

export const EXPORTERS: Record<string, Exporter> = {
  ...Object.fromEntries([...graphExports,vega,jsonTable].map(x=>[x.id,x])),
  "sql-postgres": sqlExporter("postgres"),
  "sql-mysql": sqlExporter("mysql"),
  "sql-sqlite": sqlExporter("sqlite"),
  csv: {
    id: "csv", label: "CSV (first dataset)", fidelity: "data", ext: "csv",
    run: (doc) => { const ds = Object.values(doc.datasets)[0]; return ds ? datasetToCsv(ds) : null; },
  },
};

export const IMPORTERS: Record<string, Importer> = {
  ...Object.fromEntries([...graphImports,vegaImport].map(x=>[x.id,x])),
  sql: {
    id: "sql", label: "SQL DDL", fidelity: "structure", accept: ".sql,text/plain",
    placeholder: "CREATE TABLE users (\n  id bigint PRIMARY KEY,\n  email text NOT NULL UNIQUE\n);",
    run(doc, text, pageId) {
      const parsed = parseSql(text);
      const onPage = Object.values(doc.placements).filter((p) => p.pageId === pageId);
      const origin = onPage.length ? { x: Math.max(...onPage.map((p) => p.x + p.w)) + 120, y: Math.min(...onPage.map((p) => p.y)) } : { x: 0, y: 0 };
      const { operations, added, existing, keys, unresolved } = sqlOperations(doc, parsed, pageId, origin);
      const summary = `Added ${added} table${added === 1 ? "" : "s"} and ${keys} foreign key${keys === 1 ? "" : "s"}${existing ? `; ${existing} table${existing === 1 ? " was" : "s were"} already in the diagram` : ""}.`;
      const notes = unresolved ? [...parsed.notes, `Skipped ${unresolved} foreign key${unresolved === 1 ? "" : "s"} to tables that are neither in the script nor in the diagram.`] : parsed.notes;
      return { operations, summary, notes };
    },
  },
};

/** Importers offered for each diagram type. */
export const IMPORTS_BY_TYPE: Record<string, string[]> = { er: ["sql"],generic:["mermaid","dot","plantuml","drawio","vega-lite"],sequence:["mermaid","plantuml"],"uml-class":["plantuml"],flowchart:["mermaid","dot","drawio"],bpmn:["bpmn"],charts:["vega-lite"] };

export const exportersFor = (exports: string[] | undefined) => (exports ?? []).map((id) => EXPORTERS[id]).filter((e): e is Exporter => Boolean(e));
export const importersFor = (typeId: string) => (IMPORTS_BY_TYPE[typeId] ?? []).map((id) => IMPORTERS[id]).filter((i): i is Importer => Boolean(i));
