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

  const refresh = useCallback(async () => {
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

  useEffect(() => {
    alive.current = true;
    void refresh();
    const off = [app.on("records-changed", () => void refresh()), app.on("visibility", ({ visible }) => { if (visible) void refresh(); })];
    return () => { alive.current = false; off.forEach((fn) => fn()); };
  }, [app, refresh]);

  return { docs, usage, loading, error, refresh };
}
