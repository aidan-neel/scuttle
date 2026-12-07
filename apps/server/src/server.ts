import { SPEECH_STREAM_PATH } from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { CloudFetch } from "./cloud/cloudClient.ts";
import * as CloudStateStore from "./cloud/cloudStateStore.ts";
import * as CloudSyncService from "./cloud/CloudSyncService.ts";
import * as EnvironmentDirectory from "./services/environment/EnvironmentDirectory.ts";
import { machineCredsPath } from "./cloud/machineCreds.ts";
import { bindOrRelease } from "./bindOrRelease.ts";
import * as MachineHeartbeat from "./cloud/MachineHeartbeat.ts";
import * as TelemetryService from "./cloud/TelemetryService.ts";
import * as ServerConfig from "./config.ts";
import { isAllowedLocalOrigin, maybeCompressJsonResponse, withCors } from "./httpResponse.ts";
import { handleApiRequest } from "./httpRoutes.ts";
import { type McpSessionRegistry, makeMcpSessionRegistry } from "./mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "./mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "./mcp/wireMcpDeps.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import { handleRpcMessage } from "./rpc.ts";
import * as AgentService from "./services/AgentService.ts";
import * as AttachmentService from "./services/AttachmentService.ts";
import * as AttachmentSweep from "./services/attachmentSweep.ts";
import { CdpBrowserEngine } from "./services/browser/CdpBrowserEngine.ts";
import { reapOrphanedChromium } from "./services/browser/chromiumProcess.ts";
import * as CheckpointService from "./services/CheckpointService.ts";
import * as DesignCanvasService from "./services/DesignCanvasService.ts";
import * as EventBus from "./services/EventBus.ts";
import * as ExternalMcpService from "./services/ExternalMcpService.ts";
import * as GitForgeService from "./services/GitForgeService.ts";
import * as GithubIssueSyncService from "./services/GithubIssueSyncService.ts";
import * as GitService from "./services/GitService.ts";
import * as HealthService from "./services/HealthService.ts";
import * as ModelPerformanceService from "./services/ModelPerformanceService.ts";
export { defaultAstackModelsPath } from "./services/astackModelsFallback.ts";
import * as ModelTierService from "./services/ModelTierService.ts";
import * as PreviewService from "./services/PreviewService.ts";
import * as ProjectService from "./services/ProjectService.ts";
import * as ProviderAuthService from "./providers/ProviderAuthService.ts";
import * as ProviderService from "./services/ProviderService.ts";
import * as PrWatchService from "./services/PrWatchService.ts";
import * as ScheduledTaskService from "./services/ScheduledTaskService.ts";
import * as SkillService from "./services/SkillService.ts";
import * as ThreadService from "./services/ThreadService.ts";
import * as ThreadWorktreeService from "./services/ThreadWorktreeService.ts";
import { registerMcpSessionRegistry } from "./services/threadTurnDispatch.ts";
import * as UpdateService from "./services/UpdateService.ts";
import * as UsageService from "./services/UsageService.ts";
import * as WorktreeService from "./services/WorktreeService.ts";
import * as SpeechModelStore from "./speech/SpeechModelStore.ts";
import * as SpeechService from "./speech/SpeechService.ts";
import { createVoiceSocketSession, type VoiceSocketSession } from "./speech/speechStream.ts";
import {
  buildEmbeddedAssetCache,
  buildStaticAssetCache,
  serveStaticFile,
  type StaticAssetCache,
} from "./staticAssets.ts";

export interface ScuttleServerHandle {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly stop: () => Promise<void>;
}

