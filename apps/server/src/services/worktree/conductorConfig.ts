import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ConductorDetection, ConductorSource } from "@scuttle/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

const SETTINGS: ConductorSource = ".conductor/settings.toml";
const LOCAL_SETTINGS: ConductorSource = ".conductor/settings.local.toml";
const LEGACY: ConductorSource = "conductor.json";

const Script = Schema.String.check(Schema.isMaxLength(20_000));
const RunMode = Schema.Literals(["concurrent", "nonconcurrent"]);
const NamedRun = Schema.Struct({ command: Schema.optionalKey(Script) });

const TomlSettings = Schema.Struct({
  scripts: Schema.optionalKey(
    Schema.Struct({
      setup: Schema.optionalKey(Script),
      archive: Schema.optionalKey(Script),
      run: Schema.optionalKey(Schema.Union([Script, Schema.Record(Schema.String, NamedRun)])),
      run_mode: Schema.optionalKey(RunMode),
    }),
  ),
});
const LegacySettings = Schema.Struct({
  scripts: Schema.optionalKey(
    Schema.Struct({
      setup: Schema.optionalKey(Script),
      archive: Schema.optionalKey(Script),
      run: Schema.optionalKey(Script),
    }),
  ),
  runScriptMode: Schema.optionalKey(RunMode),
});

interface Settings {
  readonly setup?: string | undefined;
  readonly archive?: string | undefined;
  readonly run?: string | undefined;
  readonly runMode?: typeof RunMode.Type | undefined;
}

const decodeToml = Schema.decodeUnknownExit(TomlSettings);
const decodeLegacy = Schema.decodeUnknownExit(LegacySettings);

type Parsed =
  | { readonly ok: true; readonly settings: Settings }
  | { readonly ok: false; readonly message: string };

const SHAPE_ERROR = "Its scripts are not in a form Scuttle knows.";

const parseToml = (text: string): Parsed => {
  const decoded = decodeToml(Bun.TOML.parse(text));
  if (!Exit.isSuccess(decoded)) return { ok: false, message: SHAPE_ERROR };
  const { setup, archive, run, run_mode: runMode } = decoded.value.scripts ?? {};
  // Conductor lists every named run script in a menu. Scuttle keeps one, so take the first.
  const command =
    typeof run === "string"
      ? run
      : Object.values(run ?? {}).find((entry) => entry.command !== undefined)?.command;
  return { ok: true, settings: { setup, archive, run: command, runMode } };
};

const parseLegacy = (text: string): Parsed => {
  const decoded = decodeLegacy(JSON.parse(text));
  if (!Exit.isSuccess(decoded)) return { ok: false, message: SHAPE_ERROR };
  const { scripts, runScriptMode } = decoded.value;
  return { ok: true, settings: { ...scripts, runMode: runScriptMode } };
};

const readSettings = (root: string, source: ConductorSource): Parsed | null => {
  const path = NodePath.join(root, source);
  if (!NodeFS.existsSync(path)) return null;
  try {
    const text = NodeFS.readFileSync(path, "utf8");
    return source === LEGACY ? parseLegacy(text) : parseToml(text);
  } catch (cause) {
    return { ok: false, message: cause instanceof Error ? cause.message : String(cause) };
  }
};

const script = (value: string | undefined): string | null => value?.trim() || null;

/**
 * Reads a repository's Conductor scripts without running them. Local settings win over committed
 * ones, and `conductor.json` counts only when neither exists.
 */
export const detectConductor = (root: string): ConductorDetection => {
  const read = (sources: ReadonlyArray<ConductorSource>) =>
    sources.flatMap((source) => {
      const parsed = readSettings(root, source);
      return parsed === null ? [] : [{ source, parsed }];
    });
  const toml = read([SETTINGS, LOCAL_SETTINGS]);
  const found = toml.length > 0 ? toml : read([LEGACY]);
  if (found.length === 0) return { kind: "none" };

  let merged: Settings = {};
  for (const { source, parsed } of found) {
    if (!parsed.ok) return { kind: "invalid", source, message: parsed.message };
    const { setup, archive, run, runMode } = parsed.settings;
    merged = {
      setup: setup ?? merged.setup,
      archive: archive ?? merged.archive,
      run: run ?? merged.run,
      runMode: runMode ?? merged.runMode,
    };
  }
  return {
    kind: "found",
    config: {
      sources: found.map((entry) => entry.source),
      setup: script(merged.setup),
      run: script(merged.run),
      runMode: merged.runMode ?? "concurrent",
      archive: script(merged.archive),
    },
  };
};
