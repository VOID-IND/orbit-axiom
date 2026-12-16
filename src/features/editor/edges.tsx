import { memo } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, getStraightPath, type EdgeProps } from "@xyflow/react";
import type { Relationship, Route } from "../../core/schema/document";
import type { Marker, RelationshipTypeDef } from "../../diagram-types/registry";
import { MARKERS, markerId } from "../../renderers/shapes";

export interface RouteData extends Record<string, unknown> {
  route: Route;
  relationship: Relationship;
  def?: RelationshipTypeDef;
  issues: number;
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
  const [path, x, y] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 6, offset: 20 });
  return [path, x, y];
}

const DASH = { solid: undefined, dashed: "6 4", dotted: "1.5 3" } as const;

/** Markers declared by the route's style win over the relationship type's defaults. */
export function markersOf(route: Route, rel: Relationship, def?: RelationshipTypeDef): { start?: Marker; end?: Marker } {
  const end: Marker | undefined = route.style.arrowEnd ?? (rel.direction === "none" ? "none" : def?.markerEnd ?? "arrow");
  const start: Marker | undefined = route.style.arrowStart ?? (rel.direction === "both" ? def?.markerEnd ?? "arrow" : def?.markerStart);
  return { start, end };
}

export const RouteEdge = memo(function RouteEdge(props: EdgeProps & { data: RouteData }) {
  const { data, selected, id } = props;
  const { route, relationship, def, issues } = data;
  const [path, lx, ly] = pathFor(props, route);
  const { start, end } = markersOf(route, relationship, def);
  const line = route.style.strokeStyle ?? def?.line ?? "solid";
  const label = relationship.label ?? (typeof relationship.attrs.label === "string" ? relationship.attrs.label : undefined);
  const card = [relationship.attrs.sourceCardinality, relationship.attrs.targetCardinality].filter((c) => typeof c === "string") as string[];
  return (
    <>
      <BaseEdge id={id} path={path} interactionWidth={16}
        markerStart={start && start !== "none" ? `url(#${markerId(start)}-start)` : undefined}
        markerEnd={end && end !== "none" ? `url(#${markerId(end)})` : undefined}
        className={`ax-edge${selected ? " is-selected" : ""}${issues ? " has-issue" : ""}`}
        style={{ strokeDasharray: DASH[line], stroke: route.style.stroke, strokeWidth: route.style.strokeWidth }} />
      {(label || card.length > 0) && (
        <EdgeLabelRenderer>
          {label && <div className={`ax-edge-label nodrag nopan${selected ? " is-selected" : ""}`} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>{label}</div>}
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
        {Object.entries(MARKERS).map(([name, m]) => (
          [false, true].map((startSide) => (
            <marker key={`${name}-${startSide}`} id={`ax-m-${name}${startSide ? "-start" : ""}`} viewBox={`0 0 ${m.w} ${m.h}`}
              refX={m.refX} refY={m.h / 2} markerWidth={m.w} markerHeight={m.h} markerUnits="userSpaceOnUse"
              orient={startSide ? "auto-start-reverse" : "auto"}>
              <path d={m.path} className={m.fill ? "ax-marker filled" : "ax-marker"} />
            </marker>
          ))
        ))}
      </defs>
    </svg>
  );
}
