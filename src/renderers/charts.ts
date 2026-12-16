import type { Dataset } from "../core/schema/document";
import { columnIndex, type ChartSpec } from "../diagram-types/charts";

/**
 * Chart geometry as plain data. The canvas draws it with React and the SVG exporter writes the same shapes, so a
 * chart looks identical in both. Series differ by tone (a gray ramp) and dash pattern, never by hue.
 */
export interface ChartModel {
  w: number;
  h: number;
  plot: { x: number; y: number; w: number; h: number };
  xTicks: Array<{ x: number; label: string }>;
  yTicks: Array<{ y: number; label: string }>;
  series: Array<{ name: string; tone: number; line?: string; area?: string; bars?: Array<{ x: number; y: number; w: number; h: number; value: number; category: string }>; points?: Array<{ x: number; y: number; value: number; label: string }> }>;
  slices: Array<{ path: string; label: string; value: number; share: number; tone: number; lx: number; ly: number }>;
  legend: string[];
  /** Why nothing is drawn, when the data cannot be charted. */
  empty?: string;
  xLabel?: string;
  yLabel?: string;
}

export const TONES = 6;
export const DASHES = [undefined, "6 3", "2 3", "8 3 2 3", "4 4", "1 2"] as const;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Compact number labels: 1200 → 1.2k. */
export function formatNumber(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(n / 1e3).toFixed(1)}k`;
  return Number.isInteger(n) ? String(n) : String(+n.toFixed(2));
}

/** Rounded tick values that cover [min, max] with about `count` steps. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) { const pad = Math.abs(min) || 1; min -= pad; max += pad; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 0.5 && out.length < 50; v += step) out.push(+v.toFixed(10));
  return out;
}

/** Transform a derived copy. The source dataset and other views stay unchanged. */
export function chartData(spec:ChartSpec,dataset:Dataset): Dataset {
  const x=columnIndex(dataset,spec.x);
  const series=[...new Set(spec.y.map(y=>columnIndex(dataset,y)).filter(i=>i>=0))];
  const filter=spec.filter?.trim().toLowerCase();
  let rows=filter?dataset.rows.filter(row=>String(row[x]??"").toLowerCase().includes(filter)):dataset.rows.slice();
  if(spec.aggregate){
    const groups=new Map<unknown,Dataset["rows"]>();
    for(const row of rows){
      let group=groups.get(row[x]);
      if(!group){group=[];groups.set(row[x],group);}
      group.push(row);
    }
    rows=Array.from(groups.values(),group=>{
      const row=group[0]!.slice();
      for(const col of series){
        const values=group.map(r=>r[col]).filter(isNum);
        row[col]=values.length?values.reduce((n,v)=>n+v,0)/(spec.aggregate==="mean"?values.length:1):null;
      }
      return row;
    });
  }
  const key=series[0];
  if(spec.sort&&key!==undefined)rows.sort((a,b)=>(Number(a[key])-Number(b[key]))*(spec.sort==="asc"?1:-1));
  return {...dataset,rows};
}

export function chartModel(spec: ChartSpec, dataset: Dataset | undefined, w: number, h: number): ChartModel {
  const base: ChartModel = { w, h, plot: { x: 0, y: 0, w, h }, xTicks: [], yTicks: [], series: [], slices: [], legend: [], xLabel: spec.xLabel, yLabel: spec.yLabel };
  if (!dataset) return { ...base, empty: "No dataset" };
  dataset=chartData(spec,dataset);
  const tick=(v:number)=>spec.precision===undefined?formatNumber(v):v.toFixed(spec.precision);
  const xi = columnIndex(dataset, spec.x);
  const ys = spec.y.map((ref) => columnIndex(dataset, ref)).filter((i) => i >= 0);
  if(ys.length>16 || ys.length*dataset.rows.length>50000)return {...base,empty:"Select fewer series or filter rows"};
  if (xi < 0 || ys.length === 0) return { ...base, empty: "Choose columns to chart" };
  if (dataset.rows.length === 0) return { ...base, empty: "No rows yet" };
  if (spec.kind === "histogram" || spec.kind === "pareto" || spec.kind === "waterfall") {
    const entries=dataset.rows.flatMap(row=>isNum(row[ys[0]!])?[{label:String(row[xi]??""),v:Number(row[ys[0]!])}]:[]);
    if(!entries.length) return {...base,empty:"Choose a numeric series"};
    const values=entries.map(e=>e.v);
    if(spec.kind==="histogram"){
      const min=Math.min(...values), max=Math.max(...values);
      const count=min===max?1:Math.min(32,Math.ceil(Math.sqrt(values.length)));
      const size=(max-min)/count || 1;
      const bins=Array<number>(count).fill(0);
      for(const n of values) {const i=Math.min(count-1,Math.floor((n-min)/size));bins[i]=(bins[i]??0)+1;}
      const columns:Dataset["columns"]=[{...dataset.columns[xi]!,name:"Bin"},{...dataset.columns[ys[0]!]!,name:"Frequency"}];
      return chartModel({kind:"bar",x:"Bin",y:["Frequency"],xLabel:"Lower bound"},{...dataset,columns,rows:bins.map((v,i)=>[formatNumber(min+i*size),v])},w,h);
    }
    const plot={x:44,y:30,w:Math.max(10,w-56),h:Math.max(10,h-54)};
    const pareto=spec.kind==="pareto";
    if(pareto){
      if(values.some(v=>v<0)||!values.some(v=>v>0)) return {...base,empty:"Pareto needs positive values"};
      entries.sort((a,b)=>b.v-a.v);
    }
    let total=0;
    const sums=entries.map(e=>(total+=e.v));
    const ticks=niceTicks(Math.min(0,...sums),Math.max(0,...sums));
    const sy=scale(ticks[0]!,ticks.at(-1)!,plot.y+plot.h,plot.y), band=plot.w/entries.length;
    const bars=entries.map(({label,v},i)=>{
      const a=sy(pareto?0:sums[i]!-v), b=sy(pareto?v:sums[i]!);
      return {category:label,value:v,x:plot.x+band*(i+0.1),w:band*.8,y:Math.min(a,b),h:Math.abs(b-a)};
    });
    const line=pareto?sums.map((v,i)=>(i?"L":"M")+(plot.x+band*(i+.5))+" "+sy(v)).join(""):undefined;
    return {...base,plot,series:[{name:"Value",tone:1,bars},...(line?[{name:"Cumulative",tone:0,line}]:[])],
      legend:pareto?["Value","Cumulative"]:[],yTicks:ticks.map(v=>({label:tick(v),y:sy(v)})),
      xTicks:entries.map((e,i)=>({label:e.label.slice(0,14),x:plot.x+band*(i+.5)})).filter((_,i)=>i%Math.ceil(42/band)===0)};
  }
  const names = ys.map((i) => dataset.columns[i]!.name);
  const legend = spec.legend !== false && (ys.length > 1 || spec.kind === "pie") ? (spec.kind === "pie" ? [] : names) : [];

  if (spec.kind === "pie") return pie(base, dataset, xi, ys[0]!);

  const legendH = legend.length ? 18 : 0;
  const plot = { x: 44, y: 10 + legendH, w: Math.max(10, w - 56), h: Math.max(10, h - 34 - legendH - (spec.xLabel ? 14 : 0)) };
  const rows = dataset.rows;

  if (spec.kind === "scatter") {
    const pts = rows.flatMap((r) => ys.map((yi, s) => ({ x: r[xi], y: r[yi], s, label: String(r[0] ?? "") })).filter((p) => isNum(p.x) && isNum(p.y))) as Array<{ x: number; y: number; s: number; label: string }>;
    if (!pts.length) return { ...base, empty: "Scatter charts need numeric x and y columns" };
    const xt = niceTicks(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)));
    const yt = niceTicks(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)));
    const sx = scale(xt[0]!, xt[xt.length - 1]!, plot.x, plot.x + plot.w);
    const sy = scale(yt[0]!, yt[yt.length - 1]!, plot.y + plot.h, plot.y);
    return {
      ...base, plot, legend,
      xTicks: xt.map((v) => ({ x: sx(v), label: tick(v) })), yTicks: yt.map((v) => ({ y: sy(v), label: tick(v) })),
      series: ys.map((_, s) => ({ name: names[s]!, tone: s % TONES, points: pts.filter((p) => p.s === s).map((p) => ({ x: sx(p.x), y: sy(p.y), value: p.y, label: p.label })) })),
    };
  }

  const categories = rows.map((r) => String(r[xi] ?? ""));
  const values = ys.map((yi) => rows.map((r) => (isNum(r[yi]) ? (r[yi] as number) : null)));
  const stacked = spec.stacked === true && spec.kind !== "line" && spec.kind !== "step";
  const totals = rows.map((_, j) => values.reduce((acc, col) => acc + Math.max(0, col[j] ?? 0), 0));
  const negatives = rows.map((_, j) => values.reduce((acc, col) => acc + Math.min(0, col[j] ?? 0), 0));
  const all = values.flat().filter(isNum);
  if (!all.length) return { ...base, empty: "The value columns have no numbers" };
  const lo = (stacked ? negatives : all).reduce((a,b)=>Math.min(a,b),0);
  const hi = (stacked ? totals : all).reduce((a,b)=>Math.max(a,b),0);
  const yt = niceTicks(lo, hi);
  const sy = scale(yt[0]!, yt[yt.length - 1]!, plot.y + plot.h, plot.y);
  const band = plot.w / Math.max(1, categories.length);
  const cx = (j: number) => plot.x + band * j + band / 2;
  const every = Math.max(1, Math.ceil((categories.length * 42) / plot.w));
  const xTicks = categories.map((label, j) => ({ x: cx(j), label: j % every === 0 ? label.slice(0, 14) : "" }));
  const yTicks = yt.map((v) => ({ y: sy(v), label: tick(v) }));

  if (spec.kind === "bar") {
    const inner = band * 0.72;
    const barW = stacked ? inner : inner / ys.length;
    const offsetsUp = rows.map(() => 0);
    const offsetsDown = rows.map(() => 0);
    const series = values.map((col, s) => ({
      name: names[s]!, tone: s % TONES,
      bars: col.flatMap((v, j) => {
        if (v === null) return [];
        const x = stacked ? cx(j) - inner / 2 : cx(j) - inner / 2 + barW * s;
        let y0: number; let y1: number;
        if (stacked) {
          // Positive values stack upwards from zero, negative values downwards.
          const offsets = v >= 0 ? offsetsUp : offsetsDown;
          const start = offsets[j]!;
          y0 = sy(start);
          y1 = sy(start + v);
          offsets[j] = start + v;
        } else { y0 = sy(0); y1 = sy(v); }
        return [{ x, y: Math.min(y0, y1), w: Math.max(1, barW - (stacked ? 0 : 1)), h: Math.abs(y1 - y0), value: v, category: categories[j]! }];
      }),
    }));
    return { ...base, plot, legend, xTicks, yTicks, series };
  }

  // Line and area: one path per series; gaps break the line.
  const running = rows.map(() => 0);
  const series = values.map((col, s) => {
    const pts = col.map((v, j) => {
      if (v === null) return null;
      const lower = stacked ? running[j]! : 0;
      const upper = stacked ? lower + v : v;
      if (stacked) running[j] = upper;
      return { x: cx(j), y: sy(upper), y0: sy(lower), value: v, label: categories[j]! };
    });
    const segments: Array<typeof pts> = [[]];
    for (const p of pts) { if (p) segments[segments.length - 1]!.push(p); else if (segments[segments.length - 1]!.length) segments.push([]); }
    const line = segments.filter((seg) => seg.length).map((seg) => `M${seg.map((p,i) => (spec.kind==="step" && i ? r(p!.x)+" "+r(seg[i-1]!.y)+"L" : "")+`${r(p!.x)} ${r(p!.y)}`).join("L")}`).join(" ");
    const area = spec.kind === "area"
      ? segments.filter((seg) => seg.length > 1).map((seg) => `M${seg.map((p,i) => (spec.kind==="step" && i ? r(p!.x)+" "+r(seg[i-1]!.y)+"L" : "")+`${r(p!.x)} ${r(p!.y)}`).join("L")}L${[...seg].reverse().map((p) => `${r(p!.x)} ${r(p!.y0)}`).join("L")}Z`).join(" ")
      : undefined;
    return { name: names[s]!, tone: s % TONES, line, area, points: pts.filter((p): p is NonNullable<typeof p> => Boolean(p)).map((p) => ({ x: p.x, y: p.y, value: p.value, label: p.label })) };
  });
  return { ...base, plot, legend, xTicks, yTicks, series };
}

function pie(base: ChartModel, dataset: Dataset, xi: number, yi: number): ChartModel {
  const items = dataset.rows.map((row) => ({ label: String(row[xi] ?? ""), value: row[yi] })).filter((i): i is { label: string; value: number } => isNum(i.value) && i.value > 0);
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total) return { ...base, empty: "Pie charts need positive numbers" };
  const cx = base.w / 2;
  const cy = base.h / 2 + 4;
  const radius = Math.max(8, Math.min(base.w, base.h) / 2 - 28);
  let angle = -Math.PI / 2;
  const slices = items.map((item, i) => {
    const sweep = (item.value / total) * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + sweep;
    angle = a1;
    const large = sweep > Math.PI ? 1 : 0;
    const p0 = { x: cx + radius * Math.cos(a0), y: cy + radius * Math.sin(a0) };
    const p1 = { x: cx + radius * Math.cos(a1), y: cy + radius * Math.sin(a1) };
    const path = items.length === 1
      ? `M${r(cx - radius)} ${r(cy)}A${r(radius)} ${r(radius)} 0 1 1 ${r(cx + radius)} ${r(cy)}A${r(radius)} ${r(radius)} 0 1 1 ${r(cx - radius)} ${r(cy)}Z`
      : `M${r(cx)} ${r(cy)}L${r(p0.x)} ${r(p0.y)}A${r(radius)} ${r(radius)} 0 ${large} 1 ${r(p1.x)} ${r(p1.y)}Z`;
    const mid = (a0 + a1) / 2;
    return { path, label: item.label, value: item.value, share: item.value / total, tone: i % TONES, lx: cx + (radius + 14) * Math.cos(mid), ly: cy + (radius + 14) * Math.sin(mid) };
  });
  return { ...base, slices };
}

const r = (n: number) => Math.round(n * 10) / 10;
function scale(d0: number, d1: number, r0: number, r1: number) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  return (v: number) => r0 + (v - d0) * k;
}
