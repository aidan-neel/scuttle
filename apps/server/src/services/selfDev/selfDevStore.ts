import type { Database } from "bun:sqlite";
import * as FS from "node:fs";
import * as Path from "node:path";
import { SelfDevSettings, SelfDevActiveBuild, SelfDevBuildState } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const SETTINGS = "self_dev.settings.v1";
const STATE = "self_dev.state.v1";
const defaults: SelfDevSettings = {
  enabled: false,
  projectId: null,
  autoApplyAgentChanges: true,
  autoRestartServer: true,
};

const Build = Schema.NullOr(SelfDevActiveBuild);
const State = Schema.Struct({
  state: SelfDevBuildState,
  activeBuild: Build,
  pendingServerBuild: Build,
  previousWebBuild: Build,
  nativeChangedFiles: Schema.Array(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastBuildOutput: Schema.NullOr(Schema.String),
  lastAttemptAt: Schema.NullOr(Schema.String),
});
export type BuildState = typeof State.Type;
export const idleState: BuildState = {
  state: "idle",
  activeBuild: null,
  pendingServerBuild: null,
  previousWebBuild: null,
  nativeChangedFiles: [],
  lastError: null,
  lastBuildOutput: null,
  lastAttemptAt: null,
};

const read = (db: Database, key: string) =>
  db.query<{ value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?").get(key)
    ?.value;
const write = (db: Database, key: string, value: SelfDevSettings | BuildState) => {
  db.query("INSERT OR REPLACE INTO scuttle_meta (key,value) VALUES (?,?)").run(
    key,
    JSON.stringify(value),
  );
};

const settingsDecoder = Schema.decodeUnknownOption(Schema.fromJsonString(SelfDevSettings));
const stateDecoder = Schema.decodeUnknownOption(Schema.fromJsonString(State));
const rollbackDecoder = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ reason: Schema.String })),
);

export const readSelfDevSettings = (db: Database) => {
  const value = settingsDecoder(read(db, SETTINGS));
  return value._tag === "Some" ? value.value : defaults;
};

export const selfDevStore = (db: Database, dataDir: string) => {
  const runtime = Path.join(dataDir, "self-dev-runtime.json");
  const marker = Path.join(dataDir, "self-dev-last-rollback.json");

  const writeRuntime = (build: SelfDevActiveBuild | null, pendingVerification: boolean) => {
    if (!build?.serverScriptPath) {
      FS.rmSync(runtime, { force: true });
      return;
    }

    FS.mkdirSync(dataDir, { recursive: true });
    const temp = runtime + "." + crypto.randomUUID() + ".tmp";
    try {
      FS.writeFileSync(
        temp,
        JSON.stringify({
          generationId: build.generationId,
          serverScript: build.serverScriptPath,
          webDistDir: build.webDistDir,
          pendingVerification,
        }),
        { flag: "wx" },
      );
      FS.renameSync(temp, runtime);
    } finally {
      FS.rmSync(temp, { force: true });
    }
  };

  const readState = () => {
    const value = stateDecoder(read(db, STATE));
    return value._tag === "Some" ? value.value : idleState;
  };

  const consumeRollback = () => {
    if (!FS.existsSync(marker)) return null;
    const result = rollbackDecoder(FS.readFileSync(marker, "utf8"));
    FS.unlinkSync(marker);
    return result._tag === "Some"
      ? result.value.reason
      : "Desktop could not start the staged server.";
  };

  return {
    readState,
    writeRuntime,
    consumeRollback,
    saveSettings: (settings: SelfDevSettings) => write(db, SETTINGS, settings),
    saveState: (state: BuildState) => write(db, STATE, state),
  };
};
