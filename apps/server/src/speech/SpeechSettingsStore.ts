import type { Database } from "bun:sqlite";
import {
  DEFAULT_SPEECH_SETTINGS,
  type SpeechCustomWords,
  SpeechCustomWords as SpeechCustomWordsSchema,
  type SpeechProjectDictionary,
  type SpeechSettings,
  SpeechSettings as SpeechSettingsSchema,
  type SpeechSettingsPatch,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { normalizeSpeechCustomWords } from "./customWords.ts";

const SETTINGS_KEY = "speech.settings.v1";
const PROJECT_DICT_PREFIX = "speech.project_dict.";

const decodeSettings = Schema.decodeUnknownOption(SpeechSettingsSchema);
const decodeCustomWords = Schema.decodeUnknownOption(SpeechCustomWordsSchema);

const readMeta = (db: Database, key: string): string | null => {
  const row = db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(key);
  return row?.value ?? null;
};

const writeMeta = (db: Database, key: string, value: string): void => {
  db.query(
    `INSERT INTO scuttle_meta (key, value)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
};

export const getSpeechSettings = (db: Database): SpeechSettings => {
  const raw = readMeta(db, SETTINGS_KEY);
  if (raw === null) return DEFAULT_SPEECH_SETTINGS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_SPEECH_SETTINGS;
    }
    const merged = { ...DEFAULT_SPEECH_SETTINGS, ...parsed };
    const decoded = decodeSettings(merged);
    return decoded._tag === "Some" ? decoded.value : DEFAULT_SPEECH_SETTINGS;
  } catch {
    return DEFAULT_SPEECH_SETTINGS;
  }
};

export const updateSpeechSettings = (db: Database, patch: SpeechSettingsPatch): SpeechSettings => {
  const current = getSpeechSettings(db);
  const definedEntries = Object.entries(patch).filter(([, value]) => value !== undefined);
  const mergedRaw: Record<string, unknown> = {
    ...current,
    ...Object.fromEntries(definedEntries),
  };
  if (patch.customWords !== undefined) {
    mergedRaw.customWords = normalizeSpeechCustomWords(patch.customWords);
  }
  const next = Schema.decodeUnknownSync(SpeechSettingsSchema)(mergedRaw);
  writeMeta(db, SETTINGS_KEY, JSON.stringify(next));
  return next;
};

export const getProjectDictionary = (db: Database, projectId: string): SpeechProjectDictionary => {
  const raw = readMeta(db, `${PROJECT_DICT_PREFIX}${projectId}`);
  if (raw === null) return { projectId, words: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    const decoded = decodeCustomWords(parsed);
    return {
      projectId,
      words: decoded._tag === "Some" ? decoded.value : [],
    };
  } catch {
    return { projectId, words: [] };
  }
};

export const updateProjectDictionary = (
  db: Database,
  projectId: string,
  words: SpeechCustomWords,
): SpeechProjectDictionary => {
  const normalized = normalizeSpeechCustomWords(words);
  const validated = Schema.decodeUnknownSync(SpeechCustomWordsSchema)(normalized);
  writeMeta(db, `${PROJECT_DICT_PREFIX}${projectId}`, JSON.stringify(validated));
  return { projectId, words: validated };
};
