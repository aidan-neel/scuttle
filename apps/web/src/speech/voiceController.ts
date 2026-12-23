import { describeApiError } from "@scuttle/client-runtime";
import { DEFAULT_SPEECH_SETTINGS, type SpeechStatus, type VoiceHudState } from "@scuttle/contracts";
import { VoiceCaptureError } from "./browserPcmCapture.ts";
import {
  captureIdOf,
  DEFAULT_MICROPHONE_ID,
  fallbackFor,
  openedName,
  type SelectedMicrophone,
} from "./microphoneModel.ts";
import { getSpeechApi } from "./speechClient.ts";
import { createTimeoutSlot } from "./timeoutSlot.ts";
import { createVoiceDelivery } from "./voiceDelivery.ts";
import { createVoiceHud } from "./voiceHud.ts";
import {
  buildTranscriptionOptions,
  captureProblem,
  EMPTY_LIVE,
  hudState,
  IDLE_PHASE,
  isActivePhase,
  microphoneGoneProblem,
  noSpeechProblem,
  problem,
  pushLevel,
  speechHints,
  type VoiceOrigin,
  type VoicePhase,
  type VoiceProblem,
} from "./voiceModel.ts";
import { createVoiceLiveStore, type VoiceLiveStore } from "./voiceLiveStore.ts";
import { createVoicePreferences, type VoiceSpeechApi } from "./voicePreferences.ts";
import { type MicrophoneOpened, startVoiceSession, type VoiceSession } from "./voiceSession.ts";
import { createVoiceTargets } from "./voiceTargets.ts";
import type {
  GlobalShortcutState,
  VoiceNotice,
  VoiceSnapshot,
  VoiceWorkspace,
} from "./voiceSnapshot.ts";

interface VoiceControllerDeps {
  readonly hasFocus: () => boolean;
  readonly setHud: (state: VoiceHudState) => void;
  readonly copyText: (text: string) => Promise<void>;
  readonly saveDraft: (targetId: string, text: string) => boolean;
  readonly selectedMicrophone: (legacyId: string) => SelectedMicrophone;
  readonly refreshMicrophones: () => Promise<void>;
  readonly speechApi?: () => Promise<VoiceSpeechApi>;
  readonly startSession?: typeof startVoiceSession;
}

// No level at all means no audio arrived, which is worth reporting.
const wasTooShort = ({ elapsedMs }: Recording): boolean =>
  elapsedMs > 0 && elapsedMs < MIN_DICTATION_MS;

export const isSpeechModelReady = (status: SpeechStatus | null): boolean =>
  status !== null && status.supported && status.state !== "missing-model";

const HUD_INSERTED_MS = 900;
const ERROR_CLEAR_MS = 8_000;
const MIN_DICTATION_MS = 500;

/** Audio that was recorded but not yet delivered, kept so a failed transcription can be retried. */
interface Recording {
  readonly session: VoiceSession;
  readonly origin: VoiceOrigin;
  readonly targetId: string | null;
  readonly microphone: string | null;
  readonly elapsedMs: number;
}

export type VoiceController = ReturnType<typeof createVoiceController>;

