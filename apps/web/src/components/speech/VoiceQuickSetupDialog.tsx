import { Dialog } from "@base-ui/react/dialog";
import {
  Check as CheckIcon,
  Download as DownloadIcon,
  Microphone as MicrophoneIcon,
} from "@mynaui/icons-react";
import type { SpeechModelInfo } from "@scuttle/contracts";
import { chooseSetupSpeechModel } from "@scuttle/shared/speech";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogFooter,
  DialogShell,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut } from "@/lib/motion.ts";
import { isSoftwareRenderer, useSoftwareRenderer } from "@/lib/renderMode.ts";
import { formatModelSize, summarizeLanguages } from "@/speech/modelFormat.ts";
import { isBusyModel, preferredLanguages, useSpeechModels } from "@/speech/useSpeechModels.ts";
import { useVoice } from "@/speech/VoiceContext.tsx";
import { isSpeechModelReady, type VoiceController } from "@/speech/voiceController.ts";
import type { VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import { ModelProgress } from "./ModelProgress.tsx";

const HEIGHT_TRANSITION = "height 220ms cubic-bezier(0.23, 1, 0.32, 1)";
const CONFIRM_POLL_MS = 1_000;
const CONFIRM_ATTEMPTS = 8;
const READY_HOLD_MS = 700;
const STALLED_MESSAGE = "The model is installed but speech isn't ready. Try More models.";
const CARD = "rounded-row bg-fg/[0.04] shadow-raised p-3";

type SetupStep =
  | { readonly kind: "download"; readonly model: SpeechModelInfo }
  | { readonly kind: "busy"; readonly model: SpeechModelInfo }
  | { readonly kind: "confirming" }
  | { readonly kind: "stalled"; readonly message: string }
  | { readonly kind: "ready" };

export function VoiceQuickSetupDialog() {
  const voice = useVoice();
  const moreModelsRef = useRef<HTMLButtonElement>(null);
  if (voice === null) return null;
  return (
    <DialogShell
      open={voice.snapshot.setupOpen}
      onOpenChange={(open) => voice.controller.setSetupOpen(open)}
      initialFocus={moreModelsRef}
      className="top-[18vh] w-[min(26rem,calc(100vw-2rem))]"
    >
      <SetupBody {...voice} moreModelsRef={moreModelsRef} />
    </DialogShell>
  );
}

function useMorphHeight() {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (outer === null || inner === null) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let measured = false;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const height = entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height;
      outer.style.transition =
        measured && !reduced && !isSoftwareRenderer() ? HEIGHT_TRANSITION : "none";
      outer.style.height = `${height}px`;
      measured = true;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  return { outerRef, innerRef };
}

function useConfirmedReady(controller: VoiceController, modelReady: boolean, statusReady: boolean) {
  const [stalled, setStalled] = useState(false);
  const confirm = useEffectEvent(() => controller.refresh().catch(() => undefined));
  useEffect(() => {
    if (!modelReady || statusReady) return;
    let attempts = 0;
    void confirm();
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts >= CONFIRM_ATTEMPTS) {
        clearInterval(timer);
        setStalled(true);
        return;
      }
      void confirm();
    }, CONFIRM_POLL_MS);
    return () => {
      clearInterval(timer);
      setStalled(false);
    };
  }, [modelReady, statusReady]);
  return stalled;
}

