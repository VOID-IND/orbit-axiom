import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export interface MenuItem {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

interface MenuProps {
  label: string;
  items: MenuItem[];
  trigger?: ReactNode;
  align?: "start" | "end";
}

/** A button that opens a keyboard-navigable action list. */
export function Menu({ label, items, trigger, align = "end" }: MenuProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const enabled = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.disabled);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.focus();
  }, [open, active]);

  function openMenu() {
    setActive(enabled[0]?.index ?? 0);
    setOpen(true);
  }

  function move(step: number) {
    const at = enabled.findIndex((e) => e.index === active);
    const next = enabled[(at + step + enabled.length) % enabled.length];
    if (next) setActive(next.index);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") {
      setOpen(false);
      button.current?.focus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(enabled[0]?.index ?? 0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(enabled[enabled.length - 1]?.index ?? 0);
    } else if (event.key === "Tab") setOpen(false);
  }

  return (
    <div className="menu" ref={root} onKeyDown={open ? onKeyDown : undefined}>
      <button
        ref={button} type="button" className={trigger ? "btn" : "icon-btn"} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); openMenu(); } }}
      >
        {trigger ?? <Icon name="more" />}
      </button>
      {open && (
        <div id={id} role="menu" aria-label={label} className={`menu-list menu-${align}`}>
          {items.map((item, index) => (
            <div key={item.label} role="presentation">
              {item.separatorBefore && <div className="menu-sep" role="separator" />}
              <button
                type="button" role="menuitem" data-index={index} tabIndex={index === active ? 0 : -1} disabled={item.disabled}
                className={`menu-item${item.danger ? " danger" : ""}`}
                onClick={() => { setOpen(false); button.current?.focus(); item.onSelect(); }}
              >
                {item.icon && <Icon name={item.icon} size={14} />}
                <span>{item.label}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
