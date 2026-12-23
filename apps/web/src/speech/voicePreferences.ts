import type { ScuttleSpeechApi } from "@scuttle/client-runtime";
import type { SpeechCustomWords, SpeechSettingsPatch } from "@scuttle/contracts";
import type { VoiceSnapshot } from "./voiceSnapshot.ts";

export type VoiceSpeechApi = Pick<
  ScuttleSpeechApi,
  | "getStatus"
  | "getSettings"
  | "prepare"
  | "updateSettings"
  | "getProjectDictionary"
  | "updateProjectDictionary"
>;

interface VoicePreferencesInput {
  readonly speechApi: () => Promise<VoiceSpeechApi>;
  readonly getSnapshot: () => VoiceSnapshot;
  readonly emit: (patch: Partial<VoiceSnapshot>) => void;
}

/** Keeps the snapshot's status, settings and project words in step with the server. */
export function createVoicePreferences({ speechApi, getSnapshot, emit }: VoicePreferencesInput) {
  let loadedProjectId: string | null = null;

  const fetchWords = async (projectId: string) => {
    const dictionary = await (await speechApi()).getProjectDictionary(projectId).catch(() => null);
    if (dictionary === null || getSnapshot().projectId !== projectId) return;
    loadedProjectId = projectId;
    emit({ projectWords: dictionary.words });
  };

  const refresh = async () => {
    const api = await speechApi();
    const [status, settings] = await Promise.all([api.getStatus(), api.getSettings()]);
    emit({ status, settings });
    const { projectId } = getSnapshot();
    if (projectId !== null && loadedProjectId !== projectId) await fetchWords(projectId);
  };

  return {
    refresh,
    refreshStatus: async () => {
      if (getSnapshot().status === null) return refresh();
      emit({ status: await (await speechApi()).getStatus() });
    },
    loadProject: async (projectId: string | null) => {
      const { projectId: current, status } = getSnapshot();
      if (projectId === current) return;
      loadedProjectId = null;
      emit({ projectId, projectWords: [] });
      if (projectId !== null && status !== null) await fetchWords(projectId);
    },
    updateSettings: async (patch: SpeechSettingsPatch) => {
      const previous = getSnapshot().settings;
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
      const { projectId } = getSnapshot();
      if (projectId === null) return;
      const saved = await (await speechApi()).updateProjectDictionary(projectId, words);
      if (getSnapshot().projectId !== projectId) return;
      loadedProjectId = projectId;
      emit({ projectWords: saved.words });
    },
  };
}
