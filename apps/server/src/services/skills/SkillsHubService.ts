import { ProviderId } from "@scuttle/shared/ids";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type FleetEnvironmentSkillState,
  type SaveSkillFileInput,
  type ScuttleSkill,
  type ScuttleSkillDetail,
  type SkillEditorSession,
  type SkillsHubBundle,
  type SkillsHubConfig,
  type SkillsHubStatus,
  type SkillsHubSyncResult,
  type SkillsInvocationReport,
  type SyncSkillsHubInput,
  type UpdateSkillsHubConfigInput,
  type UpdateStandardsSyncInput,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CloudSyncService } from "../../cloud/CloudSyncService.ts";
import * as ServerConfig from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ProjectService from "../ProjectService.ts";
import * as ProviderService from "../ProviderService.ts";
import * as SkillService from "../SkillService.ts";
import * as ThreadService from "../ThreadService.ts";
import { checkoutToCopy, copyRestOfCheckout } from "./externalSkillCopy.ts";
import { readHarnessSyncSource } from "./harnessSource.ts";
import {
  inspectLocalHarnesses,
  removeHarnessStandards,
  syncLocalHarnesses,
} from "./harnessSync.ts";
import { fetchSkillsBundle, resolveBundleUrl } from "./remoteSkillsHub.ts";
import { buildSkillsInvocationReport } from "./skillInvocations.ts";
import {
  applySkillsBundle,
  buildSkillsBundle,
  deletePersonalSkill,
  listLocalSkillEdits,
  validateRelativeSkillFile,
  writePersonalSkillFile,
} from "./skillsHubBundle.ts";
import { SkillsHubError } from "./skillsHubError.ts";
import {
  readEditorSession,
  readLastSyncedAt,
  readLastSyncError,
  readSkillsHubConfig,
  readStandardsSync,
  readSyncedHashes,
  writeEditorSession,
  writeLastSyncedAt,
  writeLastSyncError,
  writeSkillsHubConfig,
  writeStandardsSync,
  writeSyncedHashes,
} from "./skillsHubStore.ts";

export interface SkillsHubServiceOptions {
  readonly fetch?: typeof fetch | undefined;
  readonly homeDir?: string | undefined;
  readonly now?: (() => Date) | undefined;
}

const platformLabel = (): string => {
  switch (process.platform) {
    case "darwin":
      return "macOS";
    case "win32":
      return "Windows";
    default:
      return "Linux";
  }
};

const summarizeLocalStatus = (
  harnesses: ReadonlyArray<{ readonly status: string }>,
): FleetEnvironmentSkillState["status"] => {
  if (harnesses.some((h) => h.status === "conflict")) return "conflict";
  if (harnesses.some((h) => h.status === "behind")) return "behind";
  return "synced";
};

export class SkillsHubService extends Context.Service<
  SkillsHubService,
  {
    readonly getStatus: () => Effect.Effect<SkillsHubStatus>;
    readonly getBundle: () => Effect.Effect<SkillsHubBundle>;
    readonly updateConfig: (
      input: UpdateSkillsHubConfigInput,
    ) => Effect.Effect<SkillsHubStatus, SkillsHubError>;
    readonly sync: (
      input?: SyncSkillsHubInput,
    ) => Effect.Effect<SkillsHubSyncResult, SkillsHubError>;
    readonly syncHarnesses: () => Effect.Effect<SkillsHubStatus>;
    readonly updateStandardsSync: (
      input: UpdateStandardsSyncInput,
    ) => Effect.Effect<SkillsHubStatus>;
    readonly saveSkillFile: (
      id: string,
      input: SaveSkillFileInput,
    ) => Effect.Effect<ScuttleSkillDetail, SkillsHubError>;
    readonly deleteSkill: (id: string) => Effect.Effect<SkillsHubStatus, SkillsHubError>;
    readonly getRawSkillFile: (
      id: string,
      file?: string,
    ) => Effect.Effect<{ readonly content: string; readonly file: string }, SkillsHubError>;
    readonly ensureEditorSession: () => Effect.Effect<SkillEditorSession, SkillsHubError>;
    readonly getInvocations: () => Effect.Effect<SkillsInvocationReport>;
  }
