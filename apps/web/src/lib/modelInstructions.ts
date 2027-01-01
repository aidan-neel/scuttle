import { createScuttleAgentStackApi, describeApiError } from "@scuttle/client-runtime";
import type {
  ModelInstructions,
  ModelInstructionsList,
  ModelInstructionsProvider,
  UpdateModelInstructionsInput,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";

export type ModelInstructionsView =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly profiles: ModelInstructionsList }
  | { readonly kind: "error"; readonly message: string };

const api = createScuttleAgentStackApi();

const LOAD_FAILED = "Could not load model instructions.";

export function useModelInstructions() {
  const [view, setView] = useState<ModelInstructionsView>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    api.listModelInstructions().then(
      (profiles) => live && setView({ kind: "ready", profiles }),
      (cause: unknown) =>
        live && setView({ kind: "error", message: describeApiError(cause, LOAD_FAILED) }),
    );
    return () => {
      live = false;
    };
  }, []);

  const replace = (next: ModelInstructions) => {
    setView((current) =>
      current.kind === "ready"
        ? {
            kind: "ready",
            profiles: current.profiles.map((profile) =>
              profile.provider === next.provider ? next : profile,
            ),
          }
        : current,
    );
  };

  return {
    view,
    update: async (provider: ModelInstructionsProvider, input: UpdateModelInstructionsInput) =>
      replace(await api.updateModelInstructions(provider, input)),
    reset: async (provider: ModelInstructionsProvider) =>
      replace(await api.resetModelInstructions(provider)),
  };
}
