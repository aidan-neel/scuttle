import { describeApiError, type ScuttleSpeechApi } from "@scuttle/client-runtime";
import {
  DEFAULT_SPEECH_SETTINGS,
  type SpeechCustomWords,
  type SpeechSettingsPatch,
  type SpeechStatus,
  type VoiceHudState,
} from "@scuttle/contracts";
import { VoiceCaptureError } from "./browserPcmCapture.ts";
import {
  captureIdOf,
  DEFAULT_MICROPHONE_ID,
  fallbackFor,
  openedName,
  type SelectedMicrophone,
} from "./microphoneModel.ts";
import { getSpeechApi } from "./speechClient.ts";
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
  promoteSpokenSkill,
  pushLevel,
  shouldAutoSubmitAfterDictation,
  speechHints,
  type VoiceOrigin,
  type VoicePhase,
  type VoiceProblem,
} from "./voiceModel.ts";
import { createVoiceLiveStore, type VoiceLiveStore } from "./voiceLiveStore.ts";
import { type MicrophoneOpened, startVoiceSession, type VoiceSession } from "./voiceSession.ts";
import type {
  GlobalShortcutState,
  VoiceSnapshot,
  VoiceTarget,
  VoiceWorkspace,
} from "./voiceSnapshot.ts";
import { playVoiceCue, type VoiceCue } from "./voiceSounds.ts";

export type VoiceSpeechApi = Pick<
  ScuttleSpeechApi,
  | "getStatus"
  | "getSettings"
  | "prepare"
  | "updateSettings"
  | "getProjectDictionary"
  | "updateProjectDictionary"
>;

export interface VoiceControllerDeps {
  readonly hasFocus: () => boolean;
  readonly setHud: (state: VoiceHudState) => void;
  readonly copyText: (text: string) => Promise<void>;
  readonly saveDraft: (targetId: string, text: string) => void;
  readonly selectedMicrophone: (legacyId: string) => SelectedMicrophone;
  readonly refreshMicrophones: () => Promise<void>;
  readonly speechApi?: () => Promise<VoiceSpeechApi>;
  readonly startSession?: typeof startVoiceSession;
}

export const isSpeechModelReady = (status: SpeechStatus | null): boolean =>
  status !== null && status.supported && status.state !== "missing-model";

const HUD_THROTTLE_MS = 100;
const HUD_INSERTED_MS = 900;
const ERROR_CLEAR_MS = 8_000;
const NOTICE_CLEAR_MS = 3_000;
const DRAFT_NOTICE_CLEAR_MS = 10_000;

export type VoiceController = ReturnType<typeof createVoiceController>;

