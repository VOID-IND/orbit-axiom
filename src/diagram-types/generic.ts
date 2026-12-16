import type { Operation } from "../core/commands/operations";
import { registerDiagramType, type DiagramType } from "./registry";

const nodeTypes: DiagramType["nodeTypes"] = [
  { id: "node", name: "Node", category: "General", description: "A general element.", defaultSize: { w: 160, h: 64 } },
  { id: "group-node", name: "Container", category: "General", description: "A labelled container for other elements.", defaultSize: { w: 320, h: 200 } },
  { id: "note", name: "Note", category: "General", description: "A free text note.", defaultSize: { w: 180, h: 96 } },
];

export const genericDiagramType: DiagramType = {
  id: "generic",
  name: "Generic graph",
  category: "General",
  description: "Typed elements and labelled relationships without a notation. A neutral starting point.",
  nodeTypes,
  relationshipTypes: [
    { id: "link", name: "Link", defaultDirection: "forward", sources: "*", targets: "*", allowSelf: true, allowParallel: true },
    { id: "contains", name: "Contains", defaultDirection: "forward", sources: ["group-node", "node"], targets: "*", allowSelf: false, allowParallel: false },
  ],
  validators: [],
  defaultLayout: { algorithm: "layered", direction: "right", spacing: 48 },
  templates: [
    {
      id: "blank",
      name: "Blank diagram",
      description: "An empty page.",
      build: () => [],
    },
    {
      id: "starter-graph",
      name: "Starter graph",
      description: "Three connected elements to edit.",
      build: (): Operation[] => [
        { op: "entity.create", id: "$a", value: { type: "node", name: "Start" } },
        { op: "entity.create", id: "$b", value: { type: "node", name: "Process" } },
        { op: "entity.create", id: "$c", value: { type: "node", name: "Finish" } },
        { op: "placement.create", value: { entityId: "$a", x: 0, y: 0 } },
        { op: "placement.create", value: { entityId: "$b", x: 240, y: 0 } },
        { op: "placement.create", value: { entityId: "$c", x: 480, y: 0 } },
        { op: "relationship.create", id: "$r1", value: { type: "link", source: { entityId: "$a" }, target: { entityId: "$b" } } },
        { op: "relationship.create", id: "$r2", value: { type: "link", source: { entityId: "$b" }, target: { entityId: "$c" } } },
        { op: "route.create", value: { relationshipId: "$r1" } },
        { op: "route.create", value: { relationshipId: "$r2" } },
      ],
    },
  ],
};

let registered = false;
export function registerBuiltInTypes(): void {
  if (registered) return;
  registered = true;
  registerDiagramType(genericDiagramType);
}
