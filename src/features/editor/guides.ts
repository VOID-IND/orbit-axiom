import type { Node } from "@xyflow/react";

export interface Guides {
  x?: number;
  y?: number;
}
/** Compare edges and centres in flow coordinates, independent of the current zoom. */
export function guidesFor(moving: Node, nodes: Node[], zoom: number): Guides {
  const lines: Guides = {};
  for (const axis of ["x", "y"] as const) {
    const size = axis === "x" ? "width" : "height";
    let distance = 4 / zoom;
    const length = moving[size] ?? 0;
    for (const other of nodes) {
      if (other.id === moving.id || other.selected || other.hidden || other.type === "group") continue;
      for (const fraction of [0, 0.5, 1]) {
        const position = other.position[axis] + fraction * (other[size] ?? 0);
        const delta = Math.abs(position - moving.position[axis] - fraction * length);
        if (delta < distance) {
          lines[axis] = position;
          distance = delta;
        }
      }
    }
  }
  return lines;
}
