import { handleCaptainApiRequest } from "./captainRoutes.ts";
import { handleDriveApiRequest } from "./driveRoutes.ts";
import * as Effect from "effect/Effect";
import type { EnvironmentTransport } from "./services/environment/remote/EnvironmentTransport.ts";
import type { SshEnvironmentService } from "./services/environment/ssh/SshEnvironmentService.ts";
import { handleAgentApiRequest } from "./agentRoutes.ts";
import type { AgentStackServices } from "./agentStackRoutes.ts";
import type { CloudFleetStateService } from "./cloud/CloudFleetStateService.ts";
import type { CloudProjectsService } from "./cloud/CloudProjectsService.ts";
import type { CloudSyncService } from "./cloud/CloudSyncService.ts";
import type { MachineHeartbeat } from "./cloud/MachineHeartbeat.ts";
import type * as ServerConfig from "./config.ts";
import { type CoreApiServices, handleCoreApiRequest } from "./coreApiRoutes.ts";
import { handleExternalMcpAndSearchRequest } from "./externalMcpRoutes.ts";
import type { buildScuttleMcpDeps } from "./mcp/wireMcpDeps.ts";
import { jsonError } from "./httpHelpers.ts";
import { handleProviderApiRequest } from "./providerRoutes.ts";
import type * as AgentService from "./services/AgentService.ts";
import type * as AttachmentService from "./services/AttachmentService.ts";
import type * as DesignCanvasService from "./services/DesignCanvasService.ts";
import type { DeviceService } from "./services/device/DeviceService.ts";
import type { DevServerService } from "./services/devServers/DevServerService.ts";
import type { TunnelService } from "./services/devServers/TunnelService.ts";
import type * as ExternalMcpService from "./services/ExternalMcpService.ts";
import type * as GitForgeService from "./services/GitForgeService.ts";
import type * as LocalImageService from "./services/LocalImageService.ts";
import type * as CheckoutFileService from "./services/CheckoutFileService.ts";
import type { HatchService } from "./services/hatch/HatchService.ts";
import type * as HealthService from "./services/HealthService.ts";
import type * as ModelPerformanceService from "./services/ModelPerformanceService.ts";
import type * as RepoContextScanService from "./services/contextScan/RepoContextScanService.ts";
import type * as ModelTierService from "./services/ModelTierService.ts";
import type { ModelStackPresetService } from "./services/modelStack/ModelStackPresetService.ts";
import type * as PreviewService from "./services/PreviewService.ts";
import type * as ProjectService from "./services/ProjectService.ts";
import type { ProviderAuthService } from "./providers/ProviderAuthService.ts";
import type * as ProviderService from "./services/ProviderService.ts";
import type * as GithubIssueSyncService from "./services/GithubIssueSyncService.ts";
import type * as PrWatchService from "./services/PrWatchService.ts";
import type { ReviewApiServices } from "./reviewRoutes.ts";
import type * as ScheduledTaskService from "./services/ScheduledTaskService.ts";
import type * as SecretRequestService from "./services/secrets/SecretRequestService.ts";
import type { SecretVaultService } from "./services/secrets/SecretVaultService.ts";
import type * as SkillService from "./services/SkillService.ts";
import type * as SkillsHubService from "./services/skills/SkillsHubService.ts";
import type * as ThreadService from "./services/ThreadService.ts";
import type * as ThreadTriage from "./services/threadTriage.ts";
import type * as ThreadWorktreeService from "./services/ThreadWorktreeService.ts";
import type * as FleetUpdateService from "./services/FleetUpdateService.ts";
import type * as UpdateService from "./services/UpdateService.ts";
import type * as UsageLimitService from "./services/UsageLimitService.ts";
import type * as UsageService from "./services/UsageService.ts";
import type * as WorktreeService from "./services/WorktreeService.ts";
import type * as Sqlite from "./persistence/Sqlite.ts";
import type * as ResponseCache from "./responseCache.ts";
import type * as SpeechService from "./speech/SpeechService.ts";
import { handleThreadExtraApiRequest } from "./threadExtraRoutes.ts";
import { handleThreadApiRequest } from "./threadRoutes.ts";
import { handleFleetUpdateApiRequest, handleUpdateApiRequest } from "./updateRoutes.ts";
import { handleSelfDevApiRequest } from "./selfDevRoutes.ts";
import type { SelfDevelopmentService } from "./services/SelfDevelopmentService.ts";
import { handleUsageLimitApiRequest } from "./usageLimitRoutes.ts";
import { handleWorktreeApiRequest } from "./worktreeRoutes.ts";

