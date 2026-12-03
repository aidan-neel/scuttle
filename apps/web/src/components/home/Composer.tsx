import { LexicalComposer } from "@lexical/react/LexicalComposer";
import type {
  InteractionMode,
  ModelSelection,
  ProviderSnapshot,
  RuntimeMode,
  ThreadAttachment,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import type { Ref } from "react";
import { COMPOSER_ID } from "@/components/shell/AppShell.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import {
  type ActiveDispatchMode,
  ComposerBottomBar,
  type ComposerStatus,
  type ComposerSubmitOutcome,
} from "./ComposerBottomBar.tsx";
import type { ComposerProjectControl } from "./ComposerContextBar.tsx";
import { COMPOSER_EDITOR_CONFIG } from "./ComposerLexicalPlugins.tsx";
import { type ComposerHandle, ComposerSurface } from "./ComposerSurface.tsx";
import type { ComposerContextUsage } from "./contextUsage.ts";

export type { ComposerHandle } from "./ComposerSurface.tsx";

export interface ComposerSubmitPayload {
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  readonly attachments: ReadonlyArray<ThreadAttachment>;
  readonly mode?: ActiveDispatchMode;
}

interface ComposerProps {
  readonly ref?: Ref<ComposerHandle>;
  readonly id?: string;
  readonly draftKey?: string;
  readonly placeholder?: string | undefined;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly modelSelection: ModelSelection;
  readonly onModelSelectionChange: (selection: ModelSelection) => void;
  readonly running?: boolean;
  readonly disabled?: boolean;
  readonly onSubmit: (
    payload: ComposerSubmitPayload,
  ) => Promise<ComposerSubmitOutcome | void> | ComposerSubmitOutcome | void;
  readonly onStop?: () => void;
  readonly interactionMode?: InteractionMode;
  readonly onInteractionModeChange?: (mode: InteractionMode) => void;
  readonly runtimeMode?: RuntimeMode;
  readonly onRuntimeModeChange?: (mode: RuntimeMode) => void;
  readonly onCompact?: (() => void) | undefined;
  readonly filesRoot?: string | undefined;
  readonly project?: ComposerProjectControl | undefined;
  readonly status?: ComposerStatus | undefined;
  readonly contextUsage?: ComposerContextUsage | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: ((tokens: number | null) => Promise<void> | void) | undefined;
  readonly compact?: boolean;
}

export function Composer({
  providers,
  modelSelection,
  onModelSelectionChange,
  onSubmit,
  interactionMode,
  onInteractionModeChange,
  runtimeMode,
  onRuntimeModeChange,
  onCompact,
  project,
  status,
  contextUsage,
  threadCompactAtTokens,
  onCompactAtChange,
  running = false,
  disabled = false,
  ...surface
}: ComposerProps) {
  const navigate = useNavigate();
  return (
    <LexicalComposer initialConfig={COMPOSER_EDITOR_CONFIG}>
      <ComposerSurface
        {...surface}
        running={running}
        disabled={disabled}
        {...(interactionMode !== undefined ? { interactionMode } : {})}
        {...(onInteractionModeChange !== undefined ? { onInteractionModeChange } : {})}
        slash={{
          providers,
          modelSelection,
          onModelSelectionChange,
          interactionMode,
          onInteractionModeChange,
          onCompact: running || disabled ? undefined : onCompact,
          onNewThread: () =>
            void navigate(NEW_THREAD_LOCATION).then(() =>
              document.getElementById(COMPOSER_ID)?.focus(),
            ),
        }}
        onSubmit={(draft) => onSubmit({ ...draft, modelSelection })}
        footer={
          <ComposerBottomBar
            project={project}
            status={status}
            contextUsage={contextUsage}
            threadCompactAtTokens={threadCompactAtTokens}
            onCompactAtChange={onCompactAtChange}
            providers={providers}
            modelSelection={modelSelection}
            onModelSelectionChange={onModelSelectionChange}
            runtimeMode={runtimeMode}
            onRuntimeModeChange={onRuntimeModeChange}
          />
        }
      />
    </LexicalComposer>
  );
}
