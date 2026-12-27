import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { PreviewSnapshot, PreviewTab } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { dispatchPreviewMcpTool } from "../../src/mcp/previewMcpTools.ts";
import { CdpBrowserEngine } from "../../src/services/browser/CdpBrowserEngine.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as PreviewService from "../../src/services/PreviewService.ts";
import { CHROMIUM_TEST_TIMEOUT_MS } from "../support/chromium.ts";
import { removeDir } from "../support/removeDir.ts";

const decodeTab = Schema.decodeUnknownSync(PreviewTab);
const decodeSnapshot = Schema.decodeUnknownSync(PreviewSnapshot);
const decodeValue = Schema.decodeUnknownSync(Schema.Struct({ value: Schema.Unknown }));

const HOME_HTML = `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Toolkit Home</title></head>
  <body style="margin:0;font-family:sans-serif">
    <form id="search-form">
      <label for="query">Query</label>
      <input id="query" type="text" />
    </form>
    <p id="submitted">Nothing yet</p>
    <button id="count" type="button">Count</button>
    <p id="clicks">0</p>
    <a href="#details">Jump to details</a>
    <a href="/second">Second page</a>
    <div id="log" style="height:120px;overflow:auto"><div style="height:2000px">Log</div></div>
    <div style="height:3000px">Spacer</div>
    <footer id="details">Details footer</footer>
    <script>
      console.error("toolkit boot error");
      document.getElementById("search-form").addEventListener("submit", (event) => {
        event.preventDefault();
        document.getElementById("submitted").textContent = "Submitted " + document.getElementById("query").value;
      });
      document.getElementById("count").addEventListener("click", () => {
        const clicks = document.getElementById("clicks");
        clicks.textContent = String(Number(clicks.textContent) + 1);
      });
    </script>
  </body>
</html>`;

const SECOND_HTML = `<!doctype html>
<html><head><title>Toolkit Second</title></head><body><main>Second page</main></body></html>`;

const html = (body: string) =>
  new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });

const SESSION: McpSessionContext = {
  threadId: "thread-browser-toolkit",
  projectId: "project-browser-toolkit",
  createdAt: 0,
  lastSeenAt: 0,
};

