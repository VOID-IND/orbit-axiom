import { memo } from "react";
import { NodeResizer, type NodeProps } from "@xyflow/react";
import type { Chart, Dataset } from "../../core/schema/document";
import { specOf } from "../../diagram-types/charts";
import { chartModel, DASHES, formatNumber } from "../../renderers/charts";
import { useApply, useEditor } from "./EditorContext";

/** Draws a chart model. Text is rendered as SVG text nodes, never as markup. */
export function ChartSvg({ chart, dataset, w, h }: { chart: Chart; dataset?: Dataset; w: number; h: number }) {
  const m = chartModel(specOf(chart), dataset, w, h);
  const summary = `${chart.title ?? "Chart"}: ${specOf(chart).kind} chart of ${dataset?.name ?? "no dataset"}`;
  return (
    <svg className="ax-chart" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={summary}>
      {m.empty ? <text x={w / 2} y={h / 2} textAnchor="middle" className="ax-chart-empty">{m.empty}</text> : null}
      {m.legend.length > 0 && (
        <g className="ax-chart-legend">
          {m.legend.map((name, i) => (
            <g key={name} transform={`translate(${m.plot.x + i * 96}, 8)`}>
              <line x1={0} x2={16} y1={0} y2={0} className={`tone-${i % 6}`} strokeDasharray={DASHES[i % 6]} strokeWidth={2} />
              <text x={20} y={3}>{name.slice(0, 12)}</text>
            </g>
          ))}
        </g>
      )}
      {m.yTicks.map((t, i) => (
        <g key={`y${i}`}>
          <line x1={m.plot.x} x2={m.plot.x + m.plot.w} y1={t.y} y2={t.y} className="ax-chart-grid" />
          <text x={m.plot.x - 6} y={t.y + 3} textAnchor="end" className="ax-chart-tick">{t.label}</text>
        </g>
      ))}
      {m.xTicks.map((t, i) => t.label && <text key={`x${i}`} x={t.x} y={m.plot.y + m.plot.h + 14} textAnchor="middle" className="ax-chart-tick">{t.label}</text>)}
      {m.xLabel && <text x={m.plot.x + m.plot.w / 2} y={h - 4} textAnchor="middle" className="ax-chart-tick">{m.xLabel}</text>}
      {m.series.map((s) => (
        <g key={s.name}>
          {s.area && <path d={s.area} className={`ax-chart-area tone-${s.tone}`} />}
          {s.line && <path d={s.line} className={`ax-chart-line tone-${s.tone}`} strokeDasharray={DASHES[s.tone]} />}
          {s.bars?.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} className={`ax-chart-bar tone-${s.tone}`}><title>{`${s.name}, ${b.category}: ${formatNumber(b.value)}`}</title></rect>)}
          {(s.line === undefined || (s.points?.length ?? 0) < 40) && s.points?.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={s.line === undefined ? 3.5 : 2.5} className={`ax-chart-point tone-${s.tone}`}><title>{`${s.name}, ${p.label}: ${formatNumber(p.value)}`}</title></circle>)}
        </g>
      ))}
      {m.slices.map((sl, i) => (
        <g key={i}>
          <path d={sl.path} className={`ax-chart-slice tone-${sl.tone}`}><title>{`${sl.label}: ${formatNumber(sl.value)} (${Math.round(sl.share * 100)}%)`}</title></path>
          {sl.share >= 0.05 && <text x={sl.lx} y={sl.ly + 3} textAnchor={sl.lx < w / 2 ? "end" : "start"} className="ax-chart-tick">{sl.label.slice(0, 12)} {Math.round(sl.share * 100)}%</text>}
        </g>
      ))}
      {!m.empty && m.slices.length === 0 && <line x1={m.plot.x} x2={m.plot.x + m.plot.w} y1={m.plot.y + m.plot.h} y2={m.plot.y + m.plot.h} className="ax-chart-axis" />}
    </svg>
  );
}

export interface ChartData extends Record<string, unknown> {
  chart: Chart;
  dataset?: Dataset;
  locked: boolean;
}

export const ChartNode = memo(function ChartNode({ data, selected, width, height }: NodeProps & { data: ChartData }) {
  const { canWrite } = useEditor();
  const { apply } = useApply();
  const { chart, dataset, locked } = data;
  const w = width ?? chart.w;
  const h = height ?? chart.h;
  const titleH = chart.title ? 24 : 0;
  return (
    <div className={`ax-chart-node${selected ? " is-selected" : ""}`} style={{ width: w, height: h }}>
      {canWrite && !locked && <NodeResizer isVisible={selected} minWidth={160} minHeight={120} lineClassName="ax-resize-line" handleClassName="ax-resize-handle"
        onResizeEnd={(_, p) => apply([{ op: "chart.update", id: chart.id, patch: { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.width), h: Math.round(p.height) } }], "Resize chart")} />}
      {chart.title && <div className="ax-chart-title">{chart.title}</div>}
      <ChartSvg chart={chart} dataset={dataset} w={w} h={Math.max(40, h - titleH)} />
    </div>
  );
});
