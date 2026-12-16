import type { AxiomDocument, Point } from "../core/schema/document";
import { getDiagramType } from "../diagram-types/registry";
import { lifelinesOf, messagesOf } from "../diagram-types/sequence";
import { specOf } from "../diagram-types/charts";
import { shapePath } from "../renderers/shapes";
import { chartModel } from "../renderers/charts";
import { compartmentsOf } from "../features/editor/compartments";
import { xml } from "./exchange";

const text = (x: number, y: number, label: string, size = 13) =>
  `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" fill="#151515" stroke="none">${xml(label)}</text>`;
const line = (a: Point, b: Point, label: string, waypoints: Point[] = [], arrow = true) => {
  const pts = [a, ...waypoints, b];
  const mid = pts[Math.floor(pts.length / 2)]!,
    prev = pts[Math.floor(pts.length / 2) - 1]!;
  return (
    `<polyline points="${pts.map((p) => p.x + "," + p.y).join(" ")}" fill="none" stroke="#555" ${
      arrow ? 'marker-end="url(#end)"' : ""
    }/>` + text((mid.x + prev.x) / 2, (mid.y + prev.y) / 2 - 6, label, 11)
  );
};
const tone = (i: number) => `hsl(0,0%,${20 + i * 11}%)`;
export function pageSvg(doc: AxiomDocument, pageId: string) {
  const layers = new Set(doc.layers.filter((l) => l.visible && l.pageId === pageId).map((l) => l.id));
  const visible = (p: { layerId: string }) => layers.has(p.layerId);
  const nodes = Object.values(doc.placements)
    .filter(visible)
    .sort((a, b) => a.z - b.z);
  const charts = Object.values(doc.charts).filter(visible);
  const notes = Object.values(doc.annotations).filter(visible);
  const type = getDiagramType(doc.type);
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function include(p: Point, w = 0, h = 0) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x + w);
    bottom = Math.max(bottom, p.y + h);
  }
  const parts: string[] = [];
  if (doc.type === "sequence") {
    const lifelines = lifelinesOf(doc, pageId).filter((l) => visible(doc.placements[l.placementId]!));
    const messages = messagesOf(doc, pageId).filter((m) => visible(doc.routes[m.routeId]!));
    const centers = new Map<string, number>();
    if (lifelines.length) include({ x: 0, y: 0 }, lifelines.length * 220 + 80, 120 + messages.length * 62);
    lifelines.forEach(({ entity }, i) => {
      const px = i * 220 + 100;
      centers.set(entity.id, px);
      parts.push(
        `<rect x="${
          px - 95
        }" y="0" width="190" height="46" fill="white" stroke="#333"/><path d="M${px} 46V${bottom}" stroke="#777" stroke-dasharray="5 5"/>`,
        text(px, 28, entity.name)
      );
    });
    messages.forEach(({ rel }, i) => {
      const a = centers.get(rel.source.entityId),
        b = centers.get(rel.target.entityId),
        top = 92 + i * 62;
      if (a !== undefined && b !== undefined)
        parts.push(
          line(
            { x: a, y: top },
            { x: b, y: top + (a === b ? 24 : 0) },
            rel.label ?? "",
            a === b
              ? [
                  { x: a + 80, y: top },
                  { x: a + 80, y: top + 24 },
                ]
              : []
          )
        );
    });
  } else {
    const centers = new Map(nodes.map((p) => [p.entityId, { x: p.x + p.w / 2, y: p.y + p.h / 2, w: p.w, h: p.h }]));
    for (const p of [...nodes, ...charts, ...notes]) include(p, p.w, p.h);
    for (const route of Object.values(doc.routes).filter(visible)) {
      const r = doc.relationships[route.relationshipId]!,
        a = centers.get(r.source.entityId),
        b = centers.get(r.target.entityId);
      if (!a || !b) continue;
      const via = route.waypoints.length
        ? route.waypoints
        : a === b
        ? [
            { x: a.x + a.w, y: a.y },
            { x: a.x + a.w, y: a.y - a.h },
            { x: a.x, y: a.y - a.h },
          ]
        : [];
      via.forEach((p) => include(p));
      const clip = (p: typeof a, q: Point) => {
        const dx = q.x - p.x,
          dy = q.y - p.y,
          t = Math.max((Math.abs(dx) * 2) / p.w, (Math.abs(dy) * 2) / p.h, 1);
        return { x: p.x + dx / t, y: p.y + dy / t };
      };
      parts.push(line(clip(a, via[0] ?? b), clip(b, via.at(-1) ?? a), r.label ?? "", via, r.direction !== "none"));
    }
    for (const p of nodes) {
      const e = doc.entities[p.entityId]!,
        def = type?.nodeTypes.find((n) => n.id === e.type);
      const rows = compartmentsOf(e, def)?.sections.flat() ?? [];
      const figure = def?.figure?.(e);
      parts.push(
        `<g transform="translate(${p.x} ${p.y}) rotate(${p.rotation ?? 0} ${p.w / 2} ${p.h / 2})"><path d="${shapePath(
          def?.shape ?? "rect",
          p.w,
          p.h
        )}" stroke="#333" fill="#fafafa"/>`,
        text(
          p.w / 2,
          rows.length || figure ? 21 : p.h / 2 + 5,
          e.name,
          Math.max(7, Math.min(14, (p.w * 1.55) / e.name.length))
        )
      );
      rows
        .slice(0, Math.max(0, Math.floor((p.h - 24) / 16)))
        .forEach((r, i) => parts.push(text(p.w / 2, 40 + i * 16, r.text + " " + (r.detail ?? ""), 11)));
      if (figure) parts.push(text(p.w / 2, 50, figure.value, 21));
      parts.push("</g>");
    }
    for (const n of notes) {
      parts.push(
        n.kind === "line"
          ? line(n, { x: n.x + n.w, y: n.y + n.h }, "", n.points, false)
          : `<path transform="translate(${n.x} ${n.y})" d="${shapePath(
              n.kind === "ellipse" ? "ellipse" : "rect",
              n.w,
              n.h
            )}" fill="none" stroke="${n.kind === "text" ? "none" : "#555"}"/>`,
        text(n.x + n.w / 2, n.y + n.h / 2, n.text ?? "")
      );
    }
    for (const c of charts) {
      const m = chartModel(specOf(c), doc.datasets[c.datasetId], c.w, c.h - 24);
      parts.push(`<g transform="translate(${c.x} ${c.y + 24})">`, text(c.w / 2, -7, c.title ?? ""));
      if (m.empty) parts.push(text(c.w / 2, c.h / 2, m.empty));
      for (const t of m.yTicks)
        parts.push(text(18, t.y, t.label, 10), `<path d="M${m.plot.x} ${t.y}h${m.plot.w}" stroke="#ddd"/>`);
      for (const t of m.xTicks) if (t.label) parts.push(text(t.x, m.plot.y + m.plot.h + 16, t.label, 10));
      m.legend.forEach((l, i) => parts.push(text(80 + i * 100, 9, l, 10)));
      for (const s of m.series) {
        const fill = tone(s.tone);
        for (const b of s.bars ?? [])
          parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${fill}"/>`);
        if (s.area) parts.push(`<path d="${s.area}" fill="${fill}" opacity=".3"/>`);
        if (s.line) parts.push(`<path d="${s.line}" fill="none" stroke="${fill}" stroke-width="2"/>`);
        for (const p of s.points ?? []) parts.push(`<circle cx="${p.x}" cy="${p.y}" r="2" fill="${fill}"/>`);
      }
      for (const s of m.slices)
        parts.push(`<path d="${s.path}" fill="${tone(s.tone)}"/>`, text(s.lx, s.ly, s.label, 10));
      parts.push("</g>");
    }
  }
  if (!Number.isFinite(x)) throw new Error("The current page has no visible content.");
  const w = right - x + 96,
    h = bottom - y + 96;
  const zoom = Math.min(2, 4096 / w, 4096 / h, Math.sqrt(12000000 / (w * h)));
  const width = Math.max(1, Math.ceil(w * zoom)),
    height = Math.max(1, Math.ceil(h * zoom));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x - 48} ${
    y - 48
  } ${w} ${h}" font-family="sans-serif"><title>${xml(
    doc.title
  )}</title><defs><marker id="end" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L10 5L0 10Z"/></marker></defs><rect x="${
    x - 48
  }" y="${y - 48}" width="${w}" height="${h}" fill="white"/>${parts.join("")}</svg>`;
  if (svg.length > 8 * 1024 * 1024) throw new Error("Page exceeds the export budget.");
  return { svg, width, height };
}

