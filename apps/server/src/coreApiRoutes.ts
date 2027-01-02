import {
  CreateProjectInput,
  DirectoryListingOptions,
  EnsureScratchProjectInput,
  GlobalModelStackSyncSnapshot,
  UpdateModelStackEnabledInput,
  UpdateModelTierConfigInput,
  UpdateProjectInput,
  UpdateWorkerSettings,
  UpdateSkillSettingsInput,
  UpdateSkillSourcesInput,
  UsageProviderFilter,
  UsageRange,
} from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isTrustedOrigin } from "./trustedOrigin.ts";
import { readUploadPayload } from "./attachmentUpload.ts";
import { handleGovernance } from "./governanceRoutes.ts";
import {
  badRequest,
  jsonError,
  makeResponders,
  matchRoute,
  notFound,
  readAndDecode,
} from "./httpHelpers.ts";
import { wantsGzipJsonResponse } from "./httpResponse.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import { cachedJsonResponse, ResponseCache } from "./responseCache.ts";
import * as AgentService from "./services/AgentService.ts";
import * as AttachmentService from "./services/AttachmentService.ts";
import { fitForDisplay, readDisplayBounds } from "./services/displayImage.ts";
import * as HealthService from "./services/HealthService.ts";
import * as ModelTierService from "./services/ModelTierService.ts";
import { ModelStackSyncService } from "./cloud/ModelStackSyncService.ts";
import * as ProjectService from "./services/ProjectService.ts";
import { removeProjectCascade } from "./services/projectRemoval.ts";
import * as ProviderService from "./services/ProviderService.ts";
import { ResourceWatcherService } from "./services/ResourceWatcherService.ts";
import * as SkillService from "./services/SkillService.ts";
import * as ThreadService from "./services/ThreadService.ts";
import * as UsageService from "./services/UsageService.ts";
import { readGlobalAgentContext } from "./services/agent/globalAgentContextStore.ts";

export type CoreApiServices =
  | AgentService.AgentService
  | AttachmentService.AttachmentService
  | HealthService.HealthService
  | ModelTierService.ModelTierService
  | ProjectService.ProjectService
  | ProviderService.ProviderService
  | ResourceWatcherService
  | ResponseCache
  | SkillService.SkillService
  | Sqlite.SqliteDatabase
  | ThreadService.ThreadService
  | UsageService.UsageService;

const decodeUsageRange = Schema.decodeUnknownOption(UsageRange);
const decodeUsageProvider = Schema.decodeUnknownOption(UsageProviderFilter);

const attachmentResponders = makeResponders((err) =>
  jsonError(
    err.message,
    err instanceof AttachmentService.AttachmentServiceError ? err.httpStatus : 400,
  ),
);

const handleHealth = (request: Request) =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET") return null;
    const health = yield* HealthService.HealthService;
    return Response.json(yield* health.check());
  });

