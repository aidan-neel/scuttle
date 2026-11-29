import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  PreviewAccessibilityNode,
  PreviewActionInput,
  PreviewAppearanceInput,
  PreviewColorScheme,
  PreviewConsoleEntry,
  PreviewEvaluateInput,
  PreviewNavigateInput,
  PreviewNetworkError,
  PreviewOpenInput,
  PreviewResizeInput,
  PreviewSnapshot,
  PreviewTab,
  PreviewViewportPreset,
  PreviewWaitForInput,
} from "@scuttle/contracts";
import { PreviewTabId, type ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CdpBrowserEngine, type CdpPageHandle } from "./browser/CdpBrowserEngine.ts";
import {
  attachCdpDiagnostics,
  buildSnapshotScript,
  buildWaitCheckScript,
  executePageAction,
  normalizePreviewUrlResult,
  resolvePreviewDimensions,
  type SnapshotEvalPayload,
  type WaitCheckPayload,
} from "./browser/previewDomHelpers.ts";
import * as EventBus from "./EventBus.ts";

const MAX_WAIT_TIMEOUT_MS = 60_000;
const DEFAULT_WAIT_TIMEOUT_MS = 15_000;

export const PreviewErrorReason = Schema.Literals(["invalid", "not-found", "browser"]);
export type PreviewErrorReason = typeof PreviewErrorReason.Type;

