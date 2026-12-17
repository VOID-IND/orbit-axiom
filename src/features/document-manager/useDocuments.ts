import { useCallback, useEffect, useRef, useState } from "react";
import { useVoid } from "@void-platform/sdk/react";
import type { DocumentSummary, Usage } from "../../integrations/vdk/store";
import { useAxiom } from "./context";

export interface DocumentsState {
  docs: DocumentSummary[];
  usage: Usage | null;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  mutate: (doc: DocumentSummary, state: DocumentSummary["state"] | "deleted", work: () => Promise<unknown>) => Promise<void>;
}

/** Loads the document index and refreshes it when VOID reports changes made elsewhere. */
export function useDocuments(): DocumentsState {
  const { store } = useAxiom();
  const app = useVoid();
  const [docs, setDocs] = useState<DocumentSummary[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const alive = useRef(true);
  const sequence = useRef(0);

  const pending = useRef(new Set<string>());
  const refresh = useCallback(async () => {
    if (pending.current.size) return;
    const mine = ++sequence.current;
    try {
      const list = await store.list();
      if (!alive.current || mine !== sequence.current) return;
      setDocs(list);
      setError("");
      setLoading(false);
      // Usage is a separate call, so it follows the list instead of blocking it.
      store.usage().then((u) => { if (alive.current && mine === sequence.current) setUsage(u); }, () => undefined);
    } catch (reason) {
      if (!alive.current || mine !== sequence.current) return;
      setError(reason instanceof Error ? reason.message : "The documents could not be loaded.");
      setLoading(false);
    }
  }, [store]);

  const mutate: DocumentsState["mutate"] = async (doc, state, work) => {
    if (pending.current.has(doc.id)) return;
    pending.current.add(doc.id);
    ++sequence.current;
    setDocs(list => state === "deleted" ? list.filter(d => d.id !== doc.id)
      : list.map(d => d.id === doc.id ? { ...d, state } : d));
    try {
      await work();
    } catch (err) {
      setDocs(list => [...list.filter(d => d.id !== doc.id), doc]);
      throw err;
    } finally {
      pending.current.delete(doc.id);
      if (alive.current) void refresh();
    }
  };

  useEffect(() => {
    alive.current = true;
    void refresh();
    let timer: ReturnType<typeof setTimeout>;
    const off = [app.on("records-changed", () => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 250);
    }), app.on("visibility", ({ visible }) => { if (visible) void refresh(); })];
    return () => { alive.current = false; clearTimeout(timer); ++sequence.current; off.forEach((fn) => fn()); };
  }, [app, refresh]);

  return { docs, usage, loading, error, refresh, mutate };
}