export function createVoiceController(deps: VoiceControllerDeps) {
  const speechApi = deps.speechApi ?? getSpeechApi;
  const startSession = deps.startSession ?? startVoiceSession;
  const live: VoiceLiveStore = createVoiceLiveStore();
  const listeners = new Set<() => void>();
  const targets: VoiceTarget[] = [];
  let lastFocusedTargetId: string | null = null;
  let session: VoiceSession | null = null;
  let generation = 0;
  let submitAfterStop = false;
  let stopAfterStart = false;
  let microphoneGone = false;
  let wanted: SelectedMicrophone = { kind: "default", id: DEFAULT_MICROPHONE_ID, label: null };
  let hudActive = false;
  let hudSentAt = 0;
  let workspace: VoiceWorkspace = { skills: [], projectName: null };
  let clearTimer: ReturnType<typeof setTimeout> | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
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

  const pushHud = (state: VoiceHudState) => {
    if (!hudActive || !snapshot.settings.backgroundHudEnabled) return;
    hudSentAt = performance.now();
    deps.setHud(state);
    if (state.phase === "idle") hudActive = false;
  };

  const emit = (patch: Partial<VoiceSnapshot>) => {
    const phaseChanged = patch.phase !== undefined && patch.phase !== snapshot.phase;
    snapshot = { ...snapshot, ...patch };
    if (phaseChanged && snapshot.phase.kind !== "idle") {
      pushHud(hudState(snapshot.phase, live.get()));
    }
    for (const listener of listeners) listener();
  };

  const settle = () => {
    submitAfterStop = false;
    stopAfterStart = false;
    microphoneGone = false;
    live.set(EMPTY_LIVE);
  };

  const scheduleClear = (field: "phase" | "notice", ms: number) => {
    if (field === "notice") {
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        noticeTimer = null;
        emit({ notice: null });
      }, ms);
      return;
    }
    if (clearTimer !== null) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      clearTimer = null;
      if (snapshot.phase.kind === "error") {
        emit({ phase: IDLE_PHASE });
        pushHud({ phase: "idle" });
      }
    }, ms);
  };

  const cue = (name: VoiceCue) => {
    if (snapshot.settings.soundCuesEnabled) playVoiceCue(name);
  };

  const targetOf = (phase: VoicePhase) => (phase.kind === "idle" ? null : phase.targetId);

  const fail = (next: VoiceProblem, targetId = targetOf(snapshot.phase)) => {
    session?.cancel();
    session = null;
    settle();
    cue("error");
    emit({ phase: { kind: "error", problem: next, targetId }, fallback: null });
    scheduleClear("phase", ERROR_CLEAR_MS);
  };

  const openSetup = () => {
    generation += 1;
    session?.cancel();
    session = null;
    settle();
    emit({ phase: IDLE_PHASE, setupOpen: true, fallback: null });
    pushHud({ phase: "idle" });
  };

  const fetchStatus = async () => {
    if (snapshot.status === null) return refresh();
    emit({ status: await (await speechApi()).getStatus() });
  };

  const modelWentMissing = async (): Promise<boolean> => {
    try {
      await fetchStatus();
    } catch {
      return false;
    }
    const status = snapshot.status;
    return status !== null && status.supported && !isSpeechModelReady(status);
  };

  const failOrSetup = async (runId: number, error: unknown, title: string) => {
    if (error instanceof VoiceCaptureError) {
      if (runId === generation) fail(captureProblem(error));
      return;
    }
    const missing = await modelWentMissing();
    if (runId !== generation) return;
    if (missing) openSetup();
    else fail(problem(title, describeApiError(error, "Try again.")));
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
    if (snapshot.phase.kind !== "error") return;
    if (!held) scheduleClear("phase", ERROR_CLEAR_MS);
    else if (clearTimer !== null) clearTimeout(clearTimer);
  };

  const dismissError = () => {
    if (snapshot.phase.kind !== "error") return;
    emit({ phase: IDLE_PHASE });
    pushHud({ phase: "idle" });
  };

  const mountedTarget = (id: string | null): VoiceTarget | null =>
    targets.find((target) => target.id === id) ?? null;

  const chooseTargetId = (preferred: string | null): string | null => {
    const focused = targets.find((target) => target.root()?.contains(document.activeElement));
    return (
      (
        mountedTarget(preferred) ??
        focused ??
        mountedTarget(lastFocusedTargetId) ??
        targets.at(-1) ??
        null
      )?.id ?? null
    );
  };

  const publishMounted = () => emit({ mounted: targets.map((target) => target.id) });

  const refresh = async () => {
    const api = await speechApi();
    const [status, settings] = await Promise.all([api.getStatus(), api.getSettings()]);
    emit({ status, settings });
  };

  const loadProject = async (projectId: string | null) => {
    if (projectId === snapshot.projectId) return;
    emit({ projectId, projectWords: [] });
    if (projectId === null) return;
    const dictionary = await (await speechApi()).getProjectDictionary(projectId).catch(() => null);
    if (dictionary !== null && snapshot.projectId === projectId)
      emit({ projectWords: dictionary.words });
  };

  const deliver = (text: string, origin: VoiceOrigin, targetId: string | null) => {
    const promoted = promoteSpokenSkill(
      text,
      workspace.skills,
      snapshot.settings.skillCommandsEnabled,
    );
    const submit = shouldAutoSubmitAfterDictation({
      submitRequested: submitAfterStop,
      origin,
      backgroundAutoSend: snapshot.settings.backgroundAutoSend,
      microphoneGone,
    });
    submitAfterStop = false;
    const target = mountedTarget(targetId);
    if (targetId !== null && target === null) {
      if (promoted.text.length === 0 && promoted.skill === null) return;
      deps.saveDraft(targetId, text.trim());
      emit({
        notice: {
          message: submit
            ? "Dictation saved to a draft. Nothing was sent."
            : "Dictation saved to a draft.",
          draftId: targetId,
        },
      });
      scheduleClear("notice", DRAFT_NOTICE_CLEAR_MS);
      return;
    }
    if (target === null) {
      if (promoted.text.length > 0) {
        void deps.copyText(text).then(
          () =>
            emit({
              notice: {
                message: "No composer open. Transcript copied to clipboard.",
                draftId: null,
              },
            }),
          () => emit({ notice: { message: "No composer open to insert into.", draftId: null } }),
        );
        scheduleClear("notice", NOTICE_CLEAR_MS);
      }
      return;
    }
    if (promoted.text.length > 0 || promoted.skill !== null) {
      target.insert(promoted.text, promoted.skill);
      cue("inserted");
      emit({ outcome: "inserted" });
      pushHud({
        phase: "inserted",
        ...(promoted.skill ? { skillLabel: promoted.skill.command } : {}),
      });
    }
    if (submit) target.submit();
  };

  const start = async (origin: VoiceOrigin, targetId: string | null = null) => {
    if (isActivePhase(snapshot.phase)) return;
    const runId = ++generation;
    const preferred = targetId ?? chooseTargetId(null);
    hudActive = origin === "background";
    emit({
      phase: { kind: "preparing", origin, targetId: preferred },
      notice: null,
      fallback: null,
      outcome: null,
    });
    try {
      await fetchStatus();
    } catch (error) {
      if (runId === generation)
        fail(
          problem(
            "Scuttle couldn’t reach the speech service",
            describeApiError(error, "Try again."),
          ),
        );
      return;
    }
    if (runId !== generation) return;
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
        if ((await modelWentMissing()) && runId === generation) openSetup();
      });
    const options = buildTranscriptionOptions({
      settings: snapshot.settings,
      status,
      projectWords: snapshot.projectWords,
      hints: speechHints(workspace.skills, workspace.projectName),
    });
    live.set(EMPTY_LIVE);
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
          live.set(pushLevel(live.get(), level, elapsedMs));
          const now = performance.now();
          if (now - hudSentAt >= HUD_THROTTLE_MS) pushHud(hudState(snapshot.phase, live.get()));
        },
        onPreview: (preview) => live.set({ ...live.get(), preview }),
        onLimit: () => void stop(),
        onMicrophone: (next) => {
          opened = next;
          if (runId === generation && snapshot.phase.kind === "recording") noteMicrophone(next);
        },
        onMicrophoneGone: () => {
          if (runId !== generation) return;
          microphoneGone = true;
          void stop();
        },
      });
      if (runId !== generation) {
        next.cancel();
        return;
      }
      session = next;
      cue("start");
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
      if (submitAfterStop || stopAfterStart) void stop();
    } catch (error) {
      if (runId === generation) await failOrSetup(runId, error, "Dictation could not start");
    }
  };

  const stop = async (options: { readonly submit?: boolean } = {}) => {
    if (options.submit) submitAfterStop = true;
    const phase = snapshot.phase;
    if (phase.kind === "preparing") stopAfterStart = true;
    if (phase.kind !== "recording" || session === null) return;
    stopAfterStart = false;
    const current = session;
    session = null;
    const runId = generation;
    cue("stop");
    emit({ phase: { kind: "transcribing", origin: phase.origin, targetId: phase.targetId } });
    try {
      const text = await current.finish();
      if (runId !== generation) return;
      live.set(EMPTY_LIVE);
      const heard = text.trim().length > 0;
      const gone = microphoneGone;
      emit({ phase: IDLE_PHASE, fallback: null });
      if (heard || submitAfterStop) deliver(text, phase.origin, phase.targetId);
      if (gone || !heard) {
        fail(
          gone
            ? microphoneGoneProblem(heard)
            : noSpeechProblem(
                phase.microphone ?? (wanted.kind === "default" ? wanted.label : null),
              ),
          phase.targetId,
        );
        return;
      }
      setTimeout(() => {
        if (runId === generation && snapshot.phase.kind === "idle") pushHud({ phase: "idle" });
      }, HUD_INSERTED_MS);
    } catch (error) {
      if (runId === generation) await failOrSetup(runId, error, "Transcription failed");
    }
  };

  const cancel = () => {
    if (!isActivePhase(snapshot.phase)) {
      dismissError();
      return;
    }
    generation += 1;
    session?.cancel();
    session = null;
    settle();
    cue("cancel");
    emit({ phase: IDLE_PHASE, fallback: null, outcome: "canceled" });
    pushHud({ phase: "idle" });
  };

  return {
    live,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,
    loadProject,
    setWorkspace: (next: VoiceWorkspace) => {
      workspace = next;
    },
    start,
    stop,
    cancel,
    toggle: (origin: VoiceOrigin, targetId: string | null = null) =>
      snapshot.phase.kind === "recording" ? stop() : start(origin, targetId),
    requestSubmit: (targetId: string): boolean => {
      const phase = snapshot.phase;
      if (!isActivePhase(phase) || (phase.targetId !== null && phase.targetId !== targetId)) {
        return false;
      }
      submitAfterStop = true;
      if (phase.kind === "recording") void stop();
      return true;
    },
    updateSettings: async (patch: SpeechSettingsPatch) => {
      const previous = snapshot.settings;
      emit({ settings: { ...previous, ...patch } });
      try {
        const api = await speechApi();
        emit({ settings: await api.updateSettings(patch) });
        if (
          patch.modelId !== undefined ||
          patch.acceleration !== undefined ||
          patch.language !== undefined
        ) {
          emit({ status: await api.getStatus() });
        }
      } catch (error) {
        emit({ settings: previous });
        throw error;
      }
    },
    saveProjectWords: async (words: SpeechCustomWords) => {
      const projectId = snapshot.projectId;
      if (projectId === null) return;
      const saved = await (await speechApi()).updateProjectDictionary(projectId, words);
      if (snapshot.projectId === projectId) emit({ projectWords: saved.words });
    },
    setStatus: (status: SpeechStatus) => emit({ status }),
    setSetupOpen: (setupOpen: boolean) => emit({ setupOpen }),
    setGlobalShortcut: (globalShortcut: GlobalShortcutState) => emit({ globalShortcut }),
    dismissError,
    dismissFallback: () => emit({ fallback: null }),
    holdError,
    switchMicrophone,
    retry: () => start("inline", targetOf(snapshot.phase)),
    registerTarget: (target: VoiceTarget) => {
      targets.push(target);
      publishMounted();
      return () => {
        const index = targets.indexOf(target);
        if (index < 0) return;
        targets.splice(index, 1);
        if (lastFocusedTargetId === target.id) lastFocusedTargetId = null;
        publishMounted();
      };
    },
    noteFocus: (targetId: string) => {
      lastFocusedTargetId = targetId;
    },
    originNow: (): VoiceOrigin => (deps.hasFocus() ? "inline" : "background"),
  };
}
