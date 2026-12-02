import { SPEECH_STREAM_PATH } from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as ServerConfig from "./config.ts";
import { handleApiRequest } from "./httpRoutes.ts";
import { type McpSessionRegistry, makeMcpSessionRegistry } from "./mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "./mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "./mcp/wireMcpDeps.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import { handleRpcMessage } from "./rpc.ts";
import * as AgentService from "./services/AgentService.ts";
import * as AttachmentService from "./services/AttachmentService.ts";
import { CdpBrowserEngine } from "./services/browser/CdpBrowserEngine.ts";
import * as CheckpointService from "./services/CheckpointService.ts";
import * as DesignCanvasService from "./services/DesignCanvasService.ts";
import * as EventBus from "./services/EventBus.ts";
import * as ExternalMcpService from "./services/ExternalMcpService.ts";
import * as GitForgeService from "./services/GitForgeService.ts";
import * as GithubIssueSyncService from "./services/GithubIssueSyncService.ts";
import * as GitService from "./services/GitService.ts";
import * as HealthService from "./services/HealthService.ts";
import * as IdenticonCacheService from "./services/IdenticonCacheService.ts";
import * as ModelPerformanceService from "./services/ModelPerformanceService.ts";
export { defaultAstackModelsPath } from "./services/astackModelsFallback.ts";
import * as ModelTierService from "./services/ModelTierService.ts";
import * as PreviewService from "./services/PreviewService.ts";
import * as ProjectService from "./services/ProjectService.ts";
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
import { buildStaticAssetCache, serveStaticFile, type StaticAssetCache } from "./staticAssets.ts";

export interface ScuttleServerHandle {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly stop: () => Promise<void>;
}

export const makeAppLayer = (
  overrides?: Partial<ServerConfig.ServerConfigValues>,
  forgeOptions: GitForgeService.GitForgeOptions = GitForgeService.readGitForgeOptions(process.env),
  agentOptions?: Pick<
    AgentService.AgentServiceOptions,
    "askParentTimeoutMs" | "enableCheckInScheduler" | "wakeupDebounceMs"
  >,
  mcpRegistry?: McpSessionRegistry,
  platformOptions?: {
    readonly browserEngine?: CdpBrowserEngine;
    readonly enablePrWatchPolling?: boolean;
    readonly enableGithubIssueSync?: boolean;
    readonly githubIssueSyncOptions?: GithubIssueSyncService.GithubIssueSyncOptions;
    readonly enableTaskScheduler?: boolean;
    readonly updateOptions?: UpdateService.UpdateServiceOptions;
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
  const healthLayer = HealthService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(configLayer),
  );
  const attachmentLayer = AttachmentService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
  );
  const identiconCacheLayer = IdenticonCacheService.layer.pipe(Layer.provide(configLayer));
  const skillLayer = SkillService.layer.pipe(Layer.provide(configLayer));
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
  const projectLayer = ProjectService.layer.pipe(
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
    Layer.provide(worktreeLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(gitLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
    Layer.provide(checkpointLayer),
    Layer.provide(attachmentLayer),
    Layer.provide(modelPerformanceLayer),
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
    healthLayer,
    attachmentLayer,
    identiconCacheLayer,
    skillLayer,
    usageLayer,
    modelTierLayer,
    providerLayer,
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
    speechModelStoreLayer,
    speechLayer,
  );
};

const GZIP_THRESHOLD_BYTES = 4096;

const appendVaryHeader = (headers: Headers, token: string): void => {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", token);
    return;
  }
  const needle = token.toLowerCase();
  if (!existing.split(",").some((part) => part.trim().toLowerCase() === needle)) {
    headers.set("Vary", `${existing}, ${token}`);
  }
};

const isAllowedLocalOrigin = (origin: string | null): origin is string => {
  if (origin === null) return false;
  return (
    origin.startsWith("views://") ||
    origin.startsWith("http://127.0.0.1:") ||
    origin.startsWith("http://localhost:")
  );
};

