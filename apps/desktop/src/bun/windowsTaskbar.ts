import { CFunction, dlopen, FFIType, type Pointer, ptr, read } from "bun:ffi";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export type NativeHandle = Pointer | bigint;

export interface DesktopAppIdentity {
  readonly appUserModelId: string;
  readonly displayName: string;
  readonly relaunchCommand?: string | null;
  readonly relaunchIconResource?: string | null;
}

export interface ResolveWindowsRelaunchOptions {
  readonly execPath: string;
  readonly appUserModelId: string;
  readonly displayName: string;
  readonly iconPath?: string | null;
  readonly existsSync?: (targetPath: string) => boolean;
}

const COINIT_APARTMENTTHREADED = 0x2;
const COINIT_DISABLE_OLE1DDE = 0x4;
const VT_LPWSTR = 31;

const GWL_STYLE = -16;
const WS_CAPTION = 0x00c00000;
const WS_SYSMENU = 0x00080000;
const WS_THICKFRAME = 0x00040000;
const WS_MINIMIZEBOX = 0x00020000;
const WS_MAXIMIZEBOX = 0x00010000;
const NATIVE_DESKTOP_FRAME_STYLES = WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const SWP_ASYNCWINDOWPOS = 0x4000;

const PKEY_PID_RELAUNCH_COMMAND = 2;
const PKEY_PID_RELAUNCH_ICON_RESOURCE = 3;
const PKEY_PID_RELAUNCH_DISPLAY_NAME = 4;
const PKEY_PID_APP_USER_MODEL_ID = 5;

// IID_IPropertyStore = {886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99}
const IID_IPROPERTY_STORE = new Uint8Array([
  0xeb, 0x8e, 0x6d, 0x88, 0xf2, 0x8c, 0x46, 0x44, 0x8d, 0x02, 0xcd, 0xba, 0x1d, 0xbd, 0xcf, 0x99,
]);

// PKEY_AppUserModel_* FMTID = {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}
const FMTID_APP_USER_MODEL = new Uint8Array([
  0x55, 0x28, 0x4c, 0x9f, 0x79, 0x9f, 0x39, 0x4b, 0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3,
]);

const toUtf16NullTerminated = (value: string): Uint8Array => Buffer.from(`${value}\0`, "utf16le");

const buildAppUserModelPropertyKey = (pid: number): Uint8Array => {
  const buf = new Uint8Array(20);
  buf.set(FMTID_APP_USER_MODEL, 0);
  new DataView(buf.buffer).setUint32(16, pid, true);
  return buf;
};

const quoteWindowsCommandPath = (exePath: string): string => `"${exePath.replace(/"/g, '""')}"`;

export const resolveWindowsRelaunchIdentity = (
  options: ResolveWindowsRelaunchOptions,
): DesktopAppIdentity => {
  const exists = options.existsSync ?? NodeFS.existsSync;
  const pathLib = /^[a-zA-Z]:[\\/]|\\/.test(options.execPath) ? NodePath.win32 : NodePath;
  const execDir = pathLib.dirname(options.execPath);
  const launcherPath = pathLib.join(execDir, "launcher.exe");
  const hasLauncher = exists(launcherPath);

  if (!hasLauncher) {
    return {
      appUserModelId: options.appUserModelId.trim(),
      displayName: options.displayName.trim(),
      relaunchCommand: null,
      relaunchIconResource: null,
    };
  }

  const iconCandidate = options.iconPath?.trim() ?? "";
  const iconResource =
    iconCandidate.length > 0 && exists(iconCandidate) ? `${iconCandidate},0` : `${launcherPath},0`;

  return {
    appUserModelId: options.appUserModelId.trim(),
    displayName: options.displayName.trim(),
    relaunchCommand: quoteWindowsCommandPath(launcherPath),
    relaunchIconResource: iconResource,
  };
};

