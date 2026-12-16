import { checkInput } from "../core/storage/input";
import { buildTemplate, type TNode, type TEdge } from "../diagram-types/helpers";
import { getDiagramType } from "../diagram-types/registry";
import { columnIndex, specOf } from "../diagram-types/charts";
import { parseJsonTable } from "./table";
import type { Exporter, Importer } from "./index";
import type { AxiomDocument } from "../core/schema/document";

export const xml = (s: string) =>
  s
    .replace(/[\u0000-\u001f]/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
const names = {
  mermaid: "Mermaid",
  plantuml: "PlantUML",
  dot: "Graphviz DOT",
  drawio: "draw.io (uncompressed)",
  bpmn: "BPMN XML",
};
type Format = keyof typeof names;
const examples = {
  mermaid: "flowchart LR\nA[Start] --> B[End]",
  plantuml: "@startuml\nA --> B : calls\n@enduml",
  dot: "digraph { A -> B; }",
  drawio: '<mxGraphModel><root><mxCell id="a" value="Start" vertex="1"/></root></mxGraphModel>',
  bpmn: '<definitions><process><task id="a" name="Check"/></process></definitions>',
};
const bpmnNodes = new Set([
  "task",
  "startEvent",
  "endEvent",
  "userTask",
  "serviceTask",
  "exclusiveGateway",
  "parallelGateway",
  "intermediateCatchEvent",
  "subProcess",
]);
function bpmnTag(type: string) {
  const tag = type.replace(/-([a-z])/g, (s) => s[1]!.toUpperCase());
  return bpmnNodes.has(tag) ? tag : "task";
}
const fail = (message: string): never => {
  throw new Error(message);
};
function bounded(s: string) {
  if (!s.trim() || s.length > 1024 * 1024 || s.includes("\0")) fail("Expected nonempty text up to 1 MiB.");
}
function parseGraph(kind: Format, doc: AxiomDocument, text: string, pageId: string) {
  bounded(text);
  const type = getDiagramType(doc.type)!;
  const nodes = new Map<string, { label: string; type: string }>();
  const edges: { from: string; to: string; label: string }[] = [];
  const fallback =
    (
      { generic: "node", flowchart: "process", sequence: "participant", "uml-class": "class", bpmn: "task" } as Record<
        string,
        string
      >
    )[doc.type] ?? type.nodeTypes[0]!.id;
  function node(id: string, label = "", shape = fallback, explicit = false) {
    if (!id || id.length > 128 || label.length > 120) fail("Missing or oversized element identifier or label.");
    if (explicit && nodes.has(id)) fail("Duplicate XML identifier.");
    if (!nodes.has(id) || label) nodes.set(id, { label: label.trim() || id, type: shape });
    if (nodes.size > 250) fail("Import at most 250 nodes and connections combined.");
  }
  function edge(from: string, to: string, label = "") {
    if (!from || !to || label.length > 120 || edges.length >= 250) fail("Invalid edge or too many edges.");
    edges.push({ from, to, label });
  }
  if (kind === "drawio" || kind === "bpmn") {
    const source = text.trim().replace(/^<\?xml\s+[^?]*\?>/i, "");
    if (
      /<!|<\?|<\/?(?:[\w.-]+:)?(?:script|image|svg|foreignObject|iframe|style|link|object|embed)\b|\s(?:on\w+|href|src)\s*=/i.test(
        source
      )
    )
      fail("Active XML, declarations and external resources are forbidden.");
    const tree = new DOMParser().parseFromString(source, "application/xml");
    const elements = Array.from(tree.getElementsByTagName("*"));
    if (elements.length > 3000 || elements.some((e) => e.localName === "parsererror"))
      fail("Malformed or oversized XML.");
    if (kind === "drawio" && elements.filter((e) => e.localName === "mxGraphModel").length !== 1)
      fail("Use a single uncompressed draw.io page.");
    if (kind === "bpmn" && elements.filter((e) => e.localName === "process").length !== 1)
      fail("Use one BPMN process.");
    for (const el of elements) {
      const attr = (key: string) => el.getAttribute(key) ?? "";
      if (kind === "drawio" && el.localName === "mxCell") {
        if (attr("vertex") === "1") node(attr("id"), attr("value"), fallback, true);
        if (attr("edge") === "1") edge(attr("source"), attr("target"), attr("value"));
      }
      if (kind === "bpmn") {
        if (bpmnNodes.has(el.localName))
          node(
            attr("id"),
            attr("name"),
            el.localName.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()),
            true
          );
        if (el.localName === "sequenceFlow") edge(attr("sourceRef"), attr("targetRef"), attr("name"));
      }
    }
  } else {
    if (kind === "dot")
      text = text
        .trim()
        .replace(/^digraph(?:\s+\w+)?\s*\{/i, "")
        .replace(/\}\s*$/, "");
    const lines = text.split(/[;\n]/);
    if (lines.length > 1200) fail("Too many statements.");
    for (const raw of lines) {
      const s = raw.trim();
      if (s.length > 512) fail("Statement exceeds 512 characters.");
      if (!s || /^(?:@(?:start|end)uml|sequenceDiagram|(?:graph|flowchart)\s+(?:TD|TB|LR|RL|BT))$/i.test(s)) continue;
      const decl = /^(?:participant|class|actor|rectangle)\s+(?:"([^"]+)"\s+as\s+)?([\w.]+)(?:\s+as\s+(.+))?$/.exec(s);
      if (decl) {
        node(decl[2]!, decl[1] ?? decl[3]);
        continue;
      }
      const endpoint = (token: string) => {
        const match = /^([\w.]+)(?:\[\s*(?:label\s*=\s*)?([^\]]+)\]|\{([^}]+)\})?$/.exec(token.trim());
        if (!match) throw new Error("Unsupported statement. Use simple named nodes and directed arrows.");
        node(
          match[1]!,
          (match[2] ?? match[3] ?? "").trim().replace(/^"|"$/g, ""),
          match[3] && doc.type === "flowchart" ? "decision" : fallback
        );
        return match[1]!;
      };
      const arrow = /--?>>?/.exec(s);
      if (!arrow) {
        endpoint(s);
        continue;
      }
      const from = endpoint(s.slice(0, arrow.index));
      let to = s.slice(arrow.index + arrow[0].length).trim(),
        label = "";
      const pipe = /^\|([^|]+)\|/.exec(to);
      if (pipe) {
        label = pipe[1]!;
        to = to.slice(pipe[0].length);
      }
      const colon = to.indexOf(":");
      if (colon >= 0) {
        label = to.slice(colon + 1).trim();
        to = to.slice(0, colon);
      }
      if (kind === "dot") {
        const pos = to.indexOf("[");
        if (pos >= 0) {
          label = /^\[label="([^"]*)"\]$/.exec(to.slice(pos))?.[1] ?? fail("Only DOT label attributes are supported.");
          to = to.slice(0, pos);
        }
      }
      edge(from, endpoint(to), label);
    }
  }
  if (!nodes.size || nodes.size + edges.length > 250) fail("Expected 1–250 nodes and connections combined.");
  const ids = new Map<string, string>();
  const start = Object.values(doc.placements)
    .filter((p) => p.pageId === pageId)
    .reduce((x, p) => Math.max(x, p.x + p.w + 80), 0);
  const items: TNode[] = Array.from(nodes, ([key, v], i) => {
    const ref = "$n" + i;
    ids.set(key, ref);
    return { ref, type: v.type, name: v.label, x: start + (i % 6) * 240, y: Math.floor(i / 6) * 200 };
  });
  const links: TEdge[] = edges.map(({ from, to, label }, i) => ({
    from: ids.get(from) ?? fail("Unknown source."),
    to: ids.get(to) ?? fail("Unknown target."),
    label,
    type: doc.type === "uml-class" ? "association" : type.relationshipTypes[0]!.id,
    ...(doc.type === "sequence" ? { attrs: { order: i + 1 } } : {}),
  }));
  const operations = buildTemplate(items, links).map((op) =>
    op.op === "placement.create" || op.op === "route.create"
      ? { ...op, value: { ...(op.value as object), pageId } }
      : op
  );
  return {
    operations,
    summary: `Imported ${nodes.size} nodes and ${edges.length} links.`,
    notes: ["Partial import. Only supported nodes, labels and connections are retained."],
  };
}

