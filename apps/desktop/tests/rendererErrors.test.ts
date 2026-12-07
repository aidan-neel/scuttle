import { describe, expect, it, mock } from "bun:test";
import { buildDesktopBridgePreload } from "../src/bun/bridgePreload.ts";
import { parseHostCommand } from "../src/bun/hostCommand.ts";
import type { WindowControlsHost } from "../src/bun/windowControls.ts";

const hostEventListeners: Record<string, Array<(event: unknown) => void>> = {};

mock.module("electrobun/bun", () => ({
  default: {
    events: {
      on: (event: string, listener: (event: unknown) => void) => {
        hostEventListeners[event] ??= [];
        hostEventListeners[event].push(listener);
      },
    },
  },
  Screen: { getAllDisplays: () => [], getPrimaryDisplay: () => undefined },
  Utils: { openExternal: () => {} },
}));

const { attachWindowControls } = await import("../src/bun/windowControls.ts");

const report = {
  source: "error",
  message: "Cannot read properties of undefined",
  stack: "TypeError: Cannot read properties of undefined\n    at App",
  url: "http://127.0.0.1:4312/projects",
} as const;

describe("renderer error reports", () => {
  it("parses a bounded renderer.error command and rejects malformed ones", () => {
    expect(parseHostCommand({ kind: "renderer.error", report })).toEqual({
      kind: "renderer.error",
      report,
    });
    expect(
      parseHostCommand({ kind: "renderer.error", report: { ...report, source: "other" } }),
    ).toBeNull();
    expect(
      parseHostCommand({
        kind: "renderer.error",
        report: { ...report, message: "x".repeat(8_001) },
      }),
    ).toBeNull();
  });

  it("forwards uncaught renderer errors and rejections from the preload, at most 20 a minute", () => {
    const sent: unknown[] = [];
    const handlers: Record<string, (event: unknown) => void> = {};
    const win = {
      __electrobunSendToHost: (message: unknown) => sent.push(message),
      addEventListener: (name: string, handler: (event: unknown) => void) => {
        handlers[name] = handler;
      },
      location: {
        href: "http://127.0.0.1:4312/projects?token=abc#x",
        origin: "http://127.0.0.1:4312",
        pathname: "/projects",
      },
    };
    new Function(
      "window",
      buildDesktopBridgePreload({ platform: "win32", appVersion: "1.0.0", serverUrl: "" }),
    )(win);

    handlers.error!({ error: new TypeError("boom"), message: "Uncaught TypeError: boom" });
    handlers.unhandledrejection!({ reason: "plain reason" });
    for (let index = 0; index < 30; index += 1) handlers.error!({ error: null, message: "spam" });

    const reports = sent.filter(
      (message): message is { kind: string; report: Record<string, unknown> } =>
        (message as { kind?: string }).kind === "renderer.error",
    );
    expect(reports).toHaveLength(20);
    expect(reports[0]!.report).toMatchObject({
      source: "error",
      message: "boom",
      url: "http://127.0.0.1:4312/projects",
    });
    expect(String(reports[0]!.report.stack)).toContain("TypeError: boom");
    expect(reports[1]!.report).toEqual({
      source: "unhandledrejection",
      message: "plain reason",
      stack: null,
      url: "http://127.0.0.1:4312/projects",
    });
    expect(parseHostCommand(reports[0])).not.toBeNull();
  });

  it("logs a failing host command instead of crashing the main process, and forwards renderer errors", () => {
    const failures: Array<{ kind: string; error: unknown }> = [];
    const rendererErrors: unknown[] = [];
    const host: WindowControlsHost = {
      ptr: null,
      webviewId: 91,
      isMaximized: () => false,
      isFullScreen: () => false,
      maximize: () => {},
      unmaximize: () => {},
      minimize: () => {
        throw new Error("window handle is gone");
      },
      requestClose: () => {},
      getFrame: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      on: () => {},
    };

    attachWindowControls(host, {
      onHostCommandError: (kind, error) => failures.push({ kind, error }),
      onRendererError: (next) => rendererErrors.push(next),
    });
    const send = (detail: unknown) => {
      for (const listener of hostEventListeners["host-message-91"] ?? [])
        listener({ data: { detail } });
    };

    expect(() => send({ kind: "window.minimize" })).not.toThrow();
    send({ kind: "renderer.error", report });

    expect(failures).toHaveLength(1);
    expect(failures[0]!.kind).toBe("window.minimize");
    expect(String(failures[0]!.error)).toContain("window handle is gone");
    expect(rendererErrors).toEqual([report]);
  });
});