type ApiServices =
  | Effect.Services<ReturnType<typeof handleCaptainApiRequest>>
  | Effect.Services<ReturnType<typeof handleDriveApiRequest>>
  | Effect.Services<typeof buildScuttleMcpDeps>
  | AgentService.AgentService
  | AttachmentService.AttachmentService
  | CloudFleetStateService
  | CloudProjectsService
  | CloudSyncService
  | CheckoutFileService.CheckoutFileService
  | CoreApiServices
  | DesignCanvasService.DesignCanvasService
  | DeviceService
  | EnvironmentTransport
  | DevServerService
  | ExternalMcpService.ExternalMcpService
  | GitForgeService.GitForgeService
  | GithubIssueSyncService.GithubIssueSyncService
  | HatchService
  | HealthService.HealthService
  | LocalImageService.LocalImageService
  | MachineHeartbeat
  | ModelPerformanceService.ModelPerformanceService
  | ModelTierService.ModelTierService
  | ModelStackPresetService
  | PreviewService.PreviewService
  | ProjectService.ProjectService
  | ProviderAuthService
  | ProviderService.ProviderService
  | PrWatchService.PrWatchService
  | ResponseCache.ResponseCache
  | RepoContextScanService.RepoContextScanService
  | ReviewApiServices
  | ScheduledTaskService.ScheduledTaskService
  | SecretRequestService.SecretRequestService
  | SecretVaultService
  | ServerConfig.ServerConfig
  | AgentStackServices
  | SkillService.SkillService
  | SkillsHubService.SkillsHubService
  | SpeechService.SpeechService
  | SshEnvironmentService
  | Sqlite.SqliteDatabase
  | ThreadService.ThreadService
  | ThreadTriage.ThreadTriage
  | ThreadWorktreeService.ThreadWorktreeService
  | TunnelService
  | UpdateService.UpdateService
  | SelfDevelopmentService
  | FleetUpdateService.FleetUpdateService
  | UsageService.UsageService
  | UsageLimitService.UsageLimitService
  | WorktreeService.WorktreeService;

type ApiRouteHandler = (
  request: Request,
  url: URL,
) => Effect.Effect<Response | null, never, ApiServices>;

const API_PREFIX = "/api/";

/**
 * Cold route modules load on the first request to their segment. The module import is cached by
 * the runtime, and `loaded` skips the promise hop on every later request.
 */
const lazyRoute = <K extends string, M extends Record<K, ApiRouteHandler>>(
  load: () => Promise<M>,
  name: K,
): ApiRouteHandler => {
  let loaded: M | null = null;
  return (request, url) => {
    if (loaded !== null) return loaded[name](request, url);
    return Effect.promise(load).pipe(
      Effect.flatMap((module) => {
        loaded = module;
        return module[name](request, url);
      }),
    );
  };
};

