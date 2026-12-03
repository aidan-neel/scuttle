import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { getSpeechSettings, updateSpeechSettings } from "../../src/speech/SpeechSettingsStore.ts";

const SETTINGS_KEY = "speech.settings.v1";

const readStored = (db: Database): Record<string, unknown> => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(SETTINGS_KEY);
  return JSON.parse(row?.value ?? "{}");
};

describe("speech settings saved with the removed sound cue key", () => {
  test("still load the other settings and drop the old key on the next write", () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.query("INSERT INTO scuttle_meta (key, value) VALUES (?, ?)").run(
      SETTINGS_KEY,
      JSON.stringify({ shortcutChord: "mod+alt+v", soundCuesEnabled: true }),
    );

    const loaded = getSpeechSettings(db);

    expect(loaded.shortcutChord).toBe("mod+alt+v");
    expect(loaded).not.toHaveProperty("soundCuesEnabled");

    updateSpeechSettings(db, { backgroundAutoSend: true });
    const stored = readStored(db);

    expect(stored).not.toHaveProperty("soundCuesEnabled");
    expect(stored.shortcutChord).toBe("mod+alt+v");
    expect(stored.backgroundAutoSend).toBe(true);
  });
});
