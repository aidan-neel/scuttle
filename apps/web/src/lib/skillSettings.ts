import type {
  ScuttleSkill,
  ServerPushEvent,
  SkillSettings,
  UpdateSkillSettingsInput,
} from "@scuttle/contracts";
import type { WorkspaceState } from "./workspaceReducer.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";

const NO_SKILLS: ReadonlyArray<ScuttleSkill> = [];

export const selectActiveSkills = (state: WorkspaceState): ReadonlyArray<ScuttleSkill> =>
  state.skillSettings?.enabled === true ? state.skills : NO_SKILLS;

export const shouldShowSkillsOptIn = (settings: SkillSettings | null): boolean =>
  settings !== null && !settings.enabled && !settings.optInPromptResolved;

export const applySkillSettingsInput = (
  settings: SkillSettings,
  input: UpdateSkillSettingsInput,
): SkillSettings => {
  const enabled = input.enabled ?? settings.enabled;
  return {
    enabled,
    optInPromptResolved:
      settings.optInPromptResolved || input.enabled === true || input.optInPromptResolved === true,
  };
};

const latestRequest = new WeakMap<WorkspaceStore, number>();

export const updateSkillSettingsOptimistic = async (params: {
  readonly store: WorkspaceStore;
  readonly input: UpdateSkillSettingsInput;
  readonly dispatchPush: (event: ServerPushEvent) => void;
  readonly run: () => Promise<SkillSettings>;
}): Promise<SkillSettings> => {
  const { store, input, dispatchPush, run } = params;
  const request = (latestRequest.get(store) ?? 0) + 1;
  latestRequest.set(store, request);
  const isLatest = () => latestRequest.get(store) === request;
  const previous = store.getState().skillSettings;
  if (previous !== null) {
    const settings = applySkillSettingsInput(previous, input);
    dispatchPush({ kind: "skills.settings.updated", settings });
  }

  try {
    const settings = await run();
    if (isLatest()) dispatchPush({ kind: "skills.settings.updated", settings });
    return settings;
  } catch (error) {
    if (previous !== null && isLatest()) {
      dispatchPush({ kind: "skills.settings.updated", settings: previous });
    }
    throw error;
  }
};
