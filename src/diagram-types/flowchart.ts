import type { Issue } from "../core/validation/issues";
import { buildTemplate, entitiesOf, incoming, outgoing, reachable } from "./helpers";
import type { DiagramType } from "./registry";

const STEPS = ["process", "decision", "io", "subprocess", "document", "data"] as const;

/** Flowcharts: one start, steps and decisions, and at least one end. Flows follow ISO 5807 shapes. */
export const flowchartType: DiagramType = {
  id: "flowchart",
  name: "Flowchart",
  category: "Process",
  description: "Steps, decisions and flows from a start to one or more ends. Checks for dead ends and unreachable steps.",
  nodeTypes: [
    { id: "start", name: "Start", category: "Terminals", description: "Where the process begins.", defaultSize: { w: 140, h: 48 }, shape: "pill", keywords: ["begin", "terminal"] },
    { id: "end", name: "End", category: "Terminals", description: "Where the process finishes.", defaultSize: { w: 140, h: 48 }, shape: "pill", keywords: ["finish", "stop", "terminal"] },
    { id: "process", name: "Process", category: "Steps", description: "An action or operation.", defaultSize: { w: 160, h: 64 }, shape: "rect", keywords: ["step", "action", "task"],
      fields: [{ key: "owner", label: "Owner", kind: "text", placeholder: "Who does this" }, { key: "duration", label: "Duration", kind: "text", placeholder: "For example 2 days" }] },
    { id: "decision", name: "Decision", category: "Steps", description: "A question with two or more outcomes.", defaultSize: { w: 150, h: 96 }, shape: "diamond", keywords: ["if", "branch", "condition", "choice"] },
    { id: "io", name: "Input or output", category: "Steps", description: "Data entering or leaving the process.", defaultSize: { w: 170, h: 60 }, shape: "parallelogram", keywords: ["input", "output", "data"] },
    { id: "subprocess", name: "Subprocess", category: "Steps", description: "A named process described elsewhere.", defaultSize: { w: 170, h: 64 }, shape: "rect", badge: "SUB", keywords: ["predefined", "call"],
      fields: [{ key: "reference", label: "Described in", kind: "text", placeholder: "Page or document name" }] },
    { id: "document", name: "Document", category: "Steps", description: "A document produced or used.", defaultSize: { w: 160, h: 70 }, shape: "document", keywords: ["report", "file"] },
    { id: "data", name: "Data store", category: "Steps", description: "Stored data, such as a database.", defaultSize: { w: 140, h: 72 }, shape: "cylinder", keywords: ["database", "storage"] },
  ],
  relationshipTypes: [
    {
      id: "flow", name: "Flow", defaultDirection: "forward", sources: ["start", ...STEPS], targets: [...STEPS, "end"], allowSelf: false, allowParallel: false,
      markerEnd: "arrow", routing: "orthogonal", description: "Control passes from one step to the next. Label flows that leave a decision.",
      fields: [{ key: "condition", label: "Condition", kind: "text", placeholder: "For example: amount > 1000", help: "Shown on the line when the flow has no label." }],
    },
  ],
  checkConnection(source, target) {
    if (source.type === "end") return { ok: false, message: "An end has no outgoing flow." };
    if (target.type === "start") return { ok: false, message: "Nothing flows into a start." };
    return { ok: true };
  },
  validators: [
    (doc) => {
      const issues: Issue[] = [];
      const starts = entitiesOf(doc, "start");
      const ends = entitiesOf(doc, "end");
      const steps = entitiesOf(doc, ...STEPS);
      if (steps.length + ends.length === 0) return issues;
      if (starts.length === 0) issues.push({ code: "flowchart.no-start", severity: "warning", kind: "document", message: "The flowchart has no start.", suggestion: "Add a Start element where the process begins." });
      if (starts.length > 1) for (const s of starts.slice(1)) issues.push({ code: "flowchart.many-starts", severity: "warning", kind: "entity", elementId: s.id, message: `"${s.name}" is a second start.`, suggestion: "Most flowcharts have one start. Merge them, or split the chart into pages." });
      if (ends.length === 0) issues.push({ code: "flowchart.no-end", severity: "warning", kind: "document", message: "The flowchart has no end.", suggestion: "Add an End element where the process finishes." });
      const seen = starts.length ? reachable(doc, starts.map((s) => s.id), "flow") : null;
      for (const e of [...steps, ...ends]) {
        if (seen && !seen.has(e.id)) issues.push({ code: "flowchart.unreachable", severity: "warning", kind: "entity", elementId: e.id, message: `"${e.name}" cannot be reached from the start.`, suggestion: "Connect a flow into it, or remove it." });
      }
      for (const e of steps) {
        const out = outgoing(doc, e.id, "flow");
        if (out.length === 0) issues.push({ code: "flowchart.dead-end", severity: "warning", kind: "entity", elementId: e.id, message: `"${e.name}" has no outgoing flow.`, suggestion: "Connect it to the next step or to an End." });
        if (e.type === "decision") {
          if (out.length === 1) issues.push({ code: "flowchart.decision-one-way", severity: "warning", kind: "entity", elementId: e.id, message: `Decision "${e.name}" has only one outcome.`, suggestion: "Add a flow for each answer, or change it to a process." });
          for (const r of out) {
            if (!r.label && !r.attrs.condition) issues.push({ code: "flowchart.unlabelled-branch", severity: "info", kind: "relationship", elementId: r.id, message: `A flow leaving "${e.name}" has no label.`, suggestion: "Label it with the answer, for example Yes or No." });
          }
        } else if (out.length > 1) {
          issues.push({ code: "flowchart.implicit-branch", severity: "info", kind: "entity", elementId: e.id, message: `"${e.name}" has ${out.length} outgoing flows but is not a decision.`, suggestion: "Add a decision to make the branch explicit." });
        }
      }
      for (const s of starts) {
        if (outgoing(doc, s.id, "flow").length === 0) issues.push({ code: "flowchart.start-alone", severity: "warning", kind: "entity", elementId: s.id, message: `Start "${s.name}" is not connected.`, suggestion: "Draw a flow to the first step." });
      }
      if (!seen) for (const e of ends) if (incoming(doc, e.id, "flow").length === 0) issues.push({ code: "flowchart.end-alone", severity: "warning", kind: "entity", elementId: e.id, message: `End "${e.name}" has no incoming flow.`, suggestion: "Connect the last step to it." });
      return issues;
    },
  ],
  defaultLayout: { algorithm: "layered", direction: "down", spacing: 48 },
  quickChild: { nodeType: "process", relationship: "flow", direction: "down" },
  exports: ["mermaid"],
  templates: [
    { id: "blank", name: "Blank flowchart", description: "An empty page.", build: () => [] },
    {
      id: "approval", name: "Approval process", description: "A request that is reviewed, approved or sent back.",
      build: () => buildTemplate([
        { ref: "$s", type: "start", name: "Request submitted", x: 10, y: 0 },
        { ref: "$r", type: "process", name: "Review request", x: 0, y: 112, attrs: { owner: "Manager" } },
        { ref: "$d", type: "decision", name: "Approved?", x: 5, y: 232 },
        { ref: "$f", type: "process", name: "Fulfil request", x: 0, y: 392 },
        { ref: "$b", type: "process", name: "Ask for changes", x: 260, y: 248 },
        { ref: "$e", type: "end", name: "Done", x: 10, y: 512 },
      ], [
        { type: "flow", from: "$s", to: "$r" },
        { type: "flow", from: "$r", to: "$d" },
        { type: "flow", from: "$d", to: "$f", label: "Yes" },
        { type: "flow", from: "$d", to: "$b", label: "No" },
        { type: "flow", from: "$b", to: "$r" },
        { type: "flow", from: "$f", to: "$e" },
      ]),
    },
    {
      id: "login", name: "Sign-in flow", description: "Credentials, a check, retries and a locked account.",
      build: () => buildTemplate([
        { ref: "$s", type: "start", name: "Open sign-in", x: 10, y: 0 },
        { ref: "$i", type: "io", name: "Enter email and password", x: -5, y: 104 },
        { ref: "$c", type: "decision", name: "Credentials valid?", x: 5, y: 216 },
        { ref: "$a", type: "decision", name: "Too many attempts?", x: 260, y: 216 },
        { ref: "$l", type: "process", name: "Lock account", x: 500, y: 232 },
        { ref: "$o", type: "process", name: "Create session", x: 0, y: 372 },
        { ref: "$e", type: "end", name: "Signed in", x: 10, y: 484 },
        { ref: "$x", type: "end", name: "Locked out", x: 510, y: 372 },
      ], [
        { type: "flow", from: "$s", to: "$i" },
        { type: "flow", from: "$i", to: "$c" },
        { type: "flow", from: "$c", to: "$o", label: "Yes" },
        { type: "flow", from: "$c", to: "$a", label: "No" },
        { type: "flow", from: "$a", to: "$i", label: "No" },
        { type: "flow", from: "$a", to: "$l", label: "Yes" },
        { type: "flow", from: "$l", to: "$x" },
        { type: "flow", from: "$o", to: "$e" },
      ]),
    },
  ],
};
