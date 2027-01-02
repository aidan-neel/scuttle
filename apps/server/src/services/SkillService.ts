import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  ScuttleSkill,
  ScuttleSkillDetail,
  SkillSettings,
  SkillSourcesState,
  UpdateSkillSettingsInput,
  UpdateSkillSourcesInput,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { parseSkillFrontmatter } from "./contextScan/frontmatter.ts";
import * as EventBus from "./EventBus.ts";
import { readProviderConfigs } from "./providerConfigHelpers.ts";
import { loadExternalSkills } from "./skills/externalSkillCatalog.ts";
import { providerSkillDirs } from "./skills/harnessSpecs.ts";
import {
  loadSkillCatalog,
  MAX_SKILL_FILE_BYTES,
  SKILL_COMMAND_PREFIX,
  type SkillCatalog,
} from "./skills/personalSkills.ts";
import { readExtraSkillDirs, writeExtraSkillDirs } from "./skills/skillSourcesStore.ts";
import { readSkillSettings, writeSkillSettings } from "./skillSettings.ts";

const INVOCATION_RE =
  /^(?:\/(?:(scuttle|skuttle|repo):)?|\$)([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i;

const HEADER_READ_BYTES = 4096;

const readSkillHeader = (skillPath: string): string => {
  const fd = NodeFS.openSync(skillPath, "r");
  try {
    const buf = Buffer.allocUnsafe(HEADER_READ_BYTES);
    const bytesRead = NodeFS.readSync(fd, buf, 0, HEADER_READ_BYTES, 0);
    const prefix = buf.toString("utf8", 0, bytesRead);
    if (bytesRead < HEADER_READ_BYTES || !prefix.startsWith("---")) {
      return prefix;
    }
    const firstBreak = prefix.indexOf("\n");
    if (firstBreak !== -1 && prefix.indexOf("\n---", firstBreak) !== -1) {
      return prefix;
    }
  } finally {
    NodeFS.closeSync(fd);
  }
  return NodeFS.readFileSync(skillPath, "utf8");
};

export const scanVendoredSkills = (skillsRoot: string): ReadonlyArray<ScuttleSkill> => {
  const skillsDir = NodePath.join(skillsRoot, "skills");
  let entries: ReadonlyArray<NodeFS.Dirent>;
  try {
    entries = NodeFS.readdirSync(skillsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const result: ScuttleSkill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const id = entry.name;
    const skillPath = NodePath.join(skillsDir, id, "SKILL.md");
    try {
      const content = readSkillHeader(skillPath);
      const meta = parseSkillFrontmatter(content, id);
      result.push({
        id,
        command: `${SKILL_COMMAND_PREFIX}${id}`,
        name: meta.name,
        description: meta.description,
        path: skillPath,
        source: "vendored",
        hidden: meta.hidden,
      });
    } catch {
      // Skip missing or unreadable skill files.
    }
  }
  return result.toSorted((a, b) => a.id.localeCompare(b.id));
};

const SKILL_CACHE = new Map<string, ReadonlyArray<ScuttleSkill>>();

export const getCachedVendoredSkills = (skillsRoot: string): ReadonlyArray<ScuttleSkill> => {
  const existing = SKILL_CACHE.get(skillsRoot);
  if (existing !== undefined) return existing;
  const scanned = scanVendoredSkills(skillsRoot);
  SKILL_CACHE.set(skillsRoot, scanned);
  return scanned;
};

export const loadUserSkillCatalog = (
  db: Database,
  skillsRoot: string,
  personalDir: string,
  agentDirs: ReadonlyArray<string> | undefined,
): SkillCatalog =>
  loadSkillCatalog({
    bundled: getCachedVendoredSkills(skillsRoot),
    external: loadExternalSkills(db),
    personalDir,
    extraDirs: readExtraSkillDirs(db),
    agentDirs: [
      ...(agentDirs ?? []),
      ...providerSkillDirs(NodeOS.homedir(), readProviderConfigs(db)),
    ],
  });

export const looksLikeSkillInvocation = (prompt: string): boolean =>
  INVOCATION_RE.test(prompt.trim());

interface ParsedSkillInvocation {
  readonly skill: ScuttleSkill;
  readonly remainder: string;
}

const skillSourcesFor = (namespace: string | undefined): ReadonlyArray<ScuttleSkill["source"]> => {
  if (namespace === undefined) return ["personal", "external", "vendored", "repo"];
  return namespace.toLowerCase() === "repo" ? ["repo"] : ["personal", "external", "vendored"];
};

/**
 * `/scuttle:<id>` resolves personal, external and vendored skills and `/repo:<id>` resolves repo skills only.
 * A bare `/<id>` or `$<id>` prefers the user's own skills, so a checkout cannot shadow them.
 */
export const matchSkillInvocation = (
  skills: ReadonlyArray<ScuttleSkill>,
  prompt: string,
): ParsedSkillInvocation | null => {
  const match = INVOCATION_RE.exec(prompt.trim());
  if (!match) return null;
  const id = match[2]!.toLowerCase();
  const skill = skillSourcesFor(match[1])
    .map((source) => skills.find((s) => s.source === source && s.id.toLowerCase() === id))
    .find((found) => found !== undefined);
  if (!skill) return null;
  return {
    skill,
    remainder: (match[3] ?? "").trim(),
  };
};

const stripFrontmatter = (markdown: string): string =>
  markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trimStart();

const MAX_SKILL_FILES = 60;

const listSkillFiles = (skillDir: string): ReadonlyArray<string> => {
  const results: string[] = [];
  const walk = (dir: string, prefix: string) => {
    if (results.length >= MAX_SKILL_FILES) return;
    let entries: ReadonlyArray<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const sorted = [...entries].toSorted((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      if (results.length >= MAX_SKILL_FILES) break;
      if (entry.name.startsWith(".")) continue;
      const rel = prefix.length > 0 ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(NodePath.join(dir, entry.name), rel);
      } else if (entry.isFile() && rel !== "SKILL.md") {
        results.push(rel);
      }
    }
  };
  walk(skillDir, "");
  return results;
};

const readSkillDetail = (
  skills: ReadonlyArray<ScuttleSkill>,
  id: string,
  requestedFile?: string,
): ScuttleSkillDetail | null => {
  const normalizedId = id.trim().toLowerCase();
  const skill = skills.find((s) => s.id.toLowerCase() === normalizedId);
  if (!skill) return null;

  const skillDir = NodePath.dirname(skill.path);
  const files = listSkillFiles(skillDir);
  const activeFile =
    requestedFile && requestedFile.trim().length > 0 ? requestedFile.trim() : "SKILL.md";

  let targetPath: string;
  if (activeFile === "SKILL.md") {
    targetPath = skill.path;
  } else {
    if (!files.includes(activeFile)) return null;
    targetPath = NodePath.join(skillDir, activeFile);
  }

  try {
    if (NodeFS.statSync(targetPath).size > MAX_SKILL_FILE_BYTES) return null;
    const raw = NodeFS.readFileSync(targetPath, "utf8");
    const content = activeFile === "SKILL.md" ? stripFrontmatter(raw) : raw;
    return {
      skill,
      activeFile,
      content,
      files: ["SKILL.md", ...files],
    };
  } catch {
    return null;
  }
};

export class SkillSourcesError extends Schema.TaggedError<SkillSourcesError>()(
  "SkillSourcesError",
  { path: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.path}: ${this.reason}`;
  }
}

const normalizeExtraDirs = Effect.fn("SkillService.normalizeExtraDirs")(function* (
  dirs: ReadonlyArray<string>,
) {
  const normalized: string[] = [];
  for (const raw of dirs) {
    const expanded = ServerConfig.expandHomeDir(raw.trim());
    if (!NodePath.isAbsolute(expanded)) {
      return yield* new SkillSourcesError({
        path: raw,
        reason: "Use an absolute path, or one that starts with ~/.",
      });
    }
    const resolved = NodePath.resolve(expanded);
    if (!normalized.includes(resolved)) normalized.push(resolved);
  }
  return normalized;
});

export class SkillService extends Context.Service<
  SkillService,
  {
    readonly skillsRoot: string;
    readonly list: (options?: {
      readonly refresh: boolean;
    }) => Effect.Effect<ReadonlyArray<ScuttleSkill>>;
    readonly getDetail: (id: string, file?: string) => Effect.Effect<ScuttleSkillDetail | null>;
    readonly resolveInvocation: (prompt: string) => Effect.Effect<ParsedSkillInvocation | null>;
    readonly getSettings: () => Effect.Effect<SkillSettings>;
    readonly updateSettings: (input: UpdateSkillSettingsInput) => Effect.Effect<SkillSettings>;
    readonly getSources: () => Effect.Effect<SkillSourcesState>;
    readonly updateSources: (
      input: UpdateSkillSourcesInput,
    ) => Effect.Effect<SkillSourcesState, SkillSourcesError>;
    readonly rescan: () => Effect.Effect<SkillSourcesState>;
  }
>()("scuttle/server/SkillService") {}

const ensureDir = (dir: string) =>
  Effect.try(() => NodeFS.mkdirSync(dir, { recursive: true })).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not create the personal skills folder", cause),
    ),
  );

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const { db } = yield* Sqlite.SqliteDatabase;
  const eventBus = yield* EventBus.EventBus;
  const personalDir = config.personalSkillsDir;
  const load = () =>
    loadUserSkillCatalog(db, config.skillsRoot, personalDir, config.agentSkillDirs);

  yield* ensureDir(personalDir);
  let catalog: SkillCatalog | undefined;
  const current = () => (catalog ??= load());
  const getSkills = () => current().skills;
  const sources = (): SkillSourcesState => ({
    personalDir,
    extraDirs: readExtraSkillDirs(db),
    errors: current().errors,
  });
  const rescan = Effect.fn("SkillService.rescan")(function* () {
    catalog = load();
    yield* eventBus.publish({ kind: "skills.catalog.updated", skills: catalog.skills });
    return sources();
  });

  const list = Effect.fn("SkillService.list")(function* (options?: { readonly refresh: boolean }) {
    if (!options?.refresh || catalog === undefined) return getSkills();
    const previous = catalog;
    catalog = load();
    if (!isDeepStrictEqual(previous.skills, catalog.skills)) {
      yield* eventBus.publish({ kind: "skills.catalog.updated", skills: catalog.skills });
    }
    return catalog.skills;
  });

  return {
    skillsRoot: config.skillsRoot,
    list,
    getDetail: (id: string, file?: string) =>
      Effect.sync(() => readSkillDetail(getSkills(), id, file)),
    resolveInvocation: (prompt: string) =>
      Effect.map(list({ refresh: true }), (skills) => matchSkillInvocation(skills, prompt)),
    getSettings: () => Effect.sync(() => readSkillSettings(db)),
    updateSettings: Effect.fn("SkillService.updateSettings")(function* (
      input: UpdateSkillSettingsInput,
    ) {
      const settings = writeSkillSettings(db, input);
      yield* eventBus.publish({ kind: "skills.settings.updated", settings });
      return settings;
    }),
    getSources: () => Effect.sync(sources),
    updateSources: Effect.fn("SkillService.updateSources")(function* (
      input: UpdateSkillSourcesInput,
    ) {
      const extraDirs = yield* normalizeExtraDirs(input.extraDirs);
      writeExtraSkillDirs(db, extraDirs);
      return yield* rescan();
    }),
    rescan,
  };
});

export const layer = Layer.effect(SkillService, make);
