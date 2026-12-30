import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  PreviewAccessibilityNode,
  PreviewActionInput,
  PreviewAppearanceInput,
  PreviewEvaluateInput,
  PreviewHistoryInput,
  PreviewNavigateInput,
  PreviewOpenInput,
  PreviewResizeInput,
  PreviewSnapshot,
  PreviewTab,
  PreviewWaitForInput,
} from "@scuttle/contracts";
import { PreviewTabId, type ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CdpBrowserEngine } from "./browser/CdpBrowserEngine.ts";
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
import {
  createTabSession,
  isBeingViewed,
  isIdle,
  type PreviewLifetime,
  syncPageMeta,
  type TabSession,
  toPreviewTab,
} from "./browser/previewTabSession.ts";
import { onThreadTurnEnd } from "./browser/threadTurnEnd.ts";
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
    readonly reapIdle: (cutoff: number) => Effect.Effect<void>;
    readonly listTabs: (threadId?: ThreadId) => Effect.Effect<ReadonlyArray<PreviewTab>>;
    readonly getTab: (tabId: PreviewTabId) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly openTab: (
      input: PreviewOpenInput,
      lifetime?: PreviewLifetime,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly closeTab: (tabId: PreviewTabId) => Effect.Effect<void, PreviewServiceError>;
    readonly navigate: (
      tabId: PreviewTabId,
      input: PreviewNavigateInput,
    ) => Effect.Effect<PreviewTab, PreviewServiceError>;
    readonly history: (
      tabId: PreviewTabId,
      input: PreviewHistoryInput,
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
    readonly glance: (tabId: PreviewTabId) => Effect.Effect<Uint8Array, PreviewServiceError>;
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
      session.changedAtMs = Date.now();
      session.updatedAt = new Date(session.changedAtMs).toISOString();
      const tab = toPreviewTab(session);
      if (!tabs.has(session.id)) return tab;
      eventBus.publishSync({ kind: "preview.updated", tab });
      return tab;
    };

    const getSession = (tabId: PreviewTabId, touch = true) => {
      const session = tabs.get(tabId);
      if (session && touch) session.lastUsedAt = Date.now();
      return session
        ? Effect.succeed(session)
        : failWith("not-found", `Preview tab ${tabId} was not found.`);
    };

    const resolveUrl = (
      input: PreviewOpenInput | PreviewNavigateInput,
      requireTarget: boolean,
    ): Effect.Effect<string, PreviewServiceError> => {
      const normalized = normalizePreviewUrlResult(input, requireTarget);
      return normalized.ok
        ? Effect.succeed(normalized.url)
        : failWith("invalid", normalized.detail);
    };

    const navigateSession = Effect.fn("PreviewService.navigateSession")(function* (
      session: TabSession,
      targetUrl: string,
    ) {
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

    const resizeSession = Effect.fn("PreviewService.resizeSession")(function* (
      session: TabSession,
      input: PreviewResizeInput,
    ) {
      const dims = resolvePreviewDimensions(input, {
        width: session.width,
        height: session.height,
        mobile: session.mobile,
        ...omitUndefined({ preset: session.preset }),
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
        const sessions = Array.from(tabs.values());
        const visible =
          threadId !== undefined
            ? sessions.filter((session) => session.threadId === threadId)
            : sessions;
        return visible.map(toPreviewTab);
      });
    });

    const getTab = Effect.fn("PreviewService.getTab")(function* (tabId: PreviewTabId) {
      return toPreviewTab(yield* getSession(tabId));
    });

    const openTab = Effect.fn("PreviewService.openTab")(function* (
      input: PreviewOpenInput,
      lifetime: PreviewLifetime = "kept",
    ) {
      const hasTarget = input.url !== undefined || input.port !== undefined;
      const targetUrl = yield* resolveUrl(input, false);
      if (input.reuseExisting) {
        const existing = Array.from(tabs.values()).find((tab) =>
          input.threadId !== undefined ? tab.threadId === input.threadId : true,
        );
        if (existing) {
          existing.lastUsedAt = Date.now();
          if (lifetime === "kept") existing.closesWithTurn = false;
          if (
            input.preset !== undefined ||
            input.width !== undefined ||
            input.height !== undefined
          ) {
            yield* resizeSession(
              existing,
              omitUndefined({ preset: input.preset, width: input.width, height: input.height }),
            );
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
      const session = createTabSession({
        id,
        page,
        url: targetUrl,
        width: dims.width,
        height: dims.height,
        mobile: dims.mobile,
        closesWithTurn: lifetime === "turn",
        ...omitUndefined({ threadId: input.threadId, preset: dims.preset }),
      });
      tabs.set(id, session);
      session.unsubscribers.push(
        page.cdp.onDisconnect(() => {
          forget(session);
          void page.close();
        }),
        ...attachCdpDiagnostics(
          page.cdp,
          session.consoleErrors,
          session.networkErrors,
          session.requestMethods,
          () => emitUpdated(session),
        ),
      );
      if (targetUrl === "about:blank") return emitUpdated(session);
      return yield* navigateSession(session, targetUrl).pipe(
        Effect.tapError(() => closeTab(id).pipe(Effect.ignore)),
      );
    });

    const forget = (session: TabSession) => {
      if (!tabs.delete(session.id)) return;
      for (const off of session.unsubscribers) off();
      eventBus.publishSync({
        kind: "preview.closed",
        tabId: session.id,
        ...omitUndefined({ threadId: session.threadId }),
      });
    };

    const closeTab = Effect.fn("PreviewService.closeTab")(function* (tabId: PreviewTabId) {
      const session = yield* getSession(tabId);
      forget(session);
      yield* runBrowser(() => session.page.close());
    });

    const closeWhere = (shouldClose: (session: TabSession) => boolean) =>
      Effect.forEach(
        [...tabs.values()].filter(shouldClose),
        (session) => closeTab(session.id).pipe(Effect.ignore),
        { concurrency: 4, discard: true },
      );

    const reapIdle = Effect.fn("PreviewService.reapIdle")(function* (cutoff: number) {
      yield* closeWhere((session) => isIdle(session, cutoff));
    });

    yield* onThreadTurnEnd(eventBus, (threadId) =>
      closeWhere(
        (session) =>
          session.threadId === threadId && session.closesWithTurn && !isBeingViewed(session),
      ),
    );

    const navigate = Effect.fn("PreviewService.navigate")(function* (
      tabId: PreviewTabId,
      input: PreviewNavigateInput,
    ) {
      const session = yield* getSession(tabId);
      return yield* navigateSession(session, yield* resolveUrl(input, true));
    });

    const history = Effect.fn("PreviewService.history")(function* (
      tabId: PreviewTabId,
      input: PreviewHistoryInput,
    ) {
      const session = yield* getSession(tabId);
      const moved = yield* runBrowser(() => session.page.history(input.action));
      if (!moved) {
        return yield* failWith(
          "invalid",
          `Preview tab ${tabId} has no ${input.action} history entry. Use navigate to open a URL.`,
        );
      }
      yield* runBrowser(() => syncPageMeta(session));
      return emitUpdated(session);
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
        ...omitUndefined({ value: el.value, tag: el.tag, disabled: el.disabled }),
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
        ...omitUndefined({ screenshotBase64, screenshotPath }),
      };
    });

    const performAction = Effect.fn("PreviewService.performAction")(function* (
      tabId: PreviewTabId,
      input: PreviewActionInput,
    ) {
      const session = yield* getSession(tabId);
      const outcome = yield* runBrowser(() => executePageAction(session.page, input));
      if (!outcome.ok) return yield* failWith(outcome.reason, outcome.detail);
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
          const check = await session.page.evaluate<WaitCheckPayload>(checkScript);
          if (check.matched) {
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
      session.viewedAtMs = Date.now();
      return yield* runBrowser(() => session.page.screenshot());
    });

    /** A JPEG for watching along. It never counts as viewing, so the tab still closes on time. */
    const glance = Effect.fn("PreviewService.glance")(function* (tabId: PreviewTabId) {
      const { page } = yield* getSession(tabId, false);
      return yield* runBrowser(() => page.screenshot({ jpegQuality: 70 }));
    });

    return PreviewService.of({
      reapIdle,
      listTabs,
      getTab,
      openTab,
      closeTab,
      navigate,
      history,
      resize,
      setAppearance,
      snapshot,
      performAction,
      evaluate,
      waitFor,
      captureScreenshot,
      glance,
    });
  });

export const layer = (engine?: CdpBrowserEngine) => Layer.effect(PreviewService, make(engine));
