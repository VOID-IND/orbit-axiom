import type { Marker, Shape } from "../diagram-types/registry";

/**
 * SVG geometry for every shape, as path data in a w×h box. The canvas, thumbnails and the SVG exporter all use
 * these functions, so a diagram looks the same everywhere.
 */
export function shapePath(shape: Shape, w: number, h: number): string {
  const r = Math.min(8, w / 4, h / 4);
  switch (shape) {
    case "rect":
    case "table":
    case "class":
    case "text":
    case "frame":
      return `M0 0H${w}V${h}H0Z`;
    case "rounded":
      return roundedRect(w, h, r);
    case "pill":
      return roundedRect(w, h, h / 2);
    case "ellipse":
    case "circle":
      return `M${w / 2} 0A${w / 2} ${h / 2} 0 1 1 ${w / 2} ${h}A${w / 2} ${h / 2} 0 1 1 ${w / 2} 0Z`;
    case "diamond":
      return `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`;
    case "parallelogram": {
      const k = Math.min(20, w / 5);
      return `M${k} 0H${w}L${w - k} ${h}H0Z`;
    }
    case "hexagon": {
      const k = Math.min(20, w / 5);
      return `M${k} 0H${w - k}L${w} ${h / 2}L${w - k} ${h}H${k}L0 ${h / 2}Z`;
    }
    case "cylinder": {
      const e = Math.min(10, h / 5);
      return `M0 ${e}A${w / 2} ${e} 0 0 1 ${w} ${e}V${h - e}A${w / 2} ${e} 0 0 1 0 ${h - e}Z M0 ${e}A${w / 2} ${e} 0 0 0 ${w} ${e}`;
    }
    case "document": {
      const wave = Math.min(10, h / 6);
      return `M0 0H${w}V${h - wave}C${w * 0.75} ${h - wave * 2.5} ${w * 0.25} ${h + wave * 0.5} 0 ${h - wave}Z`;
    }
    case "note": {
      const f = Math.min(14, w / 5, h / 3);
      return `M0 0H${w - f}L${w} ${f}V${h}H0Z M${w - f} 0V${f}H${w}`;
    }
    case "cloud":
      return `M${w * 0.25} ${h * 0.8}C${w * 0.02} ${h * 0.8} ${w * 0.02} ${h * 0.4} ${w * 0.22} ${h * 0.42}C${w * 0.2} ${h * 0.1} ${w * 0.55} ${h * 0.05} ${w * 0.6} ${h * 0.3}C${w * 0.75} ${h * 0.12} ${w * 0.98} ${h * 0.3} ${w * 0.88} ${h * 0.5}C${w * 1.02} ${h * 0.6} ${w * 0.95} ${h * 0.82} ${w * 0.78} ${h * 0.8}Z`;
    case "queue": {
      const e = Math.min(10, w / 6);
      return `M${e} 0H${w - e}A${e} ${h / 2} 0 0 1 ${w - e} ${h}H${e}A${e} ${h / 2} 0 0 1 ${e} 0Z M${w - e} 0A${e} ${h / 2} 0 0 0 ${w - e} ${h}`;
    }
    case "actor": {
      const cx = w / 2;
      const head = Math.min(w, h) * 0.16;
      const neck = head * 2 + 2;
      return `M${cx} ${neck}V${h * 0.68} M${cx - w * 0.32} ${h * 0.4}H${cx + w * 0.32} M${cx} ${h * 0.68}L${cx - w * 0.28} ${h} M${cx} ${h * 0.68}L${cx + w * 0.28} ${h} M${cx + head} ${head + 1}A${head} ${head} 0 1 1 ${cx - head} ${head + 1}A${head} ${head} 0 1 1 ${cx + head} ${head + 1}Z`;
    }
  }
}

function roundedRect(w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${rr} 0H${w - rr}Q${w} 0 ${w} ${rr}V${h - rr}Q${w} ${h} ${w - rr} ${h}H${rr}Q0 ${h} 0 ${h - rr}V${rr}Q0 0 ${rr} 0Z`;
}

/** Shapes whose outline is a stroke-only figure (no fill behind the label). */
export const OPEN_SHAPES: ReadonlySet<Shape> = new Set(["actor", "text"]);

/** Marker definitions, drawn pointing right at the line end. ids are `ax-m-<name>`. */
export const MARKERS: Record<Exclude<Marker, "none">, { path: string; fill: boolean; w: number; h: number; refX: number }> = {
  arrow: { path: "M0 0L10 5L0 10Z", fill: true, w: 10, h: 10, refX: 10 },
  open: { path: "M0 0L10 5L0 10", fill: false, w: 10, h: 10, refX: 10 },
  triangle: { path: "M0 0L12 6L0 12Z", fill: false, w: 12, h: 12, refX: 12 },
  diamond: { path: "M0 5L7 0L14 5L7 10Z", fill: false, w: 14, h: 10, refX: 14 },
  "diamond-filled": { path: "M0 5L7 0L14 5L7 10Z", fill: true, w: 14, h: 10, refX: 14 },
  circle: { path: "M1 5A4 4 0 1 1 9 5A4 4 0 1 1 1 5Z", fill: false, w: 10, h: 10, refX: 10 },
  "crow-one": { path: "M10 0V12 M6 0V12 M0 6H14", fill: false, w: 14, h: 12, refX: 14 },
  "crow-many": { path: "M14 0L0 6L14 12 M0 6H14 M6 0V12", fill: false, w: 14, h: 12, refX: 14 },
  "crow-zero-one": { path: "M12 0V12 M0 6H16 M2 6A3 3 0 1 1 8 6A3 3 0 1 1 2 6Z", fill: false, w: 16, h: 12, refX: 16 },
  "crow-zero-many": { path: "M16 0L6 6L16 12 M0 6H16 M0 6A3 3 0 1 1 6 6A3 3 0 1 1 0 6Z", fill: false, w: 16, h: 12, refX: 16 },
};

export const markerId = (m: Marker | undefined): string | undefined => (m && m !== "none" ? `ax-m-${m}` : undefined);
