import { describe, expect, it } from "vitest";
import { createDocument } from "../../src/core/document-model/create";
import { sequentialIdGen } from "../../src/core/schema/ids";
import { validateDocument } from "../../src/core/validation/run";
import { getDiagramType } from "../../src/diagram-types/registry";
import { exportSql, parseSql, sqlOperations, SqlImportError } from "../../src/formats/sql";
import { datasetToCsv, parseCsv, parseTable, tableFromCells, TableImportError } from "../../src/formats/table";
import { chartModel, niceTicks } from "../../src/renderers/charts";
import { batch, now } from "./helpers";

function erDoc(template = "blog") {
  const ids = sequentialIdGen(1000);
  const doc = createDocument({ type: "er", title: "Schema", ids, now });
  const ops = getDiagramType("er")!.templates.find((t) => t.id === template)!.build(ids);
  if (!ops.length) return doc;
  const out = batch(doc, { operations: ops });
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return out.doc;
}

describe("SQL DDL", () => {
  it("exports parents before children with keys, defaults and ON DELETE", () => {
    const sql = exportSql(erDoc(), "postgres");
    expect(sql.indexOf("CREATE TABLE users")).toBeLessThan(sql.indexOf("CREATE TABLE posts"));
    expect(sql).toContain("FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE CASCADE");
    expect(sql).toContain("created_at timestamptz NOT NULL DEFAULT now()");
    expect(sql).toContain("PRIMARY KEY (post_id, tag_id)");
    expect(exportSql(erDoc(), "mysql")).toContain("created_at DATETIME");
    expect(exportSql(erDoc(), "sqlite")).toContain("PRAGMA foreign_keys = ON;");
  });

  it("round-trips the blog schema through export and import", () => {
    const parsed = parseSql(exportSql(erDoc(), "postgres"));
    expect(parsed.tables.map((t) => t.name).sort()).toEqual(["comments", "post_tags", "posts", "tags", "users"]);
    expect(parsed.foreignKeys).toHaveLength(5);
    const target = erDoc("blank");
    const { operations, added } = sqlOperations(target, parsed, target.pages[0]!.id);
    expect(added).toBe(5);
    const out = batch(target, { operations });
    if (!out.ok) throw new Error(JSON.stringify(out.errors));
    expect(validateDocument(out.doc).filter((i) => i.severity === "error")).toEqual([]);
    const users = parsed.tables.find((t) => t.name === "users")!;
    expect(users.columns.find((c) => c.name === "email")).toMatchObject({ unique: true, nullable: false });
  });

  it("reads common dialect forms and reports what it skipped", () => {
    const parsed = parseSql(`
      -- a comment; with a semicolon
      CREATE TABLE IF NOT EXISTS "public"."Accounts" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name character varying(120) NOT NULL,
        note text /* inline; comment */,
        CONSTRAINT accounts_name_check CHECK (length(name) > 0)
      );
      CREATE TABLE \`orders\` (
        id BIGINT NOT NULL AUTO_INCREMENT,
        account_id uuid REFERENCES "Accounts"(id) ON DELETE SET NULL,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB;
      ALTER TABLE orders ADD CONSTRAINT fk2 FOREIGN KEY (account_id) REFERENCES public."Accounts" (id);
      CREATE INDEX orders_account ON orders (account_id);
    `);
    expect(parsed.tables.map((t) => t.name)).toEqual(["Accounts", "orders"]);
    expect(parsed.tables[0]!.columns.map((c) => [c.name, c.type, c.pk])).toEqual([["id", "uuid", true], ["name", "character varying(120)", false], ["note", "text", false]]);
    expect(parsed.foreignKeys[0]).toMatchObject({ from: "orders", fromColumn: "account_id", to: "Accounts", toColumn: "id", onDelete: "set null" });
    expect(parsed.notes.join(" ")).toMatch(/CHECK constraints|check constraints/i);
    expect(parsed.notes.join(" ")).toMatch(/CREATE INDEX/);
  });

  it("connects imported tables to tables already in the diagram, and counts keys it cannot place", () => {
    const doc = erDoc();
    const parsed = parseSql("CREATE TABLE audit (id bigint primary key, user_id bigint references users(id), x int references nowhere(id));");
    const result = sqlOperations(doc, parsed, doc.pages[0]!.id);
    expect(result).toMatchObject({ added: 1, keys: 1, unresolved: 1 });
    const out = batch(doc, { operations: result.operations }, sequentialIdGen(70000));
    expect(out.ok).toBe(true);
  });

  it("refuses text without tables", () => {
    expect(() => parseSql("SELECT 1;")).toThrow(SqlImportError);
  });

  it("quotes reserved and mixed-case names", () => {
    const parsed = parseSql(`CREATE TABLE "Order" ("user" text, id int primary key);`);
    const target = erDoc("blank");
    const out = batch(target, { operations: sqlOperations(target, parsed, target.pages[0]!.id).operations });
    if (!out.ok) throw new Error("import failed");
    expect(exportSql(out.doc, "postgres")).toContain(`CREATE TABLE "Order" (\n  "user" text`);
    expect(exportSql(out.doc, "mysql")).toContain("CREATE TABLE `Order`");
  });
});