>()("scuttle/server/SkillsHubService") {}

export const layer = (options: SkillsHubServiceOptions = {}) =>
  Layer.effect(
    SkillsHubService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const { db } = yield* Sqlite.SqliteDatabase;
      const skillService = yield* SkillService.SkillService;
      const projectService = yield* ProjectService.ProjectService;
      const providerService = yield* ProviderService.ProviderService;
      const threadService = yield* ThreadService.ThreadService;
      const cloudServiceOption = yield* Effect.serviceOption(CloudSyncService);

      const fetcher = options.fetch ?? fetch;
      const homeDir = options.homeDir ?? NodeOS.homedir();
      const now = options.now ?? (() => new Date());
      const personalDir = config.personalSkillsDir;
      const harnessSource = (catalog: ReadonlyArray<ScuttleSkill>) =>
        readHarnessSyncSource(db, { personalDir, homeDir }, catalog);
      const syncInstalled = Effect.fn("SkillsHubService.syncInstalled")(function* () {
        const catalog = yield* skillService.list({ refresh: true });
        const result = syncLocalHarnesses(harnessSource(catalog));
        yield* skillService.rescan();
        return result;
      });

      const buildStatus = Effect.fn("SkillsHubService.buildStatus")(function* () {
        const hubConfig = readSkillsHubConfig(db);
        const allSkills = yield* skillService.list({ refresh: true });
        const bundle = buildSkillsBundle(
          personalDir,
          hubConfig.repoUrl.length > 0 ? hubConfig.repoUrl : NodeOS.hostname(),
          now().toISOString(),
        );
        const syncedHashes = readSyncedHashes(db);
        const localEdits = listLocalSkillEdits(personalDir, syncedHashes);
        const harnesses = inspectLocalHarnesses(harnessSource(allSkills));

        const localEnv: FleetEnvironmentSkillState = {
          id: "local",
          name: NodeOS.hostname() || "This device",
          os: platformLabel(),
          online: true,
          isLocal: true,
          status: summarizeLocalStatus(harnesses),
          revision: bundle.revision,
          harnesses: [...harnesses],
        };

        const remoteEnvs: FleetEnvironmentSkillState[] = [];
        if (cloudServiceOption._tag === "Some") {
          const listResult = yield* cloudServiceOption.value
            .listEnvironments()
            .pipe(Effect.catch(() => Effect.succeed({ environments: [] })));
          for (const env of listResult.environments) {
            if (env.name === localEnv.name) continue;
            const online = env.status === "online";
            remoteEnvs.push({
              id: env.id,
              name: env.name,
              os: env.os,
              online,
              isLocal: false,
              status: online ? "unconfigured" : "offline",
              revision: null,
              harnesses: [],
            });
          }
        }

        return {
          config: hubConfig,
          revision: bundle.revision,
          lastSyncedAt: readLastSyncedAt(db),
          personalDir,
          personalSkillCount: allSkills.filter((skill) => skill.source === "personal").length,
          totalSkillCount: allSkills.length,
          localEdits: [...localEdits],
          standardsSync: readStandardsSync(db),
          harnesses: [...harnesses],
          environments: [localEnv, ...remoteEnvs],
          lastError: readLastSyncError(db),
        } satisfies SkillsHubStatus;
      });

      const getBundle = () =>
        Effect.sync(() => {
          const hubConfig = readSkillsHubConfig(db);
          const label = hubConfig.repoUrl.length > 0 ? hubConfig.repoUrl : NodeOS.hostname();
          return buildSkillsBundle(personalDir, label, now().toISOString());
        });

      const updateConfig = Effect.fn("SkillsHubService.updateConfig")(function* (
        input: UpdateSkillsHubConfigInput,
      ) {
        const current = readSkillsHubConfig(db);
        const nextMode = input.mode ?? current.mode;
        const nextHubUrl = input.hubUrl !== undefined ? input.hubUrl.trim() : current.hubUrl;
        if (
          nextMode === "remote-hub" &&
          nextHubUrl.length > 0 &&
          resolveBundleUrl(nextHubUrl) === null
        ) {
          return yield* new SkillsHubError({
            reason: "invalid",
            detail: "Hub URL must be a valid http:// or https:// URL.",
          });
        }

        writeSkillsHubConfig(db, input);
        writeLastSyncError(db, null);
        return yield* buildStatus();
      });

      const sync = Effect.fn("SkillsHubService.sync")(function* (input: SyncSkillsHubInput = {}) {
        const hubConfig: SkillsHubConfig = readSkillsHubConfig(db);
        let added = 0;
        let updated = 0;
        let skippedConflicts: ReadonlyArray<string> = [];

        if (hubConfig.mode === "remote-hub") {
          const bundle = yield* fetchSkillsBundle(fetcher, hubConfig.hubUrl).pipe(
            Effect.tapError((error) => Effect.sync(() => writeLastSyncError(db, error.detail))),
          );
          const applied = applySkillsBundle(personalDir, bundle, readSyncedHashes(db), {
            force: input.force === true,
          });
          writeSyncedHashes(db, applied.nextSyncedHashes);
          added = applied.added;
          updated = applied.updated;
          skippedConflicts = applied.skippedConflicts;
        }

        const { syncedCount } = yield* syncInstalled();
        writeLastSyncedAt(db, now().toISOString());
        writeLastSyncError(db, null);

        return {
          status: yield* buildStatus(),
          added,
          updated,
          skippedConflicts: [...skippedConflicts],
          syncedHarnesses: syncedCount,
        } satisfies SkillsHubSyncResult;
      });

      const syncHarnesses = Effect.fn("SkillsHubService.syncHarnesses")(function* () {
        yield* syncInstalled();
        writeLastSyncedAt(db, now().toISOString());
        return yield* buildStatus();
      });

      const updateStandardsSync = Effect.fn("SkillsHubService.updateStandardsSync")(function* (
        input: UpdateStandardsSyncInput,
      ) {
        writeStandardsSync(db, input.enabled);
        writeLastSyncError(db, null);
        if (input.enabled) return yield* syncHarnesses();

        const leftovers = removeHarnessStandards(homeDir);
        if (leftovers.length > 0) {
          writeLastSyncError(db, `Remove the Scuttle block by hand from ${leftovers.join(", ")}.`);
        }
        return yield* buildStatus();
      });

      const saveSkillFile = Effect.fn("SkillsHubService.saveSkillFile")(function* (
        id: string,
        input: SaveSkillFileInput,
      ) {
        const file = input.file && input.file.trim().length > 0 ? input.file.trim() : "SKILL.md";
        const skills = yield* skillService.list({ refresh: true });
        const imported = skills.find(
          (skill) => skill.importedFromAgent && skill.id.toLowerCase() === id.trim().toLowerCase(),
        );
        const targetId = imported?.id ?? id;
        if (
          imported &&
          NodeFS.lstatSync(NodePath.join(personalDir, targetId), { throwIfNoEntry: false })
        ) {
          return yield* new SkillsHubError({
            reason: "invalid",
            detail: `A personal folder named "${id}" already exists.`,
          });
        }
        const checkoutPath = imported
          ? NodePath.dirname(imported.path)
          : checkoutToCopy(db, personalDir, id);
        const result = writePersonalSkillFile(personalDir, targetId, file, input.content);
        if (!result.ok) {
          return yield* new SkillsHubError({ reason: "invalid", detail: result.reason });
        }
        if (checkoutPath !== null) {
          yield* Effect.try({
            try: () => copyRestOfCheckout(checkoutPath, NodePath.join(personalDir, targetId)),
            catch: () =>
              new SkillsHubError({
                reason: "sync-failed",
                detail: `Could not copy “${id}” into your personal skills.`,
              }),
          });
        }

        yield* skillService.rescan();
        const detail = yield* skillService.getDetail(id, file);
        const expected = NodePath.join(NodeFS.realpathSync(personalDir), targetId, "SKILL.md");
        if (
          detail === null ||
          detail.skill.source !== "personal" ||
          NodePath.relative(expected, detail.skill.path) !== ""
        ) {
          if (imported) {
            deletePersonalSkill(personalDir, targetId);
            yield* skillService.rescan();
          }
          return yield* new SkillsHubError({
            reason: "not-found",
            detail: `Skill "${id}" could not be loaded after saving. Ensure SKILL.md has valid frontmatter.`,
          });
        }
        return detail;
      });

      const deleteSkill = Effect.fn("SkillsHubService.deleteSkill")(function* (id: string) {
        const result = deletePersonalSkill(personalDir, id);
        if (!result.ok) {
          return yield* new SkillsHubError({ reason: "not-found", detail: result.reason });
        }
        yield* skillService.rescan();
        return yield* buildStatus();
      });

      const getRawSkillFile = Effect.fn("SkillsHubService.getRawSkillFile")(function* (
        id: string,
        file?: string,
      ) {
        const relFile =
          file && file.trim().length > 0 ? validateRelativeSkillFile(file) : "SKILL.md";
        if (relFile === null) {
          return yield* new SkillsHubError({ reason: "invalid", detail: "Invalid file path." });
        }
        const skills = yield* skillService.list();
        const skill = skills.find((s) => s.id.toLowerCase() === id.trim().toLowerCase());
        if (skill === undefined) {
          return yield* new SkillsHubError({ reason: "not-found", detail: "Skill not found." });
        }
        if (skill.importedFromAgent && relFile !== "SKILL.md") {
          const detail = yield* skillService.getDetail(skill.id, relFile);
          if (detail === null) {
            return yield* new SkillsHubError({
              reason: "not-found",
              detail: `Could not read ${relFile}.`,
            });
          }
          return { content: detail.content, file: relFile };
        }
        const targetPath =
          relFile === "SKILL.md"
            ? skill.path
            : NodePath.join(NodePath.dirname(skill.path), relFile);
        const content = yield* Effect.try({
          try: () => NodeFS.readFileSync(targetPath, "utf8"),
          catch: () =>
            new SkillsHubError({ reason: "not-found", detail: `Could not read ${relFile}.` }),
        });
        return { content, file: relFile };
      });

      const ensureEditorSession = Effect.fn("SkillsHubService.ensureEditorSession")(function* () {
        const existing = readEditorSession(db);
        if (existing !== null) {
          const valid = yield* threadService.get(existing.threadId).pipe(
            Effect.as(true),
            Effect.catch(() => Effect.succeed(false)),
          );
          if (valid) return existing;
        }

        const allProjects = yield* projectService.list();
        let project = allProjects.find((p) => p.path === personalDir);
        if (project === undefined) {
          project = yield* projectService
            .create({ name: "Skills", path: personalDir })
            .pipe(
              Effect.mapError(
                (err) => new SkillsHubError({ reason: "sync-failed", detail: err.message }),
              ),
            );
        }

        const snapshots = yield* providerService.listSnapshots();
        const readyProvider =
          snapshots.find((p) => p.enabled && p.models.length > 0) ?? snapshots[0];
        const modelSelection = {
          providerId: readyProvider?.id ?? ProviderId.make("claude"),
          providerKind: readyProvider?.kind ?? ("claude" as const),
          model: readyProvider?.defaultModel ?? readyProvider?.models[0]?.slug ?? "claude-opus-5-5",
        };

        const created = yield* threadService
          .createIdle({
            projectId: project.id,
            title: "Skill Editor",
            runtime: "local",
            branch: project.defaultBranch,
            modelSelection,
          })
          .pipe(
            Effect.mapError(
              (err) => new SkillsHubError({ reason: "sync-failed", detail: err.message }),
            ),
          );

        const session: SkillEditorSession = {
          projectId: project.id,
          threadId: created.id,
        };
        writeEditorSession(db, session);
        return session;
      });

      const getInvocations = Effect.fn("SkillsHubService.getInvocations")(function* () {
        const allSkills = yield* skillService.list();
        return buildSkillsInvocationReport(db, allSkills, now());
      });

      return SkillsHubService.of({
        getStatus: buildStatus,
        getBundle,
        updateConfig,
        sync,
        syncHarnesses,
        updateStandardsSync,
        saveSkillFile,
        deleteSkill,
        getRawSkillFile,
        ensureEditorSession,
        getInvocations,
      });
    }),
  );