const handleCapabilityApiRequest = lazyRoute(
  () => import("./capabilityRoutes.ts"),
  "handleCapabilityApiRequest",
);
const handleCheckoutFileApiRequest = lazyRoute(
  () => import("./checkoutFileRoutes.ts"),
  "handleCheckoutFileApiRequest",
);
const handleCloudApiRequest = lazyRoute(
  () => import("./cloud/cloudRoutes.ts"),
  "handleCloudApiRequest",
);
const handleContextScanApiRequest = lazyRoute(
  () => import("./contextScanRoutes.ts"),
  "handleContextScanApiRequest",
);
const handleDesignApiRequest = lazyRoute(
  () => import("./designRoutes.ts"),
  "handleDesignApiRequest",
);
const handleDeviceApiRequest = lazyRoute(
  () => import("./deviceRoutes.ts"),
  "handleDeviceApiRequest",
);
const handleDevServerApiRequest = lazyRoute(
  () => import("./devServerRoutes.ts"),
  "handleDevServerApiRequest",
);
const handleFleetApiRequest = lazyRoute(
  () => import("./environmentApiRoutes.ts"),
  "handleFleetApiRequest",
);
const handleEnvironmentApiRequest = lazyRoute(
  () => import("./environmentRoutes.ts"),
  "handleEnvironmentApiRequest",
);
const handleSshEnvironmentApiRequest = lazyRoute(
  () => import("./sshEnvironmentRoutes.ts"),
  "handleSshEnvironmentApiRequest",
);
const handleHatchApiRequest = lazyRoute(() => import("./hatchRoutes.ts"), "handleHatchApiRequest");
const handleGitApiRequest = lazyRoute(() => import("./gitRoutes.ts"), "handleGitApiRequest");
const handleGithubIssueApiRequest = lazyRoute(
  () => import("./githubIssueRoutes.ts"),
  "handleGithubIssueApiRequest",
);
const handleLocalImageApiRequest = lazyRoute(
  () => import("./localImageRoutes.ts"),
  "handleLocalImageApiRequest",
);
const handleModelStackApiRequest = lazyRoute(
  () => import("./modelStackRoutes.ts"),
  "handleModelStackApiRequest",
);
const handlePreviewApiRequest = lazyRoute(
  () => import("./previewRoutes.ts"),
  "handlePreviewApiRequest",
);
const handleProjectResolveApiRequest = lazyRoute(
  () => import("./projectResolveRoutes.ts"),
  "handleProjectResolveApiRequest",
);
const handleProviderAuthApiRequest = lazyRoute(
  () => import("./providerAuthRoutes.ts"),
  "handleProviderAuthApiRequest",
);
const handlePrWatchApiRequest = lazyRoute(
  () => import("./prWatchRoutes.ts"),
  "handlePrWatchApiRequest",
);
const handleHandoffApiRequest = lazyRoute(
  () => import("./handoffRoutes.ts"),
  "handleHandoffApiRequest",
);
const handleRemoteInboundApiRequest = lazyRoute(
  () => import("./remoteInboundRoutes.ts"),
  "handleRemoteInboundApiRequest",
);
const handleReviewApiRequest = lazyRoute(
  () => import("./reviewRoutes.ts"),
  "handleReviewApiRequest",
);
const handleScheduleApiRequest = lazyRoute(
  () => import("./scheduleRoutes.ts"),
  "handleScheduleApiRequest",
);
const handleSecretApiRequest = lazyRoute(
  () => import("./secretRoutes.ts"),
  "handleSecretApiRequest",
);
const handleSpeechApiRequest = lazyRoute(
  () => import("./speech/speechRoutes.ts"),
  "handleSpeechApiRequest",
);
const handleSkillsHubApiRequest = lazyRoute(
  () => import("./skillsHubRoutes.ts"),
  "handleSkillsHubApiRequest",
);
const handleAgentStackApiRequest = lazyRoute(
  () => import("./agentStackRoutes.ts"),
  "handleAgentStackApiRequest",
);
const handleGlobalContextApiRequest = lazyRoute(
  () => import("./globalContextRoutes.ts"),
  "handleGlobalContextApiRequest",
);

// Every module that owns a path under a first segment, in the original registry order. Extending
// this map needs the same care as adding a route: overlap inside a segment keeps its order.
const API_ROUTES_BY_SEGMENT: ReadonlyMap<string, ReadonlyArray<ApiRouteHandler>> = new Map<
  string,
  ReadonlyArray<ApiRouteHandler>
