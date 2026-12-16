import { useApply } from "./EditorContext";
import { useReactFlow } from "@xyflow/react";
import { memo, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  type EdgeProps,
} from "@xyflow/react";
import type { Point, Relationship, Route } from "../../core/schema/document";
import type { Marker, RelationshipTypeDef } from "../../diagram-types/registry";
import { MARKERS, markerId } from "../../renderers/shapes";

export interface RouteData extends Record<string, unknown> {
  route: Route;
  relationship: Relationship;
  def?: RelationshipTypeDef;
  issues: number;
  editable: boolean;
}

function pathFor(props: EdgeProps, route: Route): [string, number, number] {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = props;
  if (route.waypoints.length > 0) {
    const points = [{ x: sourceX, y: sourceY }, ...route.waypoints, { x: targetX, y: targetY }];
    const mid = points[Math.floor(points.length / 2)]!;
    return [`M${points.map((p) => `${p.x} ${p.y}`).join("L")}`, mid.x, mid.y];
  }
  if (route.routing === "straight") {
    const [path, x, y] = getStraightPath({ sourceX, sourceY, targetX, targetY });
    return [path, x, y];
  }
  if (route.routing === "curved") {
    const [path, x, y] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
    return [path, x, y];
  }
  const [path, x, y] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 6,
    offset: 20,
  });
  return [path, x, y];
}

const DASH = { solid: undefined, dashed: "6 4", dotted: "1.5 3" } as const;

/** Markers declared by the route's style win over the relationship type's defaults. */
export function markersOf(
  route: Route,
  rel: Relationship,
  def?: RelationshipTypeDef
): { start?: Marker; end?: Marker } {
  const fromAttrs = def?.markersFromAttrs?.(rel.attrs) ?? {};
  const end: Marker | undefined =
    route.style.arrowEnd ?? fromAttrs.end ?? (rel.direction === "none" ? "none" : def?.markerEnd ?? "arrow");
  const start: Marker | undefined =
    route.style.arrowStart ??
    fromAttrs.start ??
    (rel.direction === "both" ? def?.markerEnd ?? "arrow" : def?.markerStart);
  return { start, end };
}

/** The text on a line: «stereotype», then the label, else a type-specific fallback such as a flow condition. */
export function lineLabel(rel: Relationship, def?: RelationshipTypeDef): string | undefined {
  const text =
    rel.label ??
    (typeof rel.attrs.label === "string" && rel.attrs.label
      ? rel.attrs.label
      : typeof rel.attrs.condition === "string" && rel.attrs.condition
      ? `[${rel.attrs.condition}]`
      : undefined);
  const parts = [def?.stereotype ? `«${def.stereotype}»` : "", text ?? ""].filter(Boolean);
  return parts.length ? parts.join(" ") : undefined;
}

/** A point `distance` along the straight line from (x1, y1) towards (x2, y2), pushed sideways by `side`. */
function near(x1: number, y1: number, x2: number, y2: number, distance: number, side: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  return { x: x1 + (dx / len) * distance - (dy / len) * side, y: y1 + (dy / len) * distance + (dx / len) * side };
}

