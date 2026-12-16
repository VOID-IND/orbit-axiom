import { useMemo, useState } from "react";
import { getDiagramType, relationshipTypeOf } from "../../diagram-types/registry";
import { fragmentsOf, lifelinesOf, messagesOf, MESSAGES, renumber } from "../../diagram-types/sequence";
import { shapePath } from "../../renderers/shapes";
import { MarkerDefs, lineLabel, markersOf } from "./edges";
import { useApply, useEditor, useSnapshot } from "./EditorContext";

const COL = 190;
const HEAD_Y = 16;
const HEAD_H = 44;
const FIRST_ROW = 108;
const ROW = 46;
const LEFT = 40;

/**
 * Sequence diagrams have their own view: lifelines across, messages down in order. It reads and writes the same
 * document as the canvas. Participants are placements and messages are routes, so selection, the inspector,
 * Delete and undo all work as they do on the canvas.
 */
export function SequenceView() {
  const { doc } = useSnapshot();
  const { pageId, selection, setSelection, canWrite, notify } = useEditor();
  const { apply, operations } = useApply();
  const type = getDiagramType(doc.type);
  const lifelines = useMemo(() => lifelinesOf(doc, pageId), [doc, pageId]);
  const messages = useMemo(() => messagesOf(doc, pageId), [doc, pageId]);
  const fragments = useMemo(() => fragmentsOf(doc, pageId), [doc, pageId]);
  const col = new Map(lifelines.map((l, i) => [l.entity.id, i]));
  const cx = (i: number) => LEFT + i * COL + COL / 2;
  const rowY = (i: number) => FIRST_ROW + i * ROW;
  const height = rowY(Math.max(messages.length, 1)) + 40;
  const width = LEFT * 2 + Math.max(1, lifelines.length) * COL + 60;

  // Activation bars: a synchronous call opens one on the receiver; the receiver's next reply closes it.
  const activations = useMemo(() => {
    const open = new Map<string, number[]>();
    const bars: Array<{ lifeline: string; from: number; to: number; depth: number }> = [];
    messages.forEach((m, i) => {
      const { source, target } = m.rel;
      if (m.rel.type === "sync" && source.entityId !== target.entityId) {
        open.set(target.entityId, [...(open.get(target.entityId) ?? []), i]);
      } else if (m.rel.type === "reply") {
        const stack = open.get(source.entityId);
        const from = stack?.pop();
        if (from !== undefined) bars.push({ lifeline: source.entityId, from, to: i, depth: stack!.length });
      }
    });
    for (const [lifeline, stack] of open) stack.forEach((from, depth) => bars.push({ lifeline, from, to: messages.length - 1, depth }));
    return bars;
  }, [messages]);

  const selectedMsg = messages.findIndex((m) => selection.edges.includes(m.routeId));
  const selectedLife = lifelines.findIndex((l) => selection.nodes.includes(l.placementId));

  function moveMessage(i: number, step: number) {
    const j = i + step;
    if (j < 0 || j >= messages.length) return;
    const order = messages.map((m) => m.rel.id);
    [order[i], order[j]] = [order[j]!, order[i]!];
    apply(renumber(doc, order), step < 0 ? "Move message up" : "Move message down");
  }
  function moveLifeline(i: number, step: number) {
    const j = i + step;
    if (j < 0 || j >= lifelines.length) return;
    const a = lifelines[i]!;
    const b = lifelines[j]!;
    const ax = a.x === b.x ? b.x + step : b.x;
    apply([{ op: "placement.update", id: a.placementId, patch: { x: ax } }, { op: "placement.update", id: b.placementId, patch: { x: a.x } }], "Reorder participants");
  }

  const [draft, setDraft] = useState({ from: "", to: "", kind: "sync", label: "" });
  const fromId = draft.from && col.has(draft.from) ? draft.from : lifelines[0]?.entity.id ?? "";
  const toId = draft.to && col.has(draft.to) ? draft.to : (lifelines[1] ?? lifelines[0])?.entity.id ?? "";
  function addMessage() {
    if (!fromId || !toId) return notify("Add a participant first.", "info");
    // Insert after the selected message, else at the end. Later messages shift down in the same step.
    const at = selectedMsg >= 0 ? selectedMsg + 1 : messages.length;
    const shifts = messages.flatMap((m, k) => {
      const want = k < at ? k + 1 : k + 2;
      return m.rel.attrs.order === want ? [] : [{ op: "relationship.update", id: m.rel.id, patch: { attrs: { ...m.rel.attrs, order: want } } }];
    });
    const created = operations([
      ...shifts,
      { op: "relationship.create", id: "$m", value: { type: draft.kind, source: { entityId: fromId }, target: { entityId: toId }, ...(draft.label.trim() ? { label: draft.label.trim() } : {}), attrs: { order: at + 1 } } },
      { op: "route.create", id: "$route", value: { relationshipId: "$m", pageId, routing: "straight" } },
    ], "Add message");
    if (!created) return;
    setSelection({ nodes: [], edges: [created.$route!] });
    setDraft((d) => ({ ...d, label: "" }));
  }

  if (lifelines.length === 0) {
    return (
      <div className="seq-wrap">
        <div className="canvas-empty"><p>{canWrite ? "Add participants from the library. They appear left to right." : "This page has no participants."}</p></div>
      </div>
    );
  }

  return (
    <div className="seq-wrap" onClick={(e) => { if (e.target === e.currentTarget) setSelection({ nodes: [], edges: [] }); }}
      onKeyDown={(e) => {
        if (!e.altKey) return;
        if (selectedMsg >= 0 && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); e.stopPropagation(); moveMessage(selectedMsg, e.key === "ArrowUp" ? -1 : 1); }
        if (selectedLife >= 0 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); e.stopPropagation(); moveLifeline(selectedLife, e.key === "ArrowLeft" ? -1 : 1); }
      }}>
      <MarkerDefs />
      {canWrite && (
        <form className="seq-bar" onSubmit={(e) => { e.preventDefault(); addMessage(); }} aria-label="Add a message">
          <select className="input" aria-label="From" value={fromId} onChange={(e) => setDraft({ ...draft, from: e.target.value })}>
            {lifelines.map((l) => <option key={l.entity.id} value={l.entity.id}>{l.entity.name}</option>)}
          </select>
          <span className="muted small" aria-hidden="true">to</span>
          <select className="input" aria-label="To" value={toId} onChange={(e) => setDraft({ ...draft, to: e.target.value })}>
            {lifelines.map((l) => <option key={l.entity.id} value={l.entity.id}>{l.entity.name}</option>)}
          </select>
          <select className="input" aria-label="Message kind" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
            {MESSAGES.map((k) => <option key={k} value={k}>{type && relationshipTypeOf(type, k)?.name}</option>)}
          </select>
          <input className="input" aria-label="Message label" placeholder="Label" maxLength={200} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
          <button type="submit" className="btn small-btn">{selectedMsg >= 0 ? "Insert after selected" : "Add message"}</button>
          {selectedMsg >= 0 && <>
            <button type="button" className="btn small-btn" onClick={() => moveMessage(selectedMsg, -1)} disabled={selectedMsg === 0} title="Alt+Up">Move up</button>
            <button type="button" className="btn small-btn" onClick={() => moveMessage(selectedMsg, 1)} disabled={selectedMsg === messages.length - 1} title="Alt+Down">Move down</button>
          </>}
          {selectedLife >= 0 && <>
            <button type="button" className="btn small-btn" onClick={() => moveLifeline(selectedLife, -1)} disabled={selectedLife === 0} title="Alt+Left">Move left</button>
            <button type="button" className="btn small-btn" onClick={() => moveLifeline(selectedLife, 1)} disabled={selectedLife === lifelines.length - 1} title="Alt+Right">Move right</button>
          </>}
        </form>
      )}
      <svg className="seq" width={width} height={height} role="group" aria-label={`Sequence with ${lifelines.length} participants and ${messages.length} messages`}>
        {fragments.map((f) => {
          const inRange = messages.slice(Math.max(0, f.from - 1), Math.max(0, f.to));
          const cols = inRange.flatMap((m) => [col.get(m.rel.source.entityId) ?? 0, col.get(m.rel.target.entityId) ?? 0]);
          const c0 = cols.length ? Math.min(...cols) : 0;
          const c1 = cols.length ? Math.max(...cols) : lifelines.length - 1;
          const x = cx(c0) - COL / 2 + 12;
          const y = rowY(f.from - 1) - 30;
          const w = cx(c1) - cx(c0) + COL - 24;
          const h = rowY(f.to - 1) - rowY(f.from - 1) + 46;
          const selected = selection.nodes.includes(f.placementId);
          const elseY = f.kind === "alt" && f.elseFrom > f.from && f.elseFrom <= f.to ? rowY(f.elseFrom - 1) - 24 : null;
          return (
            <g key={f.entity.id} className={`seq-fragment${selected ? " is-selected" : ""}`} onClick={() => setSelection({ nodes: [f.placementId], edges: [] })} role="button" tabIndex={0}
              aria-label={`${f.kind} fragment ${f.condition}`} onKeyDown={(e) => { if (e.key === "Enter") setSelection({ nodes: [f.placementId], edges: [] }); }}>
              <rect x={x} y={y} width={w} height={h} />
              <path d={`M${x} ${y + 18}H${x + 42}L${x + 50} ${y + 10}V${y}`} />
              <text x={x + 6} y={y + 13} className="seq-frag-kind">{f.kind}</text>
              {f.condition && <text x={x + 58} y={y + 13} className="seq-frag-guard">[{f.condition}]</text>}
              {elseY !== null && <>
                <line x1={x} x2={x + w} y1={elseY} y2={elseY} strokeDasharray="6 4" />
                <text x={x + 8} y={elseY + 13} className="seq-frag-guard">[{typeof f.entity.attrs.elseCondition === "string" && f.entity.attrs.elseCondition ? f.entity.attrs.elseCondition : "else"}]</text>
              </>}
            </g>
          );
        })}
        {lifelines.map((l, i) => {
          const x = cx(i);
          const selected = selection.nodes.includes(l.placementId);
          const def = type?.nodeTypes.find((n) => n.id === l.entity.type);
          return (
            <g key={l.entity.id} className={`seq-life${selected ? " is-selected" : ""}`}>
              <line x1={x} x2={x} y1={HEAD_Y + HEAD_H} y2={height - 16} className="seq-lifeline" />
              <g role="button" tabIndex={0} aria-label={`Participant ${l.entity.name}`} aria-pressed={selected} onClick={(e) => { e.stopPropagation(); setSelection({ nodes: [l.placementId], edges: [] }); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelection({ nodes: [l.placementId], edges: [] }); } }}>
                {l.entity.type === "actor"
                  ? <g transform={`translate(${x - 14}, ${HEAD_Y - 8})`}><path d={shapePath("actor", 28, 36)} className="seq-head-outline" /></g>
                  : <g transform={`translate(${x - 70}, ${HEAD_Y})`}><path d={shapePath(def?.shape ?? "rect", 140, HEAD_H)} className="seq-head" /></g>}
                <text x={x} y={l.entity.type === "actor" ? HEAD_Y + 42 : HEAD_Y + HEAD_H / 2 + 4} textAnchor="middle" className="seq-head-text">{l.entity.name.slice(0, 22)}</text>
                {def?.badge && <text x={x + 64} y={HEAD_Y + 11} textAnchor="end" className="seq-badge">{def.badge}</text>}
              </g>
            </g>
          );
        })}
        {activations.map((a, i) => {
          const c = col.get(a.lifeline);
          if (c === undefined) return null;
          return <rect key={i} className="seq-activation" x={cx(c) - 5 + a.depth * 5} y={rowY(a.from) + 2} width={10} height={Math.max(12, rowY(a.to) - rowY(a.from) - 4)} />;
        })}
        {messages.map((m, i) => {
          const a = col.get(m.rel.source.entityId);
          const b = col.get(m.rel.target.entityId);
          if (a === undefined || b === undefined) return null;
          const def = type ? relationshipTypeOf(type, m.rel.type) : undefined;
          const route = doc.routes[m.routeId]!;
          const { end } = markersOf(route, m.rel, def);
          const y = rowY(i);
          const selected = selection.edges.includes(m.routeId);
          const label = lineLabel(m.rel, def);
          const x1 = cx(a) + (b >= a ? 5 : -5);
          const x2 = cx(b) + (b > a ? -5 : 5);
          const path = a === b ? `M${cx(a) + 5} ${y - 8}H${cx(a) + 52}V${y + 10}H${cx(a) + 7}` : `M${x1} ${y}H${x2}`;
          return (
            <g key={m.rel.id} className={`seq-msg${selected ? " is-selected" : ""}`} role="button" tabIndex={0}
              aria-label={`Message ${i + 1}: ${doc.entities[m.rel.source.entityId]?.name} to ${doc.entities[m.rel.target.entityId]?.name}${label ? `, ${label}` : ""}`}
              onClick={(e) => { e.stopPropagation(); setSelection({ nodes: [], edges: [m.routeId] }); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelection({ nodes: [], edges: [m.routeId] }); } }}>
              <path d={path} className="seq-hit" />
              <path d={path} className="seq-line" strokeDasharray={def?.line === "dashed" ? "6 4" : undefined} markerEnd={end && end !== "none" ? `url(#ax-m-${end})` : undefined} />
              <text x={a === b ? cx(a) + 58 : (cx(a) + cx(b)) / 2} y={y - 7} textAnchor={a === b ? "start" : "middle"} className="seq-label">
                <tspan className="seq-num">{i + 1}. </tspan>{(label ?? "").slice(0, 60)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
