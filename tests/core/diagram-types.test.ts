import { describe, expect, it } from "vitest";
import { createDocument } from "../../src/core/document-model/create";
import { sequentialIdGen } from "../../src/core/schema/ids";
import type { AxiomDocument } from "../../src/core/schema/document";
import { validateDocument } from "../../src/core/validation/run";
import { checkConnection, getDiagramType, listDiagramTypes } from "../../src/diagram-types/registry";
import { batch, now } from "./helpers";

function fromTemplate(typeId: string, templateId: string): AxiomDocument {
  const ids = sequentialIdGen(1000);
  const doc = createDocument({ type: typeId, title: "T", ids, now });
  const template = getDiagramType(typeId)!.templates.find((t) => t.id === templateId)!;
  const operations = template.build(ids);
  if (operations.length === 0) return doc;
  const out = batch(doc, { operations });
  if (!out.ok) throw new Error(`${typeId}/${templateId}: ${JSON.stringify(out.errors)}`);
  return out.doc;
}

let seed = 20000;
function add(doc: AxiomDocument, ops: unknown[]) {
  seed += 1000;
  const out = batch(doc, { operations: ops }, sequentialIdGen(seed));
  if (!out.ok) throw new Error(JSON.stringify(out.errors));
  return out;
}

const codes = (doc: AxiomDocument) => validateDocument(doc).map((i) => i.code);

describe("built-in diagram types", () => {
  it("retains original types and registers extended families", () => {
    expect(listDiagramTypes().map((t) => t.id).slice(0,9)).toEqual(["generic", "flowchart", "architecture", "er", "uml-class", "use-case", "sequence", "mind-map", "charts"]);
  });

  it("includes extended families",()=>expect(listDiagramTypes()).toHaveLength(26));
  for (const type of listDiagramTypes()) {
    for (const template of type.templates) {
      it(`${type.id}/${template.id} builds through the engine with no errors or warnings`, () => {
        const doc = fromTemplate(type.id, template.id);
        const issues = validateDocument(doc).filter((i) => i.severity !== "info");
        expect(issues).toEqual([]);
      });
      it(`${type.id}/${template.id} places elements without overlaps`, () => {
        const doc = fromTemplate(type.id, template.id);
        const boxes = [
          ...Object.values(doc.placements).filter((p) => !type.nodeTypes.find((n) => n.id === doc.entities[p.entityId]?.type)?.container && doc.entities[p.entityId]?.type !== "fragment"),
          ...Object.values(doc.charts),
        ];
        const hits: string[] = [];
        for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i]!; const b = boxes[j]!;
          if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) hits.push(`${a.id}/${b.id}`);
        }
        expect(hits).toEqual([]);
      });
    }
  }
});

describe("flowchart rules", () => {
  it("refuses flows into a start or out of an end, and reports dead ends and unreachable steps", () => {
    let doc = fromTemplate("flowchart", "blank");
    const out = add(doc, [
      { op: "entity.create", id: "$s", value: { type: "start", name: "S" } },
      { op: "entity.create", id: "$p", value: { type: "process", name: "P" } },
      { op: "entity.create", id: "$q", value: { type: "process", name: "Orphan" } },
      { op: "entity.create", id: "$e", value: { type: "end", name: "E" } },
      { op: "relationship.create", value: { type: "flow", source: { entityId: "$s" }, target: { entityId: "$p" } } },
    ]);
    doc = out.doc;
    const [s, , , e] = ["$s", "$p", "$q", "$e"].map((r) => doc.entities[out.created[r]!]!);
    expect(checkConnection(doc, "flow", e!, s!).ok).toBe(false);
    expect(codes(doc)).toEqual(expect.arrayContaining(["flowchart.dead-end", "flowchart.unreachable"]));
  });
});

describe("ER rules", () => {
  it("checks keys, foreign key columns and SET NULL", () => {
    const doc = fromTemplate("er", "blog");
    const posts = Object.values(doc.entities).find((e) => e.name === "posts")!;
    const fk = Object.values(doc.relationships).find((r) => r.source.entityId === posts.id)!;
    const out = add(doc, [
      { op: "relationship.update", id: fk.id, patch: { attrs: { ...fk.attrs, fromColumn: "writer_id", onDelete: "set null" } } },
      { op: "entity.create", value: { type: "table", name: "audit", attrs: { columns: [{ name: "at", type: "timestamptz" }, { name: "at", type: "text" }] } } },
    ]);
    expect(codes(out.doc)).toEqual(expect.arrayContaining(["er.fk-missing-column", "er.no-primary-key", "er.duplicate-column"]));
  });

  it("draws crow's feet from cardinality", () => {
    const rel = getDiagramType("er")!.relationshipTypes[0]!;
    expect(rel.markersFromAttrs!({ sourceCardinality: "many", targetCardinality: "zero-or-one" })).toEqual({ start: "crow-many", end: "crow-zero-one" });
  });
});

describe("UML class rules", () => {
  it("refuses inheritance loops and class-to-interface inheritance", () => {
    const doc = fromTemplate("uml-class", "orders");
    const byName = (n: string) => Object.values(doc.entities).find((e) => e.name === n)!;
    expect(checkConnection(doc, "inheritance", byName("Party"), byName("Customer")).ok).toBe(false);
    expect(checkConnection(doc, "inheritance", byName("Order"), byName("Payable")).ok).toBe(false);
    expect(checkConnection(doc, "realization", byName("Customer"), byName("Payable")).ok).toBe(true);
  });
});

describe("mind map rules", () => {
  it("keeps one parent per topic and no loops", () => {
    const doc = fromTemplate("mind-map", "launch");
    const byName = (n: string) => Object.values(doc.entities).find((e) => e.name === n)!;
    expect(checkConnection(doc, "branch", byName("Message"), byName("Teams")).ok).toBe(false);
    expect(checkConnection(doc, "related", byName("Message"), byName("Teams")).ok).toBe(true);
  });
});

describe("use case rules", () => {
  it("reports use cases no actor reaches", () => {
    const doc = fromTemplate("use-case", "store");
    const out = add(doc, [{ op: "entity.create", id: "$u", value: { type: "usecase", name: "Export report" } }, { op: "placement.create", value: { entityId: "$u", x: 900, y: 0 } }]);
    expect(codes(out.doc)).toContain("usecase.no-actor");
  });
});

describe("sequence rules", () => {
  it("flags a reply with no call to answer", () => {
    const doc = fromTemplate("sequence", "checkout");
    const [a, b] = Object.values(doc.entities).filter((e) => e.type !== "fragment");
    const out = add(doc, [
      { op: "relationship.create", id: "$r", value: { type: "reply", source: { entityId: a!.id }, target: { entityId: b!.id }, attrs: { order: 0 } } },
      { op: "route.create", value: { relationshipId: "$r" } },
    ]);
    expect(codes(out.doc)).toContain("sequence.orphan-reply");
  });
});

describe("chart rules", () => {
  it("reports missing columns and non-numeric values", () => {
    const doc = fromTemplate("charts", "revenue");
    const ds = Object.values(doc.datasets)[0]!;
    const chart = Object.values(doc.charts)[0]!;
    const out = add(doc, [
      { op: "dataset.update", id: ds.id, patch: { rows: [...ds.rows, ["Jul", "n/a", 40]] } },
      { op: "chart.update", id: chart.id, patch: { spec: { ...chart.spec, y: ["Profit"] } } },
    ]);
    expect(codes(out.doc)).toEqual(expect.arrayContaining(["chart.missing-column", "chart.non-numeric"]));
  });
});
