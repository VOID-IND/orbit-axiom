import { useEffect, useMemo, useState } from "react";
import type { AxiomDocument, JsonValue, Style } from "../../core/schema/document";
import { validateDocument } from "../../core/validation/run";
import { checkConnection, getDiagramType, nodeTypeOf, relationshipTypeOf, type AttrField, type ScalarField } from "../../diagram-types/registry";
import { align, groupSelection, zOrder, type Alignment } from "./actions";
import { CHART_KINDS, columnIndex, specOf } from "../../diagram-types/charts";
import { DatasetEditor } from "./DatasetEditor";
import { LatticeLinks } from "./LatticeLinks";
import { MAX_PUBLISHED } from "../../integrations/vdk/store";
import { useAxiom } from "../document-manager/context";
import { useApply, useEditor, useSnapshot } from "./EditorContext";

/** A text field that commits on blur or Enter, so one edit is one undo step. */
function TextField({ label, value, onCommit, multiline, disabled, placeholder, maxLength = 120 }: {
  label: string; value: string; onCommit: (v: string) => void; multiline?: boolean; disabled?: boolean; placeholder?: string; maxLength?: number;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => { if (text !== value) onCommit(text); };
  const common = {
    className: "input", value: text, disabled, placeholder, maxLength, "aria-label": label,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setText(e.target.value), onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" && !multiline) { e.preventDefault(); commit(); } if (e.key === "Escape") setText(value); },
  };
  return <label className="label">{label}{multiline ? <textarea {...common} rows={3} /> : <input {...common} />}</label>;
}

function NumberField({ label, value, onCommit, disabled, min }: { label: string; value: number; onCommit: (v: number) => void; disabled?: boolean; min?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => { const n = Number(text); if (Number.isFinite(n) && n !== value) onCommit(min !== undefined ? Math.max(min, n) : n); else setText(String(value)); };
  return <label className="label compact">{label}<input className="input" inputMode="decimal" value={text} disabled={disabled} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} /></label>;
}

function Scalar({ field, value, onChange, disabled }: { field: ScalarField; value: unknown; onChange: (v: JsonValue) => void; disabled?: boolean }) {
  if (field.kind === "boolean") return <label className="check"><input type="checkbox" checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{field.label}</label>;
  if (field.kind === "select") {
    return (
      <label className="label">{field.label}
        <select className="input" value={typeof value === "string" ? value : ""} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>{field.options?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </label>
    );
  }
  if (field.kind === "number") return <NumberField label={field.label} value={typeof value === "number" ? value : 0} disabled={disabled} onCommit={onChange} />;
  return <TextField label={field.label} value={typeof value === "string" ? value : ""} placeholder={field.placeholder} multiline={field.kind === "textarea"} maxLength={field.kind === "textarea" ? 2000 : 120} disabled={disabled} onCommit={onChange} />;
}

function Fields({ fields, attrs, onChange, disabled }: { fields: readonly AttrField[]; attrs: Record<string, JsonValue>; onChange: (next: Record<string, JsonValue>) => void; disabled?: boolean }) {
  return (
    <>
      {fields.map((field) => {
        if (field.kind !== "list") return <Scalar key={field.key} field={field} value={attrs[field.key]} disabled={disabled} onChange={(v) => onChange({ ...attrs, [field.key]: v })} />;
        const rows = Array.isArray(attrs[field.key]) ? (attrs[field.key] as Record<string, JsonValue>[]) : [];
        const setRows = (next: Record<string, JsonValue>[]) => onChange({ ...attrs, [field.key]: next });
        return (
          <fieldset key={field.key} className="list-field">
            <legend>{field.label} <span className="muted">({rows.length})</span></legend>
            {field.help && <p className="muted small">{field.help}</p>}
            {rows.map((row, i) => (
              <div key={i} className="list-row" role="group" aria-label={`${field.label} ${i + 1}`}>
                <div className="list-cells">
                  {field.item.map((sub) => <Scalar key={sub.key} field={sub} value={row[sub.key]} disabled={disabled} onChange={(v) => setRows(rows.map((r, j) => (j === i ? { ...r, [sub.key]: v } : r)))} />)}
                </div>
                <div className="list-actions">
                  <button type="button" className="icon-btn" disabled={disabled || i === 0} aria-label="Move up" onClick={() => setRows(rows.map((r, j) => (j === i - 1 ? rows[i]! : j === i ? rows[i - 1]! : r)))}>↑</button>
                  <button type="button" className="icon-btn" disabled={disabled} aria-label={`Remove ${field.label} ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
                </div>
              </div>
            ))}
            <button type="button" className="btn small-btn" disabled={disabled} onClick={() => setRows([...rows, Object.fromEntries(field.item.map((sub) => [sub.key, sub.kind === "boolean" ? false : sub.kind === "number" ? 0 : ""]))])}>{field.addLabel}</button>
          </fieldset>
        );
      })}
    </>
  );
}

const SWATCHES: Array<{ label: string; value?: string }> = [
  { label: "Default" }, { label: "Surface", value: "var(--void-panel)" }, { label: "Raised", value: "var(--void-elevated)" },
  { label: "Ink", value: "var(--void-text)" }, { label: "Success", value: "#3fa77a" }, { label: "Warning", value: "#c49a3a" }, { label: "Danger", value: "#c4585f" },
  { label: "None", value: "none" },
];

function StyleEditor({ style, onChange, disabled, line }: { style: Style; onChange: (s: Style) => void; disabled?: boolean; line?: boolean }) {
  const swatch = (key: "fill" | "stroke" | "textColor", label: string) => (
    <div className="swatch-row" role="radiogroup" aria-label={label}>
      <span className="label-inline">{label}</span>
      {SWATCHES.filter((s) => key !== "textColor" || s.value !== "none").map((s) => (
        <button key={s.label} type="button" role="radio" aria-checked={style[key] === s.value} aria-label={`${label}: ${s.label}`} title={s.label} disabled={disabled}
          className={`swatch${s.value ? "" : " default"}`} style={s.value && s.value !== "none" ? { background: s.value } : undefined}
          onClick={() => { const next = { ...style }; if (s.value) next[key] = s.value as never; else delete next[key]; onChange(next); }} />
      ))}
    </div>
  );
  return (
    <div className="style-editor">
      {!line && swatch("fill", "Fill")}
      {swatch("stroke", line ? "Line" : "Border")}
      {!line && swatch("textColor", "Text")}
      <label className="label">Line style
        <select className="input" disabled={disabled} value={style.strokeStyle ?? ""} onChange={(e) => { const next = { ...style }; if (e.target.value) next.strokeStyle = e.target.value as Style["strokeStyle"]; else delete next.strokeStyle; onChange(next); }}>
          <option value="">Default</option><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
        </select>
      </label>
      {!line && (
        <label className="label">Text alignment
          <select className="input" disabled={disabled} value={style.textAlign ?? ""} onChange={(e) => { const next = { ...style }; if (e.target.value) next.textAlign = e.target.value as Style["textAlign"]; else delete next.textAlign; onChange(next); }}>
            <option value="">Default</option><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
          </select>
        </label>
      )}
    </div>
  );
}

const MARKER_OPTIONS = ["", "none", "arrow", "open", "triangle", "diamond", "diamond-filled", "circle", "crow-one", "crow-many", "crow-zero-one", "crow-zero-many"] as const;

function IssueList({ doc, ids }: { doc: AxiomDocument; ids: string[] }) {
  const issues = useMemo(() => validateDocument(doc).filter((i) => i.elementId && ids.includes(i.elementId)), [doc, ids]);
  if (!issues.length) return null;
  return (
    <section className="insp-section" aria-label="Validation">
      <h3 className="insp-heading">Issues</h3>
      <ul className="issue-list">{issues.map((i, n) => <li key={n} data-severity={i.severity}><strong>{i.severity === "error" ? "Error" : i.severity === "warning" ? "Warning" : "Note"}</strong> {i.message}{i.suggestion && <span className="muted"> {i.suggestion}</span>}</li>)}</ul>
    </section>
  );
}

/** Publication and Lattice links for one entity. Publishing saves at once so the element appears in Lattice. */
function LatticeSection({ entityId }: { entityId: string }) {
  const { doc, published, save, publishError } = useSnapshot();
  const { session, canWrite } = useEditor();
  const { apply } = useApply();
  const { confirm } = useAxiom();
  const entity = doc.entities[entityId]!;
  const recordId = published[entityId];
  const count = Object.values(doc.entities).filter((e) => e.published).length;
  const full = !entity.published && count >= MAX_PUBLISHED;
  return (
    <details className="insp-section" open={Boolean(entity.published)}>
      <summary className="insp-heading">Lattice</summary>
      <label className="check">
        <input type="checkbox" checked={entity.published === true} disabled={!canWrite || full}
          onChange={async (e) => {
            const on = e.target.checked;
            // Core removes a record's links when it stops being published, and undo cannot bring them back.
            if (!on && recordId && !(await confirm("Remove this element from Lattice? Its Lattice links are deleted too."))) return;
            if (apply([{ op: "entity.update", id: entity.id, patch: { published: on } }], on ? "Publish to Lattice" : "Unpublish from Lattice")) void session.save();
          }} />
        Show in Lattice as its own element
      </label>
      <p className="muted small">{full ? `A diagram can publish up to ${MAX_PUBLISHED} elements.` : "Published elements can be linked to tasks, events, competitions and app records, and searched across the workspace."}</p>
      {entity.published && (recordId
        ? <LatticeLinks recordId={recordId} subject={entity.name} />
        : <p className="muted small" role="status">{publishError ? `Not published yet: ${publishError}` : save === "saved" ? "Publishing…" : "Appears in Lattice after the next save."}</p>)}
    </details>
  );
}

export function Inspector() {
  const { doc } = useSnapshot();
  const { selection, canWrite, pageId, setSelection, session } = useEditor();
  const { apply, operations } = useApply();
  const type = getDiagramType(doc.type);
  const ro = !canWrite;

  if (selection.nodes.length + selection.edges.length > 1) {
    const n = selection.nodes.length + selection.edges.length;
    const act = (how: Alignment) => apply(align(doc, selection, how), "Align");
    return (
      <div className="inspector" aria-label="Inspector">
        <h2 className="insp-title">{n} items selected</h2>
        <section className="insp-section"><h3 className="insp-heading">Align</h3>
          <div className="btn-grid">
            {(["left", "center", "right", "top", "middle", "bottom"] as const).map((a) => <button key={a} type="button" className="btn small-btn" disabled={ro} onClick={() => act(a)}>{a[0]!.toUpperCase() + a.slice(1)}</button>)}
            <button type="button" className="btn small-btn" disabled={ro} onClick={() => act("distribute-x")}>Space horizontally</button>
            <button type="button" className="btn small-btn" disabled={ro} onClick={() => act("distribute-y")}>Space vertically</button>
          </div>
        </section>
        <section className="insp-section"><h3 className="insp-heading">Arrange</h3>
          <div className="btn-grid">
            <button type="button" className="btn small-btn" disabled={ro} onClick={() => { const created = operations(groupSelection(doc, selection), "Group"); if (created?.$group) setSelection({ nodes: [created.$group], edges: [] }); }}>Group</button>
            <button type="button" className="btn small-btn" disabled={ro} onClick={() => apply(zOrder(doc, selection, "front"), "Bring to front")}>Bring to front</button>
            <button type="button" className="btn small-btn" disabled={ro} onClick={() => apply(zOrder(doc, selection, "back"), "Send to back")}>Send to back</button>
          </div>
        </section>
      </div>
    );
  }

  const nodeId = selection.nodes[0];
  const edgeId = selection.edges[0];
  const placement = nodeId ? doc.placements[nodeId] : undefined;
  const annotation = nodeId ? doc.annotations[nodeId] : undefined;
  const group = nodeId ? doc.groups[nodeId] : undefined;
  const chart = nodeId ? doc.charts[nodeId] : undefined;
  const route = edgeId ? doc.routes[edgeId] : undefined;

  if (placement) {
    const entity = doc.entities[placement.entityId]!;
    const def = type ? nodeTypeOf(type, entity.type) : undefined;
    const others = Object.values(doc.placements).filter((p) => p.entityId === entity.id && p.id !== placement.id);
    const rels = Object.values(doc.relationships).filter((r) => r.source.entityId === entity.id || r.target.entityId === entity.id);
    const locked = Boolean(placement.locked);
    return (
      <div className="inspector" aria-label="Inspector">
        <p className="insp-kind">{def?.name ?? entity.type}</p>
        <h2 className="insp-title" title={entity.name}>{entity.name}</h2>
        <section className="insp-section" aria-label="Element">
          <TextField label="Name" value={entity.name} disabled={ro} onCommit={(name) => name.trim() && apply([{ op: "entity.update", id: entity.id, patch: { name: name.trim() } }], "Rename")} />
          <TextField label="Description" multiline maxLength={4000} value={entity.description ?? ""} disabled={ro} onCommit={(description) => apply([{ op: "entity.update", id: entity.id, patch: { description } }], "Edit description")} />
          {def?.fields && <Fields fields={def.fields} attrs={entity.attrs} disabled={ro} onChange={(attrs) => {
            // Elements that list rows (tables, classes) resize to fit, in the same undo step.
            const h = def.autoHeight?.({ ...entity, attrs });
            const fit = h === undefined ? [] : Object.values(doc.placements).filter((p) => p.entityId === entity.id && !p.locked && p.h !== h).map((p) => ({ op: "placement.update", id: p.id, patch: { h } }));
            apply([{ op: "entity.update", id: entity.id, patch: { attrs } }, ...fit], `Edit ${def.name.toLowerCase()}`);
          }} />}
          <p className="muted small">{rels.length} relationship{rels.length === 1 ? "" : "s"}{others.length ? ` · also on ${others.length} other placement${others.length === 1 ? "" : "s"}` : ""}</p>
        </section>
        <IssueList doc={doc} ids={[entity.id, placement.id]} />
        <details className="insp-section" open>
          <summary className="insp-heading">Position and size</summary>
          <div className="num-grid">
            <NumberField label="X" value={placement.x} disabled={ro || locked} onCommit={(x) => apply([{ op: "placement.update", id: placement.id, patch: { x } }], "Move")} />
            <NumberField label="Y" value={placement.y} disabled={ro || locked} onCommit={(y) => apply([{ op: "placement.update", id: placement.id, patch: { y } }], "Move")} />
            <NumberField label="W" min={1} value={placement.w} disabled={ro || locked} onCommit={(w) => apply([{ op: "placement.update", id: placement.id, patch: { w } }], "Resize")} />
            <NumberField label="H" min={1} value={placement.h} disabled={ro || locked} onCommit={(h) => apply([{ op: "placement.update", id: placement.id, patch: { h } }], "Resize")} />
          </div>
          <label className="check"><input type="checkbox" checked={locked} disabled={ro} onChange={(e) => apply([{ op: "placement.update", id: placement.id, patch: { locked: e.target.checked } }], e.target.checked ? "Lock" : "Unlock")} />Locked</label>
          <label className="label">Layer
            <select className="input" disabled={ro} value={placement.layerId} onChange={(e) => apply([{ op: "placement.update", id: placement.id, patch: { layerId: e.target.value } }], "Move to layer")}>
              {doc.layers.filter((l) => l.pageId === placement.pageId).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        </details>
        <details className="insp-section">
          <summary className="insp-heading">Appearance</summary>
          <StyleEditor style={placement.style} disabled={ro} onChange={(style) => apply([{ op: "placement.update", id: placement.id, patch: { style } }], "Restyle")} />
        </details>
        <LatticeSection entityId={entity.id} />
        <details className="insp-section">
          <summary className="insp-heading">Ports ({entity.ports.length})</summary>
          <Fields fields={[{ key: "ports", label: "Ports", kind: "list", addLabel: "Add port", item: [{ key: "name", label: "Name", kind: "text" }, { key: "direction", label: "Direction", kind: "select", options: ["in", "out", "inout"] }, { key: "dataType", label: "Data type", kind: "text" }] }]}
            attrs={{ ports: entity.ports.map((p) => ({ id: p.id, name: p.name, direction: p.direction, dataType: p.dataType ?? "" })) }} disabled={ro}
            onChange={({ ports }) => {
              const list = (ports as Array<Record<string, string>>).filter((p) => p.name?.trim()).map((p) => ({ ...(p.id ? { id: p.id } : {}), name: p.name!.trim(), direction: (["in", "out", "inout"].includes(p.direction ?? "") ? p.direction : "inout") as "in" | "out" | "inout", ...(p.dataType ? { dataType: p.dataType } : {}) }));
              const removed = entity.ports.filter((p) => !list.some((x) => x.id === p.id)).map((p) => p.id);
              const dependents = Object.values(doc.relationships).filter((r) => (r.source.entityId === entity.id && removed.includes(r.source.portId ?? "")) || (r.target.entityId === entity.id && removed.includes(r.target.portId ?? "")));
              apply([...dependents.map((r) => ({ op: "relationship.delete", id: r.id })), { op: "entity.update", id: entity.id, patch: { ports: list } }], "Edit ports");
            }} />
        </details>
      </div>
    );
  }

  if (route) {
    const rel = doc.relationships[route.relationshipId]!;
    const def = type ? relationshipTypeOf(type, rel.type) : undefined;
    const source = doc.entities[rel.source.entityId]!;
    const target = doc.entities[rel.target.entityId]!;
    const allowed = (type?.relationshipTypes ?? []).filter((r) => r.id === rel.type || checkConnection({ ...doc, relationships: Object.fromEntries(Object.entries(doc.relationships).filter(([id]) => id !== rel.id)) }, r.id, source, target).ok);
    const drawnElsewhere = Object.values(doc.routes).filter((r) => r.relationshipId === rel.id && r.id !== route.id).length;
    return (
      <div className="inspector" aria-label="Inspector">
        <p className="insp-kind">Relationship</p>
        <h2 className="insp-title">{source.name} → {target.name}</h2>
        <section className="insp-section">
          <label className="label">Type
            <select className="input" disabled={ro} value={rel.type} onChange={(e) => {
              const next = type && relationshipTypeOf(type, e.target.value);
              // The relationship keeps its id, so routes and references to it stay valid.
              apply([{ op: "relationship.update", id: rel.id, patch: { type: e.target.value, attrs: { ...(next?.defaultAttrs ?? {}), ...rel.attrs } } }], "Change relationship type");
            }}>
              {allowed.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          {def?.description && <p className="muted small">{def.description}</p>}
          <TextField label="Label" value={rel.label ?? ""} disabled={ro} maxLength={200} onCommit={(label) => apply([{ op: "relationship.update", id: rel.id, patch: { label: label.trim() ? label.trim() : null } }], "Edit label")} />
          <label className="label">Direction
            <select className="input" disabled={ro} value={rel.direction} onChange={(e) => apply([{ op: "relationship.update", id: rel.id, patch: { direction: e.target.value } }], "Change direction")}>
              <option value="forward">Source to target</option><option value="both">Both ways</option><option value="none">Undirected</option>
            </select>
          </label>
          {def?.fields && <Fields fields={def.fields} attrs={rel.attrs} disabled={ro} onChange={(attrs) => apply([{ op: "relationship.update", id: rel.id, patch: { attrs } }], `Edit ${def.name.toLowerCase()}`)} />}
          <button type="button" className="btn small-btn" disabled={ro} onClick={() => apply([{ op: "relationship.update", id: rel.id, patch: { source: rel.target, target: rel.source } }], "Reverse")}>Reverse direction</button>
        </section>
        <IssueList doc={doc} ids={[rel.id, route.id]} />
        <details className="insp-section" open>
          <summary className="insp-heading">Line</summary>
          <label className="label">Routing
            <select className="input" disabled={ro} value={route.routing} onChange={(e) => apply([{ op: "route.update", id: route.id, patch: { routing: e.target.value } }], "Change routing")}>
              <option value="orthogonal">Orthogonal</option><option value="curved">Curved</option><option value="straight">Straight</option>
            </select>
          </label>
          {(["arrowStart", "arrowEnd"] as const).map((key) => (
            <label key={key} className="label">{key === "arrowStart" ? "Start marker" : "End marker"}
              <select className="input" disabled={ro} value={route.style[key] ?? ""} onChange={(e) => { const style = { ...route.style }; if (e.target.value) style[key] = e.target.value as never; else delete style[key]; apply([{ op: "route.update", id: route.id, patch: { style } }], "Change marker"); }}>
                {MARKER_OPTIONS.map((m) => <option key={m} value={m}>{m || "Type default"}</option>)}
              </select>
            </label>
          ))}
          {route.waypoints.length > 0 && <button type="button" className="btn small-btn" disabled={ro} onClick={() => apply([{ op: "route.update", id: route.id, patch: { waypoints: [] } }], "Clear waypoints")}>Clear {route.waypoints.length} waypoint{route.waypoints.length === 1 ? "" : "s"}</button>}
          <StyleEditor line style={route.style} disabled={ro} onChange={(style) => apply([{ op: "route.update", id: route.id, patch: { style } }], "Restyle")} />
          <button type="button" className="btn small-btn" disabled={ro} title="Removes only this drawing. The relationship stays in the model." onClick={() => apply([{ op: "route.delete", id: route.id }], "Hide relationship on page")}>Hide on this page</button>
          {drawnElsewhere > 0 && <p className="muted small">Also drawn on {drawnElsewhere} other page{drawnElsewhere === 1 ? "" : "s"}.</p>}
        </details>
      </div>
    );
  }

  if (annotation) {
    return (
      <div className="inspector" aria-label="Inspector">
        <p className="insp-kind">Annotation · visual only</p>
        <h2 className="insp-title">{annotation.kind === "note" ? "Note" : annotation.kind === "text" ? "Text" : "Shape"}</h2>
        <section className="insp-section">
          <TextField label="Text" multiline maxLength={4000} value={annotation.text ?? ""} disabled={ro} onCommit={(text) => apply([{ op: "annotation.update", id: annotation.id, patch: { text } }], "Edit note")} />
          <label className="check"><input type="checkbox" checked={Boolean(annotation.locked)} disabled={ro} onChange={(e) => apply([{ op: "annotation.update", id: annotation.id, patch: { locked: e.target.checked } }], "Lock")} />Locked</label>
          <StyleEditor style={annotation.style} disabled={ro} onChange={(style) => apply([{ op: "annotation.update", id: annotation.id, patch: { style } }], "Restyle")} />
        </section>
      </div>
    );
  }

  if (chart) return <ChartInspector chartId={chart.id} />;

  if (group) {
    return (
      <div className="inspector" aria-label="Inspector">
        <p className="insp-kind">Group</p>
        <h2 className="insp-title">{group.name}</h2>
        <section className="insp-section">
          <TextField label="Name" value={group.name} disabled={ro} onCommit={(name) => name.trim() && apply([{ op: "group.update", id: group.id, patch: { name: name.trim() } }], "Rename group")} />
          <label className="check"><input type="checkbox" checked={group.locked} disabled={ro} onChange={(e) => apply([{ op: "group.update", id: group.id, patch: { locked: e.target.checked } }], "Lock group")} />Locked</label>
          <button type="button" className="btn small-btn" disabled={ro} onClick={() => { apply([{ op: "group.delete", id: group.id }], "Ungroup"); setSelection({ nodes: [], edges: [] }); }}>Ungroup</button>
        </section>
      </div>
    );
  }

  // Nothing selected: document and page settings.
  const page = doc.pages.find((p) => p.id === pageId);
  const layout = doc.layouts[pageId];
  return (
    <div className="inspector" aria-label="Inspector">
      <p className="insp-kind">{type?.name ?? doc.type}</p>
      <h2 className="insp-title">Document</h2>
      <section className="insp-section">
        <TextField label="Title" value={doc.title} disabled={ro} onCommit={(title) => title.trim() && apply([{ op: "document.update", patch: { title: title.trim() } }], "Rename document")} />
        <TextField label="Description" multiline maxLength={500} value={doc.description} disabled={ro} onCommit={(description) => apply([{ op: "document.update", patch: { description } }], "Edit description")} />
        <TextField label="Tags (comma separated)" value={doc.tags.join(", ")} disabled={ro} maxLength={400} onCommit={(v) => apply([{ op: "document.update", patch: { tags: [...new Set(v.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 12) } }], "Edit tags")} />
      </section>
      {page && (
        <section className="insp-section">
          <h3 className="insp-heading">Page</h3>
          <TextField label="Page name" value={page.name} disabled={ro} onCommit={(name) => name.trim() && apply([{ op: "page.update", id: page.id, patch: { name: name.trim() } }], "Rename page")} />
          {layout && (
            <div className="num-grid">
              <label className="label">Layout
                <select className="input" disabled={ro} value={layout.algorithm} onChange={(e) => apply([{ op: "layout.set", pageId, config: { ...layout, algorithm: e.target.value } }], "Layout settings")}>
                  {["layered", "tree", "radial", "circular", "force", "grid"].map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </label>
              <label className="label">Direction
                <select className="input" disabled={ro} value={layout.direction} onChange={(e) => apply([{ op: "layout.set", pageId, config: { ...layout, direction: e.target.value } }], "Layout settings")}>
                  {["right", "down", "left", "up"].map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </label>
              <NumberField label="Spacing" min={0} value={layout.spacing} disabled={ro} onCommit={(spacing) => apply([{ op: "layout.set", pageId, config: { ...layout, spacing } }], "Layout settings")} />
            </div>
          )}
        </section>
      )}
      <details className="insp-section">
        <summary className="insp-heading">Lattice links</summary>
        <LatticeLinks recordId={session.recordId} subject={doc.title} />
      </details>
      <section className="insp-section">
        <h3 className="insp-heading">Grid</h3>
        <label className="check"><input type="checkbox" checked={doc.view.grid.enabled} disabled={ro} onChange={(e) => apply([{ op: "document.update", patch: { view: { grid: { ...doc.view.grid, enabled: e.target.checked } } } }], "Grid")} />Show grid</label>
        <label className="check"><input type="checkbox" checked={doc.view.grid.snap} disabled={ro} onChange={(e) => apply([{ op: "document.update", patch: { view: { grid: { ...doc.view.grid, snap: e.target.checked } } } }], "Snap")} />Snap to grid</label>
        <NumberField label="Grid size" min={2} value={doc.view.grid.size} disabled={ro} onCommit={(size) => apply([{ op: "document.update", patch: { view: { grid: { ...doc.view.grid, size: Math.min(200, Math.round(size)) } } } }], "Grid size")} />
      </section>
    </div>
  );
}

const KIND_NAMES: Record<string, string> = { bar: "Bar", line: "Line", area: "Area", pie: "Pie", scatter: "Scatter", histogram:"Histogram", waterfall:"Waterfall", step:"Step", pareto:"Pareto" };

function ChartInspector({ chartId }: { chartId: string }) {
  const { doc } = useSnapshot();
  const { canWrite } = useEditor();
  const { apply } = useApply();
  const [editing, setEditing] = useState(false);
  const chart = doc.charts[chartId]!;
  const ds = doc.datasets[chart.datasetId];
  const spec = specOf(chart);
  const ro = !canWrite;
  const setSpec = (patch: Record<string, unknown>, label: string) => apply([{ op: "chart.update", id: chart.id, patch: { spec: { ...chart.spec, ...patch } } }], label);
  const xi = ds ? columnIndex(ds, spec.x) : -1;
  const yIds = new Set(ds ? spec.y.map((r) => ds.columns[columnIndex(ds, r)]?.id).filter(Boolean) : []);
  const numeric = ds?.columns.filter((c) => c.type === "number") ?? [];
  return (
    <div className="inspector" aria-label="Inspector">
      <p className="insp-kind">Chart · {KIND_NAMES[spec.kind]}</p>
      <h2 className="insp-title">{chart.title || "Untitled chart"}</h2>
      <section className="insp-section">
        <TextField label="Title" value={chart.title ?? ""} disabled={ro} onCommit={(title) => apply([{ op: "chart.update", id: chart.id, patch: { title: title.trim() ? title.trim() : null } }], "Rename chart")} />
        <label className="label">Chart type
          <select className="input" value={spec.kind} disabled={ro} onChange={(e) => setSpec({ kind: e.target.value }, "Change chart type")}>
            {CHART_KINDS.map((k) => <option key={k} value={k}>{KIND_NAMES[k]}</option>)}
          </select>
        </label>
        <label className="label">Dataset
          <select className="input" value={chart.datasetId} disabled={ro} onChange={(e) => apply([{ op: "chart.update", id: chart.id, patch: { datasetId: e.target.value } }], "Change dataset")}>
            {!ds && <option value={chart.datasetId}>Missing dataset</option>}
            {Object.values(doc.datasets).map((d) => <option key={d.id} value={d.id}>{d.name} ({d.rows.length} rows)</option>)}
          </select>
        </label>
        {ds && <button type="button" className="btn small-btn" onClick={() => setEditing(true)}>{canWrite ? "Edit data" : "View data"}</button>}
      </section>
      {ds && (
        <section className="insp-section">
          <h3 className="insp-heading">Columns</h3>
          <label className="label">{spec.kind === "pie" ? "Slice labels" : spec.kind === "scatter" ? "X axis (numbers)" : "Categories (x axis)"}
            <select className="input" value={xi >= 0 ? ds.columns[xi]!.id : ""} disabled={ro} onChange={(e) => setSpec({ x: e.target.value }, "Change x column")}>
              <option value="">Choose a column</option>
              {(spec.kind === "scatter" ? numeric : ds.columns).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <fieldset className="list-field">
            <legend>{["pie","histogram","waterfall","pareto"].includes(spec.kind) ? "Value" : "Values"}</legend>
            {numeric.length === 0 && <p className="muted small">The dataset has no number columns.</p>}
            {numeric.map((c) => (
              <label key={c.id} className="check">
                <input type={["pie","histogram","waterfall","pareto"].includes(spec.kind) ? "radio" : "checkbox"} name={`y-${chart.id}`} checked={yIds.has(c.id)} disabled={ro}
                  onChange={(e) => {
                    const current = [...yIds] as string[];
                    const next = ["pie","histogram","waterfall","pareto"].includes(spec.kind) ? [c.id] : e.target.checked ? [...current, c.id] : current.filter((id) => id !== c.id);
                    setSpec({ y: next }, "Change value columns");
                  }} />{c.name}
              </label>
            ))}
          </fieldset>
          <TextField label="Filter x values" value={spec.filter??""} disabled={ro} onCommit={filter=>setSpec({filter},"Filter data")} />
          <label className="label">Group by x<select className="input" disabled={ro} value={spec.aggregate??""} onChange={e=>setSpec({aggregate:e.target.value},"Group data")}>
            <option value="">Individual rows</option><option value="sum">Sum</option><option value="mean">Average</option>
          </select></label>
          <label className="label">Order by first value<select className="input" disabled={ro} value={spec.sort??""} onChange={e=>setSpec({sort:e.target.value},"Sort data")}>
            <option value="">Source order</option><option value="asc">Ascending</option><option value="desc">Descending</option>
          </select></label>
          <label className="label">Axis decimals<select className="input" disabled={ro} value={spec.precision??""} onChange={e=>setSpec({precision:e.target.value===""?null:Number(e.target.value)},"Format axis")}>
            <option value="">Auto</option>{[0,1,2,3,4].map(n=><option key={n}>{n}</option>)}
          </select></label>
          {(spec.kind === "bar" || spec.kind === "area") && <label className="check"><input type="checkbox" checked={spec.stacked === true} disabled={ro} onChange={(e) => setSpec({ stacked: e.target.checked }, "Stack series")} />Stack series</label>}
          {spec.kind !== "pie" && <label className="check"><input type="checkbox" checked={spec.legend !== false} disabled={ro} onChange={(e) => setSpec({ legend: e.target.checked }, "Legend")} />Show legend</label>}
          {spec.kind !== "pie" && <TextField label="X axis title" value={spec.xLabel ?? ""} disabled={ro} onCommit={(xLabel) => setSpec({ xLabel }, "Axis title")} />}
        </section>
      )}
      <details className="insp-section">
        <summary className="insp-heading">Position and size</summary>
        <div className="num-grid">
          <NumberField label="X" value={chart.x} disabled={ro} onCommit={(x) => apply([{ op: "chart.update", id: chart.id, patch: { x } }], "Move")} />
          <NumberField label="Y" value={chart.y} disabled={ro} onCommit={(y) => apply([{ op: "chart.update", id: chart.id, patch: { y } }], "Move")} />
          <NumberField label="W" min={160} value={chart.w} disabled={ro} onCommit={(w) => apply([{ op: "chart.update", id: chart.id, patch: { w } }], "Resize")} />
          <NumberField label="H" min={120} value={chart.h} disabled={ro} onCommit={(h) => apply([{ op: "chart.update", id: chart.id, patch: { h } }], "Resize")} />
        </div>
      </details>
      <IssueList doc={doc} ids={[chart.id, chart.datasetId]} />
      {editing && ds && <DatasetEditor datasetId={ds.id} onClose={() => setEditing(false)} />}
    </div>
  );
}
