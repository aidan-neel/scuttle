import {
  CompactThreadInput,
  CreateProjectInput,
  CreateThreadInput,
  EnsureScratchProjectInput,
  RenameThreadInput,
  RespondApprovalInput,
  SendTurnInput,
  SettleThreadInput,
  UpdateModelStackEnabledInput,
  UpdateModelTierConfigInput,
  UpdateProjectInput,
  UpdateSkillSettingsInput,
  UpdateThreadInput,
  UsageProviderFilter,
  UsageRange,
} from "@scuttle/contracts";
import { ApprovalId, ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { handleAgentApiRequest } from "./agentRoutes.ts";
import { handleCloudApiRequest } from "./cloud/cloudRoutes.ts";
import type { CloudSyncService } from "./cloud/CloudSyncService.ts";
import { handleGithubIssueApiRequest } from "./githubIssueRoutes.ts";
import { handleDesignApiRequest } from "./designRoutes.ts";
import { handleEnvironmentApiRequest } from "./environmentRoutes.ts";
import { handleExternalMcpAndSearchRequest } from "./externalMcpRoutes.ts";
import { handleGitApiRequest } from "./gitRoutes.ts";
import {
  badRequest,
  jsonError,
  makeResponders,
  matchRoute,
  notFound,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import { handlePreviewApiRequest } from "./previewRoutes.ts";
import { handleProviderAuthApiRequest } from "./providerAuthRoutes.ts";
import { handleProviderApiRequest } from "./providerRoutes.ts";
import { handlePrWatchApiRequest } from "./prWatchRoutes.ts";
import { handleScheduleApiRequest } from "./scheduleRoutes.ts";
import * as AgentService from "./services/AgentService.ts";
import * as AttachmentService from "./services/AttachmentService.ts";
import type * as DesignCanvasService from "./services/DesignCanvasService.ts";
import type * as ExternalMcpService from "./services/ExternalMcpService.ts";
import type * as GitForgeService from "./services/GitForgeService.ts";
import type * as Sqlite from "./persistence/Sqlite.ts";
import * as HealthService from "./services/HealthService.ts";
import type * as ModelPerformanceService from "./services/ModelPerformanceService.ts";
import * as ModelTierService from "./services/ModelTierService.ts";
import type * as PreviewService from "./services/PreviewService.ts";
import * as ProjectService from "./services/ProjectService.ts";
import { removeProjectCascade } from "./services/projectRemoval.ts";
import type { ProviderAuthService } from "./providers/ProviderAuthService.ts";
import * as ProviderService from "./services/ProviderService.ts";
import type * as GithubIssueSyncService from "./services/GithubIssueSyncService.ts";
import type * as PrWatchService from "./services/PrWatchService.ts";
import type * as ScheduledTaskService from "./services/ScheduledTaskService.ts";
import * as SkillService from "./services/SkillService.ts";
import * as ThreadService from "./services/ThreadService.ts";
import * as ThreadTriage from "./services/threadTriage.ts";
import type * as ThreadWorktreeService from "./services/ThreadWorktreeService.ts";
import type * as UpdateService from "./services/UpdateService.ts";
import type * as UsageLimitService from "./services/UsageLimitService.ts";
import * as UsageService from "./services/UsageService.ts";
import type * as WorktreeService from "./services/WorktreeService.ts";
import type * as SpeechService from "./speech/SpeechService.ts";
import { handleSpeechApiRequest } from "./speech/speechRoutes.ts";
import { handleThreadExtraApiRequest } from "./threadExtraRoutes.ts";
import { handleUpdateApiRequest } from "./updateRoutes.ts";
import { handleUsageLimitApiRequest } from "./usageLimitRoutes.ts";
import { handleWorktreeApiRequest } from "./worktreeRoutes.ts";

const decodeUsageRange = Schema.decodeUnknownOption(UsageRange);
const decodeUsageProvider = Schema.decodeUnknownOption(UsageProviderFilter);

type ApiServices =
  | AgentService.AgentService
  | AttachmentService.AttachmentService
  | CloudSyncService
  | DesignCanvasService.DesignCanvasService
  | ExternalMcpService.ExternalMcpService
  | GitForgeService.GitForgeService
  | GithubIssueSyncService.GithubIssueSyncService
  | HealthService.HealthService
  | ModelPerformanceService.ModelPerformanceService
  | ModelTierService.ModelTierService
  | PreviewService.PreviewService
  | ProjectService.ProjectService
  | ProviderAuthService
  | ProviderService.ProviderService
  | PrWatchService.PrWatchService
  | ScheduledTaskService.ScheduledTaskService
  | SkillService.SkillService
  | SpeechService.SpeechService
  | Sqlite.SqliteDatabase
  | ThreadService.ThreadService
  | ThreadTriage.ThreadTriage
  | ThreadWorktreeService.ThreadWorktreeService
  | UpdateService.UpdateService
  | UsageService.UsageService
  | UsageLimitService.UsageLimitService
  | WorktreeService.WorktreeService;

const API_ROUTE_MODULES = [
  handleEnvironmentApiRequest,
  handleGithubIssueApiRequest,
  handleAgentApiRequest,
  handleGitApiRequest,
  handleWorktreeApiRequest,
  handleThreadExtraApiRequest,
  handleProviderAuthApiRequest,
  handleProviderApiRequest,
  handlePreviewApiRequest,
  handlePrWatchApiRequest,
  handleScheduleApiRequest,
  handleDesignApiRequest,
  handleExternalMcpAndSearchRequest,
  handleUpdateApiRequest,
  handleUsageLimitApiRequest,
  handleCloudApiRequest,
  handleSpeechApiRequest,
] as const;

const attachmentResponders = makeResponders((err) =>
  jsonError(
    err.message,
    err instanceof AttachmentService.AttachmentServiceError ? err.httpStatus : 400,
  ),
);

const decodeAttachmentHeaderName = (raw: string | null): string => {
  if (!raw) return "attachment";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const readUploadBytes = (read: () => Promise<ArrayBuffer>) =>
  Effect.tryPromise({
    try: read,
    catch: () => new Error("Failed to read uploaded attachment bytes."),
  }).pipe(Effect.map((buffer) => new Uint8Array(buffer)));

const readUploadPayload = (request: Request) =>
  Effect.gen(function* () {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const formData = yield* Effect.tryPromise({
        try: () => request.formData(),
        catch: () => new Error("Request body must be valid multipart/form-data."),
      });
      const file = formData.get("file");
      if (!(file instanceof Blob)) {
        return yield* Effect.fail(new Error('Multipart upload must include a "file" field.'));
      }
      const rawName =
        "name" in file && typeof file.name === "string" && file.name.length > 0
          ? file.name
          : decodeAttachmentHeaderName(request.headers.get("x-attachment-name"));
      const mimeType = file.type || request.headers.get("x-attachment-mime-type") || "";
      const bytes = yield* readUploadBytes(() => file.arrayBuffer());
      return { name: rawName, mimeType, bytes };
    }

    const bytes = yield* readUploadBytes(() => request.arrayBuffer());
    return {
      name: decodeAttachmentHeaderName(request.headers.get("x-attachment-name")),
      mimeType: contentType,
      bytes,
    };
  });

export const handleApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ApiServices> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    for (const handleModule of API_ROUTE_MODULES) {
      const response = yield* handleModule(request, url);
      if (response !== null) return response;
    }

    if (method === "GET" && pathname === "/api/health") {
      const health = yield* HealthService.HealthService;
      return Response.json(yield* health.check());
    }

    if (method === "POST" && pathname === "/api/attachments") {
      const attachmentService = yield* AttachmentService.AttachmentService;
      return yield* attachmentResponders.respond(
        readUploadPayload(request).pipe(
          Effect.flatMap((payload) => attachmentService.saveUpload(payload)),
        ),
        201,
      );
    }

    const attachmentById = matchRoute(pathname, /^\/api\/attachments\/([^/]+)$/);
    if (method === "GET" && attachmentById !== null) {
      const attachmentService = yield* AttachmentService.AttachmentService;
      return yield* attachmentService.readAttachment(attachmentById[0]!).pipe(
        Effect.map((attachment) => {
          const safeName = attachment.name.replace(/["\r\n\\]/g, "_");
          return new Response(new Uint8Array(attachment.bytes), {
            status: 200,
            headers: {
              "Content-Type": attachment.mimeType,
              "Cache-Control": "public, max-age=31536000, immutable",
              "Content-Disposition": `inline; filename="${safeName}"`,
            },
          });
        }),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, err.httpStatus))),
      );
    }

    if (method === "DELETE" && attachmentById !== null) {
      const attachmentService = yield* AttachmentService.AttachmentService;
      return yield* attachmentResponders.respondEmpty(
        attachmentService.deleteUnused(attachmentById[0]!),
      );
    }

    if (method === "GET" && pathname === "/api/usage") {
      const usageService = yield* UsageService.UsageService;
      const rangeOpt = decodeUsageRange(url.searchParams.get("range") ?? "7d");
      const providerOpt = decodeUsageProvider(url.searchParams.get("provider") ?? "all");
      const refresh = url.searchParams.get("refresh") === "1";
      const report = yield* usageService.getReport({
        range: rangeOpt._tag === "Some" ? rangeOpt.value : "7d",
        provider: providerOpt._tag === "Some" ? providerOpt.value : "all",
        refresh,
      });
      return Response.json(report);
    }

    if (method === "GET" && pathname === "/api/workspace") {
      const projectService = yield* ProjectService.ProjectService;
      const threadService = yield* ThreadService.ThreadService;
      const providerService = yield* ProviderService.ProviderService;
      const agentService = yield* AgentService.AgentService;
      const skillService = yield* SkillService.SkillService;
      const modelTierService = yield* ModelTierService.ModelTierService;
      const [
        projects,
        threads,
        live,
        providers,
        agents,
        issues,
        skills,
        skillSettings,
        modelTiers,
      ] = yield* Effect.all([
        projectService.list(),
        threadService.list(),
        threadService.listLive(),
        providerService.listSnapshots(),
        agentService.list(),
        agentService.listAllIssues(),
        skillService.list(),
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
      });
    }

    if (method === "GET" && pathname === "/api/issues") {
      const agentService = yield* AgentService.AgentService;
      return Response.json(yield* agentService.listAllIssues());
    }

    if (method === "GET" && pathname === "/api/skills") {
      const skillService = yield* SkillService.SkillService;
      return Response.json(yield* skillService.list());
    }

    if (pathname === "/api/skill-settings") {
      const skillService = yield* SkillService.SkillService;
      if (method === "GET") return Response.json(yield* skillService.getSettings());
      if (method === "PATCH") {
        return yield* badRequest.respond(
          readAndDecode(request, UpdateSkillSettingsInput).pipe(
            Effect.flatMap((input) => skillService.updateSettings(input)),
          ),
        );
      }
    }

    const skillById = matchRoute(pathname, /^\/api\/skills\/([^/]+)$/);
    if (method === "GET" && skillById !== null) {
      const skillService = yield* SkillService.SkillService;
      const fileParam = url.searchParams.get("file") ?? undefined;
      const detail = yield* skillService.getDetail(skillById[0]!, fileParam);
      if (detail === null) {
        return jsonError("Skill not found.", 404);
      }
      return Response.json(detail);
    }

    if (method === "GET" && pathname === "/api/model-tiers") {
      const modelTierService = yield* ModelTierService.ModelTierService;
      return Response.json(yield* modelTierService.getAll());
    }

    if (method === "PUT" && pathname === "/api/model-tiers") {
      const modelTierService = yield* ModelTierService.ModelTierService;
      return yield* badRequest.respond(
        readAndDecode(request, UpdateModelTierConfigInput).pipe(
          Effect.flatMap((input) => modelTierService.setScope(input.scope, input.config)),
        ),
      );
    }

    if (method === "PUT" && pathname === "/api/model-tiers/enabled") {
      const modelTierService = yield* ModelTierService.ModelTierService;
      return yield* badRequest.respond(
        readAndDecode(request, UpdateModelStackEnabledInput).pipe(
          Effect.flatMap((input) => modelTierService.setEnabled(input.enabled)),
        ),
      );
    }

    if (method === "GET" && pathname === "/api/fs/list") {
      const projectService = yield* ProjectService.ProjectService;
      const dir = url.searchParams.get("path") ?? undefined;
      const includeFiles = url.searchParams.get("includeFiles") === "1";
      return yield* badRequest.respond(
        projectService.listDirectory(dir, includeFiles ? { includeFiles: true } : undefined),
      );
    }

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

    const projectBranches = matchRoute(pathname, /^\/api\/projects\/([^/]+)\/branches$/);
    if (method === "GET" && projectBranches !== null) {
      const projectService = yield* ProjectService.ProjectService;
      return yield* notFound.respond(
        projectService.listBranches(ProjectId.make(projectBranches[0]!)),
      );
    }

    const projectById = matchRoute(pathname, /^\/api\/projects\/([^/]+)$/);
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

    if (method === "POST" && pathname === "/api/threads") {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readAndDecode(request, CreateThreadInput).pipe(
          Effect.flatMap((input) => threadService.create(input)),
        ),
        201,
      );
    }

    const threadApproval = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/approvals\/([^/]+)$/);
    if (method === "POST" && threadApproval !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respondEmpty(
        readAndDecode(request, RespondApprovalInput).pipe(
          Effect.flatMap((input) =>
            threadService.respondApproval(
              ThreadId.make(threadApproval[0]!),
              ApprovalId.make(threadApproval[1]!),
              input,
            ),
          ),
        ),
      );
    }

    const threadTurns = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/turns$/);
    if (method === "POST" && threadTurns !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* readAndDecode(request, SendTurnInput).pipe(
        Effect.flatMap((input) =>
          threadService.dispatchTurn(ThreadId.make(threadTurns[0]!), input),
        ),
        Effect.map((outcome) =>
          Response.json(
            outcome.kind === "queued"
              ? { kind: "queued", disposition: "queued", queuedTurn: outcome.queuedTurn }
              : {
                  ...outcome.turn,
                  kind: outcome.kind,
                  disposition: outcome.kind,
                  turn: outcome.turn,
                },
            { status: 201 },
          ),
        ),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, 400))),
      );
    }

    const threadSettle = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/settle$/);
    if (method === "POST" && threadSettle !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readAndDecode(request, SettleThreadInput).pipe(
          Effect.flatMap((input) =>
            threadService.settle(ThreadId.make(threadSettle[0]!), input.settled),
          ),
        ),
      );
    }

    const threadRename = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/rename$/);
    if (method === "POST" && threadRename !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readAndDecode(request, RenameThreadInput).pipe(
          Effect.flatMap((input) =>
            threadService.rename(ThreadId.make(threadRename[0]!), input.title),
          ),
        ),
      );
    }

    const threadCompact = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/compact$/);
    if (method === "POST" && threadCompact !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readOptionalAndDecode(request, CompactThreadInput, {}).pipe(
          Effect.flatMap((input) => threadService.compact(ThreadId.make(threadCompact[0]!), input)),
        ),
      );
    }

    const threadById = matchRoute(pathname, /^\/api\/threads\/([^/]+)$/);
    if (threadById !== null) {
      const threadService = yield* ThreadService.ThreadService;
      const id = ThreadId.make(threadById[0]!);
      if (method === "GET") {
        return yield* notFound.respond(threadService.getDetail(id));
      }
      if (method === "PATCH") {
        return yield* badRequest.respond(
          readAndDecode(request, UpdateThreadInput).pipe(
            Effect.flatMap((input) => threadService.update(id, input)),
          ),
        );
      }
      if (method === "DELETE") {
        const discardWorktreeChanges = url.searchParams.get("discardWorktreeChanges") === "1";
        return yield* notFound.respondEmpty(threadService.remove(id, { discardWorktreeChanges }));
      }
    }

    return null;
  }).pipe(Effect.catch(() => Effect.succeed(jsonError("Internal server error.", 500))));
