import { describeApiError, type ScuttleSpeechApi } from "@scuttle/client-runtime";
import {
  DEFAULT_SPEECH_SETTINGS,
  type ScuttleSkill,
  type SpeechCustomWords,
  type SpeechSettings,
  type SpeechSettingsPatch,
  type SpeechStatus,
  type VoiceHudState,
} from "@scuttle/contracts";
import { VoiceCaptureError } from "./browserPcmCapture.ts";
import { getSpeechApi } from "./speechClient.ts";
import {
  buildTranscriptionOptions,
  EMPTY_LIVE,
  hudState,
  IDLE_PHASE,
  isActivePhase,
  promoteSpokenSkill,
  pushLevel,
  shouldAutoSubmitAfterDictation,
  speechHints,
  type VoiceOrigin,
  type VoicePhase,
} from "./voiceModel.ts";
import { createVoiceLiveStore, type VoiceLiveStore } from "./voiceLiveStore.ts";
import { startVoiceSession, type VoiceSession } from "./voiceSession.ts";
import { playVoiceCue, type VoiceCue } from "./voiceSounds.ts";

export interface VoiceTarget {
  readonly id: string;
  readonly root: () => HTMLElement | null;
  readonly insert: (text: string, skill: ScuttleSkill | null) => void;
  readonly submit: () => void;
}

export type GlobalShortcutState =
  | { readonly kind: "unsupported" }
  | { readonly kind: "off" }
  | { readonly kind: "registered"; readonly accelerator: string }
  | { readonly kind: "failed"; readonly accelerator: string | null };

export interface VoiceSnapshot {
  readonly phase: VoicePhase;
  readonly status: SpeechStatus | null;
  readonly settings: SpeechSettings;
  readonly projectId: string | null;
  readonly projectWords: SpeechCustomWords;
  readonly setupOpen: boolean;
  readonly notice: string | null;
  readonly globalShortcut: GlobalShortcutState;
}

export interface VoiceWorkspace {
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly projectName: string | null;
}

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
  readonly speechApi?: () => Promise<VoiceSpeechApi>;
  readonly startSession?: typeof startVoiceSession;
}

export const isSpeechModelReady = (status: SpeechStatus | null): boolean =>
  status !== null && status.supported && status.state !== "missing-model";

