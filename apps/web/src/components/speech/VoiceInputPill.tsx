import { Check as CheckIcon, X as XIcon } from "@mynaui/icons-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { spring } from "@/lib/motion.ts";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils";
import { useMicrophoneInventory } from "@/speech/microphones.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import { preparingText } from "@/speech/voiceAnnouncement.ts";
import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoiceLive } from "@/speech/voiceLiveStore.ts";
import { type ActiveVoicePhase, formatElapsed, isActivePhase } from "@/speech/voiceModel.ts";
import { VoiceLevelBars } from "./VoiceLevelBars.tsx";

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

const INLINE = "flex h-7 min-w-0 items-center gap-1.5 pr-0.5 pl-2.5 text-label";
const BLOCK = "flex min-h-8 min-w-0 items-center gap-2.5 px-4 text-label";

function usePhaseText(phase: ActiveVoicePhase): string {
  const inventory = useMicrophoneInventory();
  if (phase.kind === "preparing") return preparingText(inventory);
  if (phase.kind === "transcribing") return "Transcribing…";
  if (phase.switching) return "Switching microphone…";
  return phase.microphone ?? inventory.defaultLabel ?? "Listening…";
}

export function VoiceInputPill({
  controller,
  phase,
  className,
  inline = false,
  onFocusLeft,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
  readonly className?: string;
  readonly inline?: boolean;
  readonly onFocusLeft?: () => void;
}) {
  const live = useVoiceLive(controller.live);
  const text = usePhaseText(phase);
  const recording = phase.kind === "recording";
  const listening = recording && !phase.switching;
  return (
    <div
      className={cn(inline ? INLINE : BLOCK, className)}
      onClickCapture={(event) => {
        if (event.currentTarget.contains(document.activeElement)) onFocusLeft?.();
      }}
    >
      {listening ? (
        <VoiceLevelBars
          levels={live.levels}
          bars={inline ? 8 : 12}
          className="shrink-0 text-danger"
        />
      ) : (
        <DotSpinner
          variant="loading"
          label={text}
          className={cn("text-fg-muted", inline && "@max-sm/composer:hidden")}
        />
      )}
      <span
        title={live.preview || text}
        className={cn(
          "min-w-0 truncate",
          inline ? "max-w-[14rem] @max-sm/composer:max-w-[5.5rem]" : "flex-1",
          inline && listening && "@max-sm/composer:hidden",
          live.preview ? "text-fg-secondary" : "text-fg-muted",
        )}
      >
        {live.preview || text}
      </span>
      {listening && (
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
          size={inline ? "icon-sm" : "sm"}
          aria-label="Finish dictation"
          tooltip="Done"
          className={inline ? "@max-sm/composer:hidden" : undefined}
          onMouseDown={keepFocus}
          onClick={() => void controller.stop()}
        >
          <Icon icon={CheckIcon} />
          {!inline && "Done"}
        </Button>
      )}
    </div>
  );
}

export function ComposerVoicePill({ composerVoice }: { readonly composerVoice: ComposerVoice }) {
  const { voice, mine, focusEditor } = composerVoice;
  const software = useSoftwareRenderer();
  const still = useReducedMotion() === true || software;
  if (voice === null) return null;
  const { phase } = voice.snapshot;
  return (
    <AnimatePresence initial={false}>
      {mine && isActivePhase(phase) && (
        <WidthMorphingPill key="voice-pill" still={still}>
          <VoiceInputPill
            controller={voice.controller}
            phase={phase}
            inline
            onFocusLeft={focusEditor}
          />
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
