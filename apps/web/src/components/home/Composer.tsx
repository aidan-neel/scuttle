import { LexicalComposer } from "@lexical/react/LexicalComposer";
import type {
  InteractionMode,
  ModelSelection,
  PendingApproval,
  PromptChipSpan,
  ProviderSnapshot,
  RespondApprovalInput,
  RuntimeMode,
  ThreadAttachment,
} from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode, Ref } from "react";
import { COMPOSER_ID } from "@/components/shell/AppShell.tsx";
import { QuestionTakeover } from "@/components/thread/QuestionTakeover.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import {
  type ActiveDispatchMode,
  ComposerBottomBar,
  type ComposerStatus,
  type ComposerSubmitOutcome,
} from "./ComposerBottomBar.tsx";
import type { ComposerProjectControl } from "./ComposerContextBar.tsx";
import { COMPOSER_EDITOR_CONFIG } from "./ComposerLexicalPlugins.tsx";
import { parseCompactCommandPrompt } from "./ComposerSlashMenu.tsx";
import { type ComposerHandle, ComposerSurface } from "./ComposerSurface.tsx";
import type { ComposerContextUsage } from "./contextUsage.ts";

export type { ComposerHandle } from "./ComposerSurface.tsx";

export interface ComposerSubmitPayload {
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  readonly attachments: ReadonlyArray<ThreadAttachment>;
  readonly promptChips: ReadonlyArray<PromptChipSpan>;
  readonly mode?: ActiveDispatchMode | undefined;
}

export interface ComposerQuestion {
  readonly approval: PendingApproval;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
}

interface ComposerProps {
  readonly ref?: Ref<ComposerHandle>;
  readonly id?: string;
  readonly draftKey?: string;
  readonly adoptDraftKey?: string;
  readonly placeholder?: string | undefined;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly modelSelection: ModelSelection;
  readonly onModelSelectionChange: (selection: ModelSelection) => void;
  readonly running?: boolean;
  /** Shows Stop and lets Esc stop without a running turn, such as while workers run. */
  readonly stoppable?: boolean;
  readonly disabled?: boolean;
  readonly onSubmit: (
    payload: ComposerSubmitPayload,
  ) => Promise<ComposerSubmitOutcome | void> | ComposerSubmitOutcome | void;
  readonly onStop?: () => void;
  readonly interactionMode?: InteractionMode;
  readonly onInteractionModeChange?: (mode: InteractionMode) => void;
  readonly runtimeMode?: RuntimeMode;
  readonly onRuntimeModeChange?: (mode: RuntimeMode) => void;
  readonly onCompact?: ((focus?: string) => ComposerSubmitOutcome) | undefined;
  readonly onClear?: (() => void) | undefined;
  readonly filesRoot?: string | undefined;
  readonly project?: ComposerProjectControl | undefined;
  /** The environment pill, beside the project in the tray. */
  readonly environment?: ReactNode;
  readonly status?: ComposerStatus | undefined;
  readonly contextUsage?: ComposerContextUsage | undefined;
  readonly compacting?: boolean | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: ((tokens: number | null) => Promise<void> | void) | undefined;
  readonly question?: ComposerQuestion | null;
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
  onClear,
  project,
  environment,
  status,
  contextUsage,
  compacting,
  threadCompactAtTokens,
  onCompactAtChange,
  question = null,
  running = false,
  disabled = false,
  ...surface
}: ComposerProps) {
  const navigate = useNavigate();
  const compactBusy = !!onCompact && (running || disabled || !!compacting);
  return (
    <LexicalComposer initialConfig={COMPOSER_EDITOR_CONFIG}>
      <ComposerSurface
        {...surface}
        running={running}
        disabled={disabled}
        interactionMode={interactionMode}
        onInteractionModeChange={onInteractionModeChange}
        slash={{
          providers,
          modelSelection,
          onModelSelectionChange,
          interactionMode,
          onInteractionModeChange,
          compactBusy,
          onCompact: compactBusy ? undefined : onCompact,
          onClear: running || disabled ? undefined : onClear,
          onNewThread: () =>
            void navigate(NEW_THREAD_LOCATION).then(() =>
              document.getElementById(COMPOSER_ID)?.focus(),
            ),
        }}
        onSubmit={(draft) => {
          if (onCompact) {
            const command = parseCompactCommandPrompt(draft.prompt, draft.attachments.length);
            if (command.kind === "compact") return onCompact(command.focus);
          }
          return onSubmit({ ...draft, modelSelection });
        }}
        takeover={
          question && (
            <QuestionTakeover
              key={question.approval.id}
              approval={question.approval}
              returnFocusId={surface.id ?? COMPOSER_ID}
              onRespond={question.onRespond}
              onStop={running ? surface.onStop : undefined}
            />
          )
        }
        footer={
          <ComposerBottomBar
            project={project}
            environment={environment}
            status={status}
            contextUsage={contextUsage}
            compacting={compacting}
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
