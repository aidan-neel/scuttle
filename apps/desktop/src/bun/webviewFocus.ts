import { dlopen, FFIType, type Pointer } from "bun:ffi";

type NativeHandle = Pointer | bigint;

export interface NativeResponderChain {
  readonly firstResponderOf: (windowPtr: Pointer) => NativeHandle | null;
  readonly nativeViewOf: (webviewPtr: Pointer) => NativeHandle | null;
  readonly makeFirstResponderOnMainThread: (windowPtr: Pointer, viewPtr: NativeHandle) => void;
}

export interface WebViewFocusHost {
  readonly ptr: Pointer | null;
  readonly webview: {
    readonly ptr: Pointer | null;
    readonly on: (event: "dom-ready", listener: () => void) => void;
  };
}

export const focusWebViewIfWindowUnfocused = (
  host: WebViewFocusHost,
  chain: NativeResponderChain,
): boolean => {
  const windowPtr = host.ptr;
  const webviewPtr = host.webview.ptr;
  if (windowPtr === null || webviewPtr === null) {
    return false;
  }

  const firstResponder = chain.firstResponderOf(windowPtr);
  if (firstResponder === null || BigInt(firstResponder) !== BigInt(windowPtr)) {
    return false;
  }

  const viewPtr = chain.nativeViewOf(webviewPtr);
  if (viewPtr === null) {
    return false;
  }

  chain.makeFirstResponderOnMainThread(windowPtr, viewPtr);
  return true;
};

const OBJC_RUNTIME_PATH = "/usr/lib/libobjc.A.dylib";

const loadMacResponderChain = (): NativeResponderChain => {
  const getter = dlopen(OBJC_RUNTIME_PATH, {
    sel_registerName: { args: [FFIType.cstring], returns: FFIType.ptr },
    objc_msgSend: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
  }).symbols;
  const performOnMainThread = dlopen(OBJC_RUNTIME_PATH, {
    objc_msgSend: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.bool],
      returns: FFIType.void,
    },
  }).symbols.objc_msgSend;
  const selector = (name: string) => getter.sel_registerName(Buffer.from(`${name}\0`, "utf8"));

  const firstResponderSel = selector("firstResponder");
  const nsViewSel = selector("nsView");
  const performSel = selector("performSelectorOnMainThread:withObject:waitUntilDone:");
  const makeFirstResponderSel = selector("makeFirstResponder:");

  return {
    firstResponderOf: (windowPtr) => getter.objc_msgSend(windowPtr, firstResponderSel),
    nativeViewOf: (webviewPtr) => getter.objc_msgSend(webviewPtr, nsViewSel),
    makeFirstResponderOnMainThread: (windowPtr, viewPtr) => {
      performOnMainThread(windowPtr, performSel, makeFirstResponderSel, viewPtr, false);
    },
  };
};

export const installWebViewFocusOnLoad = (options: {
  readonly platform: NodeJS.Platform;
  readonly host: WebViewFocusHost;
  readonly loadResponderChain?: () => NativeResponderChain;
}): boolean => {
  if (options.platform !== "darwin") {
    return false;
  }

  const chain = (options.loadResponderChain ?? loadMacResponderChain)();
  options.host.webview.on("dom-ready", () => {
    focusWebViewIfWindowUnfocused(options.host, chain);
  });

  return true;
};
