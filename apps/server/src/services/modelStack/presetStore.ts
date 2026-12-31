import type { Database } from "bun:sqlite";
import {
  type AppliedModelStackPreset,
  MODEL_STACK_POLICIES,
  type ModelStackPolicy,
  ModelStackPresetId,
  ModelTierConfig,
  type ScopedModelTierConfigs,
} from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  readMeta,
  readModelStackEnabled,
  readScopedModelTierConfigs,
  writeMeta,
  writeModelStackEnabled,
  writeModelTierScope,
} from "./modelTierStore.ts";

const PRESET_META_KEY = "model_stack.preset";

const PresetRecord = Schema.Struct({
  id: ModelStackPresetId,
  config: ModelTierConfig,
  previous: Schema.Struct({ enabled: Schema.Boolean, config: ModelTierConfig }),
});
type PresetRecord = typeof PresetRecord.Type;

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(PresetRecord));

const readRecord = (db: Database): PresetRecord | null => {
  const raw = readMeta(db, PRESET_META_KEY);
  return raw === null ? null : Option.getOrNull(decodeRecord(raw));
};

const presetPart = ({ customRoles: _own, ...config }: ModelTierConfig): ModelTierConfig => config;

const isEdited = (db: Database, record: PresetRecord): boolean =>
  !readModelStackEnabled(db) ||
  !Bun.deepEquals(presetPart(readScopedModelTierConfigs(db).global), record.config);

export const readAppliedPreset = (db: Database): AppliedModelStackPreset | null => {
  const record = readRecord(db);
  return record ? { id: record.id, edited: isEdited(db, record) } : null;
};

/** The behavior the applied preset asked for. Null while no preset is in charge. */
export const readModelStackPolicy = (db: Database): ModelStackPolicy | null => {
  if (!readModelStackEnabled(db)) return null;
  const record = readRecord(db);
  return record ? MODEL_STACK_POLICIES[record.id] : null;
};

export const writePreset = (
  db: Database,
  id: ModelStackPresetId,
  config: ModelTierConfig,
): ScopedModelTierConfigs =>
  db.transaction(() => {
    const { enabled, global } = readScopedModelTierConfigs(db);
    const current = readRecord(db);
    const previous =
      current && !isEdited(db, current) ? current.previous : { enabled, config: global };
    const customRoles = global.customRoles?.length ? { customRoles: global.customRoles } : {};
    writeModelTierScope(db, { kind: "global" }, { ...config, ...customRoles });
    writeModelStackEnabled(db, true);
    const stored = readScopedModelTierConfigs(db);
    const record: PresetRecord = { id, config: presetPart(stored.global), previous };
    writeMeta(db, PRESET_META_KEY, JSON.stringify(record));
    return stored;
  })();

export const restoreBeforePreset = (db: Database): ScopedModelTierConfigs =>
  db.transaction(() => {
    const record = readRecord(db);
    if (!record) return readScopedModelTierConfigs(db);
    writeModelTierScope(db, { kind: "global" }, record.previous.config);
    writeModelStackEnabled(db, record.previous.enabled);
    db.query("DELETE FROM scuttle_meta WHERE key = ?").run(PRESET_META_KEY);
    return readScopedModelTierConfigs(db);
  })();
