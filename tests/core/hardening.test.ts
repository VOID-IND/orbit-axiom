import { it, expect } from "vitest";
import { guidesFor } from "../../src/features/editor/guides";
import { importNative } from "../../src/core/storage/native";
import { parseTable, parseCsv, parseJsonTable, datasetToCsv } from "../../src/formats/table";
import { parseSql } from "../../src/formats/sql";
import { IMPORTERS } from "../../src/formats";
import { freshDoc } from "./helpers";

it("matches nearest guides within four screen pixels and ignores hidden and selected nodes", () => {
  const node = (id: string, x: number, y: number) => ({ id, position: { x, y }, width: 40, height: 60, data: {} });
  const moving = node("a", 0, 0);
  const others = [
    moving,
    { ...node("b", 0, 0), hidden: true },
    { ...node("c", 0, 0), selected: true },
    node("d", 3, 80),
    node("e", 80, -3),
  ];
  expect(guidesFor(moving, others, 1)).toEqual({ x: 3, y: -3 });
  expect(guidesFor(moving, others, 2)).toEqual({});
});
it("limits JSON expansion, invalid numbers, depth and delimited row width", () => {
  for (const payload of [
    '[{"__proto__":1}]',
    '[{"x":1e500}]',
    "[".repeat(50) + "]".repeat(50),
    JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ [i]: i }))),
  ]) {
    expect(() => parseJsonTable(payload)).toThrow();
  }
  expect(() => parseCsv(",".repeat(5000))).toThrow();
  expect(parseTable("x\n1e500").rows[0]![0]).toBe("1e500");
  expect(
    datasetToCsv({ columns: [{ name: "x" }], rows: [["  =1"], [-2]] } as Parameters<typeof datasetToCsv>[0])
  ).toContain("'  =1\r\n-2");
});
it("handles seeded malformed text without mutating the model or throwing runtime errors", () => {
  const { doc } = freshDoc(),
    before = JSON.stringify(doc);
  let seed = 84105;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const alphabet = "A<>\n\\:;\t[]{}()'\",/-&=\0💠";
  for (let i = 0; i < 600; i++) {
    const s = Array.from({ length: (next() % 200) + 1 }, () => alphabet[next() % alphabet.length]).join("");
    for (const parse of [
      parseTable,
      parseJsonTable,
      parseSql,
      importNative,
      ...["mermaid", "dot", "plantuml", "vega-lite"].map(
        (id) => (text: string) => IMPORTERS[id]!.run(doc, text, doc.pages[0]!.id)
      ),
    ]) {
      try {
        parse(s);
      } catch (e) {
        if (!(e instanceof Error) || e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError)
          throw e;
      }
    }
  }
  expect(JSON.stringify(doc)).toBe(before);
});
