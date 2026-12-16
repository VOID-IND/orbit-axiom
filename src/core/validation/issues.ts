export type Severity = "error" | "warning" | "info";

/** One problem found in a document. Issues explain the problem and suggest a fix. They never change the document. */
export interface Issue {
  code: string;
  severity: Severity;
  message: string;
  /** Kind and id of the affected element, so the editor can select it. */
  kind?: "document" | "page" | "layer" | "entity" | "relationship" | "placement" | "route" | "annotation" | "group" | "dataset" | "chart" | "ref";
  elementId?: string;
  suggestion?: string;
}