export const makeAppLayer = (
  overrides?: ServerConfig.ServerConfigOverrides,
  forgeOptions: GitForgeService.GitForgeOptions = GitForgeService.readGitForgeOptions(process.env),
  agentOptions?: Pick<
    AgentService.AgentServiceOptions,
    "askParentTimeoutMs" | "enableCheckInScheduler" | "wakeupDebounceMs" | "completionProbe"
  >,
  mcpRegistry?: McpSessionRegistry,
  platformOptions?: {
    readonly browserEngine?: CdpBrowserEngine;
    readonly enablePrWatchPolling?: boolean;
    readonly enableGithubIssueSync?: boolean;
    readonly githubIssueSyncOptions?: GithubIssueSyncService.GithubIssueSyncOptions;
    readonly enableTaskScheduler?: boolean;
    readonly updateOptions?: UpdateService.UpdateServiceOptions;
    readonly enableTelemetry?: boolean;
    readonly cloudFetch?: CloudFetch;
    readonly machineHeartbeatCredsPath?: string | null;
  },
) => {
  const resolvedConfig = ServerConfig.defaultServerConfig(overrides);
  if (mcpRegistry) {
    registerMcpSessionRegistry(resolvedConfig.apiBaseUrlRef, mcpRegistry);
  }
  const sharedBrowser = platformOptions?.browserEngine ?? new CdpBrowserEngine();
  const configLayer = ServerConfig.layer(resolvedConfig);
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const eventBusLayer = EventBus.layer;
  const gitLayer = GitService.layer;
  const checkpointLayer = CheckpointService.layer;
  const modelPerformanceLayer = ModelPerformanceService.layer().pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const machineHeartbeatLayer = MachineHeartbeat.layer({
    credsPath: platformOptions?.machineHeartbeatCredsPath ?? null,
    fetch: platformOptions?.cloudFetch,
  }).pipe(Layer.provide(configLayer));
  const healthLayer = HealthService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(configLayer),
    Layer.provide(machineHeartbeatLayer),
  );
  const attachmentLayer = AttachmentService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
  );
  const attachmentSweepLayer = AttachmentSweep.layer.pipe(
    Layer.provide(attachmentLayer),
    Layer.provide(sqliteLayer),
  );
  const skillLayer = SkillService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const usageLayer = UsageService.layer().pipe(Layer.provide(sqliteLayer));
  const modelTierLayer = ModelTierService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const providerLayer = ProviderService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const providerAuthLayer = ProviderAuthService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(providerLayer),
  );
  const cloudStateLayer = CloudStateStore.layer.pipe(Layer.provide(configLayer));
  const cloudSyncLayer = CloudSyncService.layer({ fetch: platformOptions?.cloudFetch }).pipe(
    Layer.provide(configLayer),
    Layer.provide(cloudStateLayer),
  );
  const environmentDirectoryLayer = EnvironmentDirectory.layer.pipe(Layer.provide(cloudSyncLayer));
  const projectLayer = ProjectService.layer.pipe(
    Layer.provide(environmentDirectoryLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(gitLayer),
    Layer.provide(eventBusLayer),
  );
  const worktreeLayer = WorktreeService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(projectLayer),
  );
  const threadLayer = ThreadService.layer.pipe(
    Layer.provide(environmentDirectoryLayer),
    Layer.provide(worktreeLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(gitLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
    Layer.provide(checkpointLayer),
    Layer.provide(attachmentLayer),
  );
  const threadWorktreeLayer = ThreadWorktreeService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(projectLayer),
    Layer.provide(threadLayer),
    Layer.provide(worktreeLayer),
  );
  const gitForgeLayer = GitForgeService.layer(forgeOptions).pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(gitLayer),
    Layer.provide(projectLayer),
    Layer.provide(threadLayer),
  );
  const agentLayer = AgentService.layer({
    runner: forgeOptions.runner,
    fetch: forgeOptions.fetch,
    ...agentOptions,
  }).pipe(
    Layer.provide(environmentDirectoryLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
    Layer.provide(threadLayer),
    Layer.provide(gitLayer),
    Layer.provide(gitForgeLayer),
  );
  const previewLayer = PreviewService.layer(sharedBrowser).pipe(
    Layer.provide(configLayer),
    Layer.provide(eventBusLayer),
  );
  const prWatchLayer = PrWatchService.layer({
    runner: forgeOptions.runner,
    enablePolling: platformOptions?.enablePrWatchPolling ?? false,
  }).pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(threadLayer),
    Layer.provide(projectLayer),
    Layer.provide(gitLayer),
  );
  const githubIssueSyncLayer = GithubIssueSyncService.layer({
    runner: forgeOptions.runner,
    fetch: forgeOptions.fetch,
    enablePolling: platformOptions?.enableGithubIssueSync ?? false,
    ...platformOptions?.githubIssueSyncOptions,
  }).pipe(Layer.provide(sqliteLayer), Layer.provide(eventBusLayer));
  const scheduleLayer = ScheduledTaskService.layer({
    enableScheduler: platformOptions?.enableTaskScheduler ?? false,
  }).pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(threadLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
  );
  const designLayer = DesignCanvasService.layer(sharedBrowser).pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const externalMcpLayer = ExternalMcpService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const updateLayer = UpdateService.makeLayer(platformOptions?.updateOptions).pipe(
    Layer.provide(configLayer),
    Layer.provide(providerLayer),
    Layer.provide(eventBusLayer),
  );
  const telemetryLayer = TelemetryService.layer({
    enabled: platformOptions?.enableTelemetry ?? false,
    fetch: platformOptions?.cloudFetch,
  }).pipe(Layer.provide(configLayer), Layer.provide(cloudStateLayer), Layer.provide(eventBusLayer));
  const speechModelStoreLayer = SpeechModelStore.layer.pipe(Layer.provide(configLayer));
  const speechLayer = SpeechService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(speechModelStoreLayer),
  );

  return Layer.mergeAll(
    configLayer,
    sqliteLayer,
    eventBusLayer,
    gitLayer,
    checkpointLayer,
    modelPerformanceLayer,
    machineHeartbeatLayer,
    healthLayer,
    attachmentLayer,
    attachmentSweepLayer,
    skillLayer,
    usageLayer,
    modelTierLayer,
    providerLayer,
    providerAuthLayer,
    projectLayer,
    threadLayer,
    worktreeLayer,
    threadWorktreeLayer,
    gitForgeLayer,
    agentLayer,
    previewLayer,
    prWatchLayer,
    githubIssueSyncLayer,
    scheduleLayer,
    designLayer,
    externalMcpLayer,
    updateLayer,
    cloudSyncLayer,
    telemetryLayer,
    speechModelStoreLayer,
    speechLayer,
  );
};

