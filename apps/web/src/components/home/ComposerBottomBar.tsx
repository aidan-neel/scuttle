import { Lamp as LampIcon } from "@mynaui/icons-react";
import type {
  ModelSelection,
  ProviderSnapshot,
  QueuedTurn,
  RuntimeMode,
  SendTurnResult,
  ThreadRuntime,
} from "@scuttle/contracts";
import type { ComponentProps, ReactNode } from "react";
import type { ActiveTurnDispatch } from "@/components/settings/preferences.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { cn } from "@/lib/utils";
import { ComposerApprovalsMenu } from "./ComposerApprovalsMenu.tsx";
import {
  type ComposerProjectControl,
  ProjectPicker,
  TRAY_ICON_CHIP,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import { ComposerContextPopover } from "./ComposerContextPopover.tsx";
import { ComposerUploadStatus } from "./ComposerEmbedNode.tsx";
import { ComposerPlusMenu } from "./ComposerPlusMenu.tsx";
import { ComposerQuotaChip } from "./ComposerQuotaChip.tsx";
import { ComposerPrimaryAction } from "./ComposerSendControls.tsx";
import { ComposerTrayLocation } from "./ComposerTrayLocation.tsx";
import type { ComposerContextUsage } from "./contextUsage.ts";
import type { ComposerDraft } from "./composerSerialize.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";

export type ActiveDispatchMode = ActiveTurnDispatch;

export interface ComposerDraftPayload extends ComposerDraft {
  readonly mode?: ActiveDispatchMode | undefined;
}

export type ComposerSubmitOutcome =
  | { readonly kind: "started" | "steered" | "edited" }
  | { readonly kind: "queued"; readonly position: number }
  | { readonly kind: "failed" };

export const flipDispatchMode = (mode: ActiveDispatchMode): ActiveDispatchMode =>
  mode === "steer" ? "queue" : "steer";

export const resolveSendMode = (
  running: boolean,
  active: ActiveDispatchMode,
  flip: boolean,
): ActiveDispatchMode | undefined => {
  if (!running) return undefined;
  return flip ? flipDispatchMode(active) : active;
};

export const isQueueShortcut = (event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}): boolean => event.key === "Enter" && event.altKey && !event.shiftKey;

export const toSubmitOutcome = (
  result: SendTurnResult,
  queuedBefore: ReadonlyArray<QueuedTurn>,
): ComposerSubmitOutcome => {
  if (result.kind !== "queued") return { kind: result.kind };
  const item = result.queuedTurn;
  const ahead = queuedBefore.filter((q) => q.id !== item.id && q.position < item.position);
  return { kind: "queued", position: ahead.length + 1 };
};

export const queuedInsteadOfSteerNotice = (
  mode: ActiveDispatchMode | undefined,
  result: SendTurnResult,
): string | null =>
  mode === "steer" && result.kind === "queued"
    ? "Your message couldn't be steered right now, because the thread is moving machines or starting its next message. It's queued and runs next."
    : null;

export const COMPOSER_INLINE_EDITOR = "@lg/composer:order-1 @lg/composer:basis-0 @lg/composer:grow";

export function PlanModePill({ onPlanOff }: { readonly onPlanOff: () => void }) {
  return (
    <Tooltip content="Plan mode is on. Click to turn it off.">
      <button
        type="button"
        tabIndex={0}
        aria-pressed
        onClick={onPlanOff}
        className="flex h-7 cursor-pointer items-center gap-1 rounded-row px-2 font-mono text-[0.78125rem] text-input outline-none transition-colors duration-(--dur-hover) hover:bg-input/[0.1] focus-visible:shadow-focus"
      >
        <Icon icon={LampIcon} className="size-[0.9375rem]" />
        Plan
      </button>
    </Tooltip>
  );
}

const alternateSend = formatShortcut(IS_MAC, ["alt"], "Enter");

