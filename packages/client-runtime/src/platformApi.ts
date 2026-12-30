import {
  type AnswerSecretRequestInput,
  type CreateDesignArtboardInput,
  type CreateDesignCommentInput,
  type CreateDesignFileInput,
  type CreateDesignPageInput,
  type CreateExternalMcpServerInput,
  type CreateScheduledTaskInput,
  DesignArtboard,
  DesignComment,
  DesignExportResult,
  DesignFile,
  DesignFileDetail,
  type DesignJsxFormat,
  DesignJsxResult,
  DesignPage,
  DesignPresence,
  DesignSelection,
  DesignToken,
  ExternalMcpServer,
  type PreviewActionInput,
  type PreviewAppearanceInput,
  type PreviewEvaluateInput,
  type PreviewNavigateInput,
  type PreviewOpenInput,
  type PreviewResizeInput,
  PreviewSnapshot,
  PreviewTab,
  type PreviewWaitForInput,
  type LinkPrInput,
  type PrCiLogsInput,
  PrCiLogsResult,
  PrLink,
  type PrMergeInput,
  PrMergeResult,
  type PrReadInput,
  type PrSectionsInput,
  PrSectionsResult,
  PrSnapshot,
  PrWatch,
  Project,
  type RemoveWorktreeInput,
  CheckoutFile,
  ScheduledTask,
  ScheduledTaskRun,
  SecretRequest,
  SavedSecretSummary,
  type SaveSecretInput,
  type VaultSecretId,
  type SetDesignTextInput,
  TestExternalMcpServerResult,
  ThreadSearchResponse,
  ThreadWorktreeStatus,
  type UpdateDesignArtboardInput,
  type UpdateDesignCommentInput,
  type UpdateDesignSelectionInput,
  type UpdateDesignStylesInput,
  type UpdateExternalMcpServerInput,
  type UpdateProjectInput,
  type UpdateScheduledTaskInput,
  type UnlinkPrInput,
  type UpdateWorktreeSettingsInput,
  type UpsertDesignTokensInput,
  type WatchPrInput,
  type WorktreeHandoffInput,
  WorktreeHandoffResult,
  WorktreeInfo,
  WorkerSettings,
  WorktreeSettings,
  type WriteDesignHtmlInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { patchJson, postJson, putJson, requestJson, requestVoid } from "./httpHelpers.ts";

const lazyDecodeEffect = <A>(
  schema: Schema.ConstraintDecoder<A, never>,
): ((input: unknown) => Effect.Effect<A, Schema.SchemaError>) => {
  let decoder: ((input: unknown) => Effect.Effect<A, Schema.SchemaError>) | undefined;
  return (input: unknown) => {
    decoder ??= Schema.decodeUnknownEffect(schema);
    return decoder(input);
  };
};

const decPreviewTabs = lazyDecodeEffect(Schema.Array(PreviewTab));
const decPreviewTab = lazyDecodeEffect(PreviewTab);
const decPreviewSnap = lazyDecodeEffect(PreviewSnapshot);
const decPrWatches = lazyDecodeEffect(Schema.Array(PrWatch));
const decPrWatch = lazyDecodeEffect(PrWatch);
const decPrSnapshot = lazyDecodeEffect(PrSnapshot);
const decPrCiLogs = lazyDecodeEffect(PrCiLogsResult);
const decPrLinks = lazyDecodeEffect(Schema.Array(PrLink));
const decPrLink = lazyDecodeEffect(PrLink);
const decPrSections = lazyDecodeEffect(PrSectionsResult);
const decPrMerge = lazyDecodeEffect(PrMergeResult);
const decTasks = lazyDecodeEffect(Schema.Array(ScheduledTask));
const decTask = lazyDecodeEffect(ScheduledTask);
const decRun = lazyDecodeEffect(ScheduledTaskRun);
const decRuns = lazyDecodeEffect(Schema.Array(ScheduledTaskRun));
const decSecretRequests = lazyDecodeEffect(Schema.Array(SecretRequest));
const decSecretRequest = lazyDecodeEffect(SecretRequest);
const decVault = lazyDecodeEffect(Schema.Array(SavedSecretSummary));
const decSavedSecret = lazyDecodeEffect(SavedSecretSummary);
const decCheckoutFile = lazyDecodeEffect(CheckoutFile);
const decDesignFiles = lazyDecodeEffect(Schema.Array(DesignFile));
const decDesignDetail = lazyDecodeEffect(DesignFileDetail);
const decDesignPage = lazyDecodeEffect(DesignPage);
const decDesignTokens = lazyDecodeEffect(Schema.Array(DesignToken));
const decDesignArtboard = lazyDecodeEffect(DesignArtboard);
const decDesignSelection = lazyDecodeEffect(DesignSelection);
const decDesignExport = lazyDecodeEffect(DesignExportResult);
const decDesignJsx = lazyDecodeEffect(DesignJsxResult);
const decDesignComments = lazyDecodeEffect(Schema.Array(DesignComment));
const decDesignComment = lazyDecodeEffect(DesignComment);
const decDesignPresence = lazyDecodeEffect(Schema.NullOr(DesignPresence));
const decMcpServers = lazyDecodeEffect(Schema.Array(ExternalMcpServer));
const decMcpServer = lazyDecodeEffect(ExternalMcpServer);
const decMcpTest = lazyDecodeEffect(TestExternalMcpServerResult);
const decThreadSearch = lazyDecodeEffect(ThreadSearchResponse);
const decUnknown = lazyDecodeEffect(Schema.Unknown);
const decWorktrees = lazyDecodeEffect(Schema.Array(WorktreeInfo));
const decWorktreeStatus = lazyDecodeEffect(ThreadWorktreeStatus);
const decHandoff = lazyDecodeEffect(WorktreeHandoffResult);
const decWorkerSettings = lazyDecodeEffect(WorkerSettings);
const decWorktreeSettings = lazyDecodeEffect(WorktreeSettings);
const decProject = lazyDecodeEffect(Project);

export interface ScuttlePlatformApi {
  readonly listPreviewTabs: (threadId?: string) => Promise<ReadonlyArray<PreviewTab>>;
  readonly openPreviewTab: (input: PreviewOpenInput) => Promise<PreviewTab>;
  readonly getPreviewTab: (tabId: string) => Promise<PreviewTab>;
  readonly closePreviewTab: (tabId: string) => Promise<void>;
  readonly navigatePreviewTab: (tabId: string, input: PreviewNavigateInput) => Promise<PreviewTab>;
  readonly resizePreviewTab: (tabId: string, input: PreviewResizeInput) => Promise<PreviewTab>;
  readonly setPreviewAppearance: (
    tabId: string,
    input: PreviewAppearanceInput,
  ) => Promise<PreviewTab>;
  readonly snapshotPreviewTab: (
    tabId: string,
    opts?: { readonly includeImage?: boolean },
  ) => Promise<PreviewSnapshot>;
  readonly actPreviewTab: (tabId: string, input: PreviewActionInput) => Promise<PreviewTab>;
  readonly evaluatePreviewTab: (tabId: string, input: PreviewEvaluateInput) => Promise<unknown>;
  readonly waitForPreviewTab: (tabId: string, input: PreviewWaitForInput) => Promise<PreviewTab>;
  readonly previewScreenshotUrl: (tabId: string, revision: number) => string;
  /** A small picture of the page as it is now. Fetching it does not keep the tab open. */
  readonly previewGlanceUrl: (tabId: string) => string;

  readonly listPrWatches: (threadId?: string) => Promise<ReadonlyArray<PrWatch>>;
  readonly watchPr: (input: WatchPrInput) => Promise<PrWatch>;
  readonly unwatchPr: (watchId: string) => Promise<void>;
  readonly pollPrWatch: (watchId: string) => Promise<PrWatch>;
  readonly readPr: (input: PrReadInput) => Promise<PrSnapshot>;
  readonly getPrCiLogs: (input: PrCiLogsInput) => Promise<PrCiLogsResult>;
  readonly rerunPrCi: (input: PrCiLogsInput) => Promise<unknown>;
  readonly listPrLinks: (threadId?: string) => Promise<ReadonlyArray<PrLink>>;
  readonly linkPr: (input: LinkPrInput) => Promise<PrLink>;
  readonly unlinkPr: (input: UnlinkPrInput) => Promise<unknown>;
  readonly readPrSections: (input: PrSectionsInput) => Promise<PrSectionsResult>;
  readonly mergePr: (input: PrMergeInput) => Promise<PrMergeResult>;

  readonly listSecretRequests: (threadId: string) => Promise<ReadonlyArray<SecretRequest>>;
  readonly listSavedSecrets: () => Promise<ReadonlyArray<SavedSecretSummary>>;
  readonly saveSecret: (input: SaveSecretInput) => Promise<SavedSecretSummary>;
  readonly deleteSavedSecret: (id: VaultSecretId) => Promise<void>;
  readonly answerSecretRequest: (
    threadId: string,
    requestId: string,
    input: AnswerSecretRequestInput,
  ) => Promise<SecretRequest>;
  readonly readCheckoutFile: (threadId: string, path: string) => Promise<CheckoutFile>;

  readonly listScheduledTasks: (projectId?: string) => Promise<ReadonlyArray<ScheduledTask>>;
  readonly createScheduledTask: (input: CreateScheduledTaskInput) => Promise<ScheduledTask>;
  readonly updateScheduledTask: (
    taskId: string,
    input: UpdateScheduledTaskInput,
  ) => Promise<ScheduledTask>;
  readonly deleteScheduledTask: (taskId: string) => Promise<void>;
  readonly runScheduledTaskNow: (taskId: string) => Promise<ScheduledTaskRun>;
  readonly listScheduledTaskRuns: (taskId: string) => Promise<ReadonlyArray<ScheduledTaskRun>>;

  readonly listDesignFiles: (filter?: {
    readonly projectId?: string;
    readonly threadId?: string;
  }) => Promise<ReadonlyArray<DesignFile>>;
  readonly createDesignFile: (input: CreateDesignFileInput) => Promise<DesignFileDetail>;
  readonly getDesignFile: (fileId: string) => Promise<DesignFileDetail>;
  readonly deleteDesignFile: (fileId: string) => Promise<void>;
  readonly createDesignPage: (fileId: string, input: CreateDesignPageInput) => Promise<DesignPage>;
  readonly upsertDesignTokens: (
    fileId: string,
    input: UpsertDesignTokensInput,
  ) => Promise<ReadonlyArray<DesignToken>>;
  readonly updateDesignSelection: (
    fileId: string,
    input: UpdateDesignSelectionInput,
  ) => Promise<DesignSelection>;
  readonly createDesignArtboard: (
    fileId: string,
    input: CreateDesignArtboardInput,
  ) => Promise<DesignArtboard>;
  readonly updateDesignArtboard: (
    artboardId: string,
    input: UpdateDesignArtboardInput,
  ) => Promise<DesignArtboard>;
  readonly deleteDesignArtboard: (artboardId: string) => Promise<void>;
  readonly writeDesignHtml: (artboardId: string, input: WriteDesignHtmlInput) => Promise<unknown>;
  readonly updateDesignStyles: (
    artboardId: string,
    input: UpdateDesignStylesInput,
  ) => Promise<DesignArtboard>;
  readonly setDesignText: (
    artboardId: string,
    input: SetDesignTextInput,
  ) => Promise<DesignArtboard>;
  readonly getDesignTree: (artboardId: string) => Promise<unknown>;
  readonly getDesignJsx: (
    artboardId: string,
    opts?: { readonly format?: DesignJsxFormat; readonly includeNodeIds?: boolean },
  ) => Promise<DesignJsxResult>;
  readonly exportDesignArtboard: (
    artboardId: string,
    opts?: { readonly scale?: number; readonly nodeId?: string },
  ) => Promise<DesignExportResult>;
  readonly designScreenshotUrl: (artboardId: string, revision: string, scale?: number) => string;
  readonly listDesignComments: (
    fileId: string,
    opts?: { readonly includeResolved?: boolean },
  ) => Promise<ReadonlyArray<DesignComment>>;
  readonly createDesignComment: (
    fileId: string,
    input: CreateDesignCommentInput,
  ) => Promise<DesignComment>;
  readonly updateDesignComment: (
    commentId: string,
    input: UpdateDesignCommentInput,
  ) => Promise<DesignComment>;
  readonly deleteDesignComment: (commentId: string) => Promise<void>;
  readonly getDesignPresence: (threadId: string) => Promise<DesignPresence | null>;

  readonly searchThreads: (
    query: string,
    opts?: { readonly projectId?: string; readonly limit?: number },
  ) => Promise<ThreadSearchResponse>;

  readonly listMcpServers: (projectId?: string) => Promise<ReadonlyArray<ExternalMcpServer>>;
  readonly createMcpServer: (input: CreateExternalMcpServerInput) => Promise<ExternalMcpServer>;
  readonly updateMcpServer: (
    serverId: string,
    input: UpdateExternalMcpServerInput,
  ) => Promise<ExternalMcpServer>;
  readonly deleteMcpServer: (serverId: string) => Promise<void>;
  readonly testMcpServer: (serverId: string) => Promise<TestExternalMcpServerResult>;

  readonly listProjectWorktrees: (projectId: string) => Promise<ReadonlyArray<WorktreeInfo>>;
  readonly removeProjectWorktree: (projectId: string, input: RemoveWorktreeInput) => Promise<void>;
  readonly getThreadWorktreeStatus: (threadId: string) => Promise<ThreadWorktreeStatus>;
  readonly handoffThreadWorktree: (
    threadId: string,
    input: WorktreeHandoffInput,
  ) => Promise<WorktreeHandoffResult>;
  readonly getWorkerSettings: () => Promise<WorkerSettings>;
  readonly updateWorkerSettings: (maxWorkers: number | null) => Promise<WorkerSettings>;
  readonly getWorktreeSettings: () => Promise<WorktreeSettings>;
  readonly updateWorktreeSettings: (
    input: UpdateWorktreeSettingsInput,
  ) => Promise<WorktreeSettings>;
  readonly updateProject: (projectId: string, input: UpdateProjectInput) => Promise<Project>;
}

export const createScuttlePlatformApi = (baseUrl = ""): ScuttlePlatformApi => {
  const json = <A>(
    path: string,
    init: RequestInit | undefined,
    decode: (u: unknown) => Effect.Effect<A, unknown>,
  ) => Effect.runPromise(requestJson(baseUrl, path, init, decode));
  const empty = (path: string, init?: RequestInit) =>
    Effect.runPromise(requestVoid(baseUrl, path, init));
  const enc = encodeURIComponent;

  return {
    listPreviewTabs: (threadId) =>
      json(
        threadId ? `/api/preview/tabs?threadId=${enc(threadId)}` : "/api/preview/tabs",
        undefined,
        decPreviewTabs,
      ),
    openPreviewTab: (input) => json("/api/preview/tabs", postJson(input), decPreviewTab),
    getPreviewTab: (tabId) => json(`/api/preview/tabs/${enc(tabId)}`, undefined, decPreviewTab),
    closePreviewTab: (tabId) => empty(`/api/preview/tabs/${enc(tabId)}`, { method: "DELETE" }),
    navigatePreviewTab: (tabId, input) =>
      json(`/api/preview/tabs/${enc(tabId)}/navigate`, postJson(input), decPreviewTab),
    resizePreviewTab: (tabId, input) =>
      json(`/api/preview/tabs/${enc(tabId)}/resize`, postJson(input), decPreviewTab),
    setPreviewAppearance: (tabId, input) =>
      json(`/api/preview/tabs/${enc(tabId)}/appearance`, postJson(input), decPreviewTab),
    snapshotPreviewTab: (tabId, opts) =>
      json(`/api/preview/tabs/${enc(tabId)}/snapshot`, postJson(opts ?? {}), decPreviewSnap),
    actPreviewTab: (tabId, input) =>
      json(`/api/preview/tabs/${enc(tabId)}/action`, postJson(input), decPreviewTab),
    evaluatePreviewTab: (tabId, input) =>
      json(`/api/preview/tabs/${enc(tabId)}/evaluate`, postJson(input), decUnknown),
    waitForPreviewTab: (tabId, input) =>
      json(`/api/preview/tabs/${enc(tabId)}/wait`, postJson(input), decPreviewTab),
    previewScreenshotUrl: (tabId, revision) =>
      `${baseUrl}/api/preview/tabs/${enc(tabId)}/screenshot?r=${revision}`,
    previewGlanceUrl: (tabId) => `${baseUrl}/api/preview/tabs/${enc(tabId)}/glance`,

    listPrWatches: (threadId) =>
      json(
        threadId ? `/api/pr-watches?threadId=${enc(threadId)}` : "/api/pr-watches",
        undefined,
        decPrWatches,
      ),
    watchPr: (input) => json("/api/pr-watches", postJson(input), decPrWatch),
    unwatchPr: (watchId) => empty(`/api/pr-watches/${enc(watchId)}`, { method: "DELETE" }),
    pollPrWatch: (watchId) => json(`/api/pr-watches/${enc(watchId)}/poll`, postJson(), decPrWatch),
    readPr: (input) => json("/api/pull-requests/read", postJson(input), decPrSnapshot),
    getPrCiLogs: (input) => json("/api/pull-requests/ci-logs", postJson(input), decPrCiLogs),
    rerunPrCi: (input) => json("/api/pull-requests/ci-rerun", postJson(input), decUnknown),
    listPrLinks: (threadId) =>
      json(
        threadId ? `/api/pr-links?threadId=${enc(threadId)}` : "/api/pr-links",
        undefined,
        decPrLinks,
      ),
    linkPr: (input) => json("/api/pr-links", postJson(input), decPrLink),
    unlinkPr: (input) => json("/api/pr-links/remove", postJson(input), decUnknown),
    readPrSections: (input) => json("/api/pull-requests/sections", postJson(input), decPrSections),
    mergePr: (input) => json("/api/pull-requests/merge", postJson(input), decPrMerge),

    listSavedSecrets: () => json("/api/secrets/vault", undefined, decVault),
    saveSecret: (input) => json("/api/secrets/vault", postJson(input), decSavedSecret),
    deleteSavedSecret: (id) => empty(`/api/secrets/vault/${enc(id)}`, { method: "DELETE" }),
    listSecretRequests: (threadId) =>
      json(`/api/threads/${enc(threadId)}/secret-requests`, undefined, decSecretRequests),
    answerSecretRequest: (threadId, requestId, input) =>
      json(
        `/api/threads/${enc(threadId)}/secret-requests/${enc(requestId)}`,
        postJson(input),
        decSecretRequest,
      ),
    readCheckoutFile: (threadId, path) =>
      json(`/api/threads/${enc(threadId)}/file?path=${enc(path)}`, undefined, decCheckoutFile),

    listScheduledTasks: (projectId) =>
      json(
        projectId ? `/api/schedules?projectId=${enc(projectId)}` : "/api/schedules",
        undefined,
        decTasks,
      ),
    createScheduledTask: (input) => json("/api/schedules", postJson(input), decTask),
    updateScheduledTask: (taskId, input) =>
      json(`/api/schedules/${enc(taskId)}`, patchJson(input), decTask),
    deleteScheduledTask: (taskId) => empty(`/api/schedules/${enc(taskId)}`, { method: "DELETE" }),
    runScheduledTaskNow: (taskId) => json(`/api/schedules/${enc(taskId)}/run`, postJson(), decRun),
    listScheduledTaskRuns: (taskId) =>
      json(`/api/schedules/${enc(taskId)}/runs`, undefined, decRuns),

    listDesignFiles: (filter) => {
      const qs = new URLSearchParams();
      if (filter?.projectId) qs.set("projectId", filter.projectId);
      if (filter?.threadId) qs.set("threadId", filter.threadId);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return json(`/api/design/files${suffix}`, undefined, decDesignFiles);
    },
    createDesignFile: (input) => json("/api/design/files", postJson(input), decDesignDetail),
    getDesignFile: (fileId) => json(`/api/design/files/${enc(fileId)}`, undefined, decDesignDetail),
    deleteDesignFile: (fileId) => empty(`/api/design/files/${enc(fileId)}`, { method: "DELETE" }),
    createDesignPage: (fileId, input) =>
      json(`/api/design/files/${enc(fileId)}/pages`, postJson(input), decDesignPage),
    upsertDesignTokens: (fileId, input) =>
      json(`/api/design/files/${enc(fileId)}/tokens`, putJson(input), decDesignTokens),
    updateDesignSelection: (fileId, input) =>
      json(`/api/design/files/${enc(fileId)}/selection`, putJson(input), decDesignSelection),
    createDesignArtboard: (fileId, input) =>
      json(`/api/design/files/${enc(fileId)}/artboards`, postJson(input), decDesignArtboard),
    updateDesignArtboard: (artboardId, input) =>
      json(`/api/design/artboards/${enc(artboardId)}`, patchJson(input), decDesignArtboard),
    deleteDesignArtboard: (artboardId) =>
      empty(`/api/design/artboards/${enc(artboardId)}`, { method: "DELETE" }),
    writeDesignHtml: (artboardId, input) =>
      json(`/api/design/artboards/${enc(artboardId)}/write-html`, postJson(input), decUnknown),
    updateDesignStyles: (artboardId, input) =>
      json(`/api/design/artboards/${enc(artboardId)}/styles`, postJson(input), decDesignArtboard),
    setDesignText: (artboardId, input) =>
      json(`/api/design/artboards/${enc(artboardId)}/text`, postJson(input), decDesignArtboard),
    getDesignTree: (artboardId) =>
      json(`/api/design/artboards/${enc(artboardId)}/tree`, undefined, decUnknown),
    getDesignJsx: (artboardId, opts) => {
      const qs = new URLSearchParams();
      if (opts?.format) qs.set("format", opts.format);
      if (opts?.includeNodeIds !== undefined) qs.set("includeNodeIds", String(opts.includeNodeIds));
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return json(`/api/design/artboards/${enc(artboardId)}/jsx${suffix}`, undefined, decDesignJsx);
    },
    exportDesignArtboard: (artboardId, opts) =>
      json(
        `/api/design/artboards/${enc(artboardId)}/export`,
        postJson(opts ?? {}),
        decDesignExport,
      ),
    designScreenshotUrl: (artboardId, revision, scale = 1) =>
      `${baseUrl}/api/design/artboards/${enc(artboardId)}/screenshot?scale=${scale}&r=${enc(revision)}`,
    listDesignComments: (fileId, opts) => {
      const suffix = opts?.includeResolved ? "?includeResolved=true" : "";
      return json(
        `/api/design/files/${enc(fileId)}/comments${suffix}`,
        undefined,
        decDesignComments,
      );
    },
    createDesignComment: (fileId, input) =>
      json(`/api/design/files/${enc(fileId)}/comments`, postJson(input), decDesignComment),
    updateDesignComment: (commentId, input) =>
      json(`/api/design/comments/${enc(commentId)}`, patchJson(input), decDesignComment),
    deleteDesignComment: (commentId) =>
      empty(`/api/design/comments/${enc(commentId)}`, { method: "DELETE" }),
    getDesignPresence: (threadId) =>
      json(`/api/design/presence?threadId=${enc(threadId)}`, undefined, decDesignPresence),

    searchThreads: (query, opts) => {
      const qs = new URLSearchParams({ q: query });
      if (opts?.projectId) qs.set("projectId", opts.projectId);
      if (opts?.limit !== undefined) qs.set("limit", String(opts.limit));
      return json(`/api/threads/search?${qs.toString()}`, undefined, decThreadSearch);
    },

    listMcpServers: (projectId) =>
      json(
        projectId ? `/api/mcp-servers?projectId=${enc(projectId)}` : "/api/mcp-servers",
        undefined,
        decMcpServers,
      ),
    createMcpServer: (input) => json("/api/mcp-servers", postJson(input), decMcpServer),
    updateMcpServer: (serverId, input) =>
      json(`/api/mcp-servers/${enc(serverId)}`, patchJson(input), decMcpServer),
    deleteMcpServer: (serverId) => empty(`/api/mcp-servers/${enc(serverId)}`, { method: "DELETE" }),
    testMcpServer: (serverId) =>
      json(`/api/mcp-servers/${enc(serverId)}/test`, postJson(), decMcpTest),

    listProjectWorktrees: (projectId) =>
      json(`/api/projects/${enc(projectId)}/worktrees`, undefined, decWorktrees),
    removeProjectWorktree: (projectId, input) =>
      empty(`/api/projects/${enc(projectId)}/worktrees`, {
        method: "DELETE",
        body: JSON.stringify(input),
      }),
    getThreadWorktreeStatus: (threadId) =>
      json(`/api/threads/${enc(threadId)}/worktree`, undefined, decWorktreeStatus),
    handoffThreadWorktree: (threadId, input) =>
      json(`/api/threads/${enc(threadId)}/worktree/handoff`, postJson(input), decHandoff),
    getWorkerSettings: () => json("/api/system/workers", undefined, decWorkerSettings),
    updateWorkerSettings: (maxWorkers) =>
      json("/api/system/workers", patchJson({ maxWorkers }), decWorkerSettings),
    getWorktreeSettings: () => json("/api/worktree-settings", undefined, decWorktreeSettings),
    updateWorktreeSettings: (input) =>
      json("/api/worktree-settings", patchJson(input), decWorktreeSettings),
    updateProject: (projectId, input) =>
      json(`/api/projects/${enc(projectId)}`, patchJson(input), decProject),
  };
};
