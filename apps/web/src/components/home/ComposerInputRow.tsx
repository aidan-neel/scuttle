import { Lamp as LampIcon } from "@mynaui/icons-react";
import type { ComponentProps, ReactNode } from "react";
import { COMPOSER_CONTROL } from "@/components/ui/composerControl.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { cn } from "@/lib/utils";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import type { ActiveDispatchMode } from "./ComposerBottomBar.tsx";
import { ComposerUploadStatus } from "./ComposerEmbedNode.tsx";
import { ComposerPlusMenu } from "./ComposerPlusMenu.tsx";
import { ComposerPrimaryAction } from "./ComposerSendControls.tsx";

export function PlanModePill({ onPlanOff }: { readonly onPlanOff: () => void }) {
  return (
    <Tooltip content="Plan mode is on. Click to turn it off.">
      <button
        type="button"
        tabIndex={0}
        aria-pressed
        onClick={onPlanOff}
        className={cn(
          COMPOSER_CONTROL,
          "flex shrink-0 cursor-pointer items-center gap-1.5 text-label text-input outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus",
        )}
      >
        <Icon icon={LampIcon} className="size-[1.125rem]" />
        <span className="@max-sm/composer:sr-only">Plan</span>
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

/** How the row shares the composer with dictation: its text stays put, or the whole row gives way. */
export type InputRowPresence = "shown" | "draft-only" | "hidden";

interface ComposerInputRowProps {
  readonly plusMenu: ComponentProps<typeof ComposerPlusMenu>;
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
  readonly presence?: InputRowPresence;
  readonly children?: ReactNode;
}

/**
 * One row at every length: the draft grows between its controls, which stay on the last line, so
 * wrapping text never moves a control or changes the layout.
 */
export function ComposerInputRow({
  plusMenu,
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
  presence = "shown",
  children,
}: ComposerInputRowProps) {
  const controlsHidden = presence !== "shown" && "invisible";

  return (
    <div data-composer-row="" className="col-start-1 row-start-1 min-w-0">
      <div className="flex items-end">
        <div
          className={cn(
            "flex shrink-0 items-center gap-0.5 py-[0.4375rem] pl-[0.4375rem]",
            controlsHidden,
          )}
        >
          <ComposerPlusMenu {...plusMenu} />
          {onPlanOff && <PlanModePill onPlanOff={onPlanOff} />}
        </div>

        {/* Opacity rather than visibility: a hidden editor would lose focus and its shortcuts. */}
        <div className={cn("min-w-0 flex-1", presence === "hidden" && "opacity-0")}>{children}</div>

        <div
          data-composer-actions=""
          className={cn(
            "ml-auto flex shrink-0 items-center gap-1 py-[0.4375rem] pr-[0.4375rem] pointer-coarse:gap-4",
            controlsHidden,
          )}
        >
          <ComposerUploadStatus
            uploadingCount={uploadingCount}
            uploadError={null}
            onDismissError={onDismissUploadError}
          />
          {voice}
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

      {uploadError !== null && (
        <div className="px-2 pb-2.5">
          <ComposerUploadStatus
            uploadingCount={0}
            uploadError={uploadError}
            onDismissError={onDismissUploadError}
          />
        </div>
      )}
    </div>
  );
}