function SetupBody({
  controller,
  snapshot,
  moreModelsRef,
}: {
  readonly controller: VoiceController;
  readonly snapshot: VoiceSnapshot;
  readonly moreModelsRef: RefObject<HTMLButtonElement | null>;
}) {
  const navigate = useNavigate();
  const models = useSpeechModels(controller);
  const { outerRef, innerRef } = useMorphHeight();
  const software = useSoftwareRenderer();
  const still = useReducedMotion() === true || software;
  const { status, settings } = snapshot;
  const choice = chooseSetupSpeechModel(models.models, {
    selectedModelId: settings.modelId,
    intent: settings.language,
    preferred: preferredLanguages(),
    benchmarkTier: status?.supported ? status.benchmarkTier : undefined,
  });
  const model = choice?.model ?? models.models.find((entry) => entry.recommended);
  const modelReady = model?.state === "installed" && model.active;
  const statusReady = isSpeechModelReady(status);
  const stalled = useConfirmedReady(controller, modelReady, statusReady);
  const confirmed = modelReady && statusReady;

  useEffect(() => {
    if (!confirmed) return;
    const timer = setTimeout(() => controller.setSetupOpen(false), READY_HOLD_MS);
    return () => clearTimeout(timer);
  }, [controller, confirmed]);

  const pendingSelect = model?.state === "installed" && !model.active ? model.id : null;
  const selectModel = useEffectEvent((modelId: string) => void models.select(modelId));
  useEffect(() => {
    if (pendingSelect !== null) selectModel(pendingSelect);
  }, [pendingSelect]);

  const openSettings = () => {
    controller.setSetupOpen(false);
    void navigate({ to: "/settings/$section", params: { section: "voice" } });
  };

  const step: SetupStep | null =
    model === undefined
      ? null
      : confirmed
        ? { kind: "ready" }
        : isBusyModel(model)
          ? { kind: "busy", model }
          : model.state === "downloadable"
            ? { kind: "download", model }
            : stalled || models.actionError !== null
              ? { kind: "stalled", message: models.actionError ?? STALLED_MESSAGE }
              : { kind: "confirming" };
  const fade = {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: still ? { duration: 0 } : { duration: 0.16, ease: easeOut },
  };

  return (
    <>
      <DialogCloseButton />
      <div ref={outerRef} className="overflow-hidden">
        <div ref={innerRef} className="flex flex-col gap-4 px-5 pt-5 pb-5">
          <span className="grid size-9 place-items-center rounded-row bg-fg/[0.06] text-fg-secondary">
            <Icon icon={MicrophoneIcon} className="size-4.5" />
          </span>
          <div className="space-y-1">
            <Dialog.Title className="text-title font-medium text-fg">Set up dictation</Dialog.Title>
            <Dialog.Description className="text-label text-fg-muted">
              Download a local speech model.
            </Dialog.Description>
          </div>
          {model === undefined && models.state.kind === "loading" && <ModelCardSkeleton />}
          {models.state.kind === "error" && <DialogAlert message={models.state.message} />}
          {model !== undefined && (
            <div className={`space-y-2.5 ${CARD}`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-body font-medium text-fg">{model.name}</span>
                <span className="shrink-0 text-meta text-fg-muted">
                  {formatModelSize(model.size)} · {summarizeLanguages(model.languages)}
                </span>
              </div>
              <p className="text-label text-fg-muted">{model.description}</p>
              <AnimatePresence initial={false} mode="wait">
                {step !== null && step.kind !== "download" && (
                  <motion.div key={step.kind} {...fade} className="flex h-6 items-center gap-2">
                    <StepStatus step={step} onCancel={(id) => void models.cancel(id)} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
          {models.actionError !== null && step?.kind !== "stalled" && (
            <DialogAlert message={models.actionError} />
          )}
        </div>
      </div>
      <DialogFooter>
        <Button
          ref={moreModelsRef}
          tabIndex={0}
          variant="ghost"
          size="dialog"
          onClick={openSettings}
        >
          More models
        </Button>
        <span className="flex-1" />
        {step !== null && (
          <SetupAction
            step={step}
            onDownload={(id) => void models.download(id)}
            onClose={() => controller.setSetupOpen(false)}
          />
        )}
      </DialogFooter>
    </>
  );
}

function StepStatus({
  step,
  onCancel,
}: {
  readonly step: Exclude<SetupStep, { readonly kind: "download" }>;
  readonly onCancel: (modelId: string) => void;
}) {
  if (step.kind === "busy") {
    return (
      <>
        <ModelProgress model={step.model} />
        <Button tabIndex={0} variant="ghost" size="sm" onClick={() => onCancel(step.model.id)}>
          Cancel
        </Button>
      </>
    );
  }
  if (step.kind === "ready") {
    return (
      <span role="status" className="flex items-center gap-1.5 text-label text-fg">
        <Icon icon={CheckIcon} className="size-[0.9375rem] text-success" />
        Ready for dictation
      </span>
    );
  }
  if (step.kind === "stalled") {
    return <DialogAlert message={step.message} />;
  }
  return (
    <span role="status" className="flex items-center gap-2 text-label text-fg-muted">
      <DotSpinner variant="loading" label="Finishing setup" />
      Finishing setup…
    </span>
  );
}

function SetupAction({
  step,
  onDownload,
  onClose,
}: {
  readonly step: SetupStep;
  readonly onDownload: (modelId: string) => void;
  readonly onClose: () => void;
}) {
  if (step.kind === "download") {
    return (
      <Button
        tabIndex={0}
        variant="primary"
        size="dialog"
        onClick={() => onDownload(step.model.id)}
      >
        <Icon icon={DownloadIcon} />
        Download {formatModelSize(step.model.size)}
      </Button>
    );
  }
  if (step.kind === "ready") {
    return (
      <Button tabIndex={0} variant="primary" size="dialog" onClick={onClose}>
        <Icon icon={CheckIcon} />
        Ready
      </Button>
    );
  }
  if (step.kind === "stalled") return null;
  return (
    <Button variant="primary" size="dialog" disabled>
      {step.kind === "busy" ? "Downloading…" : "Finishing…"}
    </Button>
  );
}

function ModelCardSkeleton() {
  return (
    <div role="status" className={`space-y-2.5 ${CARD}`}>
      <span className="sr-only">Finding the best model for this device…</span>
      <div aria-hidden className="flex items-center justify-between gap-3">
        <span className="h-4 w-32 rounded-chip bg-fg/[0.07]" />
        <span className="h-3 w-20 rounded-chip bg-fg/[0.05]" />
      </div>
      <div aria-hidden className="space-y-1.5">
        <span className="block h-3 w-full rounded-chip bg-fg/[0.05]" />
        <span className="block h-3 w-3/4 rounded-chip bg-fg/[0.05]" />
      </div>
    </div>
  );
}
