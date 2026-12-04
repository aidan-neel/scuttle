import { Lamp as LampIcon, Stop as StopIcon } from "@mynaui/icons-react";
import type {
  GitBranchInfo,
  ModelSelection,
  ProviderSnapshot,
  QueuedTurn,
  RuntimeMode,
  SendTurnResult,
  ThreadRuntime,
} from "@scuttle/contracts";
import type { ComponentProps, ReactNode } from "react";
import type { ActiveTurnDispatch } from "@/components/settings/preferences.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";
import {
  type ComposerProjectControl,
  ProjectPicker,
  TRAY_YIELDS_NEXT,
} from "./ComposerContextBar.tsx";
import { ComposerContextPopover } from "./ComposerContextPopover.tsx";
import { ComposerUploadStatus } from "./ComposerEmbedNode.tsx";
import { ComposerPlusMenu } from "./ComposerPlusMenu.tsx";
import { ComposerTrayLocation } from "./ComposerTrayLocation.tsx";
import type { ComposerContextUsage } from "./contextUsage.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { RuntimeModeChip } from "./RuntimeModeChip.tsx";
import { SendArrowIcon } from "./SendArrowIcon.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";

export type ActiveDispatchMode = ActiveTurnDispatch;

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

export const COMPOSER_INLINE_EDITOR = "@lg/composer:order-1 @lg/composer:basis-0 @lg/composer:grow";
const COMPOSER_INLINE_TRAILING = "@lg/composer:order-2";

interface ComposerActionRowProps {
  readonly compact: boolean;
  readonly plusMenu: ComponentProps<typeof ComposerPlusMenu>;
  readonly onPlanOff: (() => void) | null;
  readonly uploadingCount: number;
  readonly uploadError: string | null;
  readonly onDismissUploadError: () => void;
  readonly running: boolean;
  readonly canSend: boolean;
  readonly hasDraft: boolean;
  readonly onStop: (() => void) | undefined;
  readonly sendLabel?: string;
  readonly voice?: ReactNode;
  readonly voicePill?: ReactNode;
}

export function ComposerActionRow({
  compact,
  plusMenu,
  onPlanOff,
  uploadingCount,
  uploadError,
  onDismissUploadError,
  running,
  canSend,
  hasDraft,
  onStop,
  sendLabel = "Send message",
  voice,
  voicePill,
}: ComposerActionRowProps) {
  const showStop = running && onStop !== undefined;
  return (
    <>
      <div className="flex max-w-1/2 min-w-0 items-center gap-1 pb-1.5 pl-1.5">
        <ComposerPlusMenu {...plusMenu} />
        {onPlanOff && (
          <Tooltip content="Plan mode is on. Click to turn it off.">
            <button
              type="button"
              aria-pressed
              onClick={onPlanOff}
              className="flex h-7 cursor-pointer items-center gap-1 rounded-row px-2 font-mono text-[0.78125rem] text-input outline-none transition-colors duration-(--dur-hover) hover:bg-input/[0.1] focus-visible:shadow-focus"
            >
              <Icon icon={LampIcon} className="size-[0.9375rem]" />
              Plan
            </button>
          </Tooltip>
        )}
        <ComposerUploadStatus
          uploadingCount={uploadingCount}
          uploadError={uploadError}
          onDismissError={onDismissUploadError}
        />
      </div>
      <div
        className={cn(
          "ml-auto flex min-w-0 items-center gap-1 pr-1.5 pb-1.5",
          compact && COMPOSER_INLINE_TRAILING,
        )}
      >
        <div className="flex min-w-0 items-center">
          {voicePill}
          {voice}
        </div>
        <div className="flex items-center gap-1 pointer-coarse:ml-1 pointer-coarse:gap-4">
          {showStop && (
            <Button
              type="button"
              variant="destructive"
              size="icon"
              aria-label="Stop running turn"
              onClick={onStop}
              className="pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
            >
              <Icon icon={StopIcon} />
            </Button>
          )}
          {(!showStop || hasDraft) && (
            <Button
              type="submit"
              variant={hasDraft ? "primary" : "secondary"}
              size="icon"
              aria-label={sendLabel}
              disabled={!canSend}
              className="disabled:opacity-50 pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
            >
              <SendArrowIcon />
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

export interface ComposerStatus {
  readonly runtime: ThreadRuntime;
  readonly branch?: string;
  readonly branches?: ReadonlyArray<GitBranchInfo>;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly gitRepo?: boolean;
  readonly onRuntimeChange?: (runtime: ThreadRuntime) => void;
  readonly onBranchChange?: (branch: string) => void;
  readonly location?: ThreadLocationControl;
  readonly locationSlot?: ReactNode;
}

// One truncating row; a tray too narrow for that wraps each group onto its own row.
const TRAY_GROUP =
  "contents @max-sm/tray:flex @max-sm/tray:min-w-0 @max-sm/tray:items-center @max-sm/tray:gap-0.5";

const TRAY_MODEL_ACCOUNT = "[&_[data-model-account]]:min-w-0 [&_[data-model-account]]:shrink-[1e6]";

interface ComposerBottomBarProps {
  readonly project: ComposerProjectControl | undefined;
  readonly status: ComposerStatus | undefined;
  readonly contextUsage: ComposerContextUsage | undefined;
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
  status,
  contextUsage,
  threadCompactAtTokens,
  onCompactAtChange,
  providers,
  modelSelection,
  onModelSelectionChange,
  runtimeMode,
  onRuntimeModeChange,
}: ComposerBottomBarProps) {
  return (
    <div
      data-composer-tray=""
      className="@container/tray mx-[max(0.75rem,3%)] -mt-2 overflow-hidden rounded-b-composer bg-panel pt-2 shadow-[inset_0_0_0_1px_var(--color-edge)]"
    >
      <div className="flex min-h-8 items-center gap-0.5 px-1.5 @max-sm/tray:flex-wrap @max-sm/tray:py-1">
        {(project || status) && (
          <div className={cn(TRAY_GROUP, "@max-sm/tray:w-full")}>
            {project && (
              <ProjectPicker
                project={project}
                side="top"
                className={cn("[&>span]:max-w-28", TRAY_YIELDS_NEXT)}
              />
            )}

            {status && <ComposerTrayLocation status={status} />}
          </div>
        )}

        <span className="min-w-2 flex-1 @max-sm/tray:hidden" />

        <div className={cn(TRAY_GROUP, "@max-sm/tray:ml-auto @max-sm/tray:max-w-full")}>
          {runtimeMode !== undefined && onRuntimeModeChange !== undefined && (
            <RuntimeModeChip mode={runtimeMode} onChange={onRuntimeModeChange} />
          )}
          <div className={cn("flex", TRAY_YIELDS_NEXT, "min-w-24", TRAY_MODEL_ACCOUNT)}>
            <ModelPicker
              providers={providers}
              selection={modelSelection}
              onChange={onModelSelectionChange}
              align="end"
            />
          </div>
          {contextUsage && (
            <ComposerContextPopover
              usage={contextUsage}
              threadCompactAtTokens={threadCompactAtTokens}
              onCompactAtChange={onCompactAtChange}
            />
          )}
        </div>
      </div>
    </div>
  );
}