function graphText(kind: Format, doc: AxiomDocument) {
  const nodes = Object.values(doc.entities).filter((e) => e.type !== "fragment");
  if (!nodes.length) return null;
  const links = Object.values(doc.relationships);
  const clean = (v: string) => v.replace(/[^\p{L}\p{N} ._-]/gu, " ").trim() || "Item";
  if (kind === "drawio") {
    const cells = nodes.map(
      (n, i) =>
        `<mxCell id="${n.id}" value="${xml(n.name)}" vertex="1" parent="1"><mxGeometry x="${(i % 5) * 200}" y="${
          Math.floor(i / 5) * 120
        }" width="160" height="70" as="geometry"/></mxCell>`
    );
    return (
      '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      cells.join("") +
      links
        .map(
          (r) =>
            `<mxCell id="${r.id}" edge="1" parent="1" value="${xml(r.label ?? "")}" source="${
              r.source.entityId
            }" target="${r.target.entityId}"><mxGeometry relative="1" as="geometry"/></mxCell>`
        )
        .join("") +
      "</root></mxGraphModel>"
    );
  }
  if (kind === "bpmn") {
    return (
      '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" targetNamespace="urn:axiom"><process id="Process_1">' +
      nodes.map((n) => `<${bpmnTag(n.type)} id="${n.id}" name="${xml(n.name)}"/>`).join("") +
      links
        .filter((r) => r.type === "sequence-flow")
        .map(
          (r) =>
            `<sequenceFlow id="${r.id}" sourceRef="${r.source.entityId}" targetRef="${r.target.entityId}" name="${xml(
              r.label ?? ""
            )}"/>`
        )
        .join("") +
      "</process></definitions>"
    );
  }
  const seq = doc.type === "sequence",
    dot = kind === "dot",
    plant = kind === "plantuml";
  if (seq) links.sort((a, b) => Number(a.attrs.order) - Number(b.attrs.order));
  return [
    dot ? "digraph {" : plant ? "@startuml" : seq ? "sequenceDiagram" : "flowchart LR",
    ...nodes.map((n) =>
      dot
        ? `${n.id}[label="${clean(n.name)}"]`
        : plant
        ? `${seq ? "participant" : doc.type === "uml-class" ? "class" : "rectangle"} "${clean(n.name)}" as ${n.id}`
        : seq
        ? `participant ${n.id} as ${clean(n.name)}`
        : `${n.id}["${clean(n.name)}"]`
    ),
    ...links.map((r) => {
      const a = r.source.entityId,
        b = r.target.entityId,
        t = r.label ? clean(r.label) : "";
      if (dot) return `${a} -> ${b}${t ? ' [label="' + t + '"]' : ""}`;
      if (plant || seq) return `${a} ${plant ? "->" : "->>"} ${b}${t ? " : " + t : seq ? " : message" : ""}`;
      return `${a} -->${t ? "|" + t + "|" : ""} ${b}`;
    }),
    dot ? "}" : plant ? "@enduml" : "",
  ].join("\n");
}

