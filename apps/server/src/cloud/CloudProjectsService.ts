import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type AddCloudProjectRequest,
  type AddCloudProjectResult,
  CloudProject,
  type CloudProjectEntry,
  CloudProjectsSnapshot,
  type CloudProjectsView,
  type InstallCloudProjectRequest,
  type InstallCloudProjectResult,
  parseGitRemote,
  parseRepoInput,
  type Project,
  type SanitizedGitRemote,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as ServerConfig from "../config.ts";
import * as EventBus from "../services/EventBus.ts";
import { ProjectService } from "../services/ProjectService.ts";
import { type CloudFetch, makeCloudClient } from "./cloudClient.ts";
import { type CloudError, CloudRequestError } from "./cloudErrors.ts";
import {
  cloneRepository,
  confineDestination,
  inspectDestination,
  readOriginRemote,
  resolveLocalPath,
  suggestInstallPath,
} from "./cloudProjectGit.ts";
import { type CloudAuth, makeCloudSession } from "./cloudSession.ts";
import {
  type CloudState,
  CloudStateStore,
  emptyProjectSync,
  type ProjectSyncState,
} from "./cloudStateStore.ts";
import {
  liveCatalog,
  planProjectPush,
  recordProjectSync,
  withoutTombstone,
  withTombstone,
} from "./projectSyncDecision.ts";

export const PROJECT_SYNC_UNSUPPORTED_MESSAGE =
  "Project sync needs the latest Scuttle Connect server.";

const AUTO_SYNC_INTERVAL = "5 seconds";

export interface CloudProjectsServiceOptions {
  readonly fetch?: CloudFetch | undefined;
  readonly now?: () => Date;
  readonly homeDir?: string;
  readonly autoSync?: boolean;
}

export class CloudProjectsService extends Context.Service<
  CloudProjectsService,
  {
    readonly list: () => Effect.Effect<CloudProjectsView, CloudError>;
    readonly sync: () => Effect.Effect<CloudProjectsView, CloudError>;
    readonly add: (
      input: AddCloudProjectRequest,
    ) => Effect.Effect<AddCloudProjectResult, CloudError>;
    readonly install: (
      id: string,
      input: InstallCloudProjectRequest,
    ) => Effect.Effect<InstallCloudProjectResult, CloudError>;
    readonly remove: (id: string) => Effect.Effect<void, CloudError>;
  }
>()("scuttle/server/CloudProjectsService") {}

interface LocalRepo {
  readonly project: Project;
  readonly remote: SanitizedGitRemote;
}

const isUnsupported = (error: CloudError) =>
  error._tag === "CloudRequestError" && error.status === 404;

const fail = (status: number, detail: string) =>
  Effect.fail(new CloudRequestError({ status, detail }));

const describe = (project: Project, remote: SanitizedGitRemote): CloudProject => ({
  id: remote.projectId,
  name: project.name,
  repoUrl: remote.url,
  githubRepo: remote.githubRepo,
  defaultBranch: project.defaultBranch,
  updatedAt: project.createdAt,
});

const projectPath = (id: string) => `/v1/projects/${encodeURIComponent(id)}`;

