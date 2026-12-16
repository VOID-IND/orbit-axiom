import type { Entity } from "../../core/schema/document";
import type { NodeTypeDef } from "../../diagram-types/registry";

export interface Row {
  text: string;
  detail?: string;
  marker?: string;
  markerLabel?: string;
  className?: string;
}

export interface Compartments {
  stereotype?: string;
  italic?: boolean;
  sections: Row[][];
}

const VISIBILITY: Record<string, string> = { public: "+", private: "-", protected: "#", package: "~" };

type Rec = Record<string, unknown>;
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => Boolean(x) && typeof x === "object") : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Structured rows for elements whose semantics live in attributes: database tables and UML classifiers.
 * Text only. Rows are rendered as text nodes, never as markup.
 */
export function compartmentsOf(entity: Entity, def?: NodeTypeDef): Compartments | null {
  if (def?.shape === "table") {
    const rows = list(entity.attrs.columns).map((c): Row => {
      const flags = [c.pk ? "PK" : "", c.fk ? "FK" : "", c.unique && !c.pk ? "UQ" : ""].filter(Boolean).join(" ");
      return {
        text: str(c.name), detail: `${str(c.type)}${c.nullable === false || c.pk ? "" : "?"}`, marker: flags || undefined,
        markerLabel: flags ? flags.replace("PK", "primary key").replace("FK", "foreign key").replace("UQ", "unique") : undefined,
        className: c.pk ? "pk" : undefined,
      };
    });
    return { sections: [rows.length ? rows : [{ text: "No columns", className: "muted" }]] };
  }
  if (def?.shape === "class") {
    const kind = str(entity.attrs.kind) || def.id.replace(/^uml\./, "");
    const stereotype = kind === "interface" ? "interface" : kind === "enum" ? "enumeration" : kind === "abstract" ? undefined : undefined;
    const attributes = list(entity.attrs.attributes).map((a): Row => ({
      marker: VISIBILITY[str(a.visibility)] ?? "", markerLabel: str(a.visibility) || undefined,
      text: `${str(a.name)}${a.type ? `: ${str(a.type)}` : ""}${a.multiplicity ? ` [${str(a.multiplicity)}]` : ""}`, className: a.static ? "static" : undefined,
    }));
    const methods = list(entity.attrs.methods).map((m): Row => ({
      marker: VISIBILITY[str(m.visibility)] ?? "", markerLabel: str(m.visibility) || undefined,
      text: `${str(m.name)}(${typeof m.params === "string" ? m.params : list(m.params).map((p) => `${str(p.name)}${p.type ? `: ${str(p.type)}` : ""}`).join(", ")})${m.returns ? `: ${str(m.returns)}` : ""}`,
      className: [m.static ? "static" : "", m.abstract ? "italic" : ""].filter(Boolean).join(" ") || undefined,
    }));
    const literals = list(entity.attrs.literals).map((l): Row => ({ text: str(l.name) }));
    const sections = kind === "enum" ? [literals] : [attributes, methods];
    return { stereotype, italic: kind === "abstract", sections };
  }
  return null;
}
