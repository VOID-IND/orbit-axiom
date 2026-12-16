import type { Issue } from "../core/validation/issues";
import { buildTemplate, duplicateNames, entitiesOf, findCycle, listAttr, names, outgoing, rowsHeight, strAttr, wouldCycle } from "./helpers";
import type { DiagramType, ScalarField } from "./registry";

const CLASSIFIERS = ["class", "abstract", "interface", "enum"] as const;
const VISIBILITY: ScalarField = { key: "visibility", label: "Visibility", kind: "select", options: ["public", "private", "protected", "package"] };

const ATTRIBUTES = {
  key: "attributes", label: "Attributes", kind: "list", addLabel: "Add attribute",
  item: [VISIBILITY, { key: "name", label: "Name", kind: "text" }, { key: "type", label: "Type", kind: "text" }, { key: "multiplicity", label: "Multiplicity", kind: "text", placeholder: "0..*" }, { key: "static", label: "Static", kind: "boolean" }],
} as const;
const METHODS = {
  key: "methods", label: "Operations", kind: "list", addLabel: "Add operation",
  item: [VISIBILITY, { key: "name", label: "Name", kind: "text" }, { key: "params", label: "Parameters", kind: "text", placeholder: "id: string, qty: int" }, { key: "returns", label: "Returns", kind: "text" }, { key: "static", label: "Static", kind: "boolean" }, { key: "abstract", label: "Abstract", kind: "boolean" }],
} as const;

const height = (attrs: Record<string, unknown>, kind: string) =>
  kind === "enum" ? rowsHeight(listAttr(attrs.literals).length, 1, 46) : rowsHeight(listAttr(attrs.attributes).length + listAttr(attrs.methods).length, 2, kind === "interface" ? 46 : 34);

const multiplicity: ScalarField[] = [
  { key: "sourceMultiplicity", label: "Source multiplicity", kind: "text", placeholder: "1" },
  { key: "targetMultiplicity", label: "Target multiplicity", kind: "text", placeholder: "0..*" },
  { key: "sourceRole", label: "Source role", kind: "text" },
  { key: "targetRole", label: "Target role", kind: "text" },
];
const ends = (a: Record<string, unknown>) => ({
  source: [strAttr(a.sourceRole), strAttr(a.sourceMultiplicity)].filter(Boolean).join(" ") || undefined,
  target: [strAttr(a.targetRole), strAttr(a.targetMultiplicity)].filter(Boolean).join(" ") || undefined,
});