describe("CSV and JSON tables", () => {
  it("parses quoted CSV with embedded commas, quotes and line breaks", () => {
    expect(parseCsv('name,note\n"Smith, J","said ""hi""\nthen left"\r\nLee,ok\n')).toEqual([["name", "note"], ["Smith, J", 'said "hi"\nthen left'], ["Lee", "ok"]]);
  });

  it("detects semicolons and tabs, and infers column types", () => {
    const t = tableFromCells(parseCsv("month;revenue;active;day\nJan;1,200.5;yes;2026-01-01\nFeb;;no;2026-02-01"));
    expect(t.columns.map((c) => c.type)).toEqual(["string", "number", "boolean", "date"]);
    expect(t.rows[0]).toEqual(["Jan", 1200.5, true, "2026-01-01"]);
    expect(t.rows[1]![1]).toBeNull();
    expect(tableFromCells(parseCsv("a\tb\n1\t2")).columns.map((c) => c.name)).toEqual(["a", "b"]);
  });

  it("reads JSON arrays of objects and { columns, rows }", () => {
    expect(parseTable('[{"m":"Jan","v":1},{"m":"Feb","v":2,"x":true}]').columns.map((c) => c.name)).toEqual(["m", "v", "x"]);
    expect(parseTable('{"columns":[{"name":"a"}],"rows":[[1],[2]]}').rows).toEqual([[1], [2]]);
    expect(() => parseTable("[1,2")).toThrow(TableImportError);
  });

  it("renames duplicate headers and neutralises spreadsheet formulas on export", () => {
    expect(tableFromCells([["a", "a", ""], ["1", "2", "3"]]).columns.map((c) => c.name)).toEqual(["a", "a 2", "Column 3"]);
    const csv = datasetToCsv({ id: "dts_000000000001", name: "d", columns: [{ id: "col_000000000001", name: "x", type: "string" }], rows: [["=HYPERLINK(1)"], ["a,b"]] });
    expect(csv).toBe("x\r\n'=HYPERLINK(1)\r\n\"a,b\"\r\n");
  });
});

describe("chart geometry", () => {
  const ds = { id: "dts_000000000001", name: "d", columns: [{ id: "col_a", name: "Month", type: "string" as const }, { id: "col_b", name: "A", type: "number" as const }, { id: "col_c", name: "B", type: "number" as const }], rows: [["Jan", 10, 5], ["Feb", 20, -5], ["Mar", null, 15]] as Array<Array<string | number | null>> };

  it("picks round ticks that cover the range", () => {
    expect(niceTicks(0, 71)).toEqual([0, 20, 40, 60, 80]);
    expect(niceTicks(-5, 5)[0]).toBeLessThanOrEqual(-5);
  });

  it("draws grouped and stacked bars, skips missing values and explains empty charts", () => {
    const grouped = chartModel({ kind: "bar", x: "Month", y: ["A", "B"] }, ds, 400, 240);
    expect(grouped.series.map((s) => s.bars!.length)).toEqual([2, 3]);
    const stacked = chartModel({ kind: "bar", x: "col_a", y: ["col_b", "col_c"], stacked: true }, ds, 400, 240);
    const jan = stacked.series.map((s) => s.bars![0]!);
    expect(jan[1]!.y + jan[1]!.h).toBeCloseTo(jan[0]!.y, 5);
    expect(chartModel({ kind: "bar", x: "Nope", y: ["A"] }, ds, 400, 240).empty).toBeTruthy();
  });

  it("breaks lines at gaps and draws pie slices for positive values only", () => {
    const line = chartModel({ kind: "line", x: "Month", y: ["A"] }, ds, 400, 240);
    expect(line.series[0]!.line!.split("M").filter(Boolean)).toHaveLength(1);
    const pie = chartModel({ kind: "pie", x: "Month", y: ["B"] }, ds, 300, 300);
    expect(pie.slices.map((s) => s.label)).toEqual(["Jan", "Mar"]);
    expect(pie.slices.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1, 6);
  });
});