export const graphImports: Importer[] = (Object.keys(names) as Format[]).map((id) => ({
  id,
  label: names[id],
  fidelity: "structure",
  placeholder: examples[id],
  accept: "text/plain,." + id,
  run: (doc, text, page) => parseGraph(id, doc, text, page),
}));
export const graphExports: Exporter[] = (Object.keys(names) as Format[]).map((id) => ({
  id,
  label: names[id],
  fidelity: "structure",
  ext: "txt",
  run: (doc) => graphText(id, doc),
}));

const rowsOf = (ds: import("../core/schema/document").Dataset) =>
  ds.rows.map((row) => Object.fromEntries(ds.columns.map((c, i) => [c.name, row[i]])));
export const jsonTable: Exporter = {
  id: "table-json",
  label: "JSON (first dataset)",
  ext: "json",
  fidelity: "data",
  run(doc) {
    const ds = Object.values(doc.datasets)[0];
    return ds ? JSON.stringify(rowsOf(ds)) : null;
  },
};
export const vega: Exporter = {
  id: "vega-lite",
  label: "Vega-Lite (first chart, first series)",
  ext: "json",
  fidelity: "data",
  run(doc) {
    const chart = Object.values(doc.charts)[0],
      ds = chart && doc.datasets[chart.datasetId];
    if (!chart || !ds) return null;
    const spec = specOf(chart),
      x = ds.columns[columnIndex(ds, spec.x)],
      y = ds.columns[columnIndex(ds, spec.y[0] ?? "")];
    if (!x || !y || !["bar", "line", "area", "scatter"].includes(spec.kind)) return null;
    return JSON.stringify({
      data: { values: rowsOf(ds) },
      mark: spec.kind === "scatter" ? "point" : spec.kind,
      encoding: {
        x: { field: x.name, type: x.type === "number" ? "quantitative" : "nominal" },
        y: { field: y.name, type: "quantitative" },
      },
    });
  },
};
export const vegaImport: Importer = {
  id: "vega-lite",
  label: "Vega-Lite (inline data)",
  accept: ".json",
  fidelity: "data",
  placeholder: '{"mark":"bar","data":{"values":[{"x":"A","y":1}]},"encoding":{"x":{"field":"x"},"y":{"field":"y"}}}',
  run(doc, text, pageId) {
    bounded(text);
    const v = JSON.parse(text);
    checkInput(v);
    const x = v?.encoding?.x?.field,
      y = v?.encoding?.y?.field;
    if (
      !["point", "bar", "line", "area"].includes(v?.mark) ||
      !Array.isArray(v?.data?.values) ||
      v.data.url ||
      v.transform ||
      v.params ||
      typeof x !== "string" ||
      typeof y !== "string"
    )
      fail("Use a simple bar, line, area or point with inline values and x/y fields.");
    const { columns, rows, notes } = parseJsonTable(JSON.stringify(v.data.values));
    if (!columns.some((c) => c.name === x) || !columns.some((c) => c.name === y && c.type === "number"))
      fail("Missing x or numeric y field.");
    const left = Object.values(doc.charts)
      .filter((c) => c.pageId === pageId)
      .reduce((n, c) => Math.max(n, c.x + c.w + 48), 0);
    return {
      operations: [
        { op: "dataset.create", id: "$data", value: { name: "Imported data", columns, rows } },
        {
          op: "chart.create",
          value: {
            pageId,
            datasetId: "$data",
            x: left,
            y: 0,
            w: 440,
            h: 280,
            spec: { kind: v.mark === "point" ? "scatter" : v.mark, x, y: [y] },
          },
        },
      ],
      summary: "Imported inline chart.",
      notes,
    };
  },
};
