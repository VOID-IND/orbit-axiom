import type { GraphRequest, JsonObject } from "@void-platform/sdk";

export type LinkPort = "references_project" | "references_research" | "references_task" | "references_calendar" | "references_competition" | "references_record";

export interface GraphNode {
  id: string;
  /** project, research, competition, calendar, task or record. */
  kind: string;
  /** void.task for Core nodes; publisher.app.type for app records. */
  type: string;
  title: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  port: string;
}

/** What a port links to, in the user's words, and the Lattice node kind it accepts. */
export const PORTS: Record<LinkPort, { label: string; kind: string; noun: string }> = {
  references_project: { label: "Project", kind: "project", noun: "project" },
  references_research: { label: "Research", kind: "research", noun: "research document" },
  references_task: { label: "Task", kind: "task", noun: "task" },
  references_calendar: { label: "Calendar event", kind: "calendar", noun: "event" },
  references_competition: { label: "Competition", kind: "competition", noun: "competition" },
  references_record: { label: "App record", kind: "record", noun: "record from an app" },
};
export const isLinkPort = (p: string): p is LinkPort => p in PORTS;

export type LatticeProblem = "unsupported" | "consent" | "conflict" | "unavailable" | "forbidden" | "failed";

export class LatticeError extends Error {
  constructor(readonly problem: LatticeProblem, message: string) {
    super(message);
    this.name = "LatticeError";
  }
}

/** Turns bridge errors into problems the UI can explain. */
function translate(error: unknown): LatticeError {
  const code = (error as { code?: string } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  // Core answers a stale `previous` with HTTP 409, which the bridge reports as `revoked`.
  if (/relationship changed/i.test(message)) return new LatticeError("conflict", "This link was changed elsewhere. The latest links are shown.");
  if (/graph consent/i.test(message)) return new LatticeError("consent", "Linking needs the lattice:inspect and lattice:write permissions. Ask a workspace manager to update AXIOM.");
  if (/read-only element/i.test(message) || code === "forbidden") return new LatticeError("forbidden", "You cannot change links on this element.");
  if (code === "unavailable" || /graph fixture/i.test(message)) return new LatticeError("unsupported", "Lattice is not available in this VOID host.");
  if (code === "not_found") return new LatticeError("unavailable", "This element is not in Lattice yet, or the linked item is no longer available.");
  return new LatticeError("failed", message || "Lattice could not be reached.");
}

export interface LatticeApi {
  search(query: string, after?: string): Promise<{ items: GraphNode[]; after: string | null }>;
  /** The node's links that this app may change, and the ports it accepts. Reads every page of neighbours. */
  links(recordId: string): Promise<{ links: Partial<Record<LinkPort, GraphNode>>; ports: LinkPort[]; nodes: GraphNode[] }>;
  change(source: string, port: LinkPort, previous: string | null, target: string | null): Promise<void>;
  /** Asks the host to open a node. Resolves false when the user declines. */
  navigate(id: string): Promise<boolean>;
}

const MAX_PAGES = 10;

export function latticeFromApp(app: { host: { graph(request: GraphRequest): Promise<JsonObject> } }): LatticeApi {
  const call = async (request: GraphRequest) => {
    try {
      return (await app.host.graph(request)) as Record<string, unknown>;
    } catch (error) {
      throw translate(error);
    }
  };
  return {
    async search(query, after) {
      const data = await call({ op: "search", query: query.slice(0, 100), ...(after ? { after } : {}) });
      return { items: (data.items as GraphNode[] | undefined) ?? [], after: (data.after as string | null | undefined) ?? null };
    },
    async links(recordId) {
      const nodes = new Map<string, GraphNode>();
      const edges: GraphEdge[] = [];
      let ports: LinkPort[] = [];
      let after: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const data = await call({ op: "inspect", id: recordId, ...(after ? { after } : {}) });
        for (const n of (data.nodes as GraphNode[] | undefined) ?? []) nodes.set(n.id, n);
        edges.push(...((data.edges as GraphEdge[] | undefined) ?? []));
        ports = ((data.ports as string[] | undefined) ?? []).filter(isLinkPort);
        after = (data.after as string | null | undefined) ?? undefined;
        if (!after) break;
      }
      const links: Partial<Record<LinkPort, GraphNode>> = {};
      for (const e of edges) {
        if (e.source !== recordId || !isLinkPort(e.port)) continue;
        const target = nodes.get(e.target);
        if (target) links[e.port] = target;
      }
      return { links, ports: [...new Set(ports)], nodes: [...nodes.values()] };
    },
    async change(source, port, previous, target) {
      await call({ op: "change", change: { source, port, previous, target } });
    },
    async navigate(id) {
      const data = await call({ op: "navigate", id });
      return data.opened === true;
    },
  };
}