export class PreviewServiceError extends Schema.TaggedError<PreviewServiceError>()(
  "PreviewServiceError",
  { reason: PreviewErrorReason, detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

interface TabSession {
  readonly id: PreviewTabId;
  readonly threadId?: ThreadId;
  readonly page: CdpPageHandle;
  readonly consoleErrors: Array<PreviewConsoleEntry>;
  readonly networkErrors: Array<PreviewNetworkError>;
  readonly requestMethods: Map<string, string>;
  readonly unsubscribers: Array<() => void>;
  url: string;
  title: string;
  loading: boolean;
  width: number;
  height: number;
  mobile: boolean;
  preset?: PreviewViewportPreset;
  colorScheme: PreviewColorScheme;
  revision: number;
  updatedAt: string;
}

const toPreviewTab = (session: TabSession): PreviewTab => ({
  id: session.id,
  ...(session.threadId !== undefined ? { threadId: session.threadId } : {}),
  url: session.url,
  title: session.title,
  loading: session.loading,
  width: session.width,
  height: session.height,
  mobile: session.mobile,
  ...(session.preset !== undefined ? { preset: session.preset } : {}),
  colorScheme: session.colorScheme,
  consoleErrorCount: session.consoleErrors.length,
  networkErrorCount: session.networkErrors.length,
  revision: session.revision,
  updatedAt: session.updatedAt,
});

const toBrowserError = (cause: unknown): PreviewServiceError =>
  cause instanceof PreviewServiceError
    ? cause
    : new PreviewServiceError({
        reason: "browser",
        detail: cause instanceof Error ? cause.message : String(cause),
      });

const runBrowser = <A>(fn: () => Promise<A>): Effect.Effect<A, PreviewServiceError> =>
  Effect.tryPromise({ try: fn, catch: toBrowserError });

export class PreviewService extends Context.Service<
  PreviewService,
  {
    readonly listTabs: (threadId?: ThreadId) => Effect.Effect<ReadonlyArray<PreviewTab>>;
    readonly getTab: (tabId: PreviewTabId) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly openTab: (input: PreviewOpenInput) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly closeTab: (tabId: PreviewTabId) => Effect.Effect<void, PreviewServiceError>;
    readonly navigate: (
      tabId: PreviewTabId,
      input: PreviewNavigateInput,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly resize: (
      tabId: PreviewTabId,
      input: PreviewResizeInput,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly setAppearance: (
      tabId: PreviewTabId,
      input: PreviewAppearanceInput,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly snapshot: (
      tabId: PreviewTabId,
      opts?: { readonly includeImage?: boolean; readonly savePath?: string },
    ) => Effect.Effect<PreviewSnapshot, PreviewServiceError>;
    readonly performAction: (
      tabId: PreviewTabId,
      input: PreviewActionInput,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly evaluate: (
      tabId: PreviewTabId,
      input: PreviewEvaluateInput,
    ) => Effect.Effect<{ readonly value: unknown }, PreviewServiceError>;
    readonly waitFor: (
      tabId: PreviewTabId,
      input: PreviewWaitForInput,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly captureScreenshot: (
      tabId: PreviewTabId,
    ) => Effect.Effect<Uint8Array, PreviewServiceError>;
  }
>()("scuttle/server/PreviewService") {}

const make = (injectedEngine?: CdpBrowserEngine) =>
  Effect.gen(function* () {
    const eventBus = yield* EventBus.EventBus;
    const ownEngine = injectedEngine === undefined;
    const engine = injectedEngine ?? new CdpBrowserEngine();
    const tabs = new Map<PreviewTabId, TabSession>();

    yield* Effect.acquireRelease(Effect.void, () =>
      Effect.promise(async () => {
        const sessions = Array.from(tabs.values());
        tabs.clear();
        await Promise.allSettled(
          sessions.map(async (session) => {
            for (const off of session.unsubscribers) off();
            await session.page.close();
          }),
        );
        if (ownEngine) await engine.dispose();
      }),
    );

    const failWith = (reason: PreviewErrorReason, detail: string) =>
      Effect.fail(new PreviewServiceError({ reason, detail }));

    const emitUpdated = (session: TabSession): PreviewTab => {
      session.revision += 1;
      session.updatedAt = new Date().toISOString();
      const tab = toPreviewTab(session);
      eventBus.publishSync({ kind: "preview.updated", tab });
      return tab;
    };

    const getSession = (tabId: PreviewTabId): Effect.Effect<TabSession, PreviewServiceError> => {
      const session = tabs.get(tabId);
      return session
        ? Effect.succeed(session)
        : failWith("not-found", `Preview tab ${tabId} was not found.`);
    };

    const resolveUrl = (
      input: PreviewOpenInput | PreviewNavigateInput,
      requireTarget: boolean,
    ): Effect.Effect<string, PreviewServiceError> => {
      const res = normalizePreviewUrlResult(input, requireTarget);
      return res.ok ? Effect.succeed(res.url) : failWith("invalid", res.detail);
    };

    const syncPageMeta = async (session: TabSession): Promise<void> => {
      try {
        const meta = await session.page.evaluate<{ url?: string; title?: string }>(
          "({ url: location.href, title: document.title || '' })",
        );
        if (typeof meta?.url === "string" && meta.url.length > 0) session.url = meta.url;
        if (typeof meta?.title === "string") session.title = meta.title;
      } catch {
        // Page may be mid-navigation; retain last known metadata.
      }
    };

    const navigateSession = (
      session: TabSession,
      targetUrl: string,
    ): Effect.Effect<PreviewTab, PreviewServiceError> =>
      Effect.gen(function* () {
        session.loading = true;
        session.url = targetUrl;
        emitUpdated(session);
        yield* runBrowser(async () => {
          try {
            await session.page.navigate(targetUrl);
            await syncPageMeta(session);
          } finally {
            session.loading = false;
          }
        });
        return emitUpdated(session);
      });

    const resizeSession = (
      session: TabSession,
      input: PreviewResizeInput,
    ): Effect.Effect<PreviewTab, PreviewServiceError> =>
      Effect.gen(function* () {
        const dims = resolvePreviewDimensions(input, {
          width: session.width,
          height: session.height,
          mobile: session.mobile,
          ...(session.preset !== undefined ? { preset: session.preset } : {}),
        });
        yield* runBrowser(() => session.page.resize(dims.width, dims.height, dims.mobile));
        session.width = dims.width;
        session.height = dims.height;
        session.mobile = dims.mobile;
        if (dims.preset !== undefined) session.preset = dims.preset;
        else delete session.preset;
        return emitUpdated(session);
      });

    const listTabs = Effect.fn("PreviewService.listTabs")(function* (threadId?: ThreadId) {
      return yield* Effect.sync(() => {
        const items = Array.from(tabs.values());
        return (threadId !== undefined ? items.filter((t) => t.threadId === threadId) : items).map(
          toPreviewTab,
        );
      });
    });

    const getTab = Effect.fn("PreviewService.getTab")(function* (tabId: PreviewTabId) {
      return toPreviewTab(yield* getSession(tabId));
    });

    const openTab = Effect.fn("PreviewService.openTab")(function* (input: PreviewOpenInput) {
      const hasTarget = input.url !== undefined || input.port !== undefined;
      const targetUrl = yield* resolveUrl(input, false);
      if (input.reuseExisting) {
        const existing = Array.from(tabs.values()).find((tab) =>
          input.threadId !== undefined ? tab.threadId === input.threadId : true,
        );
        if (existing) {
          if (
            input.preset !== undefined ||
            input.width !== undefined ||
            input.height !== undefined
          ) {
            yield* resizeSession(existing, {
              ...(input.preset !== undefined ? { preset: input.preset } : {}),
              ...(input.width !== undefined ? { width: input.width } : {}),
              ...(input.height !== undefined ? { height: input.height } : {}),
            });
          }
          return hasTarget ? yield* navigateSession(existing, targetUrl) : toPreviewTab(existing);
        }
      }

      const dims = resolvePreviewDimensions(input, { width: 1440, height: 900, mobile: false });
      const page = yield* runBrowser(() =>
        engine.newPage({
          width: dims.width,
          height: dims.height,
          mobile: dims.mobile,
          colorScheme: "system",
        }),
      );
      const id = PreviewTabId.make(`preview-${crypto.randomUUID().slice(0, 12)}`);
      const session: TabSession = {
        id,
        ...(input.threadId !== undefined ? { threadId: input.threadId } : {}),
        page,
        consoleErrors: [],
        networkErrors: [],
        requestMethods: new Map(),
        unsubscribers: [],
        url: targetUrl,
        title: "",
        loading: false,
        width: dims.width,
        height: dims.height,
        mobile: dims.mobile,
        ...(dims.preset !== undefined ? { preset: dims.preset } : {}),
        colorScheme: "system",
        revision: 0,
        updatedAt: new Date().toISOString(),
      };
      tabs.set(id, session);
      session.unsubscribers.push(
        ...attachCdpDiagnostics(
          page.cdp,
          session.consoleErrors,
          session.networkErrors,
          session.requestMethods,
          () => emitUpdated(session),
        ),
      );
      return targetUrl !== "about:blank"
        ? yield* navigateSession(session, targetUrl)
        : emitUpdated(session);
    });

    const closeTab = Effect.fn("PreviewService.closeTab")(function* (tabId: PreviewTabId) {
      const session = yield* getSession(tabId);
      tabs.delete(tabId);
      for (const off of session.unsubscribers) off();
      yield* runBrowser(() => session.page.close());
      eventBus.publishSync({
        kind: "preview.closed",
        tabId: session.id,
        ...(session.threadId !== undefined ? { threadId: session.threadId } : {}),
      });
    });

    const navigate = Effect.fn("PreviewService.navigate")(function* (
      tabId: PreviewTabId,
      input: PreviewNavigateInput,
    ) {
      const session = yield* getSession(tabId);
      return yield* navigateSession(session, yield* resolveUrl(input, true));
    });

    const resize = Effect.fn("PreviewService.resize")(function* (
      tabId: PreviewTabId,
      input: PreviewResizeInput,
    ) {
      return yield* resizeSession(yield* getSession(tabId), input);
    });

    const setAppearance = Effect.fn("PreviewService.setAppearance")(function* (
      tabId: PreviewTabId,
      input: PreviewAppearanceInput,
    ) {
      const session = yield* getSession(tabId);
      yield* runBrowser(() => session.page.setAppearance(input.colorScheme));
      session.colorScheme = input.colorScheme;
      return emitUpdated(session);
    });

    const snapshot = Effect.fn("PreviewService.snapshot")(function* (
      tabId: PreviewTabId,
      opts?: { readonly includeImage?: boolean; readonly savePath?: string },
    ) {
      const session = yield* getSession(tabId);
      const evalData = yield* runBrowser(() =>
        session.page.evaluate<SnapshotEvalPayload>(buildSnapshotScript()),
      );
      if (evalData.url) session.url = evalData.url;
      session.title = evalData.title ?? "";

      const elements: Array<PreviewAccessibilityNode> = (evalData.elements ?? []).map((el) => ({
        ref: el.ref,
        role: el.role,
        name: el.name,
        ...(el.value !== undefined ? { value: el.value } : {}),
        ...(el.tag !== undefined ? { tag: el.tag } : {}),
        ...(el.disabled !== undefined ? { disabled: el.disabled } : {}),
      }));

      let screenshotBase64: string | undefined;
      let screenshotPath: string | undefined;
      if (opts?.includeImage || opts?.savePath) {
        const bytes = yield* runBrowser(() => session.page.screenshot());
        if (opts.includeImage) screenshotBase64 = Buffer.from(bytes).toString("base64");
        if (opts.savePath) {
          const resolved = NodePath.resolve(opts.savePath);
          yield* runBrowser(async () => {
            NodeFS.mkdirSync(NodePath.dirname(resolved), { recursive: true });
            NodeFS.writeFileSync(resolved, bytes);
          });
          screenshotPath = resolved;
        }
      }

      const tab = emitUpdated(session);
      return {
        tab,
        text: evalData.text ?? "",
        elements,
        consoleErrors: [...session.consoleErrors],
        networkErrors: [...session.networkErrors],
        ...(screenshotBase64 !== undefined ? { screenshotBase64 } : {}),
        ...(screenshotPath !== undefined ? { screenshotPath } : {}),
      };
    });

    const performAction = Effect.fn("PreviewService.performAction")(function* (
      tabId: PreviewTabId,
      input: PreviewActionInput,
    ) {
      const session = yield* getSession(tabId);
      const res = yield* runBrowser(() => executePageAction(session.page, input));
      if (!res.ok) return yield* failWith(res.reason, res.detail);
      if (input.kind !== "hover" && input.kind !== "scroll") {
        yield* runBrowser(() => syncPageMeta(session));
      }
      return emitUpdated(session);
    });

    const evaluate = Effect.fn("PreviewService.evaluate")(function* (
      tabId: PreviewTabId,
      input: PreviewEvaluateInput,
    ) {
      const session = yield* getSession(tabId);
      return { value: yield* runBrowser(() => session.page.evaluate<unknown>(input.expression)) };
    });

    const waitFor = Effect.fn("PreviewService.waitFor")(function* (
      tabId: PreviewTabId,
      input: PreviewWaitForInput,
    ) {
      const session = yield* getSession(tabId);
      if (!input.selector && !input.text && !input.urlIncludes) {
        return yield* failWith(
          "invalid",
          "waitFor requires at least one of 'selector', 'text', or 'urlIncludes'.",
        );
      }
      const timeoutMs = Math.min(
        Math.max(100, input.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS),
        MAX_WAIT_TIMEOUT_MS,
      );
      const checkScript = buildWaitCheckScript(input);
      yield* runBrowser(async () => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() <= deadline) {
          const res = await session.page.evaluate<WaitCheckPayload>(checkScript);
          if (res.matched) {
            await syncPageMeta(session);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new PreviewServiceError({
          reason: "browser",
          detail: `Timed out after ${timeoutMs}ms waiting for preview condition.`,
        });
      });
      return emitUpdated(session);
    });

    const captureScreenshot = Effect.fn("PreviewService.captureScreenshot")(function* (
      tabId: PreviewTabId,
    ) {
      const session = yield* getSession(tabId);
      return yield* runBrowser(() => session.page.screenshot());
    });

    return PreviewService.of({
      listTabs,
      getTab,
      openTab,
      closeTab,
      navigate,
      resize,
      setAppearance,
      snapshot,
      performAction,
      evaluate,
      waitFor,
      captureScreenshot,
    });
  });

export const layer = (engine?: CdpBrowserEngine) => Layer.effect(PreviewService, make(engine));