/** These requests can outlast Bun's idle timeout, so their timeout is lifted. */
const isLongRunningApiRequest = (method: string, pathname: string): boolean =>
  method.toUpperCase() === "POST" &&
  (/^\/api\/(?:agents\/[^/]+\/)?delegations\/[^/]+\/ask$/.test(pathname) ||
    /^\/api\/projects\/[^/]+\/github-issues\/sync$/.test(pathname) ||
    pathname === "/api/speech/models/download" ||
    pathname === "/api/speech/transcribe");

const mcpPreflightResponse = (origin: string | null): Response =>
  new Response(null, {
    status: 204,
    headers: {
      ...(isAllowedLocalOrigin(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
      "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
      "Access-Control-Expose-Headers": "Mcp-Session-Id",
      Vary: "Origin",
    },
  });

const apiPreflightResponse = (origin: string): Response =>
  new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Attachment-Name",
      Vary: "Origin",
    },
  });

const initialStaticAssets = (
  webDistDir: string | undefined,
  embeddedWebAssets: ReadonlyMap<string, string> | undefined,
): StaticAssetCache | null => {
  if (webDistDir !== undefined) return buildStaticAssetCache(webDistDir);

  return embeddedWebAssets === undefined ? null : buildEmbeddedAssetCache(embeddedWebAssets);
};

export interface ScuttleServerStartOptions {
  /** URL path (such as `/assets/app.js`) to a readable file, used when no web dist dir is set. */
  readonly embeddedWebAssets?: ReadonlyMap<string, string>;
}