const withCors = (response: Response, origin: string | null): Response => {
  if (!isAllowedLocalOrigin(origin)) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  appendVaryHeader(headers, "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const isLoopbackHost = (hostname: string): boolean =>
  hostname === "127.0.0.1" ||
  hostname === "localhost" ||
  hostname === "::1" ||
  hostname === "[::1]";

const acceptsGzip = (header: string | null): boolean => {
  if (!header) return false;
  for (const rawPart of header.split(",")) {
    const [encodingPart, ...params] = rawPart.trim().toLowerCase().split(";");
    if (encodingPart?.trim() !== "gzip") continue;
    for (const param of params) {
      const match = /^q\s*=\s*(.+)$/.exec(param.trim());
      if (match !== null) {
        const q = Number(match[1]);
        return Number.isFinite(q) && q > 0;
      }
    }
    return true;
  }
  return false;
};

const maybeCompressJsonResponse = async (
  request: Request,
  url: URL,
  response: Response,
): Promise<Response> => {
  if (
    isLoopbackHost(url.hostname) ||
    response.status !== 200 ||
    response.headers.has("Content-Encoding")
  ) {
    return response;
  }
  const contentType = response.headers.get("content-type");
  if (!contentType || !contentType.toLowerCase().includes("application/json")) {
    return response;
  }
  if (!acceptsGzip(request.headers.get("accept-encoding"))) {
    return response;
  }
  const raw = new Uint8Array(await response.arrayBuffer());
  if (raw.byteLength <= GZIP_THRESHOLD_BYTES) {
    return new Response(raw, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
  const compressed = Bun.gzipSync(raw, { level: 1 });
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", "gzip");
  headers.delete("Content-Length");
  appendVaryHeader(headers, "Accept-Encoding");
  return new Response(compressed, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

export const startScuttleServer = async (
  overrides?: Partial<ServerConfig.ServerConfigValues>,
): Promise<ScuttleServerHandle> => {
  const config = ServerConfig.defaultServerConfig(overrides);
  const staticAssetsHolder: { current: StaticAssetCache | null } = {
    current: config.webDistDir !== undefined ? buildStaticAssetCache(config.webDistDir) : null,
  };
  const mcpRegistry = makeMcpSessionRegistry();
  const browserEngine = new CdpBrowserEngine();
  const runtime = ManagedRuntime.make(
    makeAppLayer(config, undefined, undefined, mcpRegistry, {
      browserEngine,
      enablePrWatchPolling: true,
      enableGithubIssueSync: process.env.SCUTTLE_GITHUB_ISSUE_SYNC !== "off",
      enableTaskScheduler: true,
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

  const server = Bun.serve<WsClientData>({
    hostname: config.host,
    port: config.port,
    async fetch(request, bunServer) {
      const url = new URL(request.url);
      const origin = request.headers.get("origin");

      if (url.pathname === "/mcp") {
        if (request.method === "OPTIONS") {
          return new Response(null, {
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
        }
        if (request.method.toUpperCase() === "POST") {
          bunServer.timeout(request, 0);
        }
        return mcpHandler(request);
      }

      if (request.method === "OPTIONS" && isAllowedLocalOrigin(origin)) {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Attachment-Name",
            Vary: "Origin",
          },
        });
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
        const upperMethod = request.method.toUpperCase();
        if (
          upperMethod === "POST" &&
          (/^\/api\/(?:agents\/[^/]+\/)?delegations\/[^/]+\/ask$/.test(url.pathname) ||
            url.pathname === "/api/speech/models/download" ||
            url.pathname === "/api/speech/transcribe")
        ) {
          bunServer.timeout(request, 0);
        }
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
  });

  const boundPort = server.port ?? config.port;
  const boundUrl = `http://${config.host}:${boundPort}`;
  config.apiBaseUrlRef.url = boundUrl;

  return {
    host: config.host,
    port: boundPort,
    url: boundUrl,
    stop: async () => {
      unsubscribeBus();
      clients.clear();
      await server.stop(true);
      await browserEngine.dispose();
      await runtime.dispose();
    },
  };
};
