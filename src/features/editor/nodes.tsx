import { memo, useEffect, useRef, useState } from "react";
import { Handle, NodeResizer, Position, type NodeProps } from "@xyflow/react";
import type { Annotation, Entity, Group, Placement } from "../../core/schema/document";
import type { NodeTypeDef } from "../../diagram-types/registry";
import { OPEN_SHAPES, shapePath } from "../../renderers/shapes";
import { useApply, useEditor } from "./EditorContext";
import { compartmentsOf } from "./compartments";

export interface ElementData extends Record<string, unknown> {
  placement: Placement;
  entity: Entity;
  def?: NodeTypeDef;
  issues: number;
  locked: boolean;
}

export interface AnnotationData extends Record<string, unknown> {
  annotation: Annotation;
  locked: boolean;
}

export interface GroupData extends Record<string, unknown> {
  group: Group;
  locked: boolean;
}

const SIDES = [
  { id: "t", position: Position.Top },
  { id: "r", position: Position.Right },
  { id: "b", position: Position.Bottom },
  { id: "l", position: Position.Left },
] as const;

/** An inline text editor that commits on Enter or blur and cancels on Escape. */
function InlineEdit({ value, onCommit, onDone, multiline }: { value: string; onCommit: (v: string) => void; onDone: () => void; multiline?: boolean }) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = () => { if (text.trim() && text !== value) onCommit(text.trim()); onDone(); };
  const props = {
    ref, value: text, className: "inline-edit nodrag nowheel", "aria-label": "Edit label",
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setText(e.target.value),
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape") onDone();
      if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
    },
  };
  return multiline ? <textarea {...props} rows={3} /> : <input {...props} maxLength={120} />;
}

function Ports({ entity, connectable }: { entity: Entity; connectable: boolean }) {
  if (entity.ports.length === 0) {
    return (
      <>
        {SIDES.map((s) => <Handle key={s.id} id={s.id} type="source" position={s.position} className="ax-handle" isConnectable={connectable} />)}
      </>
    );
  }
  const left = entity.ports.filter((p) => p.direction !== "out");
  const right = entity.ports.filter((p) => p.direction !== "in");
  const place = (list: typeof entity.ports, position: Position) =>
    list.map((p, i) => (
      <Handle key={`${position}-${p.id}`} id={`p:${p.id}`} type="source" position={position} isConnectable={connectable}
        className="ax-handle ax-port" style={{ top: `${((i + 1) / (list.length + 1)) * 100}%` }} title={`${p.name}${p.dataType ? `: ${p.dataType}` : ""}`}>
        <span className={`port-label ${position === Position.Left ? "pl" : "pr"}`}>{p.name}</span>
      </Handle>
    ));
  return <>{place(left, Position.Left)}{place(right, Position.Right)}</>;
}

