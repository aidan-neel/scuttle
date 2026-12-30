import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  PreviewSnapshot,
  PreviewTab,
  type ServerPushEvent,
  type ThreadTurn,
} from "@scuttle/contracts";
import { PreviewTabId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import {
  dispatchPreviewMcpTool,
  PREVIEW_MCP_TOOL_NAMES,
  PREVIEW_MCP_TOOLS,
} from "../../src/mcp/previewMcpTools.ts";
import { handlePreviewApiRequest } from "../../src/previewRoutes.ts";
import { CdpBrowserEngine } from "../../src/services/browser/CdpBrowserEngine.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as PreviewService from "../../src/services/PreviewService.ts";
import { MODEL } from "../support/threadOrchestrationHarness.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "../support/chromium.ts";
import { removeDir } from "../support/removeDir.ts";

const decodeTab = Schema.decodeUnknownSync(PreviewTab);
const decodeSnapshot = Schema.decodeUnknownSync(PreviewSnapshot);
const decodeEvalResult = Schema.decodeUnknownSync(Schema.Struct({ value: Schema.Unknown }));
const decodeCloseResult = Schema.decodeUnknownSync(
  Schema.Struct({ closed: Schema.Boolean, tabId: Schema.String }),
);

const TEST_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Preview Test Page</title>
    <style>
      body { font-family: sans-serif; background: #ffffff; color: #111111; min-height: 1800px; }
      @media (prefers-color-scheme: dark) {
        body { background: #0d1117; color: #f0f6fc; }
      }
    </style>
  </head>
  <body>
    <h1>Scuttle Preview Fixture</h1>
    <label for="name-input">Name</label>
    <input id="name-input" type="text" placeholder="Enter your name" />
    <button id="greet-btn" type="button">Greet</button>
    <button id="error-btn" type="button">Trigger Errors</button>
    <p id="greeting">Waiting</p>
    <script>
      document.getElementById("greet-btn").addEventListener("click", () => {
        const val = document.getElementById("name-input").value || "World";
        document.getElementById("greeting").textContent = "Hello, " + val + "!";
      });
      document.getElementById("error-btn").addEventListener("click", () => {
        console.error("Preview console boom");
        fetch("/missing-endpoint").catch(() => {});
      });
    </script>
  </body>
</html>`;

const SECOND_HTML = `<!doctype html>
<html>
  <head><title>Second Route</title></head>
  <body><main id="second-view">Arrived at second page</main></body>
</html>`;

const makeTurn = (threadId: ThreadId, status: ThreadTurn["status"]): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId,
  userMessage: "",
  assistantMessage: "",
  thinkingText: "",
  status,
  startedAt: "2026-12-23T00:00:00.000Z",
  modelSelection: MODEL,
  activities: [],
  approvals: [],
});

describe("PreviewService integration", () => {
  let server: ReturnType<typeof Bun.serve>;
  let port = 0;
  let engine: CdpBrowserEngine;
  let previewLayer: Layer.Layer<PreviewService.PreviewService | EventBus.EventBus>;
  let tmpDir: string;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/" || url.pathname === "/app") {
          return new Response(TEST_HTML, {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        if (url.pathname === "/second") {
          return new Response(SECOND_HTML, {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response("Not Found", { status: 404, statusText: "Not Found" });
      },
    });
    port = server.port ?? 0;
    engine = new CdpBrowserEngine();
    const busLayer = EventBus.layer;
    const svcLayer = PreviewService.layer(engine).pipe(Layer.provide(busLayer));
    previewLayer = Layer.mergeAll(busLayer, svcLayer);
    tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-preview-test-"));
  });

  afterAll(async () => {
    server.stop(true);
    await engine.dispose();
    removeDir(tmpDir);
  });

  it(
    "reaps idle sessions, recycles only the sampled browser and launches again",
    async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const preview = yield* PreviewService.PreviewService;
          const first = yield* preview.openTab({});
          yield* preview.reapIdle(0);
          expect((yield* preview.listTabs()).map((tab) => tab.id)).toEqual([first.id]);
          yield* preview.reapIdle(Number.MAX_SAFE_INTEGER);
          expect(yield* preview.listTabs()).toEqual([]);
          yield* preview.openTab({});
          const pid = engine.browserPid;
          if (pid === null) throw new Error("Missing Chromium process");
          yield* Effect.promise(() => engine.recycle(pid));
          expect(engine.browserPid).toBeNull();
          const next = yield* preview.openTab({});
          yield* Effect.promise(() => engine.recycle(pid));
          expect(engine.browserPid).not.toBeNull();
          expect((yield* preview.listTabs()).map((tab) => tab.id)).toEqual([next.id]);
          yield* preview.closeTab(next.id);
        }).pipe(Effect.provide(previewLayer)),
      );
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  it(
    "closes a turn's own tabs when it ends, even glanced-at ones, but not kept, user, or viewed ones",
    async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const bus = yield* EventBus.EventBus;
          const preview = yield* PreviewService.PreviewService;
          const threadId = ThreadId.make("thread-turn-end");
          const ended = yield* preview.openTab({ threadId }, "turn");
          const viewed = yield* preview.openTab({ threadId }, "turn");
          const kept = yield* preview.openTab({ threadId }, "kept");
          const byUser = yield* preview.openTab({ threadId });
          const otherThread = yield* preview.openTab(
            { threadId: ThreadId.make("thread-other") },
            "turn",
          );
          yield* preview.captureScreenshot(viewed.id);
          const glance = yield* preview.glance(ended.id);
          expect(glance.subarray(0, 3)).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
          const closed = new Promise<string>((resolve) => {
            bus.subscribe((event) => {
              if (event.kind === "preview.closed") resolve(event.tabId);
            });
          });

          bus.publishSync({ kind: "turn.upserted", turn: makeTurn(threadId, "running") });
          expect(yield* preview.listTabs(threadId)).toHaveLength(4);
          bus.publishSync({ kind: "turn.upserted", turn: makeTurn(threadId, "completed") });

          expect(yield* Effect.promise(() => closed)).toBe(ended.id);
          const open = (yield* preview.listTabs()).map((tab) => tab.id);
          expect(open).toEqual([viewed.id, kept.id, byUser.id, otherThread.id]);
          yield* preview.reapIdle(Number.MAX_SAFE_INTEGER);
        }).pipe(Effect.provide(previewLayer)),
      );
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  it(
    "opens, snapshots, interacts, resizes, toggles dark mode, captures diagnostics & PNG, and closes cleanly",
    async () => {
      const events: Array<ServerPushEvent> = [];
      const screenshotPath = NodePath.join(tmpDir, "snap.png");

      await Effect.runPromise(
        Effect.gen(function* () {
          const bus = yield* EventBus.EventBus;
          const preview = yield* PreviewService.PreviewService;
          const unsubscribe = bus.subscribe((ev) => {
            events.push(ev);
          });

          try {
            const threadId = ThreadId.make("thread-preview-1");
            const opened = yield* preview.openTab({ threadId, port, path: "/app" });
            expect(opened.url).toBe(`http://127.0.0.1:${port}/app`);
            expect(opened.title).toBe("Preview Test Page");
            expect(opened.width).toBe(1440);
            expect(opened.height).toBe(900);
            expect(opened.colorScheme).toBe("system");

            const snap1 = yield* preview.snapshot(opened.id);
            expect(snap1.text).toContain("Scuttle Preview Fixture");
            const nameNode = snap1.elements.find((el) => el.name === "Name");
            const greetNode = snap1.elements.find((el) => el.name === "Greet");
            const errorNode = snap1.elements.find((el) => el.name === "Trigger Errors");
            expect(nameNode).toBeDefined();
            expect(greetNode).toBeDefined();
            expect(errorNode).toBeDefined();

            yield* preview.performAction(opened.id, {
              kind: "fill",
              locator: `aria-ref=${nameNode!.ref}`,
              value: "Scuttle",
            });
            yield* preview.performAction(opened.id, {
              kind: "click",
              locator: `aria-ref=${greetNode!.ref}`,
            });

            const greeted = yield* preview.evaluate(opened.id, {
              expression: "document.getElementById('greeting').textContent",
            });
            expect(greeted.value).toBe("Hello, Scuttle!");

            const resized = yield* preview.resize(opened.id, { preset: "iphone-14-pro" });
            expect(resized.width).toBe(393);
            expect(resized.height).toBe(852);
            expect(resized.mobile).toBe(true);
            expect(resized.preset).toBe("iphone-14-pro");

            const darkTab = yield* preview.setAppearance(opened.id, { colorScheme: "dark" });
            expect(darkTab.colorScheme).toBe("dark");
            const isDarkMedia = yield* preview.evaluate(opened.id, {
              expression: "window.matchMedia('(prefers-color-scheme: dark)').matches",
            });
            expect(isDarkMedia.value).toBe(true);

            yield* preview.performAction(opened.id, {
              kind: "click",
              locator: `aria-ref=${errorNode!.ref}`,
            });
            yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 250)));

            const snap2 = yield* preview.snapshot(opened.id, {
              includeImage: true,
              savePath: screenshotPath,
            });
            expect(snap2.screenshotBase64).toBeDefined();
            expect(snap2.screenshotBase64!.length).toBeGreaterThan(100);
            expect(snap2.screenshotPath).toBe(screenshotPath);
            expect(NodeFS.existsSync(screenshotPath)).toBe(true);
            const pngBytes = yield* preview.captureScreenshot(opened.id);
            expect(pngBytes.subarray(0, 4)).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));

            expect(snap2.consoleErrors.some((e) => e.text.includes("Preview console boom"))).toBe(
              true,
            );
            expect(
              snap2.networkErrors.some(
                (e) => e.status === 404 && e.url.includes("/missing-endpoint"),
              ),
            ).toBe(true);

            yield* preview.navigate(opened.id, { url: `127.0.0.1:${port}/second` });
            const waited = yield* preview.waitFor(opened.id, {
              selector: "#second-view",
              text: "Arrived at second page",
              urlIncludes: "/second",
              timeoutMs: 5000,
            });
            expect(waited.title).toBe("Second Route");

            yield* preview.closeTab(opened.id);
            expect(yield* preview.listTabs(threadId)).toHaveLength(0);
            expect(events.some((ev) => ev.kind === "preview.updated")).toBe(true);
            expect(
              events.some((ev) => ev.kind === "preview.closed" && ev.tabId === opened.id),
            ).toBe(true);
          } finally {
            unsubscribe();
          }
        }).pipe(Effect.provide(previewLayer)),
      );
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );

  it(
    "handles HTTP preview routes and MCP preview tools",
    async () => {
      expect(PREVIEW_MCP_TOOLS.length).toBe(14);
      expect(PREVIEW_MCP_TOOL_NAMES).toContain("scuttle_preview_open");
      expect(PREVIEW_MCP_TOOL_NAMES).toContain("scuttle_preview_snapshot");

      await Effect.runPromise(
        Effect.gen(function* () {
          const preview = yield* PreviewService.PreviewService;
          const ctx: McpSessionContext = {
            threadId: "thread-mcp-1",
            projectId: "proj-1",
            createdAt: Date.now(),
            lastSeenAt: Date.now(),
          };

          const openRes = yield* handlePreviewApiRequest(
            new Request("http://127.0.0.1/api/preview/tabs", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ threadId: "thread-http-1", port, path: "/app" }),
            }),
            new URL("http://127.0.0.1/api/preview/tabs"),
          );
          expect(openRes?.status).toBe(201);
          const httpTab = decodeTab(yield* Effect.promise(() => openRes!.json()));
          expect(httpTab.url).toBe(`http://127.0.0.1:${port}/app`);

          const pngRes = yield* handlePreviewApiRequest(
            new Request(`http://127.0.0.1/api/preview/tabs/${httpTab.id}/screenshot`, {
              method: "GET",
            }),
            new URL(`http://127.0.0.1/api/preview/tabs/${httpTab.id}/screenshot`),
          );
          expect(pngRes?.status).toBe(200);
          expect(pngRes?.headers.get("Content-Type")).toBe("image/png");
          expect(pngRes?.headers.get("Cache-Control")).toBe("no-store");

          const snapRes = yield* handlePreviewApiRequest(
            new Request(`http://127.0.0.1/api/preview/tabs/${httpTab.id}/snapshot`, {
              method: "POST",
            }),
            new URL(`http://127.0.0.1/api/preview/tabs/${httpTab.id}/snapshot`),
          );
          expect(snapRes?.status).toBe(200);

          const delRes = yield* handlePreviewApiRequest(
            new Request(`http://127.0.0.1/api/preview/tabs/${httpTab.id}`, { method: "DELETE" }),
            new URL(`http://127.0.0.1/api/preview/tabs/${httpTab.id}`),
          );
          expect(delRes?.status).toBe(204);

          const mcpTab = decodeTab(
            yield* Effect.promise(() =>
              dispatchPreviewMcpTool(
                "scuttle_preview_open",
                { port, path: "/app", preset: "laptop" },
                ctx,
                preview,
              ),
            ),
          );
          expect(mcpTab.width).toBe(1280);

          const mcpSnap = decodeSnapshot(
            yield* Effect.promise(() =>
              dispatchPreviewMcpTool(
                "scuttle_preview_snapshot",
                { tabId: mcpTab.id },
                ctx,
                preview,
              ),
            ),
          );
          const greetRef = mcpSnap.elements.find((e) => e.name === "Greet")?.ref;
          expect(greetRef).toBeDefined();

          yield* Effect.promise(() =>
            dispatchPreviewMcpTool(
              "scuttle_preview_click",
              { tabId: mcpTab.id, locator: `aria-ref=${greetRef}` },
              ctx,
              preview,
            ),
          );
          const evalResult = decodeEvalResult(
            yield* Effect.promise(() =>
              dispatchPreviewMcpTool(
                "scuttle_preview_evaluate",
                { tabId: mcpTab.id, expression: "document.getElementById('greeting').textContent" },
                ctx,
                preview,
              ),
            ),
          );
          expect(evalResult.value).toBe("Hello, World!");

          const closed = decodeCloseResult(
            yield* Effect.promise(() =>
              dispatchPreviewMcpTool("scuttle_preview_close", { tabId: mcpTab.id }, ctx, preview),
            ),
          );
          expect(closed.closed).toBe(true);
          expect(yield* preview.listTabs(ThreadId.make(ctx.threadId))).toHaveLength(0);
          expect(PreviewTabId.make(httpTab.id)).toBe(httpTab.id);
        }).pipe(Effect.provide(previewLayer)),
      );
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );
});
