import { describe, expect, it } from "bun:test";
import { attachNewWindowOpen, classifyNewWindowOpen } from "../src/bun/newWindowOpen.ts";

const APP_URL = "http://127.0.0.1:4312/";

const cmdClick = (url: string) => ({
  data: { detail: { url, isCmdClick: true, isSPANavigation: false } },
});

const attachFake = (appUrl = APP_URL) => {
  const listeners = new Map<string, (event: unknown) => void>();
  const opened: string[] = [];
  const scripts: string[] = [];
  attachNewWindowOpen({
    window: { webviewId: 7, webview: { executeJavascript: (code) => scripts.push(code) } },
    appUrl: () => appUrl,
    subscribe: (eventName, listener) => listeners.set(eventName, listener),
    openExternal: (url) => opened.push(url),
  });

  const emit = (event: unknown) => listeners.get("new-window-open-7")?.(event);

  return { listeners, opened, scripts, emit };
};

describe("classifyNewWindowOpen", () => {
  it("sends external http and https cmd-clicks to the OS browser", () => {
    expect(classifyNewWindowOpen(cmdClick("https://example.com/a?b=1"), APP_URL)).toEqual({
      kind: "external",
      url: "https://example.com/a?b=1",
    });
    expect(classifyNewWindowOpen(cmdClick("http://127.0.0.1:8765/x"), APP_URL)).toEqual({
      kind: "external",
      url: "http://127.0.0.1:8765/x",
    });
  });

  it("accepts a raw URL string detail from native window opens", () => {
    expect(classifyNewWindowOpen({ data: { detail: "https://example.com/" } }, APP_URL)).toEqual({
      kind: "external",
      url: "https://example.com/",
    });
  });

  it("ignores unsafe schemes", () => {
    for (const url of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "mailto:someone@example.com",
    ]) {
      expect(classifyNewWindowOpen(cmdClick(url), APP_URL)).toEqual({ kind: "ignored" });
    }
  });

  it("ignores unsafe schemes when the app runs from views://", () => {
    const viewsApp = "views://mainview/index.html";
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"]) {
      expect(classifyNewWindowOpen(cmdClick(url), viewsApp)).toEqual({ kind: "ignored" });
    }
  });

  it("navigates in place for links into the app itself", () => {
    expect(
      classifyNewWindowOpen(cmdClick("http://127.0.0.1:4312/settings/general"), APP_URL),
    ).toEqual({ kind: "in-app", href: "/settings/general" });
    expect(
      classifyNewWindowOpen(cmdClick("http://127.0.0.1:4312/issues?issue=SCUT-1#top"), APP_URL),
    ).toEqual({ kind: "in-app", href: "/issues?issue=SCUT-1#top" });
  });

  it("maps hash routes when the app runs from views://", () => {
    expect(
      classifyNewWindowOpen(
        cmdClick("views://mainview/index.html#/settings/general"),
        "views://mainview/index.html",
      ),
    ).toEqual({ kind: "in-app", href: "/settings/general" });
  });

  it("treats another port on the same host as external", () => {
    expect(classifyNewWindowOpen(cmdClick("http://127.0.0.1:5173/"), APP_URL)).toEqual({
      kind: "external",
      url: "http://127.0.0.1:5173/",
    });
  });

  it("drops router pushes that Electrobun swallowed while cmd was held", () => {
    const spaPush = {
      data: {
        detail: {
          url: "http://127.0.0.1:4312/settings/general",
          isCmdClick: true,
          isSPANavigation: true,
        },
      },
    };
    expect(classifyNewWindowOpen(spaPush, APP_URL)).toEqual({ kind: "ignored" });
  });

  it("ignores malformed events", () => {
    for (const event of [
      null,
      "https://example.com",
      { data: null },
      { data: { detail: 42 } },
      { data: { detail: { href: "https://example.com" } } },
      { data: { detail: "not a url" } },
    ]) {
      expect(classifyNewWindowOpen(event, APP_URL)).toEqual({ kind: "ignored" });
    }
  });
});

describe("attachNewWindowOpen", () => {
  it("subscribes only to the main webview's event", () => {
    const { listeners } = attachFake();
    expect([...listeners.keys()]).toEqual(["new-window-open-7"]);
  });

  it("opens an external link once and never navigates the webview", () => {
    const { opened, scripts, emit } = attachFake();
    emit(cmdClick("https://example.com/docs"));
    expect(opened).toEqual(["https://example.com/docs"]);
    expect(scripts).toEqual([]);
  });

  it("asks the web app to navigate for app links without opening a browser", () => {
    const { opened, scripts, emit } = attachFake();
    emit(cmdClick("http://127.0.0.1:4312/settings/general"));
    expect(opened).toEqual([]);
    expect(scripts).toEqual([
      'window.__scuttleDesktopEmit?.({"kind":"navigate","href":"/settings/general"});',
    ]);
  });

  it("does nothing for unsafe schemes and swallowed router pushes", () => {
    const { opened, scripts, emit } = attachFake();
    emit(cmdClick("javascript:alert(1)"));
    emit({
      data: { detail: { url: "http://127.0.0.1:4312/settings", isSPANavigation: true } },
    });
    expect(opened).toEqual([]);
    expect(scripts).toEqual([]);
  });

  it("reads the app URL at event time so a backend switch is respected", () => {
    let appUrl = APP_URL;
    const listeners = new Map<string, (event: unknown) => void>();
    const scripts: string[] = [];
    attachNewWindowOpen({
      window: { webviewId: 3, webview: { executeJavascript: (code) => scripts.push(code) } },
      appUrl: () => appUrl,
      subscribe: (eventName, listener) => listeners.set(eventName, listener),
      openExternal: () => {
        throw new Error("app links must not open the OS browser");
      },
    });

    appUrl = "http://127.0.0.1:9000/";
    listeners.get("new-window-open-3")?.(cmdClick("http://127.0.0.1:9000/settings"));
    expect(scripts).toEqual([
      'window.__scuttleDesktopEmit?.({"kind":"navigate","href":"/settings"});',
    ]);
  });
});
