import {
  BOTS_MCP_PATH,
  DEVICE_HUB_ROUTE_PREFIX,
  SPEECH_STREAM_PATH,
  type SubscribeFilter,
} from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { machineCredsPath } from "./cloud/machineCreds.ts";
import { bindOrRelease } from "./bindOrRelease.ts";
import * as ServerConfig from "./config.ts";
import { prepareHubSocket } from "./deviceRoutes.ts";
import { makeAppLayer } from "./appLayer.ts";
import { isAllowedLocalOrigin, maybeCompressJsonResponse, withCors } from "./httpResponse.ts";
import { handleApiRequest } from "./httpRoutes.ts";
import { startBotsMcp } from "./mcp/botsMcpStartup.ts";
import { makeMcpSessionRegistry } from "./mcp/McpSessionRegistry.ts";
import { createScuttleMcpHandler } from "./mcp/ScuttleMcpServer.ts";
import { buildScuttleMcpDeps } from "./mcp/wireMcpDeps.ts";
import { handleRpcMessage } from "./rpc.ts";
import { createEnvironmentSocketRelay, routeEnvironmentSocket } from "./environmentSocketProxy.ts";
import * as AgentService from "./services/AgentService.ts";
import { makeBotMessaging } from "./services/botMessaging.ts";
import { recoverHandoffs } from "./services/environment/remote/handoffRecovery.ts";
import { RemoteDelegationSupervisor } from "./services/environment/remote/RemoteDelegationSupervisor.ts";
import { EnvironmentTransport } from "./services/environment/remote/EnvironmentTransport.ts";
import { CdpBrowserEngine } from "./services/browser/CdpBrowserEngine.ts";
import { reapOrphanedChromium } from "./services/browser/chromiumProcess.ts";
import type { HubSocketRelay } from "./services/device/DeviceHubProxy.ts";
import * as EventBus from "./services/EventBus.ts";
import * as HealthService from "./services/HealthService.ts";
import * as ThreadService from "./services/ThreadService.ts";
import { isAutoUpdateEnabled } from "./services/cliBinaryUpdate.ts";
import { createVoiceSocketSession, type VoiceSocketSession } from "./speech/speechStream.ts";
import {
  buildEmbeddedAssetCache,
  buildStaticAssetCache,
  serveStaticFile,
  type StaticAssetCache,
} from "./staticAssets.ts";
import { createWsEventBatcher, matchesSubscribeFilter } from "./wsEventBatcher.ts";

export { makeAppLayer };

export interface ScuttleServerHandle {
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly isBusy: () => Promise<boolean>;
  readonly stop: () => Promise<void>;
}

const ORPHAN_REAP_DELAY_MS = 3_000;

// Git, worktree, and usage work on slow Windows and WSL disks can outlast Bun's idle timeout.
const LONG_RUNNING_API_PREFIXES = [
  `${DEVICE_HUB_ROUTE_PREFIX}/`,
  "/api/environments/",
  "/api/threads",
  "/api/agents",
  "/api/providers",
  "/api/provider-auth",
  "/api/workspace",
  "/api/updates",
  "/api/attachments",
  "/api/projects/",
  "/api/git/",
  "/api/usage",
];

/** These requests can outlast Bun's idle timeout, so their timeout is lifted. */
const isLongRunningApiRequest = (method: string, pathname: string): boolean =>
  LONG_RUNNING_API_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
  pathname === "/api/devices/list" ||
  (method.toUpperCase() === "POST" &&
    (pathname === "/api/cloud/projects" ||
      pathname === "/api/self-dev/apply" ||
      /^\/api\/cloud\/projects\/[^/]+\/install$/.test(pathname) ||
      /^\/api\/(?:agents\/[^/]+\/)?delegations\/[^/]+\/ask$/.test(pathname) ||
      /^\/api\/projects\/[^/]+\/github-issues\/sync$/.test(pathname) ||
      /^\/api\/devices\/(?:open|shutdown|hosts\/ssh\/test)$/.test(pathname) ||
      pathname === "/api/speech/models/download" ||
      pathname === "/api/speech/transcribe"));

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
  readonly desktopInstance?: string;
  /** URL path (such as `/assets/app.js`) to a readable file, used when no web dist dir is set. */
  readonly embeddedWebAssets?: ReadonlyMap<string, string>;
  /** Compiled standalone CLI binary path, enabling binary self-updates. */
  readonly cliBinaryPath?: string;
  /** Called after a standalone CLI binary update replaces the executable on disk. */
  readonly onBinaryUpdated?: (version: string) => void;
  /** Enables background auto-update checks on packaged builds (defaults to env SCUTTLE_AUTO_UPDATE). */
  readonly autoUpdate?: boolean;
}

