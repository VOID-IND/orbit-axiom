import { createContext, useContext } from "react";
import type { DocumentStore } from "../../integrations/vdk/store";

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
}

const Ctx = createContext<AxiomContext | null>(null);
export const AxiomProvider = Ctx.Provider;

export function useAxiom(): AxiomContext {
  const value = useContext(Ctx);
  if (!value) throw new Error("useAxiom must be used inside <AxiomProvider>.");
  return value;
}

export const READ_ONLY_HINT = "You have read-only access to this workspace.";
