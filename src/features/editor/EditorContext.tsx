import { createContext, useContext, useSyncExternalStore } from "react";
import type { EditorSession, SessionSnapshot } from "../../state/session";
import type { Selection } from "./actions";
import type { PaletteAction } from "./CommandPalette";

export interface Prefs {
  left: boolean;
  right: boolean;
  leftWidth: number;
  rightWidth: number;
  minimap: boolean;
}

export const DEFAULT_PREFS: Prefs = { left: true, right: true, leftWidth: 248, rightWidth: 288, minimap: true };

export interface EditorContextValue {
  session: EditorSession;
  canWrite: boolean;
  pageId: string;
  setPageId: (id: string) => void;
  selection: Selection;
  setSelection: (sel: Selection) => void;
  /** Ask the canvas to select and frame an element. */
  focus: (nodeId: string) => void;
  notify: (message: string, tone?: "info" | "success" | "error") => void;
  prefs: Prefs;
  setPrefs: (next: Partial<Prefs>) => void;
  openPalette: () => void;
  openShortcuts: () => void;
  /** The node whose label is being edited inline, if any. */
  editingId: string | null;
  /** Every editor action by id, as listed in the command palette. Used by the context menu. */
  actions: PaletteAction[];
  setEditingId: (id: string | null) => void;
}

const Ctx = createContext<EditorContextValue | null>(null);
export const EditorProvider = Ctx.Provider;

export function useEditor(): EditorContextValue {
  const value = useContext(Ctx);
  if (!value) throw new Error("useEditor must be used inside the editor.");
  return value;
}

export function useSnapshot(): SessionSnapshot {
  const { session } = useEditor();
  return useSyncExternalStore(session.subscribe, session.getSnapshot);
}

/** Applies commands and reports a rejection to the user. Returns true when the change was applied. */
export function useApply() {
  const { session, notify, canWrite } = useEditor();
  return {
    apply(commands: unknown[], label?: string): boolean {
      if (!canWrite) { notify("You have read-only access.", "error"); return false; }
      if (commands.length === 0) return false;
      const out = session.apply(commands, label);
      if (!out.ok) notify(out.errors[0]?.message ?? "That change is not allowed.", "error");
      return out.ok;
    },
    operations(operations: unknown[], label?: string): Record<string, string> | null {
      if (!canWrite) { notify("You have read-only access.", "error"); return null; }
      if (operations.length === 0) return null;
      const out = session.applyOperations({ operations }, label);
      if (!out.ok) {
        notify(out.errors[0]?.message ?? "That change is not allowed.", "error");
        return null;
      }
      return out.created;
    },
  };
}