const openTaskbarLibs = () => ({
  ole32: dlopen("ole32.dll", {
    CoInitializeEx: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    CoUninitialize: { args: [], returns: FFIType.void },
    PropVariantClear: { args: [FFIType.ptr], returns: FFIType.i32 },
  }),
  shlwapi: dlopen("shlwapi.dll", {
    SHStrDupW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  }),
  shell32: dlopen("shell32.dll", {
    SHGetPropertyStoreForWindow: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
  }),
  user32: dlopen("user32.dll", {
    GetWindowLongW: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
    SetWindowLongW: { args: [FFIType.ptr, FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    SetWindowPos: {
      args: [
        FFIType.ptr,
        FFIType.ptr,
        FFIType.i32,
        FFIType.i32,
        FFIType.i32,
        FFIType.i32,
        FFIType.u32,
      ],
      returns: FFIType.i32,
    },
  }),
});

type TaskbarLibs = ReturnType<typeof openTaskbarLibs>;

let cachedTaskbarLibs: TaskbarLibs | null = null;
const configuredHwnds = new Set<string>();
const styledHwnds = new Set<string>();

const getTaskbarLibs = (): TaskbarLibs => {
  if (cachedTaskbarLibs === null) {
    cachedTaskbarLibs = openTaskbarLibs();
  }
  return cachedTaskbarLibs;
};

export const computeNativeDesktopWindowStyle = (currentStyle: number): number | null => {
  if ((currentStyle & (WS_CAPTION | WS_THICKFRAME)) !== (WS_CAPTION | WS_THICKFRAME)) {
    return null;
  }
  const desired = currentStyle | NATIVE_DESKTOP_FRAME_STYLES;
  return desired === currentStyle ? null : desired;
};

// Electrobun's Windows hiddenInset window omits WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX,
// which disables Aero Snap (drag-to-top maximize, side tiling, drag-down restore), caption
// double-click maximize, and taskbar click-to-minimize. Restoring those bits keeps the custom
// frameless chrome intact because Electrobun's WM_NCCALCSIZE still removes the native caption.
export const ensureWindowsNativeWindowFrame = (hwnd: NativeHandle): boolean => {
  if (process.platform !== "win32") {
    return false;
  }
  const key = String(hwnd);
  if (styledHwnds.has(key)) {
    return true;
  }
  const { user32 } = getTaskbarLibs();
  const currentStyle = user32.symbols.GetWindowLongW(hwnd, GWL_STYLE);
  const nextStyle = computeNativeDesktopWindowStyle(currentStyle);
  if (nextStyle !== null) {
    user32.symbols.SetWindowLongW(hwnd, GWL_STYLE, nextStyle);
    user32.symbols.SetWindowPos(
      hwnd,
      null,
      0,
      0,
      0,
      0,
      SWP_NOMOVE |
        SWP_NOSIZE |
        SWP_NOZORDER |
        SWP_NOACTIVATE |
        SWP_FRAMECHANGED |
        SWP_ASYNCWINDOWPOS,
    );
  }
  styledHwnds.add(key);
  return true;
};

export const applyWindowsTaskbarIdentity = (
  hwnd: NativeHandle,
  identity: DesktopAppIdentity,
): boolean => {
  if (process.platform !== "win32") {
    return false;
  }
  const appId = identity.appUserModelId.trim();
  if (appId.length === 0) {
    return false;
  }

  const hwndKey = `${String(hwnd)}|${appId}|${identity.relaunchCommand ?? ""}`;
  if (configuredHwnds.has(hwndKey)) {
    return true;
  }

  const { ole32, shlwapi, shell32 } = getTaskbarLibs();
  // Always pair CoInitializeEx with CoUninitialize on Electrobun's Bun worker thread;
  // leaving an STA initialized on a non-pumping thread creates an unpumped OleMainThreadWndClass
  // HWND that triggers Windows AppHang / broadcast stalls.
  const hrCoInit = ole32.symbols.CoInitializeEx(
    null,
    COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE,
  );
  const shouldUninitCom = hrCoInit === 0 || hrCoInit === 1;

  try {
    const storeOut = new BigUint64Array(1);
    const hrStore = shell32.symbols.SHGetPropertyStoreForWindow(
      hwnd,
      ptr(IID_IPROPERTY_STORE),
      ptr(storeOut),
    );
    if (hrStore !== 0 || storeOut[0] === 0n) {
      return false;
    }

    const storePtr = Number(storeOut[0]) as Pointer;
    const vtablePtr = Number(read.u64(storePtr, 0)) as Pointer;
    const releaseFn = CFunction({
      ptr: Number(read.u64(vtablePtr, 2 * 8)) as Pointer,
      args: [FFIType.ptr],
      returns: FFIType.u32,
    });
    const setValueFn = CFunction({
      ptr: Number(read.u64(vtablePtr, 6 * 8)) as Pointer,
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    });
    const commitFn = CFunction({
      ptr: Number(read.u64(vtablePtr, 7 * 8)) as Pointer,
      args: [FFIType.ptr],
      returns: FFIType.i32,
    });

    const setStringProperty = (pid: number, value: string): boolean => {
      const pkey = buildAppUserModelPropertyKey(pid);
      const wide = toUtf16NullTerminated(value);
      const dupOut = new BigUint64Array(1);
      if (shlwapi.symbols.SHStrDupW(ptr(wide), ptr(dupOut)) !== 0) {
        return false;
      }
      const dupPtr = dupOut[0];
      if (dupPtr === undefined || dupPtr === 0n) {
        return false;
      }
      const pv = new Uint8Array(24);
      const view = new DataView(pv.buffer);
      view.setUint16(0, VT_LPWSTR, true);
      view.setBigUint64(8, dupPtr, true);
      try {
        return setValueFn(storePtr, ptr(pkey), ptr(pv)) === 0;
      } finally {
        ole32.symbols.PropVariantClear(ptr(pv));
      }
    };

    try {
      let ok = setStringProperty(PKEY_PID_APP_USER_MODEL_ID, appId);
      const relaunchCommand = identity.relaunchCommand?.trim() ?? "";
      const displayName = identity.displayName.trim();
      if (relaunchCommand.length > 0) {
        ok = setStringProperty(PKEY_PID_RELAUNCH_COMMAND, relaunchCommand) && ok;
        if (displayName.length > 0) {
          ok = setStringProperty(PKEY_PID_RELAUNCH_DISPLAY_NAME, displayName) && ok;
        }
        const relaunchIcon = identity.relaunchIconResource?.trim() ?? "";
        if (relaunchIcon.length > 0) {
          ok = setStringProperty(PKEY_PID_RELAUNCH_ICON_RESOURCE, relaunchIcon) && ok;
        }
      }
      const committed = commitFn(storePtr) === 0;
      if (ok && committed) {
        configuredHwnds.add(hwndKey);
        return true;
      }
      return false;
    } finally {
      releaseFn(storePtr);
      setValueFn.close();
      commitFn.close();
      releaseFn.close();
    }
  } finally {
    if (shouldUninitCom) {
      ole32.symbols.CoUninitialize();
    }
  }
};
