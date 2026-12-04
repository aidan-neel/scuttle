import type { Pointer } from "bun:ffi";
import { describe, expect, it } from "bun:test";
import {
  focusWebViewIfWindowUnfocused,
  installWebViewFocusOnLoad,
  type NativeResponderChain,
  type WebViewFocusHost,
} from "../src/bun/webviewFocus.ts";

const WINDOW = 0x1000 as Pointer;
const WEBVIEW_WRAPPER = 0x2000 as Pointer;
const WK_WEBVIEW = 0x3000 as Pointer;
const OTHER_VIEW = 0x4000 as Pointer;

const createHost = (pointers: {
  readonly window: Pointer | null;
  readonly webview: Pointer | null;
}) => {
  const domReadyListeners: Array<() => void> = [];
  const host: WebViewFocusHost = {
    ptr: pointers.window,
    webview: {
      ptr: pointers.webview,
      on: (_event, listener) => {
        domReadyListeners.push(listener);
      },
    },
  };

  return { host, fireDomReady: () => domReadyListeners.forEach((listener) => listener()) };
};

const createChain = (state: {
  readonly firstResponder: Pointer | null;
  readonly nativeView: Pointer | null;
}) => {
  const focused: Array<[Pointer, Pointer]> = [];
  const chain: NativeResponderChain = {
    firstResponderOf: () => state.firstResponder,
    nativeViewOf: (webviewPtr) => (webviewPtr === WEBVIEW_WRAPPER ? state.nativeView : null),
    makeFirstResponderOnMainThread: (windowPtr, viewPtr) => {
      focused.push([windowPtr, viewPtr]);
    },
  };

  return { chain, focused };
};

describe("focusWebViewIfWindowUnfocused", () => {
  it("makes the web view first responder when the window itself holds focus", () => {
    const { host } = createHost({ window: WINDOW, webview: WEBVIEW_WRAPPER });
    const { chain, focused } = createChain({ firstResponder: WINDOW, nativeView: WK_WEBVIEW });

    expect(focusWebViewIfWindowUnfocused(host, chain)).toBe(true);
    expect(focused).toEqual([[WINDOW, WK_WEBVIEW]]);
  });

  it("leaves focus alone when another view in the window already has it", () => {
    const { host } = createHost({ window: WINDOW, webview: WEBVIEW_WRAPPER });
    const { chain, focused } = createChain({ firstResponder: OTHER_VIEW, nativeView: WK_WEBVIEW });

    expect(focusWebViewIfWindowUnfocused(host, chain)).toBe(false);
    expect(focused).toEqual([]);
  });

  it("does nothing when the window or web view pointer is gone", () => {
    const { chain, focused } = createChain({ firstResponder: WINDOW, nativeView: WK_WEBVIEW });

    expect(
      focusWebViewIfWindowUnfocused(
        createHost({ window: null, webview: WEBVIEW_WRAPPER }).host,
        chain,
      ),
    ).toBe(false);
    expect(
      focusWebViewIfWindowUnfocused(createHost({ window: WINDOW, webview: null }).host, chain),
    ).toBe(false);
    expect(focused).toEqual([]);
  });

  it("does nothing when the web view has no native view yet", () => {
    const { host } = createHost({ window: WINDOW, webview: WEBVIEW_WRAPPER });
    const { chain, focused } = createChain({ firstResponder: WINDOW, nativeView: null });

    expect(focusWebViewIfWindowUnfocused(host, chain)).toBe(false);
    expect(focused).toEqual([]);
  });
});

describe("installWebViewFocusOnLoad", () => {
  it("focuses the web view on macOS once the page is ready", () => {
    const { host, fireDomReady } = createHost({ window: WINDOW, webview: WEBVIEW_WRAPPER });
    const { chain, focused } = createChain({ firstResponder: WINDOW, nativeView: WK_WEBVIEW });

    expect(
      installWebViewFocusOnLoad({ platform: "darwin", host, loadResponderChain: () => chain }),
    ).toBe(true);
    expect(focused).toEqual([]);

    fireDomReady();

    expect(focused).toEqual([[WINDOW, WK_WEBVIEW]]);
  });

  it("skips other platforms without loading the Objective-C runtime", () => {
    for (const platform of ["win32", "linux"] as const) {
      const { host, fireDomReady } = createHost({ window: WINDOW, webview: WEBVIEW_WRAPPER });
      let loaded = false;
      const installed = installWebViewFocusOnLoad({
        platform,
        host,
        loadResponderChain: () => {
          loaded = true;
          return createChain({ firstResponder: WINDOW, nativeView: WK_WEBVIEW }).chain;
        },
      });

      fireDomReady();

      expect(installed).toBe(false);
      expect(loaded).toBe(false);
    }
  });
});