const handleAttachments = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    const attachmentService = yield* AttachmentService.AttachmentService;

    if (method === "POST" && pathname === "/api/attachments") {
      return yield* attachmentResponders.respond(
        readUploadPayload(request).pipe(
          Effect.flatMap((payload) => attachmentService.saveUpload(payload)),
        ),
        201,
      );
    }

    const attachmentById = matchRoute(pathname, /^\/api\/attachments\/([^/]+)$/);
    if (method === "GET" && attachmentById !== null) {
      return yield* attachmentService.readAttachment(attachmentById[0]!).pipe(
        Effect.flatMap((attachment) =>
          fitForDisplay(attachment, readDisplayBounds(url.searchParams)).pipe(
            Effect.map((shown) => ({ attachment, shown })),
          ),
        ),
        Effect.map(({ attachment, shown }) => {
          const safeName = attachment.name.replace(/["\r\n\\]/g, "_");
          const image = attachment.mimeType.startsWith("image/");
          return new Response(new Uint8Array(shown.bytes), {
            status: 200,
            headers: {
              "Content-Type": image ? shown.mimeType : "application/octet-stream",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy": "default-src 'none'; sandbox",
              "Cache-Control": "public, max-age=31536000, immutable",
              "Content-Disposition": image
                ? `inline; filename="${safeName}"`
                : `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
            },
          });
        }),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, err.httpStatus))),
      );
    }

    if (method === "DELETE" && attachmentById !== null) {
      return yield* attachmentResponders.respondEmpty(
        attachmentService.deleteUnused(attachmentById[0]!),
      );
    }

    return null;
  });

const handleUsage = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET" || url.pathname !== "/api/usage") return null;
    const usageService = yield* UsageService.UsageService;
    const rangeOpt = decodeUsageRange(url.searchParams.get("range") ?? "7d");
    const providerOpt = decodeUsageProvider(url.searchParams.get("provider") ?? "all");
    const refresh = url.searchParams.get("refresh") === "1";
    const report = yield* usageService.getReport({
      range: rangeOpt._tag === "Some" ? rangeOpt.value : "7d",
      provider: providerOpt._tag === "Some" ? providerOpt.value : "all",
      refresh,
      progressive: url.searchParams.get("progressive") === "1",
    });
    return Response.json(report);
  });

const handleWorkspace = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET" || url.pathname !== "/api/workspace") return null;
    const cache = yield* ResponseCache;
    const projectService = yield* ProjectService.ProjectService;
    const threadService = yield* ThreadService.ThreadService;
    const providerService = yield* ProviderService.ProviderService;
    const agentService = yield* AgentService.AgentService;
    const skillService = yield* SkillService.SkillService;
    const modelTierService = yield* ModelTierService.ModelTierService;
    const { db } = yield* Sqlite.SqliteDatabase;
    const skills = yield* skillService.list({ refresh: true });
    return yield* cachedJsonResponse(
      cache,
      url.pathname,
      Effect.gen(function* () {
        // Listing agents can create their primary threads.
        const agents = yield* agentService.list();
        const [projects, threads, live, providers, issues, skillSettings, modelTiers] =
          yield* Effect.all([
            projectService.list(),
            threadService.list(),
            threadService.listLive(),
            providerService.listSnapshots(),
            agentService.listAllIssues(),
            skillService.getSettings(),
            modelTierService.getAll(),
          ]);
        return Response.json({
          projects,
          threads,
          providers,
          agents,
          issues,
          skills,
          skillSettings,
          modelTiers,
          live,
          globalAgentContext: readGlobalAgentContext(db),
        });
      }),
      { gzip: wantsGzipJsonResponse(request, url), live: { kind: "snapshot" } },
    );
  });

const handleIssues = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET" || url.pathname !== "/api/issues") return null;
    const agentService = yield* AgentService.AgentService;
    return Response.json(yield* agentService.listAllIssues());
  });

const handleSkills = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    const skillById = matchRoute(pathname, /^\/api\/skills\/([^/]+)$/);
    if (method !== "GET" || (pathname !== "/api/skills" && skillById === null)) return null;

    const skillService = yield* SkillService.SkillService;
    if (skillById === null) return Response.json(yield* skillService.list({ refresh: true }));
    const fileParam = url.searchParams.get("file") ?? undefined;
    const detail = yield* skillService.getDetail(skillById[0]!, fileParam);
    if (detail === null) return jsonError("Skill not found.", 404);
    return Response.json(detail);
  });

const handleSkillSettings = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (url.pathname !== "/api/skill-settings") return null;
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "PATCH") return null;

    const skillService = yield* SkillService.SkillService;
    if (method === "GET") return Response.json(yield* skillService.getSettings());
    return yield* badRequest.respond(
      readAndDecode(request, UpdateSkillSettingsInput).pipe(
        Effect.flatMap((input) => skillService.updateSettings(input)),
      ),
    );
  });

const handleSkillSources = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    if (method === "POST" && pathname === "/api/skill-sources/rescan") {
      const skillService = yield* SkillService.SkillService;
      return Response.json(yield* skillService.rescan());
    }
    if (pathname !== "/api/skill-sources") return null;
    if (method !== "GET" && method !== "PUT") return null;

    const skillService = yield* SkillService.SkillService;
    if (method === "GET") return Response.json(yield* skillService.getSources());
    return yield* badRequest.respond(
      readAndDecode(request, UpdateSkillSourcesInput).pipe(
        Effect.flatMap((input) => skillService.updateSources(input)),
      ),
    );
  });

const handleModelTiers = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    if (
      pathname !== "/api/model-tiers" &&
      pathname !== "/api/model-tiers/enabled" &&
      pathname !== "/api/model-tiers/sync"
    ) {
      return null;
    }
    if (method !== "GET" && method !== "PUT") return null;

    const modelTierService = yield* ModelTierService.ModelTierService;
    const modelStackSync = yield* Effect.serviceOption(ModelStackSyncService);
    const triggerGlobalSync = () =>
      modelStackSync._tag === "Some"
        ? modelStackSync.value.pushGlobal().pipe(Effect.ignore, Effect.forkDetach)
        : Effect.void;

    if (pathname === "/api/model-tiers/sync") {
      if (method === "GET") return Response.json(yield* modelTierService.getGlobalSyncSnapshot());
      return yield* badRequest.respond(
        readAndDecode(request, GlobalModelStackSyncSnapshot).pipe(
          Effect.flatMap((incoming) => modelTierService.applySyncedGlobal(incoming)),
        ),
      );
    }

    if (pathname === "/api/model-tiers") {
      if (method === "GET") return Response.json(yield* modelTierService.getAll());
      return yield* badRequest.respond(
        readAndDecode(request, UpdateModelTierConfigInput).pipe(
          Effect.flatMap((input) =>
            modelTierService
              .setScope(input.scope, input.config)
              .pipe(
                Effect.tap(() =>
                  input.scope.kind === "global" ? triggerGlobalSync() : Effect.void,
                ),
              ),
          ),
        ),
      );
    }
    if (method !== "PUT") return null;
    return yield* badRequest.respond(
      readAndDecode(request, UpdateModelStackEnabledInput).pipe(
        Effect.flatMap((input) =>
          modelTierService.setEnabled(input.enabled).pipe(Effect.tap(triggerGlobalSync)),
        ),
      ),
    );
  });

const handleFileSystem = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET" || url.pathname !== "/api/fs/list") return null;
    const projectService = yield* ProjectService.ProjectService;
    const dir = url.searchParams.get("path") ?? undefined;
    const options = Schema.decodeUnknownOption(DirectoryListingOptions)({
      environmentId: url.searchParams.get("environmentId"),
      includeFiles: url.searchParams.get("includeFiles") === "1",
    });
    if (options._tag === "None") return jsonError("Invalid machine.", 400);
    if (options.value.environmentId != null && !isTrustedOrigin(request.headers.get("origin"), url))
      return jsonError("Only Scuttle can browse linked machines.", 403);
    return yield* badRequest.respond(projectService.listDirectory(dir, options.value));
  });

const handleProjects = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    const projectBranches = matchRoute(pathname, /^\/api\/projects\/([^/]+)\/branches$/);
    const projectById = matchRoute(pathname, /^\/api\/projects\/([^/]+)$/);

    if (method === "GET" && pathname === "/api/projects") {
      const projectService = yield* ProjectService.ProjectService;
      return Response.json(yield* projectService.list());
    }

    if (method === "POST" && pathname === "/api/projects") {
      const projectService = yield* ProjectService.ProjectService;
      return yield* badRequest.respond(
        readAndDecode(request, CreateProjectInput).pipe(
          Effect.flatMap((body) => projectService.create(body)),
        ),
        201,
      );
    }

    if (method === "POST" && pathname === "/api/projects/scratch") {
      const projectService = yield* ProjectService.ProjectService;
      return yield* badRequest.respond(
        readAndDecode(request, EnsureScratchProjectInput).pipe(
          Effect.flatMap((body) => projectService.ensureScratch(body)),
        ),
      );
    }

    if (method === "GET" && projectBranches !== null) {
      const projectService = yield* ProjectService.ProjectService;
      return yield* notFound.respond(
        projectService.listBranches(ProjectId.make(projectBranches[0]!)),
      );
    }

    if (method === "PATCH" && projectById !== null) {
      const projectService = yield* ProjectService.ProjectService;
      return yield* badRequest.respond(
        readAndDecode(request, UpdateProjectInput).pipe(
          Effect.flatMap((input) => projectService.update(ProjectId.make(projectById[0]!), input)),
        ),
      );
    }

    if (method === "DELETE" && projectById !== null) {
      return yield* notFound.respondEmpty(removeProjectCascade(ProjectId.make(projectById[0]!)));
    }

    return null;
  });

type CoreSegmentHandler = (
  request: Request,
  url: URL,
) => Effect.Effect<Response | null, unknown, CoreApiServices>;

const CORE_SEGMENT_HANDLERS: ReadonlyMap<string, CoreSegmentHandler> = new Map<
  string,
  CoreSegmentHandler
>([
  ["health", handleHealth],
  [
    "system",
    (request, url) =>
      Effect.gen(function* () {
        const watcher = yield* ResourceWatcherService;
        if (url.pathname === "/api/system/workers") {
          if (request.method === "GET") return Response.json(yield* watcher.getSettings());
          if (request.method === "PATCH")
            return yield* badRequest.respond(
              readAndDecode(request, UpdateWorkerSettings).pipe(
                Effect.flatMap((input) => watcher.updateSettings(input.maxWorkers)),
              ),
            );
        }
        if (request.method !== "GET" || url.pathname !== "/api/system/resources") return null;
        return Response.json(yield* watcher.status());
      }),
  ],
  ["governance", handleGovernance],
  ["attachments", handleAttachments],
  ["usage", handleUsage],
  ["workspace", handleWorkspace],
  ["issues", handleIssues],
  ["skills", handleSkills],
  ["skill-settings", handleSkillSettings],
  ["skill-sources", handleSkillSources],
  ["model-tiers", handleModelTiers],
  ["fs", handleFileSystem],
  ["projects", handleProjects],
]);

export const handleCoreApiRequest = (
  request: Request,
  url: URL,
  segment: string,
): Effect.Effect<Response | null, unknown, CoreApiServices> => {
  const handler = CORE_SEGMENT_HANDLERS.get(segment);
  return handler === undefined ? Effect.succeed(null) : handler(request, url);
};
