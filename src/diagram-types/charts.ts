import type { AxiomDocument, Chart, Dataset } from "../core/schema/document";
import type { Issue } from "../core/validation/issues";
import type { Operation } from "../core/commands/operations";
import type { DiagramType } from "./registry";

export const CHART_KINDS = ["bar", "line", "area", "pie", "scatter", "histogram", "waterfall", "step", "pareto"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** What a chart shows. Columns are referenced by id, or by name in templates and imports. */
export interface ChartSpec {
  kind: ChartKind;
  x: string;
  y: string[];
  filter?: string;
  sort?: "asc" | "desc";
  aggregate?: "sum" | "mean";
  precision?: number;
  stacked?: boolean;
  legend?: boolean;
  xLabel?: string;
  yLabel?: string;
}

export function specOf(chart: Chart): ChartSpec {
  const s = chart.spec as Record<string, unknown>;
  const kind = (CHART_KINDS as readonly string[]).includes(s.kind as string) ? (s.kind as ChartKind) : "bar";
  return {
    kind, x: typeof s.x === "string" ? s.x : "", y: Array.isArray(s.y) ? s.y.filter((v): v is string => typeof v === "string") : [],
    filter: typeof s.filter==="string"?s.filter:"",
    sort: s.sort==="asc"||s.sort==="desc"?s.sort:undefined,
    aggregate:s.aggregate==="sum"||s.aggregate==="mean"?s.aggregate:undefined,
    precision:typeof s.precision==="number"&&Number.isInteger(s.precision)&&s.precision>=0&&s.precision<=4?s.precision:undefined,
    stacked: s.stacked === true, legend: s.legend !== false,
    ...(typeof s.xLabel === "string" ? { xLabel: s.xLabel } : {}), ...(typeof s.yLabel === "string" ? { yLabel: s.yLabel } : {}),
  };
}

/** The index of a column named by id or by name, or -1. */
export function columnIndex(dataset: Dataset, ref: string): number {
  const byId = dataset.columns.findIndex((c) => c.id === ref);
  return byId >= 0 ? byId : dataset.columns.findIndex((c) => c.name === ref);
}

/** Problems with charts: missing datasets or columns, and data the chart cannot draw. Shared by every type with charts. */
export function chartIssues(doc: AxiomDocument): Issue[] {
  const issues: Issue[] = [];
  for (const chart of Object.values(doc.charts)) {
    const ds = doc.datasets[chart.datasetId];
    const label = chart.title || "A chart";
    if (!ds) { issues.push({ code: "chart.no-dataset", severity: "error", kind: "chart", elementId: chart.id, message: `${label} has no dataset.`, suggestion: "Pick a dataset in the inspector." }); continue; }
    const spec = specOf(chart);
    if (ds.rows.length === 0) issues.push({ code: "chart.empty", severity: "info", kind: "chart", elementId: chart.id, message: `${label} has no rows to draw.`, suggestion: "Edit the data or import a CSV file." });
    if (columnIndex(ds, spec.x) < 0) issues.push({ code: "chart.no-x", severity: "warning", kind: "chart", elementId: chart.id, message: `${label} has no category column.`, suggestion: "Choose the column for the x axis or the slices." });
    if (spec.y.length === 0) issues.push({ code: "chart.no-y", severity: "warning", kind: "chart", elementId: chart.id, message: `${label} has no value column.`, suggestion: "Choose at least one numeric column." });
    for (const ref of spec.y) {
      const i = columnIndex(ds, ref);
      if (i < 0) { issues.push({ code: "chart.missing-column", severity: "warning", kind: "chart", elementId: chart.id, message: `${label} uses a column that no longer exists.`, suggestion: "Choose its value columns again." }); continue; }
      const nonNumeric = ds.rows.filter((r) => r[i] !== null && typeof r[i] !== "number").length;
      if (nonNumeric) issues.push({ code: "chart.non-numeric", severity: "warning", kind: "chart", elementId: chart.id, message: `${nonNumeric} value${nonNumeric === 1 ? "" : "s"} in "${ds.columns[i]!.name}" ${nonNumeric === 1 ? "is" : "are"} not numbers and will be skipped.` });
      if (spec.kind === "pie" && ds.rows.some((r) => typeof r[i] === "number" && (r[i] as number) < 0)) issues.push({ code: "chart.pie-negative", severity: "warning", kind: "chart", elementId: chart.id, message: `${label} is a pie chart with negative values, which cannot be drawn as slices.`, suggestion: "Use a bar chart." });
    }
    if (spec.kind === "pie" && spec.y.length > 1) issues.push({ code: "chart.pie-series", severity: "info", kind: "chart", elementId: chart.id, message: `${label} is a pie chart, so only its first value column is drawn.` });
  }
  for (const ds of Object.values(doc.datasets)) {
    if (!Object.values(doc.charts).some((c) => c.datasetId === ds.id)) issues.push({ code: "dataset.unused", severity: "info", kind: "dataset", elementId: ds.id, message: `Dataset "${ds.name}" is not used by any chart.` });
  }
  return issues;
}

/** Operations for a sample dataset and a chart drawing it, used by the library and templates. */
export function chartOps(kind: ChartKind, at: { x: number; y: number }, pageId?: string, existingDatasetId?: string): Operation[] {
  const ops: Operation[] = [];
  let datasetId = existingDatasetId;
  if (!datasetId) {
    datasetId = "$ds";
    ops.push(kind === "scatter"
      ? { op: "dataset.create", id: "$ds", value: { name: "Sample measurements", columns: [{ name: "Label", type: "string" }, { name: "Effort", type: "number" }, { name: "Impact", type: "number" }],
        rows: [["A", 2, 3], ["B", 5, 8], ["C", 3, 4], ["D", 8, 6], ["E", 6, 9], ["F", 1, 2]] } }
      : { op: "dataset.create", id: "$ds", value: { name: "Sample data", columns: [{ name: "Month", type: "string" }, { name: "Revenue", type: "number" }, { name: "Costs", type: "number" }],
        rows: [["Jan", 42, 30], ["Feb", 48, 31], ["Mar", 55, 35], ["Apr", 51, 36], ["May", 63, 38], ["Jun", 71, 41]] } });
  }
  const y = kind === "scatter" ? ["Impact"] : ["pie","histogram","waterfall","pareto"].includes(kind) ? ["Revenue"] : ["Revenue", "Costs"];
  ops.push({
    op: "chart.create", id: "$chart",
    value: { datasetId, title: kind === "scatter" ? "Effort and impact" : "Revenue and costs", x: Math.round(at.x - 210), y: Math.round(at.y - 140), w: 420, h: 280, ...(pageId ? { pageId } : {}),
      spec: { kind, x: kind === "scatter" ? "Effort" : "Month", y, stacked: false, legend: true } },
  });
  return ops;
}

/** Charts and key figures on a page, backed by tabular datasets stored in the document. */
export const chartsType: DiagramType = {
  id: "charts",
  name: "Charts and data",
  category: "Data",
  description: "Bar, line, area, pie and scatter charts drawn from datasets you edit or import from CSV and JSON.",
  charts: true,
  nodeTypes: [
    { id: "metric", name: "Key figure", category: "Figures", description: "A number with a label and a change.", defaultSize: { w: 180, h: 88 }, shape: "rounded", keywords: ["kpi", "number", "stat"],
      defaultAttrs: { value: "0", unit: "", change: "" },
      fields: [{ key: "value", label: "Value", kind: "text" }, { key: "unit", label: "Unit", kind: "text" }, { key: "change", label: "Change", kind: "text", placeholder: "+12% vs last month" }],
      figure: (e) => ({ value: `${typeof e.attrs.value === "string" || typeof e.attrs.value === "number" ? e.attrs.value : ""}${typeof e.attrs.unit === "string" ? e.attrs.unit : ""}`, caption: typeof e.attrs.change === "string" ? e.attrs.change : undefined }) },
  ],
  relationshipTypes: [],
  validators: [chartIssues],
  defaultLayout: { algorithm: "grid", direction: "right", spacing: 32 },
  exports: ["csv","table-json", "vega-lite"],
  templates: [
    { id: "blank", name: "Blank page", description: "An empty page.", build: () => [] },
    {
      id: "revenue", name: "Monthly revenue", description: "Key figures, a bar chart and a line chart sharing one dataset.",
      build: () => [
        ...chartOps("bar", { x: 210, y: 260 }),
        { op: "chart.create", value: { datasetId: "$ds", title: "Trend", x: 460, y: 120, w: 420, h: 280, spec: { kind: "line", x: "Month", y: ["Revenue", "Costs"], legend: true } } },
        { op: "entity.create", id: "$k1", value: { type: "metric", name: "Revenue, June", attrs: { value: "71", unit: "k", change: "+13% vs May" } } },
        { op: "placement.create", value: { entityId: "$k1", x: 0, y: 0, w: 200, h: 88 } },
        { op: "entity.create", id: "$k2", value: { type: "metric", name: "Margin, June", attrs: { value: "42", unit: "%", change: "+3 points" } } },
        { op: "placement.create", value: { entityId: "$k2", x: 220, y: 0, w: 200, h: 88 } },
      ],
    },
  ],
};