export const layer = (options: CloudProjectsServiceOptions = {}) =>
  Layer.effect(
    CloudProjectsService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const store = yield* CloudStateStore;
      const projects = yield* ProjectService;
      const eventBus = yield* EventBus.EventBus;
      const client = makeCloudClient(options.fetch ?? ((input, init) => fetch(input, init)));
      const now = options.now ?? (() => new Date());
      const homeDir = options.homeDir ?? NodeOS.homedir();
      const session = makeCloudSession(store, () => config.cloud.url);

      const projectsOf = (state: CloudState): ProjectSyncState => {
        const accountId = session.activeSession()?.user.id ?? null;

        return state.projects.accountId === accountId
          ? state.projects
          : emptyProjectSync(accountId);
      };

      const updateProjects = (change: (state: ProjectSyncState) => ProjectSyncState) =>
        store.update((state) => ({ ...state, projects: change(projectsOf(state)) }));

      const localRepos = Effect.gen(function* () {
        const all = yield* projects.list();
        const candidates = all.filter(
          (project) =>
            project.isGitRepo &&
            !project.isScratch &&
            project.environment === undefined &&
            project.folderMissing === undefined,
        );
        const remotes = yield* Effect.forEach(
          candidates,
          (project) => readOriginRemote(project.path),
          {
            concurrency: 4,
          },
        );

        return candidates.flatMap((project, index): ReadonlyArray<LocalRepo> => {
          const remote = remotes[index];
          return remote == null ? [] : [{ project, remote }];
        });
      });

      const localPaths = () =>
        projects
          .list()
          .pipe(
            Effect.map((all) =>
              all
                .filter((project) => !project.isScratch && project.environment === undefined)
                .map((project) => project.path),
            ),
          );

      const viewOf = (
        state: ProjectSyncState,
        locals: ReadonlyArray<LocalRepo>,
        paths: ReadonlyArray<string>,
      ) => {
        const byId = new Map(locals.map((local) => [local.remote.projectId, local]));
        const entries = state.catalog.map((project): CloudProjectEntry => {
          const local = byId.get(project.id);
          if (local !== undefined) {
            return {
              status: "installed",
              project,
              localProjectId: local.project.id,
              localPath: local.project.path,
            };
          }

          return {
            status: "available",
            project,
            suggestedPath: suggestInstallPath(project.name, paths, homeDir),
          };
        });

        return {
          kind: "ready",
          entries,
          syncedAt: state.syncedAt,
          autoSync: store.get().sync.enabled,
        } satisfies CloudProjectsView;
      };

      const currentView = Effect.gen(function* () {
        const locals = yield* localRepos;
        const paths = yield* localPaths();

        return viewOf(projectsOf(store.get()), locals, paths);
      });

      const pull = ({ baseUrl, token }: CloudAuth) =>
        client.request(
          { baseUrl, method: "GET", path: "/v1/projects", token },
          CloudProjectsSnapshot,
        );

      const exchange = (auth: CloudAuth, push: boolean) =>
        Effect.gen(function* () {
          const remote = yield* pull(auth);
          const locals = push ? yield* localRepos : [];
          const outgoing = planProjectPush(
            locals.map((local) => describe(local.project, local.remote)),
            remote.projects,
            projectsOf(store.get()),
          );
          const result =
            outgoing.length === 0
              ? remote
              : yield* client.request(
                  {
                    ...auth,
                    method: "POST",
                    path: "/v1/projects/sync",
                    body: { projects: outgoing },
                  },
                  CloudProjectsSnapshot,
                );
          yield* updateProjects((state) =>
            recordProjectSync(state, result.projects, outgoing, result.syncedAt),
          );
        });

      const refresh = (push: boolean) =>
        Effect.gen(function* () {
          if (session.activeSession() === null)
            return { kind: "signed-out" } satisfies CloudProjectsView;

          const synced = yield* session
            .authed((auth) => exchange(auth, push))
            .pipe(
              Effect.as(true),
              Effect.catchIf(isUnsupported, () => Effect.succeed(false)),
              Effect.catchTag("CloudUnavailableError", (error) =>
                projectsOf(store.get()).syncedAt === null
                  ? Effect.fail(error)
                  : Effect.succeed(true),
              ),
            );
          if (!synced)
            return {
              kind: "unsupported",
              message: PROJECT_SYNC_UNSUPPORTED_MESSAGE,
            } satisfies CloudProjectsView;

          return yield* currentView;
        });

      const list = Effect.fn("CloudProjectsService.list")(function* () {
        return yield* refresh(store.get().sync.enabled);
      });

      const sync = Effect.fn("CloudProjectsService.sync")(function* () {
        return yield* refresh(true);
      });

      const findInCatalog = (id: string) =>
        Effect.gen(function* () {
          const cached = projectsOf(store.get()).catalog.find((project) => project.id === id);
          if (cached !== undefined) return cached;

          yield* session.authed((auth) => exchange(auth, false));
          const fresh = projectsOf(store.get()).catalog.find((project) => project.id === id);
          if (fresh !== undefined) return fresh;

          return yield* fail(
            404,
            "That project is no longer in Scuttle Connect. Sync and try again.",
          );
        });

      const register = (path: string) =>
        projects
          .create({ path })
          .pipe(
            Effect.mapError(
              (error) => new CloudRequestError({ status: 400, detail: error.message }),
            ),
          );

      const linkExisting = (cloudProject: CloudProject, rawPath: string) =>
        Effect.gen(function* () {
          const path = yield* resolveLocalPath(rawPath, homeDir);
          const remote = yield* readOriginRemote(path);
          if (remote?.projectId !== cloudProject.id) {
            return yield* fail(
              409,
              `${path} is not a clone of ${cloudProject.name}: its origin remote ${remote === null ? "is missing" : `points at ${remote.url}`}.`,
            );
          }

          return { project: yield* register(path), cloudProject, action: "linked" } as const;
        });

      const installProject = (cloudProject: CloudProject, input: InstallCloudProjectRequest) =>
        Effect.gen(function* () {
          const parsed = parseGitRemote(cloudProject.repoUrl);
          if (!parsed.ok || parsed.remote.projectId !== cloudProject.id) {
            return yield* fail(
              502,
              `Scuttle Connect sent an unusable repository URL for ${cloudProject.name}.`,
            );
          }

          const existing = (yield* localRepos).find(
            (local) => local.remote.projectId === cloudProject.id,
          );
          if (existing !== undefined) {
            return { project: existing.project, cloudProject, action: "linked" } as const;
          }
          if (input.linkExistingPath !== undefined)
            return yield* linkExisting(cloudProject, input.linkExistingPath);

          const paths = yield* localPaths();
          const rawDestination =
            input.destinationDir ?? suggestInstallPath(cloudProject.name, paths, homeDir);
          const resolved = yield* resolveLocalPath(rawDestination, homeDir);
          const destination = yield* confineDestination(resolved, [
            homeDir,
            ...paths.map((path) => NodePath.dirname(path)),
          ]);
          const target = yield* inspectDestination(destination);
          if (target.kind === "repository" && target.remote?.projectId === cloudProject.id) {
            return {
              project: yield* register(destination),
              cloudProject,
              action: "linked",
            } as const;
          }
          if (target.kind === "repository" || target.kind === "occupied") {
            return yield* fail(
              409,
              `${destination} already holds other files. Pick an empty or new folder.`,
            );
          }

          yield* cloneRepository(parsed.remote, destination, target.kind === "empty");
          return { project: yield* register(destination), cloudProject, action: "cloned" } as const;
        });

      const install = Effect.fn("CloudProjectsService.install")(function* (
        id: string,
        input: InstallCloudProjectRequest,
      ) {
        const cloudProject = yield* findInCatalog(id);

        return yield* installProject(cloudProject, input);
      });

      const putProject = (cloudProject: CloudProject) =>
        session
          .authed((auth) =>
            client.request(
              { ...auth, method: "PUT", path: projectPath(cloudProject.id), body: cloudProject },
              CloudProject,
            ),
          )
          .pipe(
            Effect.tap((saved) =>
              updateProjects((state) => ({
                ...withoutTombstone(state, saved.id),
                catalog: liveCatalog(
                  [saved, ...state.catalog.filter((entry) => entry.id !== saved.id)],
                  [],
                ),
                seen: [
                  { id: saved.id, at: now().toISOString() },
                  ...state.seen.filter((seen) => seen.id !== saved.id),
                ],
              })),
            ),
            Effect.catchIf(isUnsupported, () => fail(501, PROJECT_SYNC_UNSUPPORTED_MESSAGE)),
          );

      const add = Effect.fn("CloudProjectsService.add")(function* (input: AddCloudProjectRequest) {
        const parsed = parseRepoInput(input.repoUrl);
        if (!parsed.ok) return yield* fail(400, parsed.reason);

        const install = input.install ?? false;
        const syncIt = input.sync ?? true;
        if (!install && !syncIt)
          return yield* fail(400, "Choose to sync the project, install it here, or both.");

        const { remote } = parsed;
        const draft: CloudProject = {
          id: remote.projectId,
          name: remote.name,
          repoUrl: remote.url,
          githubRepo: remote.githubRepo,
          defaultBranch: null,
          updatedAt: now().toISOString(),
        };
        if (!install) return { kind: "added", cloudProject: yield* putProject(draft) } as const;

        const installed = yield* installProject(
          draft,
          input.destinationDir === undefined ? {} : { destinationDir: input.destinationDir },
        );
        const described = {
          ...draft,
          name: installed.project.name,
          defaultBranch: installed.project.defaultBranch,
        };
        const saved = syncIt ? yield* putProject(described).pipe(Effect.option) : null;

        return {
          kind: "installed",
          project: installed.project,
          cloudProject: saved?._tag === "Some" ? saved.value : described,
          action: installed.action,
          synced: saved?._tag === "Some",
        } as const;
      });

      const remove = Effect.fn("CloudProjectsService.remove")(function* (id: string) {
        const cloudProject = yield* findInCatalog(id);
        const deletedAt = now().toISOString();
        const deleted = yield* session
          .authed((auth) =>
            client.requestEmpty({ ...auth, method: "DELETE", path: projectPath(id) }),
          )
          .pipe(
            Effect.as(true),
            Effect.catchIf(isUnsupported, () => Effect.succeed(true)),
            Effect.catchTag("CloudUnavailableError", () => Effect.succeed(false)),
          );
        yield* updateProjects((state) => withTombstone(state, cloudProject, deletedAt, !deleted));
      });

      if (options.autoSync === true) {
        let dirty = true;
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            eventBus.subscribe((event) => {
              if (event.kind !== "project.upserted") return;
              const added = event.project.createdAt === event.project.updatedAt;
              if (added && event.project.isGitRepo) dirty = true;
            }),
          ),
          (unsubscribe) => Effect.sync(unsubscribe),
        );
        const tick = Effect.gen(function* () {
          if (!dirty || !store.get().sync.enabled || session.activeSession() === null) return;
          dirty = false;
          yield* refresh(true).pipe(Effect.ignore);
        });
        yield* tick.pipe(Effect.repeat(Schedule.spaced(AUTO_SYNC_INTERVAL)), Effect.forkScoped);
      }

      return CloudProjectsService.of({ list, sync, add, install, remove });
    }),
  );