export const startScuttleServer = async (
  overrides?: ServerConfig.ServerConfigOverrides,
  startOptions: ScuttleServerStartOptions = {},
): Promise<ScuttleServerHandle> => {
  const config = ServerConfig.defaultServerConfig(overrides);
  const staticAssetsHolder: { current: StaticAssetCache | null } = {
    current: initialStaticAssets(config.webDistDir, startOptions.embeddedWebAssets),
  };
  const mcpRegistry = makeMcpSessionRegistry();
  const browserEngine = new CdpBrowserEngine();
  const runtime = ManagedRuntime.make(
    makeAppLayer(config, undefined, undefined, mcpRegistry, {
      browserEngine,
      enablePrWatchPolling: true,
      enableGithubIssueSync: process.env.SCUTTLE_GITHUB_ISSUE_SYNC !== "off",
      enableTaskScheduler: true,
      enableTelemetry: true,
      machineHeartbeatCredsPath: machineCredsPath(process.env),
      updateOptions: {
        onWebDistUpdated: (nextDir) => {
          const rebuilt = buildStaticAssetCache(nextDir);
          if (rebuilt !== null) staticAssetsHolder.current = rebuilt;
        },
      },
    }),
  );

  const { eventBus, mcpDeps } = await runtime.runPromise(
    Effect.gen(function* () {
      const health = yield* HealthService.HealthService;
      yield* health.check();
      const eventBus = yield* EventBus.EventBus;
      const mcpDeps = yield* buildScuttleMcpDeps;
      return { eventBus, mcpDeps };
    }),
  );
  const mcpHandler = createScuttleMcpHandler({ registry: mcpRegistry, deps: mcpDeps });

  type WsClientData =
    | { readonly kind: "rpc" }
    | { readonly kind: "voice"; readonly session: VoiceSocketSession };

  const clients = new Set<ServerWebSocket<WsClientData>>();
  const unsubscribeBus = eventBus.subscribe((event) => {
    if (clients.size === 0) return;
    const encoded = JSON.stringify(event);
    for (const client of clients) {
      try {
        client.send(encoded);
      } catch {
        clients.delete(client);
      }
    }
  });

  const server = await bindOrRelease(
    () =>
      Bun.serve<WsClientData>({
        hostname: config.host,
        port: config.port,
        async fetch(request, bunServer) {
          const url = new URL(request.url);
          const origin = request.headers.get("origin");

          if (url.pathname === "/mcp") {
            if (request.method === "OPTIONS") return mcpPreflightResponse(origin);
            if (request.method.toUpperCase() === "POST") {
              bunServer.timeout(request, 0);
            }
            return mcpHandler(request);
          }

          if (request.method === "OPTIONS" && isAllowedLocalOrigin(origin)) {
            return apiPreflightResponse(origin);
          }

          if (url.pathname === "/ws") {
            const upgraded = bunServer.upgrade(request, { data: { kind: "rpc" } });
            return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
          }

          if (url.pathname === SPEECH_STREAM_PATH) {
            const session = createVoiceSocketSession(runtime);
            const upgraded = bunServer.upgrade(request, { data: { kind: "voice", session } });
            if (!upgraded) {
              session.close();
              return new Response("WebSocket upgrade failed", { status: 400 });
            }
            return undefined;
          }

          if (url.pathname.startsWith("/api/")) {
            if (isLongRunningApiRequest(request.method, url.pathname))
              bunServer.timeout(request, 0);
            const apiResponse = await runtime.runPromise(handleApiRequest(request, url));
            if (apiResponse !== null) {
              const compressed = await maybeCompressJsonResponse(request, url, apiResponse);
              return withCors(compressed, origin);
            }
            return withCors(Response.json({ error: "Not found" }, { status: 404 }), origin);
          }

          if (staticAssetsHolder.current !== null) {
            const staticResponse = serveStaticFile(staticAssetsHolder.current, url.pathname);
            if (staticResponse !== null) {
              return staticResponse;
            }
          }

          return Response.json({ error: "Not found" }, { status: 404 });
        },
        websocket: {
          open(ws) {
            if (ws.data.kind === "voice") {
              ws.data.session.open(ws);
              return;
            }
            clients.add(ws);
          },
          close(ws) {
            if (ws.data.kind === "voice") {
              ws.data.session.close();
              return;
            }
            clients.delete(ws);
          },
          async message(ws, raw) {
            if (ws.data.kind === "voice") {
              ws.data.session.message(raw);
              return;
            }
            const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
            const reply = await runtime.runPromise(handleRpcMessage(text));
            ws.send(JSON.stringify(reply));
          },
        },
      }),
    async () => {
      unsubscribeBus();
      await Promise.allSettled([browserEngine.dispose(), runtime.dispose()]);
    },
  );

  const boundPort = server.port ?? config.port;
  const urlHost = config.host.includes(":") ? `[${config.host}]` : config.host;
  const boundUrl = `http://${urlHost}:${boundPort}`;
  config.apiBaseUrlRef.url = boundUrl;
  // The woken turns call this server back, so it has to be listening first.
  await runtime.runPromise(
    Effect.flatMap(AgentService.AgentService, (agents) => agents.resumeAfterRestart()),
  );

  setTimeout(() => {
    const reaped = reapOrphanedChromium();
    if (reaped.killed === 0) return;
    runtime.runFork(
      Effect.logWarning(
        `Stopped ${reaped.killed} orphaned Chromium processes left by an earlier server.`,
      ),
    );
  }, 0);

  return {
    host: config.host,
    port: boundPort,
    url: boundUrl,
    stop: async () => {
      unsubscribeBus();
      clients.clear();
      await server.stop(true);
      const results = await Promise.allSettled([browserEngine.dispose(), runtime.dispose()]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure !== undefined) throw failure.reason;
    },
  };
};