export function createVoiceController(deps: VoiceControllerDeps) {
  const speechApi = deps.speechApi ?? getSpeechApi;
  const startSession = deps.startSession ?? startVoiceSession;
  const live: VoiceLiveStore = createVoiceLiveStore();
  const listeners = new Set<() => void>();
  const targets = createVoiceTargets((mounted) => emit({ mounted }));
  let session: VoiceSession | null = null;
  let generation = 0;
  let submitAfterStop = false;
  let failedRecording: Recording | null = null;
  let microphoneGone = false;
  let wanted: SelectedMicrophone = { kind: "default", id: DEFAULT_MICROPHONE_ID, label: null };
  let workspace: VoiceWorkspace = { skills: [], projectName: null };
  const errorTimeout = createTimeoutSlot();
  const noticeTimeout = createTimeoutSlot();
  let snapshot: VoiceSnapshot = {
    phase: IDLE_PHASE,
    status: null,
    settings: DEFAULT_SPEECH_SETTINGS,
    projectId: null,
    projectWords: [],
    setupOpen: false,
    notice: null,
    mounted: [],
    fallback: null,
    outcome: null,
    globalShortcut: { kind: "unsupported" },
  };

  const hud = createVoiceHud({
    setHud: deps.setHud,
    isEnabled: () => snapshot.settings.backgroundHudEnabled,
  });

  const emit = (patch: Partial<VoiceSnapshot>) => {
    const phaseChanged = patch.phase !== undefined && patch.phase !== snapshot.phase;
    snapshot = { ...snapshot, ...patch };
    if (phaseChanged && snapshot.phase.kind !== "idle") {
      hud.push(hudState(snapshot.phase, live.get()));
    }
    for (const listener of listeners) listener();
  };

  const preferences = createVoicePreferences({ speechApi, getSnapshot: () => snapshot, emit });

  const showNotice = (notice: VoiceNotice, clearAfterMs: number) => {
    emit({ notice });
    noticeTimeout.schedule(() => emit({ notice: null }), clearAfterMs);
  };

  const deliver = createVoiceDelivery({
    mountedTarget: targets.mounted,
    saveDraft: deps.saveDraft,
    copyText: deps.copyText,
    settings: () => snapshot.settings,
    workspace: () => workspace,
    showNotice,
    onInserted: (state) => {
      emit({ outcome: "inserted" });
      hud.push(state);
    },
  });

  /** Makes every callback of the current run stale and releases its microphone and stream. */
  const abandon = () => {
    generation += 1;
    session?.cancel();
    failedRecording?.session.cancel();
    settle();
  };

  const settle = () => {
    session = null;
    failedRecording = null;
    submitAfterStop = false;
    microphoneGone = false;
    live.set(EMPTY_LIVE);
  };

  const goIdle = (patch: Partial<VoiceSnapshot> = {}) => {
    emit({ phase: IDLE_PHASE, fallback: null, ...patch });
    hud.push({ phase: "idle" });
  };

  const clearErrorSoon = () =>
    errorTimeout.schedule(() => {
      if (snapshot.phase.kind === "error") goIdle();
    }, ERROR_CLEAR_MS);

  const targetOf = (phase: VoicePhase) => (phase.kind === "idle" ? null : phase.targetId);

  const fail = (next: VoiceProblem, targetId = targetOf(snapshot.phase)) => {
    session?.cancel();
    settle();
    emit({ phase: { kind: "error", problem: next, targetId }, fallback: null });
    clearErrorSoon();
  };

  /** Stays until it is dismissed, because letting it go also drops the recording. */
  const failKeepingRecording = (next: VoiceProblem, recording: Recording) => {
    const { targetId } = recording;
    session = null;
    failedRecording = recording;
    errorTimeout.clear();
    emit({ phase: { kind: "error", problem: next, targetId }, fallback: null });
  };

  const openSetup = () => {
    abandon();
    goIdle({ setupOpen: true });
  };

  const modelWentMissing = async (): Promise<boolean> => {
    try {
      await preferences.refreshStatus();
    } catch {
      return false;
    }
    const status = snapshot.status;
    return status !== null && status.supported && !isSpeechModelReady(status);
  };

  const diagnose = async (
    runId: number,
    error: unknown,
    report: (error: unknown) => void,
  ): Promise<void> => {
    const missing = !(error instanceof VoiceCaptureError) && (await modelWentMissing());
    if (runId !== generation) return;
    if (missing) openSetup();
    else report(error);
  };

  const noteMicrophone = (opened: MicrophoneOpened) => {
    const { phase } = snapshot;
    if (phase.kind !== "recording") return;
    emit({
      phase: { ...phase, microphone: openedName(wanted, opened), switching: false },
      fallback: fallbackFor(wanted, opened),
    });
  };

  const switchMicrophone = () => {
    if (snapshot.phase.kind !== "recording" || session === null) return;
    wanted = deps.selectedMicrophone(snapshot.settings.microphoneId);
    emit({ phase: { ...snapshot.phase, switching: true } });
    void session.switchMicrophone(captureIdOf(wanted));
  };

  const holdError = (held: boolean) => {
    if (snapshot.phase.kind !== "error" || failedRecording !== null) return;
    if (held) errorTimeout.clear();
    else clearErrorSoon();
  };

  const dismissError = () => {
    if (snapshot.phase.kind !== "error") return;
    abandon();
    goIdle();
  };

  const start = async (origin: VoiceOrigin, targetId: string | null = null) => {
    if (isActivePhase(snapshot.phase)) return;
    abandon();
    errorTimeout.clear();
    const runId = generation;
    const isCurrent = () => runId === generation;
    const preferred = targetId ?? targets.choose(null);
    hud.setActive(origin === "background");
    emit({
      phase: { kind: "preparing", origin, targetId: preferred },
      notice: null,
      fallback: null,
      outcome: null,
    });
    try {
      await preferences.refreshStatus();
    } catch (error) {
      if (!isCurrent()) return;
      fail(
        problem("Scuttle couldn’t reach the speech service", describeApiError(error, "Try again.")),
      );
      return;
    }
    if (!isCurrent()) return;
    const status = snapshot.status;
    if (status === null || !status.supported) {
      fail(
        problem("Dictation is unavailable", status?.supported === false ? status.reason : null, {
          settings: false,
          retry: false,
        }),
      );
      return;
    }
    if (!isSpeechModelReady(status)) {
      openSetup();
      return;
    }
    void speechApi()
      .then((api) => api.prepare())
      .catch(async () => {
        if ((await modelWentMissing()) && isCurrent()) openSetup();
      });
    const options = buildTranscriptionOptions({
      settings: snapshot.settings,
      status,
      projectWords: snapshot.projectWords,
      hints: speechHints(workspace.skills, workspace.projectName),
    });
    wanted = deps.selectedMicrophone(snapshot.settings.microphoneId);
    let opened: MicrophoneOpened | null = null;
    try {
      const next = await startSession({
        options,
        microphoneId: captureIdOf(wanted),
        stream:
          snapshot.settings.streamingEnabled &&
          (status.supportsStreaming || status.supportsBufferedStreaming),
        onLevel: (level, elapsedMs) => {
          if (!isCurrent() || snapshot.phase.kind === "transcribing") return;
          live.set(pushLevel(live.get(), level, elapsedMs));
          hud.pushThrottled(() => hudState(snapshot.phase, live.get()));
        },
        onPreview: (preview) => {
          if (isCurrent()) live.set({ ...live.get(), preview });
        },
        onLimit: () => {
          if (isCurrent()) void stop();
        },
        onMicrophone: (next) => {
          opened = next;
          if (isCurrent()) noteMicrophone(next);
        },
        onMicrophoneGone: () => {
          if (!isCurrent()) return;
          microphoneGone = true;
          void stop();
        },
      });
      if (!isCurrent()) {
        next.cancel();
        return;
      }
      session = next;
      emit({
        phase: {
          kind: "recording",
          origin,
          targetId: preferred,
          microphone: null,
          switching: false,
        },
      });
      if (opened !== null) noteMicrophone(opened);
      void deps.refreshMicrophones();
    } catch (error) {
      await diagnose(runId, error, (cause) =>
        fail(
          cause instanceof VoiceCaptureError
            ? captureProblem(cause)
            : problem("Dictation could not start", describeApiError(cause, "Try again.")),
        ),
      );
    }
  };

  const transcribe = async (recording: Recording) => {
    const { origin, targetId } = recording;
    const runId = generation;
    session = recording.session;
    failedRecording = null;
    emit({ phase: { kind: "transcribing", origin, targetId } });

    let text: string;
    try {
      text = await recording.session.finish();
    } catch (error) {
      await diagnose(runId, error, (cause) =>
        failKeepingRecording(
          problem("Transcription failed", describeApiError(cause, "Try again.")),
          recording,
        ),
      );
      return;
    }
    if (runId !== generation) return;

    const heard = text.trim().length > 0;
    const transcript = { text, origin, targetId, submitRequested: submitAfterStop, microphoneGone };
    settle();
    emit({ phase: IDLE_PHASE, fallback: null });
    if (heard || transcript.submitRequested) deliver(transcript);

    if (transcript.microphoneGone) fail(microphoneGoneProblem(heard), targetId);
    else if (heard) hideHudAfterInsert(runId);
    else if (wasTooShort(recording)) hud.push({ phase: "idle" });
    else fail(noSpeechProblem(recording.microphone), targetId);
  };

  const hideHudAfterInsert = (runId: number) => {
    setTimeout(() => {
      if (runId === generation && snapshot.phase.kind === "idle") hud.push({ phase: "idle" });
    }, HUD_INSERTED_MS);
  };

  const stop = async () => {
    const { phase } = snapshot;
    if (phase.kind === "preparing") {
      cancel();
      return;
    }
    if (phase.kind !== "recording" || session === null) return;
    await transcribe({
      session,
      origin: phase.origin,
      targetId: phase.targetId,
      microphone: phase.microphone ?? (wanted.kind === "default" ? wanted.label : null),
      elapsedMs: live.get().elapsedMs,
    });
  };

  const cancel = () => {
    if (!isActivePhase(snapshot.phase)) {
      dismissError();
      return;
    }
    abandon();
    goIdle({ outcome: "canceled" });
  };

  const retry = async () => {
    if (failedRecording !== null) await transcribe(failedRecording);
    else await start("inline", targetOf(snapshot.phase));
  };

  return {
    live,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: preferences.refresh,
    loadProject: preferences.loadProject,
    updateSettings: preferences.updateSettings,
    saveProjectWords: preferences.saveProjectWords,
    setWorkspace: (next: VoiceWorkspace) => {
      workspace = next;
    },
    start,
    stop,
    cancel,
    toggle: (origin: VoiceOrigin, targetId: string | null = null) =>
      isActivePhase(snapshot.phase) ? stop() : start(origin, targetId),
    /** Claims a send for after the transcript lands. False means the composer should send now. */
    requestSubmit: (targetId: string): boolean => {
      const { phase } = snapshot;
      if (!isActivePhase(phase) || phase.targetId !== targetId) return false;
      if (phase.kind === "preparing") {
        cancel();
        return false;
      }
      submitAfterStop = true;
      if (phase.kind === "recording") void stop();
      return true;
    },
    setStatus: (status: SpeechStatus) => emit({ status }),
    setSetupOpen: (setupOpen: boolean) => emit({ setupOpen }),
    setGlobalShortcut: (globalShortcut: GlobalShortcutState) => emit({ globalShortcut }),
    dismissError,
    dismissFallback: () => emit({ fallback: null }),
    holdError,
    switchMicrophone,
    retry,
    registerTarget: targets.register,
    noteFocus: targets.noteFocus,
    originNow: (): VoiceOrigin => (deps.hasFocus() ? "inline" : "background"),
  };
}