export const ElementNode = memo(function ElementNode({ data, selected, width, height }: NodeProps & { data: ElementData }) {
  const { canWrite, editingId, setEditingId } = useEditor();
  const { apply } = useApply();
  const { placement, entity, def, issues, locked } = data;
  const editing = editingId === placement.id;
  const setEditing = (on: boolean) => setEditingId(on ? placement.id : null);
  const w = width ?? placement.w;
  const h = height ?? placement.h;
  const shape = def?.shape ?? "rounded";
  const style = placement.style;
  const compartments = compartmentsOf(entity, def);
  const editable = canWrite && !locked;
  const textAlign = style.textAlign ?? (compartments ? "left" : "center");
  return (
    <div className={`ax-node shape-${shape}${selected ? " is-selected" : ""}${locked ? " is-locked" : ""}`} style={{ width: w, height: h, opacity: style.opacity }}
      onDoubleClick={(e) => { if (editable) { e.stopPropagation(); setEditing(true); } }}>
      {editable && <NodeResizer isVisible={selected} minWidth={40} minHeight={24} lineClassName="ax-resize-line" handleClassName="ax-resize-handle"
        onResizeEnd={(_, p) => apply([{ op: "placement.update", id: placement.id, patch: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) } }], "Resize")} />}
      <svg className="ax-shape" width={w} height={h} viewBox={`-1 -1 ${w + 2} ${h + 2}`} aria-hidden="true">
        <path d={shapePath(shape, w, h)}
          fill={OPEN_SHAPES.has(shape) || shape === "frame" ? "none" : style.fill ?? "var(--ax-node-fill)"}
          stroke={style.stroke ?? "var(--ax-node-stroke)"} strokeWidth={style.strokeWidth ?? 1}
          strokeDasharray={style.strokeStyle === "dashed" || shape === "frame" ? "6 4" : style.strokeStyle === "dotted" ? "1.5 3" : undefined} />
      </svg>
      {def?.figure ? (
        <div className="ax-figure">
          {editing ? <InlineEdit value={entity.name} onDone={() => setEditing(false)} onCommit={(name) => apply([{ op: "entity.update", id: entity.id, patch: { name } }], "Rename")} />
            : <span className="ax-figure-name">{entity.name}</span>}
          <span className="ax-figure-value">{def.figure(entity).value}</span>
          {def.figure(entity).caption && <span className="ax-figure-caption">{def.figure(entity).caption}</span>}
        </div>
      ) : compartments ? (
        <div className="ax-compartments">
          <div className="ax-comp-head">
            {compartments.stereotype && <span className="stereo">«{compartments.stereotype}»</span>}
            {editing ? <InlineEdit value={entity.name} onDone={() => setEditing(false)} onCommit={(name) => apply([{ op: "entity.update", id: entity.id, patch: { name } }], "Rename")} />
              : <span className={`ax-label${compartments.italic ? " italic" : ""}`}>{entity.name}</span>}
          </div>
          {compartments.sections.map((section, i) => (
            <ul key={i} className="ax-comp-rows">
              {section.map((row, j) => (
                <li key={j} className={row.className}>
                  {row.marker && <span className="row-marker" aria-label={row.markerLabel}>{row.marker}</span>}
                  <span className="row-main">{row.text}</span>
                  {row.detail && <span className="row-detail">{row.detail}</span>}
                </li>
              ))}
            </ul>
          ))}
        </div>
      ) : (
        <div className={`ax-text${shape === "actor" ? " below" : ""}${shape === "frame" ? " top" : ""}`} style={{ textAlign, color: style.textColor, fontSize: style.fontSize, fontWeight: style.fontWeight === "bold" ? 600 : style.fontWeight === "medium" ? 500 : undefined }}>
          {editing ? <InlineEdit value={entity.name} onDone={() => setEditing(false)} onCommit={(name) => apply([{ op: "entity.update", id: entity.id, patch: { name } }], "Rename")} />
            : <span className="ax-label">{entity.name}</span>}
        </div>
      )}
      {def?.badge && <span className="ax-badge" aria-hidden="true">{def.badge}</span>}
      {issues > 0 && <span className="ax-issue" title={`${issues} validation issue${issues === 1 ? "" : "s"}`} aria-label={`${issues} validation issue${issues === 1 ? "" : "s"}`}>!</span>}
      {locked && <span className="ax-lock" aria-label="Locked" title="Locked">L</span>}
      <Ports entity={entity} connectable={editable} />
    </div>
  );
});

export const AnnotationNode = memo(function AnnotationNode({ data, selected, width, height }: NodeProps & { data: AnnotationData }) {
  const { canWrite, editingId, setEditingId } = useEditor();
  const { apply } = useApply();
  const { annotation: a, locked } = data;
  const editing = editingId === a.id;
  const setEditing = (on: boolean) => setEditingId(on ? a.id : null);
  const w = width ?? a.w;
  const h = height ?? a.h;
  const editable = canWrite && !locked;
  const shape = a.kind === "note" ? "note" : a.kind === "ellipse" ? "ellipse" : a.kind === "rect" ? "rect" : "text";
  return (
    <div className={`ax-node ax-annotation kind-${a.kind}${selected ? " is-selected" : ""}`} style={{ width: w, height: h }}
      onDoubleClick={(e) => { if (editable) { e.stopPropagation(); setEditing(true); } }}>
      {editable && <NodeResizer isVisible={selected} minWidth={24} minHeight={16} lineClassName="ax-resize-line" handleClassName="ax-resize-handle"
        onResizeEnd={(_, p) => apply([{ op: "annotation.update", id: a.id, patch: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) } }], "Resize")} />}
      {shape !== "text" && (
        <svg className="ax-shape" width={w} height={h} viewBox={`-1 -1 ${w + 2} ${h + 2}`} aria-hidden="true">
          <path d={shapePath(shape, w, h)} fill={a.style.fill ?? (a.kind === "note" ? "var(--ax-note-fill)" : "none")} stroke={a.style.stroke ?? "var(--ax-node-stroke)"} strokeWidth={a.style.strokeWidth ?? 1} />
        </svg>
      )}
      <div className="ax-text annotation-text" style={{ textAlign: a.style.textAlign ?? "left", color: a.style.textColor, fontSize: a.style.fontSize }}>
        {editing ? <InlineEdit multiline value={a.text ?? ""} onDone={() => setEditing(false)} onCommit={(text) => apply([{ op: "annotation.update", id: a.id, patch: { text } }], "Edit note")} />
          : <span className="ax-label pre">{a.text || (canWrite ? "Double-click to write" : "")}</span>}
      </div>
    </div>
  );
});

export const GroupNode = memo(function GroupNode({ data, selected, width, height }: NodeProps & { data: GroupData }) {
  return (
    <div className={`ax-group${selected ? " is-selected" : ""}${data.group.collapsed ? " collapsed" : ""}`} style={{ width, height }}>
      <span className="ax-group-label">{data.group.name}</span>
    </div>
  );
});

export const NODE_TYPES = { element: ElementNode, annotation: AnnotationNode, group: GroupNode } as const;