/** UML class diagrams with attributes, operations, enumerations and the six standard relationships. */
export const umlClassType: DiagramType = {
  id: "uml-class",
  name: "UML class",
  category: "Software",
  description: "Classes, interfaces and enumerations with members, inheritance, realization, association, aggregation and composition.",
  nodeTypes: [
    { id: "class", name: "Class", category: "Classifiers", defaultSize: { w: 220, h: 96 }, shape: "class", keywords: ["type", "object"], fields: [ATTRIBUTES, METHODS], autoHeight: (e) => height(e.attrs, "class") },
    { id: "abstract", name: "Abstract class", category: "Classifiers", defaultSize: { w: 220, h: 96 }, shape: "class", keywords: ["base"], fields: [ATTRIBUTES, METHODS], autoHeight: (e) => height(e.attrs, "abstract") },
    { id: "interface", name: "Interface", category: "Classifiers", defaultSize: { w: 220, h: 96 }, shape: "class", keywords: ["protocol", "contract"], fields: [METHODS], autoHeight: (e) => height(e.attrs, "interface") },
    { id: "enum", name: "Enumeration", category: "Classifiers", defaultSize: { w: 180, h: 96 }, shape: "class", keywords: ["enum", "values"],
      defaultAttrs: { literals: [{ name: "VALUE_A" }, { name: "VALUE_B" }] },
      fields: [{ key: "literals", label: "Literals", kind: "list", addLabel: "Add literal", item: [{ key: "name", label: "Name", kind: "text" }] }],
      autoHeight: (e) => height(e.attrs, "enum") },
    { id: "package", name: "Package", category: "Structure", defaultSize: { w: 420, h: 300 }, shape: "frame", container: true, keywords: ["namespace", "module"] },
  ],
  relationshipTypes: [
    { id: "inheritance", name: "Inheritance", defaultDirection: "forward", sources: ["class", "abstract", "interface"], targets: ["class", "abstract", "interface"], allowSelf: false, allowParallel: false,
      markerEnd: "triangle", routing: "orthogonal", description: "The source is a specialization of the target." },
    { id: "realization", name: "Realization", defaultDirection: "forward", sources: ["class", "abstract", "enum"], targets: ["interface"], allowSelf: false, allowParallel: false,
      line: "dashed", markerEnd: "triangle", routing: "orthogonal", description: "The source implements the target interface." },
    { id: "association", name: "Association", defaultDirection: "none", sources: [...CLASSIFIERS], targets: [...CLASSIFIERS], allowSelf: true, allowParallel: true,
      routing: "orthogonal", description: "Instances are linked. Set the direction to show navigability.", fields: multiplicity, endLabels: ends },
    { id: "aggregation", name: "Aggregation", defaultDirection: "forward", sources: ["class", "abstract"], targets: [...CLASSIFIERS], allowSelf: true, allowParallel: true,
      markerStart: "diamond", markerEnd: "none", routing: "orthogonal", description: "The source (the whole) holds the target (a part) that can exist on its own.", fields: multiplicity, endLabels: ends },
    { id: "composition", name: "Composition", defaultDirection: "forward", sources: ["class", "abstract"], targets: ["class", "abstract", "enum"], allowSelf: false, allowParallel: true,
      markerStart: "diamond-filled", markerEnd: "none", routing: "orthogonal", description: "The source (the whole) owns the target (a part), which cannot outlive it.", fields: multiplicity, endLabels: ends },
    { id: "dependency", name: "Dependency", defaultDirection: "forward", sources: "*", targets: "*", allowSelf: false, allowParallel: false,
      line: "dashed", markerEnd: "open", description: "The source uses the target, for example as a parameter type." },
  ],
  checkConnection(source, target, rel, doc) {
    if (rel.id === "inheritance") {
      if ((source.type === "interface") !== (target.type === "interface")) return { ok: false, message: "Classes inherit from classes and interfaces from interfaces.", suggestion: "Use Realization when a class implements an interface." };
      if (wouldCycle(doc, source.id, target.id, "inheritance")) return { ok: false, message: `${target.name} already inherits from ${source.name}.`, suggestion: "Inheritance cannot form a loop." };
    }
    return { ok: true };
  },
  validators: [
    (doc) => {
      const issues: Issue[] = [...duplicateNames(doc, "uml.duplicate-classifier", "classifiers", ...CLASSIFIERS)];
      const cycle = findCycle(doc, "inheritance");
      if (cycle) issues.push({ code: "uml.inheritance-cycle", severity: "error", kind: "entity", elementId: cycle[0], message: `Inheritance forms a loop: ${names([...cycle, cycle[0]!], doc)}.`, suggestion: "Remove one of the inheritance lines." });
      for (const c of entitiesOf(doc, "class", "abstract")) {
        const parents = outgoing(doc, c.id, "inheritance").map((r) => doc.entities[r.target.entityId]).filter((p) => p && p.type !== "interface");
        if (parents.length > 1) issues.push({ code: "uml.multiple-inheritance", severity: "info", kind: "entity", elementId: c.id, message: `"${c.name}" inherits from ${parents.length} classes.`, suggestion: "Many languages allow one superclass. Consider interfaces." });
        const abstractOps = listAttr(c.attrs.methods).filter((m) => m.abstract === true);
        if (c.type === "class" && abstractOps.length) issues.push({ code: "uml.abstract-op", severity: "warning", kind: "entity", elementId: c.id, message: `"${c.name}" has abstract operations but is not abstract.`, suggestion: "Make the class abstract, or implement the operations." });
      }
      for (const c of entitiesOf(doc, ...CLASSIFIERS)) {
        const members = [...listAttr(c.attrs.attributes), ...listAttr(c.attrs.literals)].map((m) => strAttr(m.name).trim()).filter(Boolean);
        const dup = members.find((m, i) => members.indexOf(m) !== i);
        if (dup) issues.push({ code: "uml.duplicate-member", severity: "warning", kind: "entity", elementId: c.id, message: `"${c.name}" declares "${dup}" twice.` });
        if (c.type === "enum" && listAttr(c.attrs.literals).length === 0) issues.push({ code: "uml.empty-enum", severity: "warning", kind: "entity", elementId: c.id, message: `Enumeration "${c.name}" has no literals.` });
      }
      for (const r of Object.values(doc.relationships)) {
        if (r.type !== "composition") continue;
        const owners = Object.values(doc.relationships).filter((o) => o.type === "composition" && o.target.entityId === r.target.entityId);
        if (owners.length > 1 && owners[0]!.id === r.id) issues.push({ code: "uml.shared-part", severity: "warning", kind: "entity", elementId: r.target.entityId, message: `"${doc.entities[r.target.entityId]?.name}" is a composite part of ${owners.length} wholes.`, suggestion: "A part has at most one owner. Use aggregation for shared parts." });
      }
      return issues;
    },
  ],
  defaultLayout: { algorithm: "layered", direction: "up", spacing: 64 },
  exports: ["plantuml"],
  templates: [
    { id: "blank", name: "Blank class diagram", description: "An empty page.", build: () => [] },
    {
      id: "orders", name: "Order domain model", description: "Customers, orders, lines and products with an interface and an enumeration.",
      build: () => {
        const a = (name: string, type: string, visibility = "private") => ({ visibility, name, type, multiplicity: "", static: false });
        const m = (name: string, params: string, returns: string, extra: Record<string, unknown> = {}) => ({ visibility: "public", name, params, returns, static: false, abstract: false, ...extra });
        const node = (ref: string, type: string, name: string, x: number, y: number, attrs: Record<string, unknown>) => ({ ref, type, name, x, y, w: 230, h: height(attrs, type), attrs });
        return buildTemplate([
          node("$pay", "interface", "Payable", 300, 0, { methods: [m("total", "", "Money")] }),
          node("$party", "abstract", "Party", 0, 0, { attributes: [a("id", "UUID", "protected"), a("name", "String", "protected")], methods: [m("contact", "", "String", { abstract: true })] }),
          node("$cust", "class", "Customer", 0, 200, { attributes: [a("email", "String")], methods: [m("contact", "", "String")] }),
          node("$order", "class", "Order", 300, 200, { attributes: [a("placedAt", "DateTime"), a("status", "OrderStatus")], methods: [m("total", "", "Money"), m("addLine", "product: Product, qty: int", "void")] }),
          node("$line", "class", "OrderLine", 620, 200, { attributes: [a("quantity", "int"), a("unitPrice", "Money")] }),
          node("$prod", "class", "Product", 620, 420, { attributes: [a("sku", "String"), a("price", "Money")] }),
          node("$status", "enum", "OrderStatus", 300, 440, { literals: [{ name: "DRAFT" }, { name: "PLACED" }, { name: "SHIPPED" }, { name: "CANCELLED" }] }),
        ], [
          { type: "inheritance", from: "$cust", to: "$party" },
          { type: "realization", from: "$order", to: "$pay" },
          { type: "association", from: "$cust", to: "$order", direction: "forward", attrs: { sourceMultiplicity: "1", targetMultiplicity: "0..*", sourceRole: "", targetRole: "orders" } },
          { type: "composition", from: "$order", to: "$line", attrs: { sourceMultiplicity: "1", targetMultiplicity: "1..*", sourceRole: "", targetRole: "lines" } },
          { type: "association", from: "$line", to: "$prod", direction: "forward", attrs: { sourceMultiplicity: "0..*", targetMultiplicity: "1", sourceRole: "", targetRole: "" } },
          { type: "dependency", from: "$order", to: "$status" },
        ]);
      },
    },
  ],
};
