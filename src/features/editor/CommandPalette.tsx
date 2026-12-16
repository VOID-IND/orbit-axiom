import { useEffect, useMemo, useRef, useState } from "react";
import { searchElements } from "./actions";
import { useEditor, useSnapshot } from "./EditorContext";

export interface PaletteAction {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  run: () => void;
}

/** Runs editor actions and jumps to elements. Opens with Cmd+K or Ctrl+K. */
export function CommandPalette({ actions, onClose }: { actions: PaletteAction[]; onClose: () => void }) {
  const { doc } = useSnapshot();
  const { focus, setPageId } = useEditor();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const acts = actions.filter((a) => !a.disabled && (!q || a.label.toLowerCase().includes(q))).map((a) => ({ key: `a:${a.id}`, label: a.label, hint: a.shortcut, run: a.run }));
    const elements = q
      ? searchElements(doc, q, 20).filter((e) => e.placementId).map((e) => ({
        key: `e:${e.entityId}`, label: e.name, hint: `${e.type} · ${doc.pages.find((p) => p.id === e.pageId)?.name ?? ""}`,
        run: () => { if (e.pageId) setPageId(e.pageId); focus(e.placementId!); },
      }))
      : [];
    return [...acts, ...elements].slice(0, 60);
  }, [actions, doc, query, focus, setPageId]);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => setActive(0), [query]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const pick = (i: number) => {
    const item = items[i];
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div className="scrim palette-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input ref={input} className="palette-input" placeholder="Type a command or element name" value={query} onChange={(e) => setQuery(e.target.value)}
          role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[active] ? `pal-${active}` : undefined}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(items.length - 1, i + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(active); }
          }} />
        <ul id="palette-list" ref={list} role="listbox" className="palette-list" aria-label="Results">
          {items.length === 0 && <li className="muted small pad-s">No matches.</li>}
          {items.map((item, i) => (
            <li key={item.key} id={`pal-${i}`} data-index={i} role="option" aria-selected={i === active} className={i === active ? "active" : undefined}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>
              <span>{item.label}</span>{item.hint && <span className="muted small">{item.hint}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export const SHORTCUTS: Array<[string, string]> = [
  ["Undo", "⌘Z"], ["Redo", "⇧⌘Z"], ["Save now", "⌘S"], ["Command palette", "⌘K"],
  ["Copy, cut, paste", "⌘C ⌘X ⌘V"], ["Duplicate", "⌘D"], ["Select all on page", "⌘A"], ["Delete", "Delete or Backspace"],
  ["Group, ungroup", "⌘G ⇧⌘G"], ["Move selection", "Arrow keys (Shift for larger steps)"], ["Rename element", "Enter or double-click"], ["Add a child (mind maps, flowcharts)", "Tab"], ["Reorder a message or participant (sequence)", "Alt + arrow keys"],
  ["Auto layout", "⇧L"], ["Fit to screen", "⇧1"], ["Zoom in, out", "+ −"], ["Clear selection", "Esc"], ["Multi-select", "⌘ or Ctrl + click, Shift + drag"],
  ["Pan", "Scroll, or drag the empty canvas"], ["Context menu", "Right-click an element, connection or the canvas"], ["This list", "?"],
];
