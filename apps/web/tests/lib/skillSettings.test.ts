import { describe, expect, test } from "bun:test";
import type { ScuttleSkill, ServerPushEvent, SkillSettings } from "@scuttle/contracts";
import { filterSettingsGroups } from "@/components/settings/sectionSearch.ts";
import {
  applySkillSettingsInput,
  selectActiveSkills,
  shouldShowSkillsOptIn,
  updateSkillSettingsOptimistic,
} from "@/lib/skillSettings.ts";
import { createInitialWorkspaceState } from "@/lib/workspaceReducer.ts";
import { createWorkspaceStore } from "@/lib/workspaceStore.ts";

const GO: ScuttleSkill = {
  id: "go",
  command: "/scuttle:go",
  name: "go",
  description: "Rigorous work",
  path: "/astack/skills/go/SKILL.md",
  source: "vendored",
  hidden: false,
};

const OFF: SkillSettings = { enabled: false, optInPromptResolved: false };

const storeWith = (skillSettings: SkillSettings | null) => {
  const store = createWorkspaceStore({
    ...createInitialWorkspaceState(),
    skills: [GO],
    skillSettings,
  });
  const dispatchPush = (event: ServerPushEvent) => store.dispatch({ kind: "push", event });
  return { store, dispatchPush };
};

describe("skill settings", () => {
  test("offer no skills to the composer until skills are enabled", () => {
    const { store } = storeWith(null);
    expect(selectActiveSkills(store.getState())).toEqual([]);

    store.dispatch({ kind: "push", event: { kind: "skills.settings.updated", settings: OFF } });
    expect(selectActiveSkills(store.getState())).toEqual([]);

    store.dispatch({
      kind: "push",
      event: { kind: "skills.settings.updated", settings: { ...OFF, enabled: true } },
    });
    expect(selectActiveSkills(store.getState())).toEqual([GO]);
  });

  test("show the opt-in prompt only once settings load with skills off and the prompt unresolved", () => {
    expect(shouldShowSkillsOptIn(null)).toBe(false);
    expect(shouldShowSkillsOptIn(OFF)).toBe(true);
    expect(shouldShowSkillsOptIn({ enabled: true, optInPromptResolved: false })).toBe(false);
    expect(shouldShowSkillsOptIn({ enabled: false, optInPromptResolved: true })).toBe(false);
  });

  test("keep the prompt resolved after skills are turned on and back off", () => {
    const on = applySkillSettingsInput(OFF, { enabled: true });
    expect(on).toEqual({ enabled: true, optInPromptResolved: true });
    expect(applySkillSettingsInput(on, { enabled: false })).toEqual({
      enabled: false,
      optInPromptResolved: true,
    });
    expect(applySkillSettingsInput(OFF, { optInPromptResolved: true })).toEqual({
      enabled: false,
      optInPromptResolved: true,
    });
  });

  test("apply an update before the server answers and roll it back when the request fails", async () => {
    const { store, dispatchPush } = storeWith(OFF);
    const request = Promise.withResolvers<SkillSettings>();
    const pending = updateSkillSettingsOptimistic({
      store,
      input: { enabled: true },
      dispatchPush,
      run: () => request.promise,
    });
    expect(store.getState().skillSettings).toEqual({ enabled: true, optInPromptResolved: true });

    request.reject(new Error("offline"));
    await expect(pending).rejects.toThrow("offline");
    expect(store.getState().skillSettings).toEqual(OFF);
  });

  test("keep the newest toggle when an older response arrives after it", async () => {
    const { store, dispatchPush } = storeWith(OFF);
    const enable = Promise.withResolvers<SkillSettings>();
    const disable = Promise.withResolvers<SkillSettings>();
    const update = (enabled: boolean, request: Promise<SkillSettings>) =>
      updateSkillSettingsOptimistic({
        store,
        input: { enabled },
        dispatchPush,
        run: () => request,
      });
    const first = update(true, enable.promise);
    const second = update(false, disable.promise);

    disable.resolve({ enabled: false, optInPromptResolved: true });
    await second;
    enable.resolve({ enabled: true, optInPromptResolved: true });
    await first;
    expect(store.getState().skillSettings).toEqual({ enabled: false, optInPromptResolved: true });
  });

  test("keep a newer toggle when an older request fails", async () => {
    const { store, dispatchPush } = storeWith(OFF);
    const enable = Promise.withResolvers<SkillSettings>();
    const first = updateSkillSettingsOptimistic({
      store,
      input: { enabled: true },
      dispatchPush,
      run: () => enable.promise,
    });
    await updateSkillSettingsOptimistic({
      store,
      input: { optInPromptResolved: true },
      dispatchPush,
      run: async () => ({ enabled: true, optInPromptResolved: true }),
    });

    enable.reject(new Error("offline"));
    await expect(first).rejects.toThrow("offline");
    expect(store.getState().skillSettings).toEqual({ enabled: true, optInPromptResolved: true });
  });
});

describe("settings search", () => {
  test.each(["skills", "enable", "productivity"])("find Skills for %s", (query) => {
    const ids = filterSettingsGroups(query).flatMap((group) => group.sections.map((s) => s.id));
    expect(ids).toContain("skills");
  });
});
