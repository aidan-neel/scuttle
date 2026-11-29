import type { InteractionMode, ModelSelection, Thread, ThreadRuntime } from "@scuttle/contracts";

export interface EffectiveThreadSettings {
  readonly modelSelection: ModelSelection;
  readonly runtime: ThreadRuntime;
  readonly interactionMode: InteractionMode;
  readonly pendingNote: string | null;
}

const PENDING_LABELS = [
  ["modelSelection", "Model"],
  ["runtime", "Runtime"],
  ["branch", "Branch"],
  ["runtimeMode", "Permissions"],
  ["interactionMode", "Mode"],
] as const;

export const effectiveThreadSettings = (thread: Thread): EffectiveThreadSettings => {
  const pending = thread.pendingSettings;
  const changed =
    pending === undefined
      ? []
      : PENDING_LABELS.filter(([key]) => pending[key] !== undefined).map(([, label]) => label);
  return {
    modelSelection: pending?.modelSelection ?? thread.modelSelection,
    runtime: pending?.runtime ?? thread.runtime,
    interactionMode: pending?.interactionMode ?? thread.interactionMode,
    pendingNote:
      changed.length === 0
        ? null
        : `${changed.join(", ")} ${changed.length === 1 ? "change applies" : "changes apply"} on the next turn.`,
  };
};
