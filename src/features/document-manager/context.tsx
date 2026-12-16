import { createContext, useContext } from "react";
import type { DocumentStore } from "../../integrations/vdk/store";
import type { LatticeApi } from "../../integrations/vdk/lattice";

export interface AxiomContext {
  store: DocumentStore;
  /** False for read-only members. Every write control is disabled with an explanation. */
  canWrite: boolean;
  workspaceId: string;
  /** `project.tab` documents are hosted in a project, `workspace.page` ones in the workspace. */
  surface: "workspace.page" | "project.tab";
  notify: (message: string, tone?: "info" | "success" | "error") => void;
  /** Saves bytes through the host, which asks the user to confirm. Resolves false when declined. */
  download: (name: string, bytes: ArrayBuffer) => Promise<boolean>;
  /** Links to the rest of the workspace through VOID Lattice. */
  lattice: LatticeApi;
  /** Asks the user in trusted host chrome. Resolves false when declined or unsupported. */
  confirm: (message: string) => Promise<boolean>;
  /** Per-user slots kept by the host: `preferences` (16 KiB) and `recovery` (128 KiB, kept for 24 hours). */
  prefs: {
    get(slot: "preferences" | "recovery"): Promise<Record<string, unknown> | null>;
    set(slot: "preferences" | "recovery", value: Record<string, unknown>): Promise<void>;
    clear(slot: "preferences" | "recovery"): Promise<void>;
  };
}

const Ctx = createContext<AxiomContext | null>(null);
export const AxiomProvider = Ctx.Provider;

export function useAxiom(): AxiomContext {
  const value = useContext(Ctx);
  if (!value) throw new Error("useAxiom must be used inside <AxiomProvider>.");
  return value;
}

export const READ_ONLY_HINT = "You have read-only access to this workspace.";
