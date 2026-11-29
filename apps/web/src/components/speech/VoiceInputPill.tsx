import { Check as CheckIcon, X as XIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoiceLive } from "@/speech/voiceLiveStore.ts";
import { formatElapsed, type VoicePhase } from "@/speech/voiceModel.ts";
import { VoiceLevelBars } from "./VoiceLevelBars.tsx";

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

const statusText = (phase: VoicePhase) =>
  phase.kind === "preparing"
    ? "Starting microphone…"
    : phase.kind === "recording"
      ? "Listening…"
      : "Transcribing…";

export function VoiceInputPill({
  controller,
  phase,
  className,
  inline = false,
}: {
  readonly controller: VoiceController;
  readonly phase: VoicePhase;
  readonly className?: string;
  readonly inline?: boolean;
}) {
  const live = useVoiceLive(controller.live);
  if (phase.kind === "idle") return null;
  if (inline) {
    return <InlineVoicePill controller={controller} phase={phase} live={live} />;
  }

  if (phase.kind === "error") {
    return (
      <div
        role="alert"
        className={cn("flex min-h-8 items-center gap-2 px-4 text-label text-danger", className)}
      >
        <span className="min-w-0 flex-1 truncate" title={phase.message}>
          {phase.message}
        </span>
        {phase.action !== null && (
          <Link
            to="/settings/$section"
            params={{ section: "voice" }}
            className="shrink-0 rounded-chip px-1 text-fg-secondary underline-offset-2 outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
          >
            Voice settings
          </Link>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss"
          onClick={() => controller.dismissError()}
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
    );
  }

  const recording = phase.kind === "recording";
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("flex min-h-8 items-center gap-2.5 px-4 text-label", className)}
    >
      {recording ? (
        <VoiceLevelBars levels={live.levels} className="shrink-0 text-danger" />
      ) : (
        <DotSpinner variant="loading" label="Working" className="text-fg-muted" />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          live.preview ? "text-fg-secondary" : "text-fg-muted",
        )}
        title={live.preview || undefined}
      >
        {live.preview || statusText(phase)}
      </span>
      {recording && (
        <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">
          {formatElapsed(live.elapsedMs)}
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Cancel dictation"
        tooltip="Cancel · Esc"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => controller.cancel()}
      >
        <Icon icon={XIcon} />
      </Button>
      {recording && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void controller.stop()}
        >
          <Icon icon={CheckIcon} />
          Done
        </Button>
      )}
    </div>
  );
}

function InlineVoicePill({
  controller,
  phase,
  live,
}: {
  readonly controller: VoiceController;
  readonly phase: Exclude<VoicePhase, { readonly kind: "idle" }>;
  readonly live: ReturnType<typeof useVoiceLive>;
}) {
  if (phase.kind === "error") {
    return (
      <div role="alert" className="flex h-7 min-w-0 items-center gap-1.5 pr-0.5 pl-2.5 text-label">
        <span className="min-w-0 max-w-[14rem] truncate text-danger" title={phase.message}>
          {phase.message}
        </span>
        {phase.action !== null && (
          <Link
            to="/settings/$section"
            params={{ section: "voice" }}
            className="shrink-0 rounded-chip px-1 text-fg-secondary underline-offset-2 outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
          >
            Settings
          </Link>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss"
          onClick={() => controller.dismissError()}
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
    );
  }

  const recording = phase.kind === "recording";
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-7 min-w-0 items-center gap-1.5 pr-0.5 pl-2.5 text-label"
    >
      {recording ? (
        <VoiceLevelBars levels={live.levels} bars={8} className="shrink-0 text-danger" />
      ) : (
        <DotSpinner variant="loading" label="Working" className="text-fg-muted" />
      )}
      <span
        className={cn(
          "min-w-0 max-w-[14rem] truncate",
          live.preview ? "text-fg-secondary" : "text-fg-muted",
        )}
        title={live.preview || undefined}
      >
        {live.preview || statusText(phase)}
      </span>
      {recording && (
        <span className="shrink-0 font-mono text-meta text-fg-muted tabular-nums">
          {formatElapsed(live.elapsedMs)}
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Cancel dictation"
        tooltip="Cancel · Esc"
        onMouseDown={keepFocus}
        onClick={() => controller.cancel()}
      >
        <Icon icon={XIcon} />
      </Button>
      {recording && (
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label="Finish dictation"
          tooltip="Done"
          onMouseDown={keepFocus}
          onClick={() => void controller.stop()}
        >
          <Icon icon={CheckIcon} />
        </Button>
      )}
    </div>
  );
}

export function ComposerVoicePill({
  composerVoice,
  inline = false,
}: {
  readonly composerVoice: ComposerVoice;
  readonly inline?: boolean;
}) {
  const { voice, showPill } = composerVoice;
  const still = useReducedMotion() === true || isSoftwareRenderer();
  if (voice === null) return null;
  const phase = voice.snapshot.phase;
  if (!inline) {
    return showPill ? <VoiceInputPill controller={voice.controller} phase={phase} /> : null;
  }
  return (
    <AnimatePresence initial={false}>
      {showPill && (
        <WidthMorphingPill key="voice-pill" still={still}>
          <VoiceInputPill controller={voice.controller} phase={phase} inline />
        </WidthMorphingPill>
      )}
    </AnimatePresence>
  );
}

function WidthMorphingPill({
  still,
  children,
}: {
  readonly still: boolean;
  readonly children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentWidth, setContentWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (content === null || still) return;
    const observer = new ResizeObserver((entries) => {
      setContentWidth(entries[0]?.borderBoxSize[0]?.inlineSize ?? content.offsetWidth);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [still]);

  return (
    <motion.div
      initial={{ opacity: 0, width: 0, marginRight: 0, scale: 0.96 }}
      animate={{
        opacity: 1,
        width: still || contentWidth === null ? "auto" : contentWidth,
        marginRight: 4,
        scale: 1,
      }}
      exit={{ opacity: 0, width: 0, marginRight: 0, scale: 0.96 }}
      transition={still ? { duration: 0 } : spring.snappy}
      className="flex h-7 min-w-0 shrink justify-end overflow-hidden rounded-control bg-fg/[0.06] whitespace-nowrap ring-1 ring-edge/80"
    >
      <div ref={contentRef} className="w-max shrink-0">
        {children}
      </div>
    </motion.div>
  );
}
