import { dlopen, FFIType, type Pointer, ptr } from "bun:ffi";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  applyWindowsTaskbarIdentity,
  type DesktopAppIdentity,
  ensureWindowsNativeWindowFrame,
  type NativeHandle,
  resolveWindowsRelaunchIdentity,
} from "./windowsTaskbar.ts";

const IMAGE_ICON = 1;
const LR_LOADFROMFILE = 0x00000010;
const WM_SETICON = 0x0080;
const ICON_SMALL = 0;
const ICON_BIG = 1;
const GCLP_HICON = -14;
const GCLP_HICONSM = -34;
const SM_CXICON = 11;
const SM_CYICON = 12;
const SM_CXSMICON = 49;
const SM_CYSMICON = 50;

const toUtf16NullTerminated = (value: string): Uint8Array => Buffer.from(`${value}\0`, "utf16le");

export const resolveDesktopIconPath = (platform: NodeJS.Platform): string | null => {
  const execDir = NodePath.dirname(process.execPath);
  const candidates =
    platform === "win32"
      ? [
          NodePath.resolve(execDir, "../Resources/app.ico"),
          NodePath.resolve(import.meta.dir, "../../../app.ico"),
          NodePath.resolve(import.meta.dir, "../../assets/icon.ico"),
          NodePath.resolve(process.cwd(), "../Resources/app.ico"),
          NodePath.resolve(process.cwd(), "assets/icon.ico"),
        ]
      : platform === "linux"
        ? [
            NodePath.resolve(execDir, "../Resources/app.png"),
            NodePath.resolve(execDir, "../Resources/appIcon.png"),
            NodePath.resolve(import.meta.dir, "../../assets/icon.png"),
            NodePath.resolve(process.cwd(), "assets/icon.png"),
          ]
        : [];

  for (const candidate of candidates) {
    if (NodeFS.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
};

let configuredAppIdentity: DesktopAppIdentity | null = null;

export const initDesktopAppIdentity = (
  identity: string | { readonly appUserModelId: string; readonly displayName: string },
): void => {
  const normalized: DesktopAppIdentity =
    typeof identity === "string"
      ? { appUserModelId: identity.trim(), displayName: "" }
      : {
          appUserModelId: identity.appUserModelId.trim(),
          displayName: identity.displayName.trim(),
        };
  if (normalized.appUserModelId.length === 0) {
    return;
  }
  configuredAppIdentity = normalized;
  if (process.platform !== "win32") {
    return;
  }
  try {
    const shell32 = dlopen("shell32.dll", {
      SetCurrentProcessExplicitAppUserModelID: {
        args: [FFIType.ptr],
        returns: FFIType.i32,
      },
    });
    const wide = toUtf16NullTerminated(normalized.appUserModelId);
    shell32.symbols.SetCurrentProcessExplicitAppUserModelID(ptr(wide));
  } catch {
    // Non-fatal if shell32 is unavailable.
  }
};

interface CachedWinIcons {
  readonly path: string;
  readonly hBig: NativeHandle | null;
  readonly hSmall: NativeHandle | null;
}

const openWin32Libs = () => ({
  user32: dlopen("user32.dll", {
    GetSystemMetrics: { args: [FFIType.i32], returns: FFIType.i32 },
    LoadImageW: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.i32, FFIType.i32, FFIType.u32],
      returns: FFIType.ptr,
    },
    IsWindow: { args: [FFIType.ptr], returns: FFIType.i32 },
    IsWindowVisible: { args: [FFIType.ptr], returns: FFIType.i32 },
    FindWindowExW: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.ptr,
    },
    GetWindowThreadProcessId: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.u32 },
    SendNotifyMessageW: {
      args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.ptr],
      returns: FFIType.i32,
    },
    SetClassLongPtrW: {
      args: [FFIType.ptr, FFIType.i32, FFIType.ptr],
      returns: FFIType.ptr,
    },
  }),
  kernel32: dlopen("kernel32.dll", {
    GetCurrentProcessId: { args: [], returns: FFIType.u32 },
  }),
});

type Win32Libs = ReturnType<typeof openWin32Libs>;

let cachedWin32Libs: Win32Libs | null = null;
let cachedWinIcons: CachedWinIcons | null = null;

const getWin32Libs = (): Win32Libs => {
  if (cachedWin32Libs === null) {
    cachedWin32Libs = openWin32Libs();
  }
  return cachedWin32Libs;
};

const applyIconsToHwnd = (
  user32: Win32Libs["user32"],
  hwnd: NativeHandle,
  icons: CachedWinIcons,
): void => {
  if (icons.hBig !== null) {
    user32.symbols.SendNotifyMessageW(hwnd, WM_SETICON, ICON_BIG, icons.hBig);
    user32.symbols.SetClassLongPtrW(hwnd, GCLP_HICON, icons.hBig);
  }
  if (icons.hSmall !== null) {
    user32.symbols.SendNotifyMessageW(hwnd, WM_SETICON, ICON_SMALL, icons.hSmall);
    user32.symbols.SetClassLongPtrW(hwnd, GCLP_HICONSM, icons.hSmall);
  }
};