/** Preview freely while dragging. Persist a single undoable route command on release. */
function Bends({
  route,
  sourceX,
  sourceY,
  targetX,
  targetY,
}: {
  route: Route;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
}) {
  const flow = useReactFlow();
  const { apply } = useApply();
  const [drag, setDrag] = useState<{ key: string; point: Point }>();
  const a = { x: sourceX, y: sourceY },
    b = { x: targetX, y: targetY };
  const all = [a, ...route.waypoints, b];
  function handle(point: Point, index: number, add: boolean) {
    const key = (add ? "add" : "move") + index;
    const p = drag?.key === key ? drag.point : point;
    const update = (value?: Point, keyboard = true) => {
      const focusKey = route.id + ":" + (value ? "move" : "add") + index;
      const next = route.waypoints.slice();
      next.splice(index, add ? 0 : 1, ...(value ? [value] : []));
      if (apply([{ op: "route.update", id: route.id, patch: { waypoints: next } }], "Edit waypoint") && keyboard) {
        // XYFlow can temporarily unmount visible edges while measuring nodes.
        // Carry the requested focus through the current render and measurement pass.
        const selector = `[data-waypoint="${CSS.escape(focusKey)}"]`;
        const restore = () => {
          if (document.activeElement === document.body || document.activeElement?.classList.contains("ax-bend"))
            document.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
        };
        const observer = new MutationObserver(restore);
        observer.observe(document.querySelector(".react-flow__edgelabel-renderer") ?? document.body, {
          childList: true,
        });
        queueMicrotask(restore);
        requestAnimationFrame(() => requestAnimationFrame(() => observer.disconnect()));
      }
    };
    const position = (event: React.PointerEvent) => flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    return (
      <button
        key={key}
        data-waypoint={route.id + ":" + key}
        className="ax-bend nodrag nopan"
        type="button"
        style={{ left: p.x, top: p.y }}
        aria-label={add ? "Add waypoint " + (index + 1) : "Move waypoint " + (index + 1)}
        title={add ? "Drag to add a bend or press Enter" : "Drag or use arrows to move. Delete removes this bend."}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ key, point });
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setDrag({ key, point: position(e) });
        }}
        onPointerCancel={() => setDrag(undefined)}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            setDrag(undefined);
            update(position(e), false);
          }
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          const { x, y } = point,
            step = e.shiftKey ? 10 : 1;
          if (add && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            update(point);
          }
          if (add) return;
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            update();
            return;
          }
          if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
            e.preventDefault();
            update({
              x: x + step * (Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft")),
              y: y + step * (Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp")),
            });
          }
        }}
      >
        {add ? "+" : "•"}
      </button>
    );
  }
  return (
    <EdgeLabelRenderer>
      {route.waypoints.length < 32 &&
        all.slice(1).map((end, i) => handle({ x: (all[i]!.x + end.x) / 2, y: (all[i]!.y + end.y) / 2 }, i, true))}
      {route.waypoints.map((point, i) => handle(point, i, false))}
    </EdgeLabelRenderer>
  );
}

export const RouteEdge = memo(function RouteEdge(props: EdgeProps & { data: RouteData }) {
  const { data, selected, id } = props;
  const { route, relationship, def, issues } = data;
  const [path, lx, ly] = pathFor(props, route);
  const { start, end } = markersOf(route, relationship, def);
  const line =
    route.style.strokeStyle ?? (def?.dashedFromAttrs?.(relationship.attrs) ? "dashed" : def?.line ?? "solid");
  const label = lineLabel(relationship, def);
  const ends = def?.endLabels?.(relationship.attrs) ?? {};
  const s = near(props.sourceX, props.sourceY, props.targetX, props.targetY, 22, -10);
  const t = near(props.targetX, props.targetY, props.sourceX, props.sourceY, 22, 10);
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        interactionWidth={16}
        markerStart={start && start !== "none" ? `url(#${markerId(start)}-start)` : undefined}
        markerEnd={end && end !== "none" ? `url(#${markerId(end)})` : undefined}
        className={`ax-edge${selected ? " is-selected" : ""}${issues ? " has-issue" : ""}`}
        style={{ strokeDasharray: DASH[line], stroke: route.style.stroke, strokeWidth: route.style.strokeWidth }}
      />
      {selected && data.editable && (
        <Bends
          route={route}
          sourceX={props.sourceX}
          sourceY={props.sourceY}
          targetX={props.targetX}
          targetY={props.targetY}
        />
      )}
      {(label || ends.source || ends.target) && (
        <EdgeLabelRenderer>
          {label && (
            <div
              className={`ax-edge-label nodrag nopan${selected ? " is-selected" : ""}`}
              style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            >
              {label}
            </div>
          )}
          {ends.source && (
            <div className="ax-end-label" style={{ transform: `translate(-50%, -50%) translate(${s.x}px, ${s.y}px)` }}>
              {ends.source}
            </div>
          )}
          {ends.target && (
            <div className="ax-end-label" style={{ transform: `translate(-50%, -50%) translate(${t.x}px, ${t.y}px)` }}>
              {ends.target}
            </div>
          )}
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const EDGE_TYPES = { route: RouteEdge } as const;

/** One SVG with every marker, in end and start orientations. Rendered once per canvas. */
export function MarkerDefs() {
  return (
    <svg className="ax-markers" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {Object.entries(MARKERS).map(([name, m]) =>
          [false, true].map((startSide) => (
            <marker
              key={`${name}-${startSide}`}
              id={`ax-m-${name}${startSide ? "-start" : ""}`}
              viewBox={`0 0 ${m.w} ${m.h}`}
              refX={m.refX}
              refY={m.h / 2}
              markerWidth={m.w}
              markerHeight={m.h}
              markerUnits="userSpaceOnUse"
              orient={startSide ? "auto-start-reverse" : "auto"}
            >
              <path d={m.path} className={m.fill ? "ax-marker filled" : "ax-marker"} />
            </marker>
          ))
        )}
      </defs>
    </svg>
  );
}
