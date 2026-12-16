import { useCallback, useEffect, useRef, useState } from "react";
import { useAxiom } from "../document-manager/context";
import { LatticeError, PORTS, type GraphNode, type LinkPort } from "../../integrations/vdk/lattice";
import { useEditor } from "./EditorContext";

type State =
  | { kind: "loading" }
  | { kind: "ready"; links: Partial<Record<LinkPort, GraphNode>>; ports: LinkPort[] }
  | { kind: "error"; message: string };

/**
 * Links between a diagram (or a published element) and the rest of the workspace, read from and written to VOID
 * Lattice. Lattice is the source of truth: AXIOM keeps no copy, so links made in Lattice show up here too.
 * Each port holds one link; changing it sends the current target, so a concurrent change is detected, not lost.
 */
export function LatticeLinks({ recordId, subject }: { recordId: string; subject: string }) {
  const { lattice } = useAxiom();
  const { canWrite, notify } = useEditor();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [picking, setPicking] = useState<LinkPort | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const { links, ports } = await lattice.links(recordId);
      setState({ kind: "ready", links, ports });
    } catch (error) {
      setState({ kind: "error", message: error instanceof Error ? error.message : "Lattice could not be read." });
    }
  }, [lattice, recordId]);
  useEffect(() => { setState({ kind: "loading" }); void refresh(); }, [refresh]);

  async function change(port: LinkPort, target: GraphNode | null) {
    if (state.kind !== "ready") return;
    const previous = state.links[port]?.id ?? null;
    setBusy(true);
    try {
      await lattice.change(recordId, port, previous, target?.id ?? null);
      notify(target ? `Linked ${subject} to ${target.title}.` : `Removed the ${PORTS[port].label.toLowerCase()} link.`, "success");
    } catch (error) {
      notify(error instanceof Error ? error.message : "The link could not be changed.", error instanceof LatticeError && error.problem === "conflict" ? "info" : "error");
    } finally {
      setBusy(false);
      setPicking(null);
      void refresh();
    }
  }

  async function open(node: GraphNode) {
    try {
      await lattice.navigate(node.id);
    } catch (error) {
      notify(error instanceof Error ? error.message : "That item could not be opened.", "error");
    }
  }

  if (state.kind === "loading") return <p className="muted small" role="status">Reading links from Lattice…</p>;
  if (state.kind === "error") {
    return (
      <div className="lattice-error">
        <p className="muted small">{state.message}</p>
        <button type="button" className="link-btn" onClick={() => { setState({ kind: "loading" }); void refresh(); }}>Try again</button>
      </div>
    );
  }
  return (
    <ul className="lattice-links" aria-label={`Lattice links for ${subject}`}>
      {state.ports.map((port) => {
        const current = state.links[port];
        return (
          <li key={port} className="lattice-row">
            <span className="lattice-port">{PORTS[port].label}</span>
            {current
              ? <button type="button" className="lattice-target" onClick={() => void open(current)} title={`Open ${current.title}`}>{current.title}</button>
              : <span className="muted small">Not linked</span>}
            {canWrite && (
              <span className="lattice-actions">
                <button type="button" className="btn small-btn" disabled={busy} onClick={() => setPicking(picking === port ? null : port)} aria-expanded={picking === port}>{current ? "Change" : "Link"}</button>
                {current && <button type="button" className="icon-btn" disabled={busy} aria-label={`Remove ${PORTS[port].label} link`} onClick={() => void change(port, null)}>×</button>}
              </span>
            )}
            {picking === port && <Picker port={port} exclude={recordId} onPick={(n) => void change(port, n)} onClose={() => setPicking(null)} />}
          </li>
        );
      })}
    </ul>
  );
}

/** Searches Lattice for items of the port's kind. Search runs on titles; results are filtered by kind here. */
function Picker({ port, exclude, onPick, onClose }: { port: LinkPort; exclude: string; onPick: (n: GraphNode) => void; onClose: () => void }) {
  const { lattice } = useAxiom();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<GraphNode[] | null>(null);
  const [error, setError] = useState("");
  const seq = useRef(0);
  const kind = PORTS[port].kind;

  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        // Titles of every kind match the query, so read a few pages to find enough of the wanted kind.
        const found: GraphNode[] = [];
        let after: string | undefined;
        for (let page = 0; page < 5 && found.length < 12; page += 1) {
          const res = await lattice.search(query, after);
          found.push(...res.items.filter((n) => n.kind === kind && n.id !== exclude));
          if (!res.after) break;
          after = res.after;
        }
        if (mine === seq.current) { setItems(found.slice(0, 12)); setError(""); }
      } catch (e) {
        if (mine === seq.current) setError(e instanceof Error ? e.message : "Search failed.");
      }
    }, 220);
    return () => clearTimeout(t);
  }, [lattice, query, kind, exclude]);

  return (
    <div className="lattice-picker" role="group" aria-label={`Choose a ${PORTS[port].noun}`}>
      <input className="input" type="search" autoFocus placeholder={`Search ${PORTS[port].noun}s`} value={query} maxLength={100}
        onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} aria-label={`Search ${PORTS[port].noun}s`} />
      {error && <p className="danger-text small">{error}</p>}
      {items === null && !error && <p className="muted small" role="status">Searching…</p>}
      {items?.length === 0 && <p className="muted small">No {PORTS[port].noun}s match.</p>}
      <ul className="lattice-results">
        {items?.map((n) => (
          <li key={n.id}><button type="button" className="nav-item" onClick={() => onPick(n)}><span>{n.title}</span>{n.kind === "record" && <span className="count">{n.type}</span>}</button></li>
        ))}
      </ul>
    </div>
  );
}