/** One page, using the browser's JPEG encoder. Byte offsets include the binary image stream. */
export function pdf(bytes: ArrayBuffer, w: number, h: number) {
  const chunks: BlobPart[] = [],
    offsets: number[] = [];
  let length = 0;
  const push = (v: string | ArrayBuffer) => {
    chunks.push(v);
    length += typeof v === "string" ? v.length : v.byteLength;
  };
  const obj = (id: number, s: string) => {
    offsets.push(length);
    push(id + " 0 obj\n" + s + "\nendobj\n");
  };
  push("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>`
  );
  const ops = `q ${w} 0 0 ${h} 0 0 cm /Im Do Q\n`;
  obj(4, `<< /Length ${ops.length} >>\nstream\n${ops}endstream`);
  offsets.push(length);
  push(
    `5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.byteLength} >>\nstream\n`
  );
  push(bytes);
  push("\nendstream\nendobj\n");
  const start = length;
  push("xref\n0 6\n0000000000 65535 f \n");
  for (const offset of offsets) push(String(offset).padStart(10, "0") + " 00000 n \n");
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks, { type: "application/pdf" });
}
export async function picture(page: ReturnType<typeof pageSvg>, format: "svg" | "pdf" | "jpg" | "png") {
  const source = new Blob([page.svg], { type: "image/svg+xml" });
  if (format === "svg") return source;
  const image = new Image(),
    url = URL.createObjectURL(source);
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = page.width;
    canvas.height = page.height;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    const blob = await new Promise<Blob>((ok, no) =>
      canvas.toBlob(
        (b) => (b ? ok(b) : no(new Error("Image encoding failed."))),
        format === "png" ? "image/png" : "image/jpeg",
        0.94
      )
    );
    return format === "pdf" ? pdf(await blob.arrayBuffer(), page.width, page.height) : blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