describe("browser MCP toolkit against real Chromium", () => {
  let server: ReturnType<typeof Bun.serve>;
  let closedPort = 0;
  let engine: CdpBrowserEngine;
  let previewLayer: Layer.Layer<PreviewService.PreviewService | EventBus.EventBus>;
  let tmpDir: string;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => {
        const { pathname } = new URL(req.url);
        if (pathname === "/") return html(HOME_HTML);
        if (pathname === "/second") return html(SECOND_HTML);
        return new Response("Not Found", { status: 404 });
      },
    });
    const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
    closedPort = probe.port ?? 0;
    probe.stop(true);
    engine = new CdpBrowserEngine();
    previewLayer = Layer.mergeAll(
      EventBus.layer,
      PreviewService.layer(engine).pipe(Layer.provide(EventBus.layer)),
    );
    tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-browser-toolkit-"));
  });

  afterAll(async () => {
    server.stop(true);
    await engine.dispose();
    removeDir(tmpDir);
  });

  it(
    "opens, snapshots, fills, types, presses keys, clicks, scrolls, navigates, walks history, and closes",
    async () => {
      const screenshotPath = NodePath.join(tmpDir, "home.png");

      await Effect.runPromise(
        Effect.gen(function* () {
          const preview = yield* PreviewService.PreviewService;
          const call = (name: string, args: Record<string, unknown>) =>
            Effect.promise(() => dispatchPreviewMcpTool(name, args, SESSION, preview));
          const failure = (name: string, args: Record<string, unknown>) =>
            Effect.promise(() =>
              dispatchPreviewMcpTool(name, args, SESSION, preview).then(
                () => "resolved",
                (error: Error) => error.message,
              ),
            );
          const evaluate = (tabId: string, expression: string) =>
            call("scuttle_preview_evaluate", { tabId, expression }).pipe(
              Effect.map((result) => decodeValue(result).value),
            );

          const tab = decodeTab(
            yield* call("scuttle_preview_open", { url: `localhost:${server.port}` }),
          );
          expect(tab.url).toBe(`http://localhost:${server.port}/`);
          expect(tab.title).toBe("Toolkit Home");

          const snapshot = decodeSnapshot(
            yield* call("scuttle_preview_snapshot", {
              tabId: tab.id,
              includeImage: true,
              savePath: screenshotPath,
            }),
          );
          expect(snapshot.text).toContain("Details footer");
          expect(snapshot.consoleErrors.map((entry) => entry.text)).toContain("toolkit boot error");
          expect(snapshot.screenshotBase64?.length).toBeGreaterThan(100);
          expect(NodeFS.readFileSync(screenshotPath).subarray(0, 4)).toEqual(
            Buffer.from([0x89, 0x50, 0x4e, 0x47]),
          );
          const ref = (name: string) => {
            const element = snapshot.elements.find((el) => el.name === name);
            expect(element).toBeDefined();
            return `aria-ref=${element!.ref}`;
          };

          yield* call("scuttle_preview_fill", {
            tabId: tab.id,
            locator: ref("Query"),
            value: "Ada",
          });
          yield* call("scuttle_preview_press_key", { tabId: tab.id, text: " Lovelace" });
          yield* call("scuttle_preview_press_key", { tabId: tab.id, key: "Backspace" });
          yield* call("scuttle_preview_press_key", { tabId: tab.id, text: "e" });
          yield* call("scuttle_preview_press_key", { tabId: tab.id, key: "Enter" });
          expect(yield* evaluate(tab.id, "document.getElementById('submitted').textContent")).toBe(
            "Submitted Ada Lovelace",
          );

          yield* call("scuttle_preview_click", { tabId: tab.id, locator: ref("Count") });
          yield* call("scuttle_preview_click", { tabId: tab.id, selector: "#count" });
          expect(yield* evaluate(tab.id, "document.getElementById('clicks').textContent")).toBe(
            "2",
          );

          yield* call("scuttle_preview_scroll", { tabId: tab.id, to: "top" });
          yield* call("scuttle_preview_scroll", { tabId: tab.id, deltaY: 600 });
          expect(yield* evaluate(tab.id, "Math.round(window.scrollY)")).toBe(600);
          yield* call("scuttle_preview_scroll", { tabId: tab.id, to: "bottom" });
          expect(
            yield* evaluate(
              tab.id,
              "Math.abs(window.scrollY + innerHeight - document.documentElement.scrollHeight) < 2",
            ),
          ).toBe(true);
          yield* call("scuttle_preview_scroll", { tabId: tab.id, to: "top" });
          expect(yield* evaluate(tab.id, "window.scrollY")).toBe(0);
          yield* call("scuttle_preview_scroll", { tabId: tab.id, selector: "#details" });
          expect(
            yield* evaluate(
              tab.id,
              "(() => { const r = document.getElementById('details').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()",
            ),
          ).toBe(true);
          yield* call("scuttle_preview_scroll", { tabId: tab.id, selector: "#log", deltaY: 300 });
          expect(yield* evaluate(tab.id, "document.getElementById('log').scrollTop")).toBe(300);

          yield* call("scuttle_preview_click", { tabId: tab.id, locator: ref("Jump to details") });
          expect(yield* evaluate(tab.id, "location.hash")).toBe("#details");
          const startedSameDocumentBack = Date.now();
          const sameDocumentBack = decodeTab(
            yield* call("scuttle_preview_history", { tabId: tab.id, action: "back" }),
          );
          expect(Date.now() - startedSameDocumentBack).toBeLessThan(5_000);
          expect(sameDocumentBack.url).toBe(`http://localhost:${server.port}/`);

          const second = decodeTab(
            yield* call("scuttle_preview_navigate", {
              tabId: tab.id,
              port: server.port,
              path: "second",
            }),
          );
          expect(second.url).toBe(`http://127.0.0.1:${server.port}/second`);
          expect(second.title).toBe("Toolkit Second");

          const back = decodeTab(
            yield* call("scuttle_preview_history", { tabId: tab.id, action: "back" }),
          );
          expect(back.title).toBe("Toolkit Home");
          const forward = decodeTab(
            yield* call("scuttle_preview_history", { tabId: tab.id, action: "forward" }),
          );
          expect(forward.title).toBe("Toolkit Second");
          const reloaded = decodeTab(
            yield* call("scuttle_preview_history", { tabId: tab.id, action: "reload" }),
          );
          expect(reloaded.url).toBe(`http://127.0.0.1:${server.port}/second`);
          expect(
            yield* failure("scuttle_preview_history", { tabId: tab.id, action: "forward" }),
          ).toContain("has no forward history entry");

          expect(
            yield* failure("scuttle_preview_navigate", { tabId: tab.id, port: closedPort }),
          ).toContain("net::ERR_CONNECTION_REFUSED");
          expect(
            yield* failure("scuttle_preview_open", { url: `localhost:${closedPort}` }),
          ).toContain("Could not load");
          expect(yield* failure("scuttle_preview_open", { url: "ftp://example.com" })).toContain(
            "Unsupported preview URL protocol",
          );
          const threadTabs = yield* preview.listTabs(ThreadId.make(SESSION.threadId));
          expect(threadTabs.map((open) => open.id)).toEqual([tab.id]);

          yield* call("scuttle_preview_close", { tabId: tab.id });
          expect(yield* preview.listTabs(ThreadId.make(SESSION.threadId))).toHaveLength(0);
        }).pipe(Effect.provide(previewLayer)),
      );
    },
    CHROMIUM_TEST_TIMEOUT_MS,
  );
});