const resolveWindowsTargetHwnds = (
  user32: Win32Libs["user32"],
  kernel32: Win32Libs["kernel32"],
  hintPtr: NativeHandle | null,
): readonly NativeHandle[] => {
  if (hintPtr !== null && user32.symbols.IsWindow(hintPtr) !== 0) {
    return [hintPtr];
  }

  const hwnds = new Set<NativeHandle>();
  const currentPid = kernel32.symbols.GetCurrentProcessId();
  const pidBuf = new Uint32Array(1);
  const pidPtr = ptr(pidBuf);
  let cursor: NativeHandle | null = null;
  for (let i = 0; i < 4096; i += 1) {
    const next = user32.symbols.FindWindowExW(null, cursor, null, null);
    if (next === null) break;
    cursor = next;
    pidBuf[0] = 0;
    user32.symbols.GetWindowThreadProcessId(next, pidPtr);
    if (pidBuf[0] === currentPid && user32.symbols.IsWindowVisible(next) !== 0) {
      hwnds.add(next);
    }
  }
  return [...hwnds];
};

const applyWindowsDecorationToHwnds = (
  iconPath: string | null,
  hintPtr: NativeHandle | null,
): boolean => {
  const { user32, kernel32 } = getWin32Libs();
  const hwnds = resolveWindowsTargetHwnds(user32, kernel32, hintPtr);
  if (hwnds.length === 0) {
    return false;
  }

  let icons: CachedWinIcons | null = null;
  if (iconPath !== null) {
    if (cachedWinIcons === null || cachedWinIcons.path !== iconPath) {
      const cxBig = user32.symbols.GetSystemMetrics(SM_CXICON) || 32;
      const cyBig = user32.symbols.GetSystemMetrics(SM_CYICON) || 32;
      const cxSmall = user32.symbols.GetSystemMetrics(SM_CXSMICON) || 16;
      const cySmall = user32.symbols.GetSystemMetrics(SM_CYSMICON) || 16;
      const widePath = toUtf16NullTerminated(iconPath);
      const pathPtr = ptr(widePath);
      cachedWinIcons = {
        path: iconPath,
        hBig: user32.symbols.LoadImageW(null, pathPtr, IMAGE_ICON, cxBig, cyBig, LR_LOADFROMFILE),
        hSmall: user32.symbols.LoadImageW(
          null,
          pathPtr,
          IMAGE_ICON,
          cxSmall,
          cySmall,
          LR_LOADFROMFILE,
        ),
      };
    }
    if (cachedWinIcons.hBig !== null || cachedWinIcons.hSmall !== null) {
      icons = cachedWinIcons;
    }
  }

  const taskbarIdentity =
    configuredAppIdentity !== null
      ? resolveWindowsRelaunchIdentity({
          execPath: process.execPath,
          appUserModelId: configuredAppIdentity.appUserModelId,
          displayName: configuredAppIdentity.displayName,
          iconPath,
        })
      : null;

  for (const hwnd of hwnds) {
    try {
      ensureWindowsNativeWindowFrame(hwnd);
    } catch {
      // Non-fatal if frame style update fails.
    }
    if (icons !== null) {
      applyIconsToHwnd(user32, hwnd, icons);
    }
    if (taskbarIdentity !== null) {
      try {
        applyWindowsTaskbarIdentity(hwnd, taskbarIdentity);
      } catch {
        // Non-fatal if shell property store is unavailable.
      }
    }
  }
  return true;
};

const applyLinuxWindowIcon = (iconPath: string, winPtr: Pointer | null): boolean => {
  if (winPtr === null) return false;
  const candidates = [
    NodePath.join(process.cwd(), "libNativeWrapper.so"),
    NodePath.join(NodePath.dirname(process.execPath), "libNativeWrapper.so"),
  ];
  for (const libPath of candidates) {
    if (!NodeFS.existsSync(libPath)) continue;
    try {
      const lib = dlopen(libPath, {
        setWindowIcon: { args: [FFIType.ptr, FFIType.cstring], returns: FFIType.void },
      });
      lib.symbols.setWindowIcon(winPtr, Buffer.from(`${iconPath}\0`, "utf8"));
      return true;
    } catch {
      // Try next candidate.
    }
  }
  return false;
};

export const applyDesktopWindowIcon = (mainWindow: { readonly ptr: Pointer | null }): void => {
  if (process.platform !== "win32" && process.platform !== "linux") {
    return;
  }
  const iconPath = resolveDesktopIconPath(process.platform);
  if (process.platform === "linux" && iconPath === null) {
    return;
  }

  const run = (): boolean => {
    try {
      const winPtr = mainWindow.ptr;
      if (process.platform === "win32") {
        return applyWindowsDecorationToHwnds(iconPath, winPtr);
      }
      return iconPath !== null ? applyLinuxWindowIcon(iconPath, winPtr) : false;
    } catch {
      // Never crash startup over icon or taskbar decoration.
      return false;
    }
  };

  if (!run() && process.platform === "win32") {
    setTimeout(() => {
      if (!run()) {
        setTimeout(run, 450);
      }
    }, 150);
  }
};
