import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { CloudFetch } from "./cloud/cloudClient.ts";
import * as CloudFleetStateService from "./cloud/CloudFleetStateService.ts";
import * as PushNotifierService from "./cloud/PushNotifierService.ts";
import * as CloudProjectsService from "./cloud/CloudProjectsService.ts";
import * as CloudStateStore from "./cloud/cloudStateStore.ts";
import * as CloudSyncService from "./cloud/CloudSyncService.ts";
import * as EnvironmentTransport from "./services/environment/remote/EnvironmentTransport.ts";
import * as RemoteDelegationSupervisor from "./services/environment/remote/RemoteDelegationSupervisor.ts";
import * as RemoteEnvironmentClient from "./services/environment/remote/RemoteEnvironmentClient.ts";
import * as EnvironmentDirectory from "./services/environment/EnvironmentDirectory.ts";
import * as SshEnvironmentService from "./services/environment/ssh/SshEnvironmentService.ts";
import * as ConnectTunnel from "./cloud/ConnectTunnel.ts";
import { makeCredsSignal } from "./cloud/machineCreds.ts";
import * as MachineHeartbeat from "./cloud/MachineHeartbeat.ts";
import * as ModelStackSyncService from "./cloud/ModelStackSyncService.ts";
import * as TelemetryService from "./cloud/TelemetryService.ts";
import * as ServerConfig from "./config.ts";
import type { McpSessionRegistry } from "./mcp/McpSessionRegistry.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import { reviewLayer, type ReviewOptions } from "./reviewLayer.ts";
import * as ResponseCache from "./responseCache.ts";
import * as AgentService from "./services/AgentService.ts";
import * as AttachmentService from "./services/AttachmentService.ts";
import * as AttachmentSweep from "./services/attachmentSweep.ts";
import { CdpBrowserEngine } from "./services/browser/CdpBrowserEngine.ts";
import * as HtmlPreviewService from "./services/browser/htmlPreview.ts";
import * as SecretRequestService from "./services/secrets/SecretRequestService.ts";
import * as SecretVaultService from "./services/secrets/SecretVaultService.ts";
import * as CheckpointService from "./services/CheckpointService.ts";
import * as DesignCanvasService from "./services/DesignCanvasService.ts";
import * as DeviceService from "./services/device/DeviceService.ts";
import * as DevServerService from "./services/devServers/DevServerService.ts";
import * as DevServerThreads from "./services/devServers/devServerThreads.ts";
import * as TunnelService from "./services/devServers/TunnelService.ts";
import * as EventBus from "./services/EventBus.ts";
import * as ExternalMcpService from "./services/ExternalMcpService.ts";
import * as ForgeAccounts from "./services/gitForge/forgeAccounts.ts";
import * as GitForgeService from "./services/GitForgeService.ts";
import * as GithubIssueSyncService from "./services/GithubIssueSyncService.ts";
import * as GitService from "./services/GitService.ts";
import * as CheckoutFileService from "./services/CheckoutFileService.ts";
import * as HatchService from "./services/hatch/HatchService.ts";
import * as HealthService from "./services/HealthService.ts";
import * as LocalImageService from "./services/LocalImageService.ts";
import * as ModelPerformanceService from "./services/ModelPerformanceService.ts";
import * as ModelTierService from "./services/ModelTierService.ts";
import * as PreviewService from "./services/PreviewService.ts";
import * as ProjectService from "./services/ProjectService.ts";
import * as ProviderAuthService from "./providers/ProviderAuthService.ts";
import * as ProviderService from "./services/ProviderService.ts";
import * as PrWatchService from "./services/PrWatchService.ts";
import * as ResourceWatcher from "./services/ResourceWatcherService.ts";
import * as ScheduledTaskService from "./services/ScheduledTaskService.ts";
import * as RepoContextScanService from "./services/contextScan/RepoContextScanService.ts";
import * as SkillService from "./services/SkillService.ts";
import * as SkillsHubService from "./services/skills/SkillsHubService.ts";
import * as ThreadService from "./services/ThreadService.ts";
import * as ThreadTriage from "./services/threadTriage.ts";
import * as ThreadWorktreeService from "./services/ThreadWorktreeService.ts";
import { registerMcpSessionRegistry } from "./services/scuttleMcpRegistry.ts";
import * as FleetUpdateService from "./services/FleetUpdateService.ts";
import * as UpdateService from "./services/UpdateService.ts";
import * as SelfDevelopmentService from "./services/SelfDevelopmentService.ts";
import * as UsageLimitService from "./services/UsageLimitService.ts";
import * as UsageService from "./services/UsageService.ts";
import * as WorktreeService from "./services/WorktreeService.ts";
import * as SpeechModelStore from "./speech/SpeechModelStore.ts";
import * as SpeechService from "./speech/SpeechService.ts";

