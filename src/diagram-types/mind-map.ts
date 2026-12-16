import type { Issue } from "../core/validation/issues";
import { buildTemplate, entitiesOf, incoming, type TEdge, type TNode } from "./helpers";
import type { DiagramType } from "./registry";

const TOPICS = ["root", "topic", "idea"] as const;

/** Mind maps: one central topic and a tree of branches. Each topic has exactly one parent. */
export const mindMapType: DiagramType = {
  id: "mind-map",
  name: "Mind map",
  category: "Thinking",
  description: "A central idea with branching topics. Press Tab to add a child topic.",
  nodeTypes: [
    { id: "root", name: "Central topic", category: "Topics", defaultSize: { w: 200, h: 64 }, shape: "pill", keywords: ["center", "main"] },
    { id: "topic", name: "Topic", category: "Topics", defaultSize: { w: 160, h: 44 }, shape: "rounded", keywords: ["branch", "subtopic"],
      fields: [{ key: "priority", label: "Priority", kind: "select", options: ["high", "medium", "low"] }, { key: "done", label: "Done", kind: "boolean" }] },
    { id: "idea", name: "Idea", category: "Topics", defaultSize: { w: 140, h: 36 }, shape: "text", keywords: ["leaf", "note"] },
  ],
  relationshipTypes: [
    { id: "branch", name: "Branch", defaultDirection: "forward", sources: [...TOPICS], targets: ["topic", "idea"], allowSelf: false, allowParallel: false, markerEnd: "none", routing: "curved" },
    { id: "related", name: "Related", defaultDirection: "none", sources: [...TOPICS], targets: [...TOPICS], allowSelf: false, allowParallel: false, line: "dotted", markerEnd: "none", routing: "curved",
      description: "A cross-link between topics on different branches." },
  ],
  checkConnection(source, target, rel, doc) {
    if (rel.id !== "branch") return { ok: true };
    if (incoming(doc, target.id, "branch").length) return { ok: false, message: `"${target.name}" already has a parent topic.`, suggestion: "Use a Related link for a cross-connection." };
    // The target must not be an ancestor of the source.
    let cursor: string | undefined = source.id;
    for (let guard = 0; cursor && guard < 10000; guard += 1) {
      if (cursor === target.id) return { ok: false, message: `"${target.name}" is above "${source.name}" in the tree.` };
      cursor = incoming(doc, cursor, "branch")[0]?.source.entityId;
    }
    return { ok: true };
  },
  validators: [
    (doc) => {
      const issues: Issue[] = [];
      const roots = entitiesOf(doc, "root");
      if (entitiesOf(doc, ...TOPICS).length && roots.length === 0) issues.push({ code: "mindmap.no-root", severity: "warning", kind: "document", message: "The mind map has no central topic.", suggestion: "Add a Central topic." });
      for (const r of roots.slice(1)) issues.push({ code: "mindmap.many-roots", severity: "info", kind: "entity", elementId: r.id, message: `"${r.name}" is another central topic.`, suggestion: "Use one page per central topic." });
      for (const t of entitiesOf(doc, "topic", "idea")) {
        const parents = incoming(doc, t.id, "branch");
        if (parents.length === 0) issues.push({ code: "mindmap.detached", severity: "warning", kind: "entity", elementId: t.id, message: `"${t.name}" is not attached to the map.`, suggestion: "Connect it from a parent topic." });
        if (parents.length > 1) issues.push({ code: "mindmap.many-parents", severity: "error", kind: "entity", elementId: t.id, message: `"${t.name}" has ${parents.length} parents.`, suggestion: "Keep one branch and change the others to Related links." });
      }
      return issues;
    },
  ],
  defaultLayout: { algorithm: "radial", direction: "right", spacing: 40 },
  quickChild: { nodeType: "topic", relationship: "branch", direction: "right" },
  templates: [
    { id: "blank", name: "Blank mind map", description: "One central topic.", build: () => buildTemplate([{ ref: "$r", type: "root", name: "Central topic", x: 0, y: 0 }]) },
    {
      id: "launch", name: "Product launch", description: "A launch plan broken into themes and tasks.",
      build: () => {
        const branches: Array<[string, string[]]> = [
          ["Audience", ["Early adopters", "Teams"]], ["Message", ["Positioning", "Pricing page"]],
          ["Channels", ["Newsletter", "Community", "Docs"]], ["Risks", ["Capacity", "Support load"]],
        ];
        const nodes: TNode[] = [{ ref: "$root", type: "root", name: "Launch v2", x: 0, y: 0 }];
        const edges: TEdge[] = [];
        branches.forEach(([name, leaves], i) => {
          // Branches go out in four directions. Leaves continue outwards and spread across the branch direction.
          const angle = (i / branches.length) * Math.PI * 2;
          const dx = Math.round(Math.cos(angle));
          const dy = Math.round(Math.sin(angle));
          const bx = dx * 300;
          const by = dy * 180;
          nodes.push({ ref: `$b${i}`, type: "topic", name, x: bx, y: by });
          edges.push({ type: "branch", from: "$root", to: `$b${i}` });
          leaves.forEach((leaf, j) => {
            const k = j - (leaves.length - 1) / 2;
            const x = dx !== 0 ? bx + dx * 220 : bx + Math.round(k * 170);
            const y = dx !== 0 ? by + Math.round(k * 52) : by + dy * 100;
            nodes.push({ ref: `$l${i}_${j}`, type: "idea", name: leaf, x, y });
            edges.push({ type: "branch", from: `$b${i}`, to: `$l${i}_${j}` });
          });
        });
        return buildTemplate(nodes, edges);
      },
    },
  ],
};
