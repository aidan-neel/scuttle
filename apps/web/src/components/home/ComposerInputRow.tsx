import { Lamp as LampIcon } from "@mynaui/icons-react";
import type { ComponentProps, ReactNode } from "react";
import { DICTATION_METER_ROOM } from "@/components/speech/ComposerDictationBar.tsx";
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
    ? `Steer now, or ${alternateSend} to queue`
    : `Queue message, or ${alternateSend} to steer`;
};

/**
 * Where a composer keeps its place and model controls: on a bar beneath the surface, or on a second
 * row inside it, which also moves the draft onto a taller row of its own.
 */
export type ComposerTray =
  | { readonly kind: "beneath"; readonly bar: ReactNode }
  | { readonly kind: "inside"; readonly place: ReactNode; readonly model: ReactNode };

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
  /** Dictation's controls, which stand over the row's own while it runs. */
  readonly dictation?: ReactNode;
  readonly tray: ComposerTray;
  readonly children?: ReactNode;
}

/** The draft and its controls, on one row or two depending on where the tray sits. */
export function ComposerInputRow({
  dictation = null,
  tray,
  children,
  ...controls
}: ComposerInputRowProps) {
  const dictating = dictation !== null;
  const covered = dictating && "invisible";

  return (
    <div data-composer-row="" className="min-w-0">
      {tray.kind === "beneath" ? (
        <div className="relative flex items-end">
          <AddControls {...controls} className={cn("py-[0.4375rem] pl-[0.4375rem]", covered)} />
          <div className={cn("min-w-0 flex-1", dictating && DICTATION_METER_ROOM)}>{children}</div>
          <SendControls
            {...controls}
            dictating={dictating}
            className="py-[0.4375rem] pr-[0.4375rem]"
          />
          {dictating && (
            <div className="pointer-events-none absolute inset-x-[0.4375rem] bottom-[0.4375rem] h-[1.875rem]">
              {dictation}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="min-w-0">{children}</div>
          <div data-composer-tray="" className="@container/tray px-2 pb-2">
            <div className="relative flex items-center gap-0.5">
              <div className={cn("contents", covered)}>
                <AddControls {...controls} />
                {tray.place}
                <span className="min-w-2 flex-1" />
                {tray.model}
              </div>
              <SendControls {...controls} dictating={dictating} />
              {dictation}
            </div>
          </div>
        </>
      )}

      {controls.uploadError !== null && (
        <div className="px-2 pb-2.5">
          <ComposerUploadStatus
            uploadingCount={0}
            uploadError={controls.uploadError}
            onDismissError={controls.onDismissUploadError}
          />
        </div>
      )}
    </div>
  );
}

type RowControls = Omit<ComposerInputRowProps, "dictation" | "tray" | "children"> & {
  readonly className?: string;
};

/** An upload shows inside the plus button, so the draft beside it never gives up width and rewraps. */
function AddControls({ plusMenu, onPlanOff, uploadingCount, className }: RowControls) {
  const uploading = uploadingCount > 0;

  return (
    <div
      data-composer-add=""
      className={cn("relative flex shrink-0 items-center gap-0.5", className)}
    >
      <ComposerPlusMenu {...plusMenu} uploading={uploading} />
      <span role="status" className="sr-only">
        {uploading ? "Uploading image…" : ""}
      </span>
      {onPlanOff && <PlanModePill onPlanOff={onPlanOff} />}
    </div>
  );
}

function SendControls({
  dictating,
  running,
  stoppable = false,
  canSend,
  hasDraft,
  onStop,
  sendLabel = "Send message",
  dispatchMode,
  voice,
  className,
}: RowControls & { readonly dictating: boolean }) {
  return (
    <div
      data-composer-actions=""
      className={cn("ml-auto flex shrink-0 items-center gap-1 pointer-coarse:gap-4", className)}
    >
      <div className={cn("contents", dictating && "invisible")}>{voice}</div>
      <ComposerPrimaryAction
        label={sendLabel}
        hint={hasDraft ? sendHint(dispatchMode) : undefined}
        ready={hasDraft}
        disabled={!canSend}
        onStop={running || stoppable ? onStop : undefined}
        stopLabel={running ? "Stop running turn" : "Stop all workers"}
      />
    </div>
  );
}