export const makeAppLayer = (
  overrides?: ServerConfig.ServerConfigOverrides,
  forgeOptions: GitForgeService.GitForgeOptions = GitForgeService.readGitForgeOptions(process.env),
  agentOptions?: Pick<
    AgentService.AgentServiceOptions,
    | "askParentTimeoutMs"
    | "enableCheckInScheduler"
    | "wakeupDebounceMs"
    | "completionProbe"
    | "checksWait"
    | "promotionModel"
  >,
  mcpRegistry?: McpSessionRegistry,
  platformOptions?: ReviewOptions & {
    readonly enableResourceWatcher?: boolean;
    readonly browserEngine?: CdpBrowserEngine;
    readonly enableGithubIssueSync?: boolean;
    readonly githubIssueSyncOptions?: GithubIssueSyncService.GithubIssueSyncOptions;
    readonly enableTaskScheduler?: boolean;
    readonly updateOptions?: UpdateService.UpdateServiceOptions;
    readonly selfDevOptions?: SelfDevelopmentService.SelfDevelopmentServiceOptions;
    readonly enableTelemetry?: boolean;
    readonly cloudFetch?: CloudFetch;
    readonly remoteFetch?: CloudFetch;
    readonly remoteSocketFactory?: EnvironmentTransport.EnvironmentTransportOptions["remoteSocketFactory"];
    readonly resolveAddresses?: EnvironmentTransport.EnvironmentTransportOptions["resolveAddresses"];
    readonly cloudNow?: () => Date;
    readonly cloudFleetOptions?: CloudFleetStateService.CloudFleetStateOptions;
    readonly pushNotifierOptions?: PushNotifierService.PushNotifierOptions;
    readonly cloudProjectsOptions?: CloudProjectsService.CloudProjectsServiceOptions;
    readonly modelStackSyncOptions?: ModelStackSyncService.ModelStackSyncServiceOptions;
    readonly machineHeartbeatCredsPath?: string | null;
    readonly deviceOptions?: DeviceService.DeviceServiceOptions;
    readonly sshEnvironmentOptions?: SshEnvironmentService.SshEnvironmentServiceOptions;
    readonly hatchOptions?: HatchService.HatchServiceOptions;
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
  const responseCacheLayer = ResponseCache.layer.pipe(Layer.provide(sqliteLayer));
  const gitLayer = GitService.layer;
  const checkpointLayer = CheckpointService.layer;
  const modelPerformanceLayer = ModelPerformanceService.layer().pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const checkoutFileLayer = CheckoutFileService.layer.pipe(Layer.provide(sqliteLayer));
  const attachmentLayer = AttachmentService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
  );
  const localImageLayer = LocalImageService.layer().pipe(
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
  const usageLimitLayer = UsageLimitService.layer().pipe(
    Layer.provide(configLayer),
    Layer.provide(providerLayer),
    Layer.provide(eventBusLayer),
  );
  const providerAuthLayer = ProviderAuthService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(providerLayer),
  );
  const cloudStateLayer = CloudStateStore.layer.pipe(Layer.provide(configLayer));
  const credsPath = platformOptions?.machineHeartbeatCredsPath ?? null;
  const signal = makeCredsSignal();
  const reachabilityUrl = process.env.SCUTTLE_REACHABILITY_URL;
  const cloudSyncLayer = CloudSyncService.layer({
    credsPath,
    signal,
    reachabilityUrl,
    fetch: platformOptions?.cloudFetch,
    now: platformOptions?.cloudNow,
  }).pipe(Layer.provide(configLayer), Layer.provide(cloudStateLayer));
  const sshEnvironmentLayer = SshEnvironmentService.layer(
    platformOptions?.sshEnvironmentOptions,
  ).pipe(Layer.provide(sqliteLayer));
  const transportLayer = EnvironmentTransport.layer({
    credsPath: platformOptions?.modelStackSyncOptions?.credsPath ?? credsPath,
    remoteFetch:
      platformOptions?.remoteFetch ??
      platformOptions?.modelStackSyncOptions?.fetch ??
      platformOptions?.cloudFetch,
    remoteSocketFactory: platformOptions?.remoteSocketFactory,
    resolveAddresses: platformOptions?.resolveAddresses,
  }).pipe(Layer.provide([configLayer, cloudStateLayer, cloudSyncLayer, sshEnvironmentLayer]));
  const remoteClientLayer = RemoteEnvironmentClient.layer.pipe(Layer.provide(transportLayer));
  const environmentDirectoryLayer = EnvironmentDirectory.layer.pipe(
    Layer.provide(cloudSyncLayer),
    Layer.provide(sshEnvironmentLayer),
    Layer.provide(transportLayer),
  );
  const modelStackSyncLayer = ModelStackSyncService.layer({
    autoSync: platformOptions?.enableTaskScheduler ?? false,
    ...platformOptions?.modelStackSyncOptions,
  }).pipe(Layer.provide(transportLayer), Layer.provide(modelTierLayer));
  const projectLayer = ProjectService.layer.pipe(
    Layer.provide(environmentDirectoryLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(gitLayer),
    Layer.provide(eventBusLayer),
  );
  const cloudFleetLayer = CloudFleetStateService.layer({
    fetch: platformOptions?.cloudFetch,
    now: platformOptions?.cloudNow,
    ...platformOptions?.cloudFleetOptions,
  }).pipe(
    Layer.provide(configLayer),
    Layer.provide(cloudStateLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(projectLayer),
    Layer.provide(transportLayer),
  );
  const pushNotifierLayer = PushNotifierService.layer({
    credsPath,
    fetch: platformOptions?.cloudFetch,
    now: platformOptions?.cloudNow,
    ...platformOptions?.pushNotifierOptions,
  }).pipe(
    Layer.provide(configLayer),
    Layer.provide(cloudStateLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const cloudProjectsLayer = CloudProjectsService.layer({
    fetch: platformOptions?.cloudFetch,
    ...platformOptions?.cloudProjectsOptions,
  }).pipe(
    Layer.provide(configLayer),
    Layer.provide(cloudStateLayer),
    Layer.provide(projectLayer),
    Layer.provide(eventBusLayer),
  );
  const worktreeLayer = WorktreeService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(projectLayer),
  );
  const previewLayer = PreviewService.layer(sharedBrowser).pipe(
    Layer.provide(configLayer),
    Layer.provide(eventBusLayer),
  );
  const resourceLayer = ResourceWatcher.layer(
    sharedBrowser,
    platformOptions?.enableResourceWatcher ?? false,
  ).pipe(Layer.provide(configLayer), Layer.provide(previewLayer), Layer.provide(sqliteLayer));
  const supervisorLayer = RemoteDelegationSupervisor.layer.pipe(
    Layer.provide(transportLayer),
    Layer.provide(remoteClientLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const threadLayer = ThreadService.layer.pipe(
    Layer.provide([resourceLayer, usageLimitLayer]),
    Layer.provide(remoteClientLayer),
    Layer.provide(supervisorLayer),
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
  const threadTriageLayer = ThreadTriage.layer({
    enableWakeScheduler: platformOptions?.enableTaskScheduler ?? false,
  }).pipe(Layer.provide(sqliteLayer), Layer.provide(eventBusLayer), Layer.provide(threadLayer));
  const threadWorktreeLayer = ThreadWorktreeService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(projectLayer),
    Layer.provide(threadLayer),
    Layer.provide(worktreeLayer),
  );
  const forgeAccountsLayer = ForgeAccounts.forgeAccountsLayer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(configLayer),
  );
  const gitForgeLayer = GitForgeService.layer(forgeOptions).pipe(
    Layer.provide(forgeAccountsLayer),
    Layer.provide(gitLayer),
    Layer.provide(projectLayer),
    Layer.provide(threadLayer),
  );
  const agentLayer = AgentService.layer({
    runner: forgeOptions.runner,
    fetch: forgeOptions.fetch,
    ...agentOptions,
  }).pipe(
    Layer.provide(resourceLayer),
    Layer.provide(worktreeLayer),
    Layer.provide(supervisorLayer),
    Layer.provide(remoteClientLayer),
    Layer.provide(environmentDirectoryLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
    Layer.provide(threadLayer),
    Layer.provide(gitLayer),
    Layer.provide(gitForgeLayer),
    Layer.provide(forgeAccountsLayer),
  );
  const prWatchLayer = PrWatchService.layer({
    runner: forgeOptions.runner,
    fetch: forgeOptions.fetch,
    enablePolling: platformOptions?.enablePrWatchPolling ?? false,
  }).pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(threadLayer),
    Layer.provide(projectLayer),
    Layer.provide(gitLayer),
    Layer.provide(forgeAccountsLayer),
  );
  const githubIssueSyncLayer = GithubIssueSyncService.layer({
    runner: forgeOptions.runner,
    fetch: forgeOptions.fetch,
    enablePolling: platformOptions?.enableGithubIssueSync ?? false,
    ...platformOptions?.githubIssueSyncOptions,
  }).pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(forgeAccountsLayer),
  );
  const scheduleLayer = ScheduledTaskService.layer({
    enableScheduler: platformOptions?.enableTaskScheduler ?? false,
  }).pipe(
    Layer.provide(githubIssueSyncLayer),
    Layer.provide(remoteClientLayer),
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
  const htmlPreviewLayer = HtmlPreviewService.layer(sharedBrowser).pipe(Layer.provide(configLayer));
  const secretRequestLayer = SecretRequestService.layer().pipe(
    Layer.provideMerge(SecretVaultService.layer),
    Layer.provide(configLayer),
    Layer.provide(eventBusLayer),
  );
  const selfDevLayer = SelfDevelopmentService.layer(platformOptions?.selfDevOptions).pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(projectLayer),
  );
  const updateLayer = Layer.unwrap(
    Effect.map(ThreadService.ThreadService, (threads) =>
      UpdateService.makeLayer({
        isBusy: threads.hasActiveRuns,
        ...platformOptions?.updateOptions,
      }),
    ),
  ).pipe(
    Layer.provide(threadLayer),
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(providerLayer),
    Layer.provide(eventBusLayer),
  );
  const connectTunnelLayer = ConnectTunnel.layer(credsPath, signal).pipe(
    Layer.provide(configLayer),
  );
  const machineHeartbeatLayer = MachineHeartbeat.layer({
    credsPath,
    signal,
    reachabilityUrl,
    fetch: platformOptions?.cloudFetch,
  }).pipe(Layer.provide(configLayer), Layer.provide(updateLayer));
  const healthLayer = HealthService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(configLayer),
    Layer.provide(machineHeartbeatLayer),
  );
  const fleetUpdateLayer = FleetUpdateService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(updateLayer),
    Layer.provide(cloudSyncLayer),
    Layer.provide(machineHeartbeatLayer),
  );
  const telemetryLayer = TelemetryService.layer({
    enabled: platformOptions?.enableTelemetry ?? false,
    fetch: platformOptions?.cloudFetch,
  }).pipe(Layer.provide(configLayer), Layer.provide(cloudStateLayer), Layer.provide(eventBusLayer));
  const deviceLayer = DeviceService.layer(platformOptions?.deviceOptions).pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  const devServerLayer = DevServerService.layer().pipe(
    Layer.provide(eventBusLayer),
    Layer.provide(sqliteLayer),
  );
  const devServerThreadsLayer = DevServerThreads.layer.pipe(
    Layer.provide(devServerLayer),
    Layer.provide(eventBusLayer),
    Layer.provide(agentLayer),
  );
  const tunnelLayer = TunnelService.layer.pipe(
    Layer.provide(eventBusLayer),
    Layer.provide(devServerLayer),
    Layer.provide(cloudSyncLayer),
    Layer.provide(sshEnvironmentLayer),
    Layer.provide(deviceLayer),
  );
  const speechModelStoreLayer = SpeechModelStore.layer.pipe(Layer.provide(configLayer));
  const speechLayer = SpeechService.layer.pipe(
    Layer.provide(sqliteLayer),
    Layer.provide(speechModelStoreLayer),
  );
  const skillsHubLayer = SkillsHubService.layer().pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(skillLayer),
    Layer.provide(projectLayer),
    Layer.provide(providerLayer),
    Layer.provide(threadLayer),
    Layer.provide(cloudSyncLayer),
  );

  const base = Layer.mergeAll(
    configLayer,
    sqliteLayer,
    responseCacheLayer,
    forgeAccountsLayer,
    eventBusLayer,
    gitLayer,
    checkpointLayer,
    modelPerformanceLayer,
    machineHeartbeatLayer,
    connectTunnelLayer,
    healthLayer,
    checkoutFileLayer,
    attachmentLayer,
    localImageLayer,
    attachmentSweepLayer,
    skillLayer,
    skillsHubLayer,
    RepoContextScanService.layer,
    usageLayer,
    usageLimitLayer,
    modelTierLayer,
    providerLayer,
    providerAuthLayer,
    projectLayer,
    threadLayer,
    threadTriageLayer,
    worktreeLayer,
    threadWorktreeLayer,
    gitForgeLayer,
    agentLayer,
    resourceLayer,
    previewLayer,
    prWatchLayer,
    githubIssueSyncLayer,
    scheduleLayer,
    designLayer,
    externalMcpLayer,
    htmlPreviewLayer,
    secretRequestLayer,
    selfDevLayer,
    updateLayer,
    fleetUpdateLayer,
    cloudSyncLayer,
    transportLayer,
    remoteClientLayer,
    supervisorLayer,
    sshEnvironmentLayer,
    HatchService.layer(platformOptions?.hatchOptions).pipe(
      Layer.provide([configLayer, sshEnvironmentLayer]),
    ),
    environmentDirectoryLayer,
    cloudFleetLayer,
    pushNotifierLayer,
    cloudProjectsLayer,
    modelStackSyncLayer,
    telemetryLayer,
    speechModelStoreLayer,
    speechLayer,
    deviceLayer,
    devServerLayer,
    devServerThreadsLayer,
    tunnelLayer,
  );
  return reviewLayer(forgeOptions.runner, platformOptions).pipe(Layer.provideMerge(base));
};