const sendHint = (mode: ActiveDispatchMode | undefined) => {
  if (mode === undefined) return undefined;

  return mode === "steer"
    ? `Steer now · ${alternateSend} to queue`
    : `Queue message · ${alternateSend} to steer`;
};

interface ComposerActionRowProps {
  readonly compact: boolean;
  readonly plusMenu: ComponentProps<typeof ComposerPlusMenu>;
  readonly toolbarLeading?: ReactNode;
  readonly toolbarTrailing?: ReactNode;
  readonly onPlanOff: (() => void) | null;
  readonly uploadingCount: number;
  readonly uploadError: string | null;
  readonly onDismissUploadError: () => void;
  readonly running: boolean;
  readonly stoppable?: boolean;
  readonly canSend: boolean;
  readonly hasDraft: boolean;
  readonly onStop: (() => void) | undefined;
  readonly sendLabel?: string;
  readonly dispatchMode?: ActiveDispatchMode | undefined;
  readonly voice?: ReactNode;
  readonly voicePill?: ReactNode;
}

export function ComposerActionRow({
  plusMenu,
  toolbarLeading,
  toolbarTrailing,
  onPlanOff,
  uploadingCount,
  uploadError,
  onDismissUploadError,
  running,
  stoppable = false,
  canSend,
  hasDraft,
  onStop,
  sendLabel = "Send message",
  dispatchMode,
  voice,
  voicePill,
}: ComposerActionRowProps) {
  return (
    <div className="@container/tray flex w-full items-center gap-1.5 px-2.5 pt-0.5 pb-2.5">
      <div className="flex min-w-0 items-center gap-0.5">
        <ComposerPlusMenu {...plusMenu} />
        {toolbarLeading}
        {onPlanOff && <PlanModePill onPlanOff={onPlanOff} />}
        <ComposerUploadStatus
          uploadingCount={uploadingCount}
          uploadError={uploadError}
          onDismissError={onDismissUploadError}
        />
      </div>
      <div data-composer-actions="" className="ml-auto flex min-w-0 items-center gap-1.5">
        {toolbarTrailing}
        <div className="flex min-w-0 items-center">
          {voicePill}
          {voice}
        </div>
        <div className="flex items-center gap-1 pointer-coarse:ml-1 pointer-coarse:gap-4">
          <ComposerPrimaryAction
            label={sendLabel}
            hint={hasDraft ? sendHint(dispatchMode) : undefined}
            ready={hasDraft}
            disabled={!canSend}
            onStop={running || stoppable ? onStop : undefined}
            stopLabel={running ? "Stop running turn" : "Stop all workers"}
          />
        </div>
      </div>
    </div>
  );
}

