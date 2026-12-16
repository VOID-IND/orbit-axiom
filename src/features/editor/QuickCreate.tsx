import { useEffect, useMemo, useRef, useState } from "react";
import { compatibleTargets } from "../../diagram-types/registry";
import { useEditor, useSnapshot } from "./EditorContext";

/** Opens where an unfinished connection was dropped. Lists only element types that can be connected from the source. */
export function QuickCreate({ x, y, from, onPick, onClose }: {
  x: number; y: number; from: { entityId: string }; onPick: (typeId: string) => void; onClose: () => void;
}) {
  const { doc } = useSnapshot();
  const { notify } = useEditor();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const source = doc.entities[from.entityId];
  const options = useMemo(() => {
    if (!source) return [];
    const q = query.trim().toLowerCase();
    return compatibleTargets(doc, source).filter(({ node }) => !q || `${node.name} ${node.category} ${(node.keywords ?? []).join(" ")}`.toLowerCase().includes(q));
  }, [doc, source, query]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { if (source && compatibleTargets(doc, source).length === 0) { notify(`Nothing can be connected from ${source.name}.`, "info"); onClose(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setActive(0), [query]);
  return (
    <div className="quick-create" style={{ left: x, top: y }} role="dialog" aria-label="Add a connected element">
      <input ref={input} className="input" placeholder="Add connected element…" value={query} onChange={(e) => setQuery(e.target.value)}
        aria-controls="quick-list" aria-activedescendant={options[active] ? `qc-${options[active]!.node.id}` : undefined}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(options.length - 1, i + 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
          if (e.key === "Enter" && options[active]) onPick(options[active]!.node.id);
        }} />
      <ul id="quick-list" role="listbox" className="quick-list">
        {options.length === 0 && <li className="muted small pad-s">No compatible elements.</li>}
        {options.map(({ node, rel }, i) => (
          <li key={node.id} id={`qc-${node.id}`} role="option" aria-selected={i === active} className={i === active ? "active" : undefined}
            onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); onPick(node.id); }}>
            <span>{node.name}</span><span className="muted small">{rel.name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