>([
  [
    "threads",
    [
      handleEnvironmentApiRequest,
      handleAgentApiRequest,
      handleWorktreeApiRequest,
      handleThreadExtraApiRequest,
      handleLocalImageApiRequest,
      handleSecretApiRequest,
      handleCheckoutFileApiRequest,
      handleContextScanApiRequest,
      handleExternalMcpAndSearchRequest,
      handleRemoteInboundApiRequest,
      handleCaptainApiRequest,
      handleDriveApiRequest,
      handleHandoffApiRequest,
      handleThreadApiRequest,
    ],
  ],
  ["captains", [handleCaptainApiRequest]],
  ["folders", [handleCaptainApiRequest]],
  ["needs-you", [handleCaptainApiRequest]],
  ["asks", [handleCaptainApiRequest]],
  ["turns", [handleCaptainApiRequest]],
  ["goals", [handleCaptainApiRequest]],
  ["swarms", [handleCaptainApiRequest]],
  ["drive", [handleDriveApiRequest]],
  ["agents", [handleEnvironmentApiRequest, handleGithubIssueApiRequest, handleAgentApiRequest]],
  ["delegations", [handleAgentApiRequest]],
  [
    "projects",
    [
      handleProjectResolveApiRequest,
      handleGithubIssueApiRequest,
      handleGitApiRequest,
      handleWorktreeApiRequest,
      handleContextScanApiRequest,
    ],
  ],
  ["environments", [handleFleetApiRequest]],
  ["ssh-environments", [handleSshEnvironmentApiRequest]],
  ["hatch", [handleHatchApiRequest]],
  ["capabilities", [handleCapabilityApiRequest]],
  ["github-issues", [handleGithubIssueApiRequest]],
  ["git", [handleGitApiRequest]],
  ["model-stack", [handleModelStackApiRequest]],
  ["worktree-settings", [handleWorktreeApiRequest]],
  ["performance", [handleThreadExtraApiRequest]],
  ["provider-auth", [handleProviderAuthApiRequest]],
  ["providers", [handleProviderApiRequest]],
  ["preview", [handlePreviewApiRequest]],
  ["pr-watches", [handlePrWatchApiRequest]],
  ["pr-links", [handlePrWatchApiRequest]],
  ["pull-requests", [handlePrWatchApiRequest]],
  ["reviews", [handleReviewApiRequest]],
  ["review-settings", [handleReviewApiRequest]],
  ["schedules", [handleScheduleApiRequest]],
  ["secrets", [handleSecretApiRequest]],
  ["hooks", [handleScheduleApiRequest]],
  ["design", [handleDesignApiRequest]],
  ["mcp-servers", [handleExternalMcpAndSearchRequest]],
  ["updates", [handleUpdateApiRequest, handleFleetUpdateApiRequest]],
  ["self-dev", [handleSelfDevApiRequest]],
  ["usage", [handleUsageLimitApiRequest]],
  ["cloud", [handleCloudApiRequest]],
  ["skills-hub", [handleSkillsHubApiRequest]],
  ["skills", [handleSkillsHubApiRequest]],
  ["speech", [handleSpeechApiRequest]],
  ["devices", [handleDeviceApiRequest]],
  ["dev-servers", [handleDevServerApiRequest]],
  ["tunnels", [handleDevServerApiRequest]],
  ["global-agent-context", [handleGlobalContextApiRequest]],
  ["model-instructions", [handleAgentStackApiRequest]],
  ["external-skills", [handleAgentStackApiRequest]],
]);

const apiSegment = (pathname: string): string => {
  const rest = pathname.slice(API_PREFIX.length);
  const end = rest.indexOf("/");
  return end === -1 ? rest : rest.slice(0, end);
};

export const handleApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ApiServices> =>
  Effect.gen(function* () {
    const { pathname } = url;
    if (!pathname.startsWith(API_PREFIX)) return null;

    const segment = apiSegment(pathname);
    const handlers = API_ROUTES_BY_SEGMENT.get(segment);
    if (handlers !== undefined) {
      for (const handleModule of handlers) {
        const response = yield* handleModule(request, url);
        if (response !== null) return response;
      }
    }

    return yield* handleCoreApiRequest(request, url, segment);
  }).pipe(Effect.catch(() => Effect.succeed(jsonError("Internal server error.", 500))));
