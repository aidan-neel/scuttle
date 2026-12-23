import {
  DangerCircle as DangerCircleIcon,
  MicrophoneOff as MicrophoneOffIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import type { VoiceController } from "@/speech/voiceController.ts";
import type { VoiceProblem } from "@/speech/voiceModel.ts";

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

const focusedInside = (element: HTMLElement) => element.contains(document.activeElement);

export function VoiceNotice({
  tone,
  title,
  detail,
  children,
  onDismiss,
  onHold,
  onFocusLeft,
  className,
}: {
  readonly tone: VoiceProblem["tone"];
  readonly title: string;
  readonly detail: string | null;
  readonly children?: ReactNode;
  readonly onDismiss: () => void;
  readonly onHold?: ((held: boolean) => void) | undefined;
  readonly onFocusLeft?: (() => void) | undefined;
  readonly className?: string;
}) {
  return (
    <div
      data-voice-notice
      className={cn("flex items-start gap-2 text-label", className)}
      onPointerEnter={() => onHold?.(true)}
      onPointerLeave={(event) => onHold?.(focusedInside(event.currentTarget))}
      onFocus={() => onHold?.(true)}
      onBlur={() => onHold?.(false)}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onFocusLeft?.();
        onDismiss();
      }}
      onClickCapture={(event) => {
        if (focusedInside(event.currentTarget)) onFocusLeft?.();
      }}
    >
      <Icon
        icon={tone === "danger" ? DangerCircleIcon : MicrophoneOffIcon}
        className={cn(
          "mt-0.5 size-[0.9375rem] shrink-0",
          tone === "danger" ? "text-danger" : "text-fg-muted",
        )}
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-44 wrap-anywhere">
          <p className="font-medium text-fg">{title}</p>
          {detail !== null && <p className="text-pretty text-fg-muted">{detail}</p>}
        </div>
        {children !== undefined && (
          <div className="-mt-0.5 flex items-center gap-1">{children}</div>
        )}
      </div>
      <Button
        type="button"
        tabIndex={0}
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss"
        className="-mt-px pointer-coarse:after:absolute pointer-coarse:after:-inset-2"
        onMouseDown={keepFocus}
        onClick={onDismiss}
      >
        <Icon icon={XIcon} />
      </Button>
    </div>
  );
}

export function VoiceProblemNotice({
  controller,
  problem,
  onFocusLeft,
  className,
}: {
  readonly controller: VoiceController;
  readonly problem: VoiceProblem;
  readonly onFocusLeft?: (() => void) | undefined;
  readonly className?: string;
}) {
  const actions = (
    <>
      {problem.retry && (
        <Button
          type="button"
          tabIndex={0}
          variant="secondary"
          size="sm"
          onMouseDown={keepFocus}
          onClick={() => void controller.retry()}
        >
          Try again
        </Button>
      )}
      {problem.settings && (
        <Link
          tabIndex={0}
          to="/settings/$section"
          params={{ section: "voice" }}
          className={buttonClass("ghost", "sm")}
        >
          Voice settings
        </Link>
      )}
    </>
  );
  return (
    <VoiceNotice
      {...problem}
      onDismiss={controller.dismissError}
      onHold={controller.holdError}
      onFocusLeft={onFocusLeft}
      className={className ?? ""}
    >
      {problem.settings || problem.retry ? actions : undefined}
    </VoiceNotice>
  );
}

export function SettingsVoiceNotice({
  problem,
  onDismiss,
}: {
  readonly problem: VoiceProblem;
  readonly onDismiss: () => void;
}) {
  return (
    <div role="status" className="mx-4 mb-3 rounded-row bg-fg/[0.04] px-3 py-2">
      <VoiceNotice
        tone={problem.tone}
        title={problem.title}
        detail={problem.detail}
        onDismiss={onDismiss}
      />
    </div>
  );
}
