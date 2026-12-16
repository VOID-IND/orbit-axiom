import { buildTemplate } from "./helpers";
import type { DiagramType, Shape } from "./registry";

type Family = [id: string, name: string, category: string, nodes: string, relations: string, example: string];
const families: Family[] = [
  [
    "bpmn",
    "BPMN process",
    "Processes",
    "start-event task end-event exclusive-gateway parallel-gateway user-task service-task intermediate-catch-event sub-process",
    "sequence-flow message-flow",
    "Order received|Check inventory|Order reserved",
  ],
  [
    "c4",
    "C4 architecture",
    "Architecture",
    "person system container component database external",
    "uses calls reads writes",
    "Customer|Booking system|Booking API",
  ],
  [
    "roadmap",
    "Roadmap",
    "Planning",
    "initiative deliverable milestone risk",
    "precedes requires blocks",
    "Discovery|Prototype|Pilot launch",
  ],
  [
    "dependency",
    "Dependency map",
    "Planning",
    "project workstream task blocker",
    "requires blocks",
    "Release|Verification|Load test",
  ],
  [
    "knowledge",
    "Knowledge graph",
    "Knowledge",
    "concept claim evidence question source",
    "supports relates contradicts cites",
    "Caching|Lower latency|Timing study",
  ],
  [
    "org-chart",
    "Organization chart",
    "Planning",
    "division team role person",
    "manages advises",
    "Engineering|Platform|Technical lead",
  ],
  [
    "uml-activity",
    "UML activity",
    "UML",
    "initial action final decision merge fork join",
    "flow object-flow",
    "Start|Process request|Complete",
  ],
  [
    "uml-state",
    "UML state machine",
    "UML",
    "initial state final choice history",
    "transition",
    "Created|Pending|Resolved",
  ],
  [
    "uml-component",
    "UML component",
    "UML",
    "component interface service artifact",
    "requires provides delegates",
    "Checkout|Payments|Payment adapter",
  ],
  [
    "uml-deployment",
    "UML deployment",
    "UML",
    "device runtime artifact database",
    "hosts communicates",
    "Server|Runtime|Application",
  ],
  [
    "uml-object",
    "UML object",
    "UML",
    "instance object value",
    "link references",
    "customer:Customer|order:Order|price:Money",
  ],
  [
    "uml-package",
    "UML package",
    "UML",
    "package module dependency",
    "imports accesses merges",
    "Store|Inventory|Catalog",
  ],
  ["uml-profile", "UML profile", "UML", "profile stereotype metaclass", "defines extends", "Services|Endpoint|Class"],
  [
    "uml-composite",
    "UML composite structure",
    "UML",
    "part port interface connector",
    "connects delegates",
    "Controller|Input|Command",
  ],
  [
    "uml-communication",
    "UML communication",
    "UML",
    "actor object service",
    "message reply",
    "Operator|Console|Job runner",
  ],
  [
    "uml-timing",
    "UML timing",
    "UML",
    "lifeline interval event constraint",
    "transition duration",
    "Clock|Waiting|Timeout",
  ],
  [
    "uml-interaction",
    "UML interaction overview",
    "UML",
    "initial interaction final decision fork join",
    "flow",
    "Start|Authenticate|Signed in",
  ],
];

const shapes = new Map<string, Shape>([
  ["start-event", "circle"],
  ["end-event", "circle"],
  ["intermediate-catch-event", "circle"],
  ["exclusive-gateway", "diamond"],
  ["parallel-gateway", "diamond"],
  ["decision", "diamond"],
  ["choice", "diamond"],
  ["initial", "circle"],
  ["final", "circle"],
  ["database", "cylinder"],
  ["person", "actor"],
  ["actor", "actor"],
  ["milestone", "diamond"],
  ["evidence", "document"],
  ["artifact", "document"],
  ["interface", "ellipse"],
  ["risk", "hexagon"],
  ["external", "cloud"],
  ["question", "note"],
  ["concept", "ellipse"],
]);
const label = (key: string) =>
  key
    .replace(/([A-Z])/g, " $1")
    .replace(/-/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
export const extended: DiagramType[] = families.map(([id, name, category, types, links, example]) => {
  const nodes = types.split(" "),
    relations = links.split(" ");
  const stages = example.split("|");
  const vertical = id === "org-chart";
  const field =
    category === "Planning"
      ? "Owner"
      : category === "Knowledge"
      ? "Source"
      : id === "c4"
      ? "Technology"
      : id === "uml-timing"
      ? "Time"
      : "Details";
  return {
    id,
    name,
    category,
    exports: id === "bpmn" ? ["bpmn", "drawio", "dot"] : ["dot", "drawio"],
    description: stages.join(" → ") + ".",
    nodeTypes: nodes.map((key) => {
      const shape = shapes.get(key) ?? "rounded";
      return {
        id: key,
        name: label(key),
        shape,
        category: name,
        badge: label(key),
        defaultSize: { w: 160, h: shape === "circle" ? 160 : 96 },
        fields: [{ key: "detail", kind: "text", label: field }],
      };
    }),
    relationshipTypes: relations.map((key, i) => ({
      id: key,
      name: label(key),
      defaultDirection: "forward",
      sources: "*",
      targets: "*",
      allowSelf: id === "uml-state",
      allowParallel: true,
      line: i ? "dashed" : "solid",
      markerEnd: "arrow",
      stereotype: i ? label(key) : undefined,
    })),
    checkConnection(a, b, rel) {
      if (
        rel.id === relations[0] &&
        (["end-event", "final"].includes(a.type) || ["start-event", "initial"].includes(b.type))
      )
        return { ok: false, message: "Flows cannot enter a start or leave an end." };
      return { ok: true };
    },
    validators: [
      (doc) => {
        const used = new Set(Object.values(doc.relationships).flatMap((r) => [r.source.entityId, r.target.entityId]));
        return Object.values(doc.entities)
          .filter((e) => !used.has(e.id))
          .map((e) => ({
            code: id + ".isolated",
            kind: "entity",
            elementId: e.id,
            severity: "info",
            message: e.name + " has no " + name + " relationships.",
            suggestion: "Connect it or remove it from the model.",
          }));
      },
    ],
    defaultLayout: { algorithm: "layered", direction: vertical ? "down" : "right", spacing: 56 },
    templates: [
      { id: "blank", name: "Blank diagram", description: "An empty page.", build: () => [] },
      {
        id: id + "-starter",
        name: stages[1] + " · " + name,
        description: stages.join(" → "),
        build: () =>
          buildTemplate(
            stages.map((title, i) => ({
              ref: "$n" + i,
              type: nodes[i]!,
              name: title,
              x: vertical ? 0 : i * 240,
              y: vertical ? i * 210 : 0,
            })),
            [0, 1].map((i) => ({ from: "$n" + i, to: "$n" + (i + 1), type: relations[0]! }))
          ),
      },
    ],
  };
});
