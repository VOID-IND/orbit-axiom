import type { Issue } from "../core/validation/issues";
import { buildTemplate, entitiesOf, findCycle, names, relationshipsOf, wouldCycle } from "./helpers";
import type { DiagramType } from "./registry";

/** UML use case diagrams: actors, use cases inside a system boundary, and include, extend and generalization. */
export const useCaseType: DiagramType = {
  id: "use-case",
  name: "Use case",
  category: "Software",
  description: "Actors and the goals they reach through a system, with include, extend and generalization.",
  nodeTypes: [
    { id: "actor", name: "Actor", category: "Actors", description: "A person or system outside the subject.", defaultSize: { w: 64, h: 100 }, shape: "actor", keywords: ["user", "role", "person"],
      fields: [{ key: "kind", label: "Kind", kind: "select", options: ["primary", "secondary", "system"] }] },
    { id: "usecase", name: "Use case", category: "Use cases", description: "A goal an actor reaches with the system.", defaultSize: { w: 180, h: 72 }, shape: "ellipse", keywords: ["goal", "feature", "scenario"],
      fields: [
        { key: "goal", label: "Goal", kind: "textarea" },
        { key: "preconditions", label: "Preconditions", kind: "textarea" },
        { key: "mainFlow", label: "Main flow", kind: "textarea", placeholder: "1. …" },
        { key: "extensionPoints", label: "Extension points", kind: "text", placeholder: "Comma separated" },
      ] },
    { id: "system", name: "System boundary", category: "Structure", description: "The subject that offers the use cases.", defaultSize: { w: 380, h: 420 }, shape: "frame", container: true, keywords: ["subject", "boundary"] },
  ],
  relationshipTypes: [
    { id: "association", name: "Association", defaultDirection: "none", sources: ["actor", "usecase"], targets: ["actor", "usecase"], allowSelf: false, allowParallel: false, routing: "straight",
      description: "An actor takes part in a use case." },
    { id: "include", name: "Include", defaultDirection: "forward", sources: ["usecase"], targets: ["usecase"], allowSelf: false, allowParallel: false,
      line: "dashed", markerEnd: "open", routing: "straight", stereotype: "include", description: "The source always performs the target as part of itself." },
    { id: "extend", name: "Extend", defaultDirection: "forward", sources: ["usecase"], targets: ["usecase"], allowSelf: false, allowParallel: false,
      line: "dashed", markerEnd: "open", routing: "straight", stereotype: "extend", description: "The source optionally adds behaviour to the target.",
      fields: [{ key: "condition", label: "Condition", kind: "text" }, { key: "extensionPoint", label: "Extension point", kind: "text" }] },
    { id: "generalization", name: "Generalization", defaultDirection: "forward", sources: ["actor", "usecase"], targets: ["actor", "usecase"], allowSelf: false, allowParallel: false,
      markerEnd: "triangle", routing: "straight", description: "The source is a specialised kind of the target." },
  ],
  checkConnection(source, target, rel, doc) {
    if (rel.id === "association" && source.type === target.type) return { ok: false, message: "An association joins an actor and a use case.", suggestion: source.type === "usecase" ? "Use Include or Extend between use cases." : "Use Generalization between actors." };
    if (rel.id === "generalization" && source.type !== target.type) return { ok: false, message: "Generalize actors from actors and use cases from use cases." };
    if ((rel.id === "include" || rel.id === "generalization") && wouldCycle(doc, source.id, target.id, rel.id)) return { ok: false, message: `This ${rel.name.toLowerCase()} would form a loop.` };
    return { ok: true };
  },
  validators: [
    (doc) => {
      const issues: Issue[] = [];
      const associated = new Set<string>();
      for (const r of relationshipsOf(doc, "association")) { associated.add(r.source.entityId); associated.add(r.target.entityId); }
      // A use case reached through include or extend from an associated use case counts as covered.
      const covered = new Set(associated);
      let grew = true;
      while (grew) {
        grew = false;
        for (const r of relationshipsOf(doc, "include", "extend", "generalization")) {
          const [from, to] = r.type === "extend" ? [r.target.entityId, r.source.entityId] : [r.source.entityId, r.target.entityId];
          if (covered.has(from) && !covered.has(to)) { covered.add(to); grew = true; }
          if (r.type === "generalization" && covered.has(to) && !covered.has(from)) { covered.add(from); grew = true; }
        }
      }
      for (const u of entitiesOf(doc, "usecase")) if (!covered.has(u.id)) issues.push({ code: "usecase.no-actor", severity: "warning", kind: "entity", elementId: u.id, message: `No actor takes part in "${u.name}".`, suggestion: "Associate an actor, or include it from another use case." });
      for (const a of entitiesOf(doc, "actor")) {
        const inherits = relationshipsOf(doc, "generalization").some((r) => r.source.entityId === a.id || r.target.entityId === a.id);
        if (!associated.has(a.id) && !inherits) issues.push({ code: "usecase.idle-actor", severity: "warning", kind: "entity", elementId: a.id, message: `Actor "${a.name}" takes part in no use case.` });
      }
      for (const type of ["include", "generalization"]) {
        const cycle = findCycle(doc, type);
        if (cycle) issues.push({ code: `usecase.${type}-cycle`, severity: "error", kind: "entity", elementId: cycle[0], message: `${type === "include" ? "Includes" : "Generalizations"} form a loop: ${names([...cycle, cycle[0]!], doc)}.` });
      }
      for (const r of relationshipsOf(doc, "extend")) {
        const target = doc.entities[r.target.entityId];
        const point = typeof r.attrs.extensionPoint === "string" ? r.attrs.extensionPoint.trim() : "";
        const points = typeof target?.attrs.extensionPoints === "string" ? target.attrs.extensionPoints.split(",").map((s) => s.trim()).filter(Boolean) : [];
        if (point && points.length && !points.includes(point)) issues.push({ code: "usecase.extension-point", severity: "warning", kind: "relationship", elementId: r.id, message: `"${target?.name}" has no extension point "${point}".`, suggestion: `Use one of: ${points.join(", ")}.` });
      }
      return issues;
    },
  ],
  defaultLayout: { algorithm: "layered", direction: "right", spacing: 56 },
  templates: [
    { id: "blank", name: "Blank use case diagram", description: "An empty page.", build: () => [] },
    {
      id: "store", name: "Online store", description: "Customers and staff using a shop, with include and extend.",
      build: () => buildTemplate([
        { ref: "$sys", type: "system", name: "Online store", x: 160, y: -30, w: 440, h: 540 },
        { ref: "$c", type: "actor", name: "Customer", x: 0, y: 80 },
        { ref: "$s", type: "actor", name: "Support agent", x: 680, y: 260 },
        { ref: "$browse", type: "usecase", name: "Browse products", x: 280, y: 10 },
        { ref: "$order", type: "usecase", name: "Place order", x: 280, y: 110, attrs: { extensionPoints: "payment" } },
        { ref: "$pay", type: "usecase", name: "Pay", x: 280, y: 210 },
        { ref: "$coupon", type: "usecase", name: "Apply coupon", x: 400, y: 300 },
        { ref: "$refund", type: "usecase", name: "Refund order", x: 280, y: 410 },
      ], [
        { type: "association", from: "$c", to: "$browse", direction: "none" },
        { type: "association", from: "$c", to: "$order", direction: "none" },
        { type: "include", from: "$order", to: "$pay" },
        { type: "extend", from: "$coupon", to: "$order", attrs: { condition: "Customer has a code", extensionPoint: "payment" } },
        { type: "association", from: "$s", to: "$refund", direction: "none" },
      ]),
    },
  ],
};