export function ComposerInlineLeading({
  project,
  environment,
  status,
  runtimeMode,
  onRuntimeModeChange,
}: {
  readonly project: ComposerProjectControl | undefined;
  readonly environment?: ReactNode;
  readonly status: ComposerStatus | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly onRuntimeModeChange?: ((mode: RuntimeMode) => void) | undefined;
}) {
  return (
    <>
      {runtimeMode !== undefined && onRuntimeModeChange !== undefined && (
        <ComposerApprovalsMenu mode={runtimeMode} onChange={onRuntimeModeChange} />
      )}
      {project && (
        <ProjectPicker
          project={project}
          side="top"
          className={cn("[&>span]:max-w-28", TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
        />
      )}
      {environment}
      {status && <ComposerTrayLocation status={status} />}
    </>
  );
}

export function ComposerInlineTrailing({
  contextUsage,
  compacting,
  threadCompactAtTokens,
  onCompactAtChange,
  providers,
  modelSelection,
  onModelSelectionChange,
  runtimeMode,
  onRuntimeModeChange,
}: {
  readonly contextUsage: ComposerContextUsage | undefined;
  readonly compacting?: boolean | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: ((tokens: number | null) => Promise<void> | void) | undefined;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly modelSelection: ModelSelection;
  readonly onModelSelectionChange: (selection: ModelSelection) => void;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly onRuntimeModeChange?: ((mode: RuntimeMode) => void) | undefined;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <ComposerQuotaChip selection={modelSelection} />
      <div className="flex min-w-0">
        <ModelPicker
          providers={providers}
          selection={modelSelection}
          onChange={onModelSelectionChange}
          align="end"
          variant="bare"
          runtimeMode={runtimeMode}
          onRuntimeModeChange={onRuntimeModeChange}
        />
      </div>
      {contextUsage && (
        <ComposerContextPopover
          usage={contextUsage}
          compacting={compacting}
          threadCompactAtTokens={threadCompactAtTokens}
          onCompactAtChange={onCompactAtChange}
        />
      )}
    </div>
  );
}

export interface ComposerStatus {
  readonly runtime: ThreadRuntime;
  readonly branch?: string;
  readonly gitRepo?: boolean;
  readonly scratch?: boolean;
  readonly location?: ThreadLocationControl;
  readonly locationSlot?: ReactNode;
}

export const COMPOSER_SHELF = "mx-4 bg-panel";

// One truncating row; a tray too narrow for that wraps each group onto its own row.
const TRAY_GROUP =
  "contents @max-sm/tray:flex @max-sm/tray:min-w-0 @max-sm/tray:items-center @max-sm/tray:gap-0.5";

interface ComposerBottomBarProps {
  readonly project: ComposerProjectControl | undefined;
  readonly environment?: ReactNode;
  readonly status: ComposerStatus | undefined;
  readonly contextUsage: ComposerContextUsage | undefined;
  readonly compacting?: boolean | undefined;
  readonly threadCompactAtTokens?: number | undefined;
  readonly onCompactAtChange?: ((tokens: number | null) => Promise<void> | void) | undefined;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly modelSelection: ModelSelection;
  readonly onModelSelectionChange: (selection: ModelSelection) => void;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly onRuntimeModeChange?: ((mode: RuntimeMode) => void) | undefined;
}

export function ComposerBottomBar({
  project,
  environment,
  status,
  contextUsage,
  compacting,
  threadCompactAtTokens,
  onCompactAtChange,
  providers,
  modelSelection,
  onModelSelectionChange,
  runtimeMode,
  onRuntimeModeChange,
}: ComposerBottomBarProps) {
  return (
    <div data-composer-tray="" className="@container/tray shrink-0 pt-1 [.composer-dock_&]:pt-0.5">
      <div className="flex min-h-[2.125rem] items-center gap-0.5 px-[0.3125rem] @max-sm/tray:flex-wrap @max-sm/tray:py-1">
        {(project || environment || status) && (
          <div className={cn(TRAY_GROUP, "@max-sm/tray:w-full")}>
            {project && (
              <ProjectPicker
                project={project}
                side="top"
                className={cn("[&>span]:max-w-28", TRAY_YIELDS_NEXT, TRAY_ICON_CHIP)}
              />
            )}

            {environment}

            {status && <ComposerTrayLocation status={status} />}
          </div>
        )}

        <span className="min-w-2 flex-1 @max-sm/tray:hidden" />

        <div className={cn(TRAY_GROUP, "@max-sm/tray:ml-auto @max-sm/tray:max-w-full")}>
          <ComposerQuotaChip selection={modelSelection} />
          <div className={cn("flex", TRAY_YIELDS_NEXT, "min-w-24")}>
            <ModelPicker
              providers={providers}
              selection={modelSelection}
              onChange={onModelSelectionChange}
              align="end"
              variant="bare"
              runtimeMode={runtimeMode}
              onRuntimeModeChange={onRuntimeModeChange}
            />
          </div>
          {contextUsage && (
            <ComposerContextPopover
              usage={contextUsage}
              compacting={compacting}
              threadCompactAtTokens={threadCompactAtTokens}
              onCompactAtChange={onCompactAtChange}
            />
          )}
        </div>
      </div>
    </div>
  );
}
