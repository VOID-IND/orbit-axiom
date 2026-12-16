import type { DocumentSummary } from "../integrations/vdk/store";

/** Draws the stored numeric summary. Everything rendered here is derived from integers, never from stored markup. */
export function Thumbnail({ doc }: { doc: DocumentSummary }) {
  const t = doc.thumbnail;
  if (!t || t.r.length === 0) {
    return (
      <div className="thumb thumb-empty" role="img" aria-label="Empty diagram">
        <span>Empty</span>
      </div>
    );
  }
  const pad = 8;
  const clamp = (n: number) => (Number.isFinite(n) ? n : 0);
  return (
    <div className="thumb" role="img" aria-label={`Preview of ${doc.title}`}>
      <svg viewBox={`${-pad} ${-pad} ${clamp(t.w) + pad * 2} ${clamp(t.h) + pad * 2}`} preserveAspectRatio="xMidYMid meet">
        {t.l.map((l, i) => (
          <line key={`l${i}`} x1={clamp(l[0] ?? 0)} y1={clamp(l[1] ?? 0)} x2={clamp(l[2] ?? 0)} y2={clamp(l[3] ?? 0)} className="thumb-line" />
        ))}
        {t.r.map((r, i) => (
          <rect key={`r${i}`} x={clamp(r[0] ?? 0)} y={clamp(r[1] ?? 0)} width={Math.max(1, clamp(r[2] ?? 1))} height={Math.max(1, clamp(r[3] ?? 1))} rx="2" className="thumb-node" />
        ))}
      </svg>
    </div>
  );
}
