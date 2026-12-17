import * as Path from "node:path";
import type {
  SelfDevActiveBuild,
  SelfDevApplyInput,
  SelfDevApplyResult,
  SelfDevDetectedProject,
  SelfDevStatus,
  Thread,
  UpdateSelfDevSettingsInput,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { desktopBuild, ServerConfig } from "../config.ts";
import { SqliteDatabase } from "../persistence/Sqlite.ts";
import { EventBus } from "./EventBus.ts";
import { ProjectService } from "./ProjectService.ts";
import { formatSelfDevTurnInstruction, matchesSelfDevProject } from "./agent/selfDevContext.ts";
import { readThreadById } from "./threadStore.ts";
import {
  acknowledge,
  reconcile,
  restoreWeb,
  retainedGenerations,
  stageBuild,
} from "./selfDev/buildState.ts";
import {
  detectChangedAreas,
  isScuttleRepoRoot,
  readCheckoutRevision,
  resolveGitCommonDir,
  verifyTrustedCheckout,
} from "./selfDev/scuttleCheckout.ts";
import { outputTail, selfDevBuilder, type SelfDevBuilder } from "./selfDev/selfDevBuilder.ts";
import {
  idleState,
  readSelfDevSettings,
  selfDevStore,
  type BuildState,
} from "./selfDev/selfDevStore.ts";

export class SelfDevelopmentError extends Schema.TaggedError<SelfDevelopmentError>()(
  "SelfDevelopmentError",
  {
    detail: Schema.String,
    status: Schema.Number,
  },
) {
  override get message() {
    return this.detail;
  }
}

const error = (detail: string, status = 400) => new SelfDevelopmentError({ detail, status });

export interface SelfDevelopmentServiceOptions {
  readonly onWebDistChange?: (webDistDir: string | null) => boolean;
  readonly builder?: SelfDevBuilder;
  readonly ackTimeoutMs?: number;
  readonly activeServerGenerationId?: string | null;
  readonly isViteDev?: boolean;
}

const make = (options: SelfDevelopmentServiceOptions) =>
  Effect.gen(function* () {
    const { db } = yield* SqliteDatabase;
    const config = yield* ServerConfig;
    const events = yield* EventBus;
    const projects = yield* ProjectService;
    const store = selfDevStore(db, config.dataDir);
    const builder = options.builder ?? selfDevBuilder;
    const swap = options.onWebDistChange ?? ((dir) => dir === null);
    const activeId =
      options.activeServerGenerationId === undefined
        ? (process.env.SCUTTLE_SELF_DEV_ACTIVE_GENERATION ?? null)
        : options.activeServerGenerationId;
    const root = Path.resolve(config.dataDir, "self-dev/builds");
    const vite = options.isViteDev ?? (!config.webDistDir && !options.onWebDistChange);
    const desktop = config.cloud.isDesktop;
    const lock = Semaphore.makeUnsafe(1);
    let settings = readSelfDevSettings(db);
    let detectedProjects: SelfDevDetectedProject[] = [];
    const saved = store.readState();
    const reason = store.consumeRollback();
    const initial = settings.enabled ? saved : idleState;
    let state = reconcile(initial, activeId, reason, swap);
    if (state !== initial || (!settings.enabled && (saved.activeBuild || saved.pendingServerBuild)))
      store.saveState(state);

    const status = (): SelfDevStatus => ({
      settings,
      detectedProjects,
      state: state.state,
      activeBuild: state.activeBuild,
      pendingServerBuild: state.pendingServerBuild,
      nativeChangedFiles: state.nativeChangedFiles,
      nativeRebuildRequired: state.nativeChangedFiles.length > 0,
      lastError: state.lastError,
      lastBuildOutput: state.lastBuildOutput,
      lastAttemptAt: state.lastAttemptAt,
      runtimeMode: desktop ? "desktop" : vite ? "vite-dev" : "standalone",
      canLiveSwapWeb: !vite && !!options.onWebDistChange,
      canLiveRestartServer: desktop,
    });

    const publish = (next: BuildState) => {
      store.saveState(next);
      state = next;
      const current = status();
      events.publishSync({ kind: "selfDev.status", status: current });
      return current;
    };

    const getStatus = Effect.fn("SelfDevelopmentService.getStatus")(function* () {
      const local = (yield* projects.list()).filter(
        (p) => !p.environment && !p.isScratch && isScuttleRepoRoot(p.path),
      );
      const detected = yield* Effect.forEach(
        local,
        (project) =>
          Effect.map(resolveGitCommonDir(project.path), (gitCommonDir) =>
            gitCommonDir
              ? { projectId: project.id, name: project.name, path: project.path, gitCommonDir }
              : null,
          ),
        { concurrency: 4 },
      );
      detectedProjects = detected.filter((project) => project !== null);
      return status();
    });

    const syncRuntime = (next: BuildState) =>
      store.writeRuntime(
        next.pendingServerBuild ?? next.activeBuild,
        next.pendingServerBuild !== null,
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => clearTimeout(timer);
    yield* Effect.addFinalizer(() => Effect.sync(cancel));

    const scheduleRollback = () => {
      const active = state.activeBuild;
      if (!active?.pendingAck) return;
      timer = setTimeout(() => {
        if (
          !state.activeBuild?.pendingAck ||
          state.activeBuild.generationId !== active.generationId
        )
          return;
        const next = restoreWeb(
          state,
          swap,
          "The live web build did not acknowledge startup in time. Check the browser console and apply again.",
        );
        try {
          syncRuntime(next);
          publish(next);
        } catch (cause) {
          publish({
            ...next,
            lastError: `${next.lastError} Could not save the rollback. ${String(cause)}`,
          });
        }
      }, options.ackTimeoutMs ?? 15000);
    };
    scheduleRollback();

    const exclusive = <A>(action: Effect.Effect<A, SelfDevelopmentError>, ..._args: unknown[]) =>
      lock
        .withPermitsIfAvailable(1)(action)
        .pipe(
          Effect.flatMap((result) =>
            result._tag === "Some"
              ? Effect.succeed(result.value)
              : Effect.fail(error("A live build is already in progress.", 409)),
          ),
        );

    const reset = () => {
      if (!swap(null)) throw new Error("Could not restore baseline web assets.");
      syncRuntime(idleState);
      cancel();
    };

    const ioFailure = (cause: unknown) => error(String(cause), 500);
    const revert = Effect.fn("SelfDevelopmentService.revert")(function* (threadId?: ThreadId) {
      if (threadId && !(yield* eligible(threadId)))
        return yield* error("This thread cannot revert live builds.", 403);
      yield* Effect.try({ try: reset, catch: ioFailure });
      return publish(idleState);
    }, exclusive);

    const updateSettings = Effect.fn("SelfDevelopmentService.updateSettings")(function* (
      input: UpdateSelfDevSettingsInput,
    ) {
      yield* getStatus();
      const next = { ...settings, ...input };
      if (next.enabled && !next.projectId) next.projectId = detectedProjects[0]?.projectId ?? null;
      const valid = detectedProjects.some((p) => p.projectId === next.projectId);
      if (!valid && (next.enabled || input.projectId))
        return yield* error("Select a registered local Scuttle Git checkout.");
      const clear = settings.enabled && (!next.enabled || settings.projectId !== next.projectId);
      if (clear) yield* Effect.try({ try: reset, catch: ioFailure });
      store.saveSettings(next);
      settings = next;
      return publish(clear ? idleState : state);
    }, exclusive);

    const ack = Effect.fn("SelfDevelopmentService.ack")(function* (generationId: string) {
      if (state.activeBuild?.generationId !== generationId)
        return yield* error("That web generation is no longer active.", 409);
      cancel();
      return publish(acknowledge(state));
    });

    const resolve = Effect.fn("SelfDevelopmentService.resolve")(function* (
      input: SelfDevApplyInput,
    ) {
      if (!settings.enabled || !settings.projectId)
        return yield* error(
          "Live self-development is disabled. Enable it in Developer settings.",
          403,
        );
      const project = yield* projects
        .get(settings.projectId)
        .pipe(Effect.mapError((e) => error(e.message, 403)));
      const thread = input.threadId ? readThreadById(db, input.threadId) : null;
      if (input.threadId && (!thread || !matchesSelfDevProject(settings, thread)))
        return yield* error("Use a local thread in the selected Scuttle project.", 403);

      const cwd = input.cwd ?? thread?.cwd ?? project.path;
      if (
        project.environment ||
        !Path.isAbsolute(cwd) ||
        !(yield* verifyTrustedCheckout(project.path, cwd))
      )
        return yield* error("Use the trusted Scuttle checkout or a linked Git worktree.", 403);
      return { cwd, project };
    });
    const eligible = (threadId: ThreadId) => Effect.isSuccess(resolve({ threadId }));

    const apply = Effect.fn("SelfDevelopmentService.apply")(function* (
      input: SelfDevApplyInput = {},
    ) {
      const { cwd, project } = yield* resolve(input);
      if (state.activeBuild?.pendingAck)
        return yield* error("Wait for the current web build to acknowledge startup.", 409);

      const scope = input.scope ?? "auto";
      if (scope === "server" && !desktop) {
        return yield* error(
          "Live server restart requires Scuttle Desktop. Restart the server process or run bun run dev to pick up backend changes.",
          400,
        );
      }

      const { changedAreas, nativeChangedFiles } = yield* detectChangedAreas(
        cwd,
        project.defaultBranch,
      );
      const web =
        scope === "all" ||
        scope === "web" ||
        (scope === "auto" && (!changedAreas.length || changedAreas.includes("web")));
      const serverChanged =
        scope === "all" || (scope === "auto" && changedAreas.includes("server"));
      const server = desktop && (scope === "server" || serverChanged);
      const standaloneServerNotice = !desktop && serverChanged;
      const generationId = crypto.randomUUID();
      const dir = Path.join(root, generationId);
      const revision = yield* readCheckoutRevision(cwd);
      const lastAttemptAt = new Date().toISOString();
      const before = {
        ...state,
        nativeChangedFiles,
        lastAttemptAt,
        lastError: null,
        lastBuildOutput: null,
      };
      const serverRestartQueued = server && desktop && settings.autoRestartServer;
      const result = (summary: string): SelfDevApplyResult => ({
        status: status(),
        appliedWeb: web,
        stagedServer: server,
        nativeRebuildRequired: nativeChangedFiles.length > 0,
        changedAreas,
        serverRestartQueued,
        summary,
      });
      if (!web && !server) {
        publish(before);
        return result(
          [
            standaloneServerNotice
              ? "Server changes require Scuttle Desktop or restarting the server process."
              : "",
            nativeChangedFiles.length ? "Native changes require bun run desktop:install." : "",
          ]
            .filter(Boolean)
            .join(" "),
        );
      }

      publish({ ...before, state: "building" });
      let output = "";
      const build = async () => {
        const ui = web ? await builder.buildStagedWeb(cwd, Path.join(dir, "web")) : null;
        if (ui) output = outputTail(ui.output);
        const backend = server ? await builder.buildStagedServer(cwd, dir, desktopBuild) : null;
        if (backend) {
          output = outputTail(output + backend.output);
          publish({ ...state, state: "verifying", lastBuildOutput: output });
          const check = await builder.preflightStagedServer(
            backend.serverScriptPath,
            Path.join(dir, "preflight"),
          );
          output = outputTail(output + check.output);
          if (!check.ok) throw new Error("Server preflight failed. " + check.error);
        }

        const candidate: SelfDevActiveBuild = {
          generationId,
          ...revision,
          sourcePath: cwd,
          threadId: input.threadId ?? null,
          appliedAt: new Date().toISOString(),
          webDistDir: ui?.webDistDir ?? null,
          webBuildId: ui?.webBuildId ?? null,
          serverScriptPath: backend?.serverScriptPath ?? null,
          pendingAck: web,
          layers: [],
        };
        const next = stageBuild({ ...before, lastBuildOutput: output }, candidate);
        if (ui && !swap(ui.webDistDir))
          throw new Error("Web assets could not be activated. Check index.html.");
        try {
          syncRuntime(next);
          publish(next);
        } catch (cause) {
          if (ui) swap(before.activeBuild?.webDistDir ?? null);
          throw cause;
        }
        scheduleRollback();
      };
      yield* Effect.tryPromise({
        try: build,
        catch: (cause) => {
          const detail = outputTail(cause instanceof Error ? cause.message : String(cause));
          const tail = outputTail(output + "\n" + detail);
          publish({ ...before, state: "failed", lastError: detail, lastBuildOutput: tail });
          return error(tail.trim(), 422);
        },
      });
      yield* Effect.tryPromise(() =>
        builder.pruneStagedBuilds(root, retainedGenerations(state, root, activeId)),
      ).pipe(Effect.catch(() => Effect.logWarning("Could not prune old self-development builds.")));
      return result(
        [
          web ? "Web build applied." : "",
          server ? "Server verified and staged for restart." : "",
          standaloneServerNotice
            ? "Server changes require Scuttle Desktop or restarting the server process."
            : "",
          nativeChangedFiles.length ? "Native changes require bun run desktop:install." : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    }, exclusive);

    return {
      getStatus,
      updateSettings,
      apply,
      revert,
      ack,
      eligible,
      describeThreadSelfDevContext: (thread: Thread) => formatSelfDevTurnInstruction(db, thread),
    };
  });

export class SelfDevelopmentService extends Context.Service<
  SelfDevelopmentService,
  Effect.Success<ReturnType<typeof make>>
>()("scuttle/server/SelfDevelopmentService") {}
export const layer = (options: SelfDevelopmentServiceOptions = {}) =>
  Layer.effect(SelfDevelopmentService, make(options));