const HUD_THROTTLE_MS = 100;
const HUD_INSERTED_MS = 900;
const ERROR_CLEAR_MS = 8_000;
const NOTICE_CLEAR_MS = 3_000;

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
  let hudActive = false;
  let hudSentAt = 0;
  let workspace: VoiceWorkspace = { skills: [], projectName: null };
  let clearTimer: ReturnType<typeof setTimeout> | null = null;
  let snapshot: VoiceSnapshot = {
    phase: IDLE_PHASE,
    status: null,
    settings: DEFAULT_SPEECH_SETTINGS,
    projectId: null,
    projectWords: [],
    setupOpen: false,
    notice: null,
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
    live.set(EMPTY_LIVE);
  };

  const scheduleClear = (field: "phase" | "notice", ms: number) => {
    if (clearTimer !== null) clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      clearTimer = null;
      if (field === "notice") emit({ notice: null });
      else if (snapshot.phase.kind === "error") {
        emit({ phase: IDLE_PHASE });
        pushHud({ phase: "idle" });
      }
    }, ms);
  };

  const cue = (name: VoiceCue) => {
    if (snapshot.settings.soundCuesEnabled) playVoiceCue(name);
  };

  const fail = (message: string, action: "settings" | "setup" | null = "settings") => {
    session?.cancel();
    session = null;
    settle();
    cue("error");
    const targetId = snapshot.phase.kind === "idle" ? null : snapshot.phase.targetId;
    emit({ phase: { kind: "error", message, action, targetId } });
    scheduleClear("phase", ERROR_CLEAR_MS);
  };

  const openSetup = () => {
    generation += 1;
    session?.cancel();
    session = null;
    settle();
    emit({ phase: IDLE_PHASE, setupOpen: true });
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

  const failOrSetup = async (runId: number, error: unknown, fallback: string) => {
    if (error instanceof VoiceCaptureError) {
      if (runId === generation) fail(error.message);
      return;
    }
    const missing = await modelWentMissing();
    if (runId !== generation) return;
    if (missing) openSetup();
    else fail(describeApiError(error, fallback));
  };

  const resolveTarget = (preferred: string | null): VoiceTarget | null => {
    const byId = (id: string | null) => targets.find((target) => target.id === id) ?? null;
    const focused = targets.find((target) => target.root()?.contains(document.activeElement));
    return byId(preferred) ?? focused ?? byId(lastFocusedTargetId) ?? targets.at(-1) ?? null;
  };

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
    });
    submitAfterStop = false;
    const target = resolveTarget(targetId);
    if (target === null) {
      if (promoted.text.length > 0) {
        void deps.copyText(text).then(
          () => emit({ notice: "No composer open. Transcript copied to clipboard." }),
          () => emit({ notice: "No composer open to insert into." }),
        );
        scheduleClear("notice", NOTICE_CLEAR_MS);
      }
      return;
    }
    if (promoted.text.length > 0 || promoted.skill !== null) {
      target.insert(promoted.text, promoted.skill);
      cue("inserted");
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
    const preferred = targetId ?? resolveTarget(null)?.id ?? null;
    hudActive = origin === "background";
    emit({ phase: { kind: "preparing", origin, targetId: preferred }, notice: null });
    try {
      await fetchStatus();
    } catch (error) {
      if (runId === generation)
        fail(describeApiError(error, "Scuttle could not reach the speech service."));
      return;
    }
    if (runId !== generation) return;
    const status = snapshot.status;
    if (status === null || !status.supported) {
      fail(status?.supported === false ? status.reason : "Speech is not available.", null);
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
    try {
      const next = await startSession({
        options,
        microphoneId: snapshot.settings.microphoneId,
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
      });
      if (runId !== generation) {
        next.cancel();
        return;
      }
      session = next;
      cue("start");
      emit({ phase: { kind: "recording", origin, targetId: preferred, startedAt: Date.now() } });
      if (submitAfterStop || stopAfterStart) void stop();
    } catch (error) {
      if (runId === generation) await failOrSetup(runId, error, "Dictation could not start.");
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
      emit({ phase: IDLE_PHASE });
      deliver(text, phase.origin, phase.targetId);
      setTimeout(() => {
        if (runId === generation && snapshot.phase.kind === "idle") pushHud({ phase: "idle" });
      }, HUD_INSERTED_MS);
    } catch (error) {
      if (runId === generation) await failOrSetup(runId, error, "Transcription failed.");
    }
  };

  const cancel = () => {
    if (!isActivePhase(snapshot.phase)) {
      if (snapshot.phase.kind === "error") emit({ phase: IDLE_PHASE });
      return;
    }
    generation += 1;
    session?.cancel();
    session = null;
    settle();
    cue("cancel");
    emit({ phase: IDLE_PHASE });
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
    dismissError: () => {
      if (snapshot.phase.kind !== "error") return;
      emit({ phase: IDLE_PHASE });
      pushHud({ phase: "idle" });
    },
    registerTarget: (target: VoiceTarget) => {
      targets.push(target);
      return () => {
        const index = targets.indexOf(target);
        if (index >= 0) targets.splice(index, 1);
        if (lastFocusedTargetId === target.id) lastFocusedTargetId = null;
      };
    },
    hasTarget: (targetId: string | null) => targets.some((target) => target.id === targetId),
    noteFocus: (targetId: string) => {
      lastFocusedTargetId = targetId;
    },
    originNow: (): VoiceOrigin => (deps.hasFocus() ? "inline" : "background"),
  };
}
