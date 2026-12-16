import { expect, it } from "vitest";
import { batch, freshDoc, now } from "./helpers";
import { createDocument } from "../../src/core/document-model/create";
import { getDiagramType } from "../../src/diagram-types/registry";
import { chartOps, specOf, type ChartKind } from "../../src/diagram-types/charts";
import { chartModel, chartData } from "../../src/renderers/charts";
import { IMPORTERS, EXPORTERS } from "../../src/formats";
import { pageSvg, pdf } from "../../src/formats/picture";
import { sequentialIdGen } from "../../src/core/schema/ids";

for (const id of ["mermaid", "plantuml", "dot", "vega-lite"]) {
  it("round trips the supported " + id + " subset", () => {
    let text = IMPORTERS[id]!.placeholder;
    for (let n = 0; n < 2; n++) {
      const { doc } = freshDoc();
      const result = batch(doc, IMPORTERS[id]!.run(doc, text, doc.pages[0]!.id));
      if (!result.ok) throw Error(JSON.stringify(result.errors));
      expect(Object.keys(id === "vega-lite" ? result.doc.charts : result.doc.relationships)).toHaveLength(1);
      text = EXPORTERS[id]!.run(result.doc)!;
      expect(text).toBeTruthy();
    }
  });
}
for (const kind of ["histogram", "pareto", "waterfall", "step"] as ChartKind[]) {
  it("draws " + kind + " from editable rows", () => {
    const out = batch(freshDoc().doc, { operations: chartOps(kind, { x: 0, y: 0 }) });
    if (!out.ok) throw Error(JSON.stringify(out.errors));
    const spec = specOf(Object.values(out.doc.charts)[0]!);
    const ds = Object.values(out.doc.datasets)[0]!;
    const m = chartModel(spec, ds, 360, 240);
    expect(m.series.length).toBeGreaterThan(0);
    expect(JSON.stringify(m)).not.toContain("NaN");
    if (kind === "histogram") expect(m.series[0]!.bars!.reduce((a, b) => a + b.value, 0)).toBe(6);
    if (kind === "pareto") expect(m.series[0]!.bars![0]!.value).toBe(71);
    if (kind === "step") expect(m.series[0]!.line!.split("L").length).toBe(11);
    if (kind === "waterfall") expect(m.series[0]!.bars![1]!.y).toBeLessThan(m.series[0]!.bars![0]!.y);
    expect(
      chartData({ ...spec, filter: "Jan", aggregate: "sum" }, { ...ds, rows: [...ds.rows, ...ds.rows] }).rows[0]![1]
    ).toBe(84);
    expect(chartData({ ...spec, sort: "desc" }, ds).rows[0]![1]).toBe(71);
    expect(ds.rows[0]![1]).toBe(42);
  });
}
it("projects all starter diagrams into inert SVG", () => {
  for (const type of ["er", "uml-class", "sequence", "charts", "bpmn", "knowledge", "c4", "roadmap"]) {
    const ids = sequentialIdGen(1),
      doc = createDocument({ type, title: "</title><script>alert(1)</script>", ids, now });
    const out = batch(doc, {
      operations: getDiagramType(type)!
        .templates.find((t) => t.id !== "blank")!
        .build(ids),
    });
    if (!out.ok) throw Error(JSON.stringify(out.errors));
    const { svg } = pageSvg(out.doc, doc.pages[0]!.id);
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).not.toMatch(/<script|NaN|undefined|foreignObject/);
  }
});
it("computes PDF offsets including binary bytes", async () => {
  const bytes = await pdf(new Uint8Array([255, 0, 254]).buffer, 123, 99).arrayBuffer();
  const text = new TextDecoder("latin1").decode(bytes);
  expect(text.slice(Number(/startxref\n(\d+)/.exec(text)![1]))).toMatch(/^xref/);
  expect(text).toContain("/MediaBox [0 0 123 99]");
});