export const startScuttleServer = async (
  overrides?: ServerConfig.ServerConfigOverrides,
  startOptions: ScuttleServerStartOptions = {},
): Promise<ScuttleServerHandle> => {
  const config = ServerConfig.defaultServerConfig(overrides);
  const baselineStaticAssets = initialStaticAssets(
    config.webDistDir,
    startOptions.embeddedWebAssets,
  );
  const staticAssetsHolder = { current: baselineStaticAssets };
  const bundledWeb =
    process.env.SCUTTLE_SELF_DEV_ACTIVE_GENERATION && config.cloud.isDesktop
      ? buildStaticAssetCache(NodePath.resolve(config.skillsRoot, "../web"))
      : null;
  const mcpRegistry = makeMcpSessionRegistry();
  const browserEngine = new CdpBrowserEngine();
  const runtime = ManagedRuntime.make(
    makeAppLayer(config, undefined, undefined, mcpRegistry, {
      browserEngine,
      enableResourceWatcher:
        process.env.NODE_ENV !== "test" && process.env.SCUTTLE_TEST_RESOURCE_FIXTURE !== "1",
      enablePrWatchPolling: true,
      enableGithubIssueSync: process.env.SCUTTLE_GITHUB_ISSUE_SYNC !== "off",
      enableTaskScheduler: true,
      enableTelemetry: true,
      cloudFleetOptions: { autoSync: process.env.NODE_ENV !== "test" },
      pushNotifierOptions: { enabled: process.env.NODE_ENV !== "test" },
      cloudProjectsOptions: { autoSync: true },
      machineHeartbeatCredsPath: machineCredsPath(
        process.env,
        config.cloud.isDesktop ? config.dataDir : undefined,
      ),
      selfDevOptions: {
        isViteDev: baselineStaticAssets === null,
        onWebDistChange: (nextDir) => {
          if (nextDir === null) {
            staticAssetsHolder.current = bundledWeb?.indexFilePath
              ? bundledWeb
              : baselineStaticAssets;
            return true;
          }
          const rebuilt = buildStaticAssetCache(nextDir);
          if (!rebuilt?.indexFilePath) return false;
          staticAssetsHolder.current = rebuilt;
          return true;
        },
      },
      updateOptions: {
        ...(startOptions.cliBinaryPath !== undefined
          ? { cliBinaryPath: startOptions.cliBinaryPath }
          : {}),
        ...(startOptions.onBinaryUpdated !== undefined
          ? { onBinaryUpdated: startOptions.onBinaryUpdated }
          : {}),
        autoUpdate: startOptions.autoUpdate ?? isAutoUpdateEnabled(process.env),
        onWebDistUpdated: (nextDir) => {
          const rebuilt = buildStaticAssetCache(nextDir);
          if (rebuilt !== null) staticAssetsHolder.current = rebuilt;
        },
      },
    }),
  );

  const { eventBus, mcpDeps, bots } = await runtime.runPromise(
    Effect.gen(function* () {
      const health = yield* HealthService.HealthService;
      yield* health.check();
      const eventBus = yield* EventBus.EventBus;
      const mcpDeps = yield* buildScuttleMcpDeps;
      const bots = yield* makeBotMessaging;
      return { eventBus, mcpDeps, bots };
    }),
  );
  const mcpHandler = createScuttleMcpHandler({ registry: mcpRegistry, deps: mcpDeps });
  const botsMcp = startBotsMcp({
    dataDir: config.dataDir,
    bots,
    warn: (message) => runtime.runFork(Effect.logWarning(message)),
  });

  type WsClientData =
    | { readonly kind: "rpc" }
    | { readonly kind: "voice"; readonly session: VoiceSocketSession }
    | { readonly kind: "deviceHub"; readonly relay: HubSocketRelay }
    | {
        readonly kind: "environment";
        readonly relay: ReturnType<typeof createEnvironmentSocketRelay>;
      };

  const clients = new Map<ServerWebSocket<WsClientData>, SubscribeFilter>();
  const wsEvents = createWsEventBatcher((event) => {
    if (clients.size === 0) return;
    const encoded = JSON.stringify(event);
    for (const [client, filter] of clients) {
      if (!matchesSubscribeFilter(filter, event)) continue;
      try {
        client.send(encoded);
      } catch {
        clients.delete(client);
      }
    }
  });
  const unsubscribeBus = eventBus.subscribe((event) => {
    if (clients.size === 0) return;
    wsEvents.enqueue(event);
  });

  const server = await bindOrRelease(
    () =>
      Bun.serve<WsClientData>({
        hostname: config.host,
        port: config.port,
        idleTimeout: 255,
        async fetch(request, bunServer) {
          const url = new URL(request.url);
          const origin = request.headers.get("origin");

          if (url.pathname === BOTS_MCP_PATH) {
            if (request.method.toUpperCase() === "POST") bunServer.timeout(request, 0);
            return botsMcp.handler(request);
          }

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

          if (
            request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
            url.pathname.startsWith("/api/environments/")
          ) {
            const route = routeEnvironmentSocket(request, url);
            if (route.kind === "reject") return route.response;
            if (route.kind === "upgrade") {
              const relay = createEnvironmentSocketRelay((handlers) =>
                runtime.runPromise(
                  Effect.flatMap(EnvironmentTransport, (transport) =>
                    transport.subscribe(route.environmentId, handlers),
                  ),
                ),
              );
              const upgraded = bunServer.upgrade(request, { data: { kind: "environment", relay } });
              return upgraded
                ? undefined
                : new Response("WebSocket upgrade failed", { status: 400 });
            }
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

          if (
            url.pathname.startsWith(`${DEVICE_HUB_ROUTE_PREFIX}/`) &&
            request.headers.get("upgrade")?.toLowerCase() === "websocket"
          ) {
            const plan = await runtime.runPromise(prepareHubSocket(request, url));
            if (plan.kind === "reject") return withCors(plan.response, origin);
            const upgraded = bunServer.upgrade(request, {
              data: { kind: "deviceHub", relay: plan.relay },
              ...(plan.protocol === null
                ? {}
                : { headers: { "Sec-WebSocket-Protocol": plan.protocol } }),
            });
            return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
          }

          if (url.pathname === "/api/mcp/bots/connection" && request.method === "GET") {
            return withCors(Response.json(botsMcp.connection()), origin);
          }

          if (url.pathname.startsWith("/api/")) {
            if (isLongRunningApiRequest(request.method, url.pathname))
              bunServer.timeout(request, 0);
            const apiResponse = await runtime.runPromise(handleApiRequest(request, url));
            if (apiResponse !== null) {
              if (url.pathname === "/api/health" && startOptions.desktopInstance) {
                apiResponse.headers.set("X-Scuttle-Instance", startOptions.desktopInstance);
              }
              const compressed = await maybeCompressJsonResponse(request, url, apiResponse);
              return withCors(compressed, origin);
            }
            return withCors(Response.json({ error: "Not found" }, { status: 404 }), origin);
          }

          if (staticAssetsHolder.current !== null) {
            const staticResponse = await serveStaticFile(
              staticAssetsHolder.current,
              url.pathname,
              request.headers.get("accept-encoding"),
            );
            if (staticResponse !== null) {
              return staticResponse;
            }
          }

          return Response.json({ error: "Not found" }, { status: 404 });
        },
        websocket: {
          open(ws) {
            if (ws.data.kind === "deviceHub") {
              ws.data.relay.open(ws);
              return;
            }
            if (ws.data.kind === "voice") {
              ws.data.session.open(ws);
              return;
            }
            if (ws.data.kind === "environment") {
              ws.data.relay.open(ws);
              return;
            }
            clients.set(ws, { kind: "all" });
          },
          close(ws) {
            if (ws.data.kind === "deviceHub") {
              ws.data.relay.close();
              return;
            }
            if (ws.data.kind === "voice") {
              ws.data.session.close();
              return;
            }
            if (ws.data.kind === "environment") {
              ws.data.relay.close();
              return;
            }
            clients.delete(ws);
          },
          async message(ws, raw) {
            if (ws.data.kind === "deviceHub") {
              ws.data.relay.message(raw);
              return;
            }
            if (ws.data.kind === "voice") {
              ws.data.session.message(raw);
              return;
            }
            if (ws.data.kind === "environment") {
              ws.data.relay.message(raw);
              return;
            }
            const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
            const reply = await runtime.runPromise(
              handleRpcMessage(text, {
                onSubscribe: (filter) => {
                  if (clients.has(ws)) clients.set(ws, filter);
                },
              }),
            );
            ws.send(JSON.stringify(reply));
          },
        },
      }),
    async () => {
      unsubscribeBus();
      wsEvents.dispose();
      await Promise.allSettled([browserEngine.dispose(), runtime.dispose()]);
    },
  );

  const boundPort = server.port ?? config.port;
  const urlHost = config.host.includes(":") ? `[${config.host}]` : config.host;
  const boundUrl = `http://${urlHost}:${boundPort}`;
  config.apiBaseUrlRef.url = boundUrl;
  botsMcp.announce(config.host, boundPort);
  // The woken turns call this server back, so it has to be listening first.
  await runtime.runPromise(
    Effect.flatMap(AgentService.AgentService, (agents) => agents.resumeAfterRestart()),
  );

  await runtime.runPromise(recoverHandoffs());
  await runtime.runPromise(
    Effect.flatMap(RemoteDelegationSupervisor, (service) => service.start()),
  );

  const reapTimer = setTimeout(() => {
    const reaped = reapOrphanedChromium();
    if (reaped.killed === 0) return;
    runtime.runFork(
      Effect.logWarning(
        `Stopped ${reaped.killed} orphaned Chromium processes left by an earlier server.`,
      ),
    );
  }, ORPHAN_REAP_DELAY_MS);
  reapTimer.unref();

  return {
    host: config.host,
    port: boundPort,
    url: boundUrl,
    isBusy: () =>
      runtime.runPromise(
        Effect.flatMap(ThreadService.ThreadService, (threads) => threads.hasActiveRuns()),
      ),
    stop: async () => {
      clearTimeout(reapTimer);
      unsubscribeBus();
      wsEvents.dispose();
      clients.clear();
      botsMcp.withdraw();
      await server.stop(true);
      const results = await Promise.allSettled([browserEngine.dispose(), runtime.dispose()]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure !== undefined) throw failure.reason;
    },
  };
};
