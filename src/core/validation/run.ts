import { getDiagramType } from "../../diagram-types/registry";
import type { AxiomDocument } from "../schema/document";
import { checkIntegrity } from "./integrity";
import type { Issue } from "./issues";

/**
 * Every problem in a document: structural integrity first, then the diagram type's own rules.
 * Validation never changes the document. Each issue names the element and suggests a fix.
 */
export function validateDocument(doc: AxiomDocument): Issue[] {
  const issues = [...checkIntegrity(doc)];
  const type = getDiagramType(doc.type);
  if (!type) issues.push({ code: "type.unknown", severity: "error", kind: "document", message: `Diagram type "${doc.type}" is not available in this version of AXIOM.` });
  for (const validator of type?.validators ?? []) {
    try {
      issues.push(...validator(doc));
    } catch {
      issues.push({ code: "validator.failed", severity: "warning", kind: "document", message: "A validation rule could not run on this document." });
    }
  }
  const rank = { error: 0, warning: 1, info: 2 } as const;
  return issues.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Issue counts per element id, for badges on the canvas. */
export function issueCounts(issues: Issue[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const i of issues) if (i.elementId) counts.set(i.elementId, (counts.get(i.elementId) ?? 0) + 1);
  return counts;
}
