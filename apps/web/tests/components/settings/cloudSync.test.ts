import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { strictParseOptions, SyncedSettings } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  applyPulledSettings,
  buildSyncedSettings,
  lastKnownVersionFor,
  pickPulledSettings,
  type SyncedPreferences,
} from "../../../src/components/settings/cloudSync.ts";
import { readPreferences } from "../../../src/components/settings/preferences.ts";
import { readFavoriteModels } from "../../../src/lib/modelFavorites.ts";

const PREFERENCES: SyncedPreferences = {
  theme: "nord",
  sansFont: "inter",
  displayFont: "lora",
  monoFont: "jetbrains-mono",
  ditherBackground: false,
  enterBehavior: "mod-enter",
  activeTurnDispatch: "queue",
  notifyOnTurnComplete: true,
  notifyOnlyWhenUnfocused: false,
};

const SYNCED_KEYS = [
  "theme",
  "sansFont",
  "displayFont",
  "monoFont",
  "ditherBackground",
  "enterBehavior",
  "activeTurnDispatch",
  "notifyOnTurnComplete",
  "notifyOnlyWhenUnfocused",
  "favoriteModels",
];

const decodeStrict = Schema.decodeUnknownSync(SyncedSettings);

beforeAll(() => {
  GlobalRegistrator.register();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  localStorage.clear();
});

describe("buildSyncedSettings", () => {
  test("includes only allow-listed keys when preferences carry extra keys", () => {
    const preferences = {
      ...PREFERENCES,
      microphone: { deviceId: "secret-mic" },
      compactAtByWindow: { "200000": 150000 },
      apiKey: "sk-live-should-never-leave",
    };

    const snapshot = buildSyncedSettings(preferences, ["claude::opus"]);

    expect(Object.keys(snapshot).toSorted()).toEqual(SYNCED_KEYS.toSorted());
    expect(JSON.stringify(snapshot)).not.toContain("sk-live");
    expect(JSON.stringify(snapshot)).not.toContain("secret-mic");
  });

  test("produces a snapshot the cloud contract accepts in strict mode", () => {
    const favorites = ["", "x".repeat(201), ...Array.from({ length: 250 }, (_, i) => `p::m${i}`)];

    const snapshot = buildSyncedSettings(PREFERENCES, favorites);

    expect(() => decodeStrict(snapshot, strictParseOptions)).not.toThrow();
    expect(snapshot.favoriteModels).toHaveLength(200);
    expect(snapshot.favoriteModels?.[0]).toBe("p::m0");
  });
});

describe("pickPulledSettings", () => {
  test("keeps valid values and drops unknown keys and invalid values one by one", () => {
    const pulled = pickPulledSettings({
      theme: "midnight",
      sansFont: "comic-sans",
      monoFont: 12,
      enterBehavior: "mod-enter",
      ditherBackground: "yes",
      apiKey: "sk-live-should-never-apply",
      favoriteModels: ["claude::opus", "codex::gpt"],
    });

    expect(pulled.preferences).toEqual({ theme: "midnight", enterBehavior: "mod-enter" });
    expect(pulled.favoriteModels).toEqual(["claude::opus", "codex::gpt"]);
  });

  test("leaves favorites alone when the pulled list is missing or malformed", () => {
    expect(pickPulledSettings({ theme: "nord" }).favoriteModels).toBeNull();
    expect(pickPulledSettings({ favoriteModels: [1, 2] }).favoriteModels).toBeNull();
    expect(pickPulledSettings("not an object")).toEqual({ preferences: {}, favoriteModels: null });
  });
});

describe("applyPulledSettings", () => {
  test("writes valid values through the preference store and ignores the rest", () => {
    applyPulledSettings({
      theme: "paper",
      displayFont: "not-a-font",
      notifyOnTurnComplete: false,
      microphone: { deviceId: "pulled-mic" },
      favoriteModels: ["claude::opus"],
    });

    const preferences = readPreferences();
    expect(preferences.theme).toBe("paper");
    expect(preferences.notifyOnTurnComplete).toBe(false);
    expect(preferences.displayFont).not.toBe("not-a-font");
    expect(preferences.microphone).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("paper");
    expect(readFavoriteModels()).toEqual(["claude::opus"]);
  });
});

describe("lastKnownVersionFor", () => {
  const scope = { cloudUrl: "https://api.usescuttle.com", userId: "u_1" };

  test("returns the stored version for the same cloud and account", () => {
    expect(lastKnownVersionFor({ ...scope, version: 7 }, scope)).toBe(7);
  });

  test("returns null for another account, another cloud, or a malformed marker", () => {
    expect(lastKnownVersionFor({ ...scope, userId: "u_2", version: 7 }, scope)).toBeNull();
    expect(
      lastKnownVersionFor({ ...scope, cloudUrl: "https://self.example", version: 7 }, scope),
    ).toBeNull();
    expect(lastKnownVersionFor({ version: "7" }, scope)).toBeNull();
    expect(lastKnownVersionFor(null, scope)).toBeNull();
  });
});
