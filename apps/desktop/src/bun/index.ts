import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { defaultAstackModelsPath, startScuttleServer } from "@scuttle/server/server";
import { hydrateShellPath } from "@scuttle/server/shellPath";
import Electrobun, {
  ApplicationMenu,
  BrowserWindow,
  BuildConfig,
  GlobalShortcut,
  Screen,
  Updater,
  Utils,
} from "electrobun/bun";
import { installApplicationMenu } from "./applicationMenu.ts";
import { buildDesktopBridgePreload, resolveDesktopPlatform } from "./bridgePreload.ts";
import { createDesktopLogger } from "./desktopLog.ts";
import { createDesktopUpdater } from "./desktopUpdater.ts";
import { createDirectUpdater, DEFAULT_UPDATE_REPO, defaultTarPath } from "./directUpdater.ts";
import { createDesktopFileSaver } from "./fileSave.ts";
import { createQuitGate } from "./quitGate.ts";
import { defaultReleaseTrack } from "./releaseFeed.ts";
import { createGlobalVoiceHotkeyController } from "./globalVoiceHotkey.ts";
import { resolveBundledBunExecutable, startLocalServerSubprocess } from "./serverProcess.ts";
import { createVoiceHudController } from "./voiceHud.ts";
import { attachNewWindowOpen } from "./newWindowOpen.ts";
import { readUpdateTrack, writeUpdateTrack } from "./updateTrack.ts";
import { installWebViewFocusOnLoad } from "./webviewFocus.ts";
import { attachWindowControls, DESKTOP_WINDOW_CHROME } from "./windowControls.ts";
import { persistWindowFrame, readWindowFrame } from "./windowFrame.ts";
import { initDesktopAppIdentity } from "./windowIcon.ts";
import {
  createDesktopRuntimeController,
  type DesktopRuntimeController,
} from "./runtimeController.ts";
import { resolveBundledWslServerScript, startWslScuttleServer } from "./wslBackend.ts";

const userDataDir = Utils.paths.userData;
const serverLogDir = NodePath.join(userDataDir, "logs");
const desktopLog = createDesktopLogger({ logDir: serverLogDir });

process.on("uncaughtException", (err) => {
  desktopLog.log("error", "uncaught-exception", err);
  console.error("[scuttle-desktop] uncaughtException:", err);
});
process.on("unhandledRejection", (reason) => {
  desktopLog.log("error", "unhandled-rejection", reason);
  console.error("[scuttle-desktop] unhandledRejection:", reason);
});

const DEFAULT_DESKTOP_PORT = 4312;

const firstExistingDir = (candidates: readonly string[], sentinel: string): string | undefined => {
  for (const candidate of candidates) {
    if (NodeFS.existsSync(NodePath.join(candidate, sentinel))) {
      return candidate;
    }
  }
  return undefined;
};

const resolveBundledWebDistDir = (): string | undefined =>
  firstExistingDir(
    [
      NodePath.resolve(import.meta.dir, "../views/mainview"),
      NodePath.resolve(NodePath.dirname(process.execPath), "../Resources/app/views/mainview"),
    ],
    "index.html",
  );

const resolveBundledSkillsRoot = (): string | undefined =>
  firstExistingDir(
    [
      NodePath.resolve(import.meta.dir, "../astack"),
      NodePath.resolve(NodePath.dirname(process.execPath), "../Resources/app/astack"),
    ],
    "skills",
  );

const resolveDatabasePath = (): string => {
  const explicit = process.env.SCUTTLE_DB_PATH?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    return explicit;
  }
  const userDataDir = Utils.paths.userData;
  return NodePath.join(userDataDir, "state.sqlite");
};

const resolvePreferredPort = (): number => {
  const raw = process.env.SCUTTLE_PORT ?? process.env.SCUTTLE_DESKTOP_PORT;
  if (raw === undefined) {
    return DEFAULT_DESKTOP_PORT;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_DESKTOP_PORT;
};

const startEmbeddedServer = async (options: {
  readonly dbPath: string;
  readonly webDistDir: string | undefined;
  readonly skillsRoot: string | undefined;
}) => {
  const preferredPort = resolvePreferredPort();
  const baseOverrides = {
    host: "127.0.0.1",
    dbPath: options.dbPath,
    seedCwdProject: false,
    cloud: { isDesktop: true },
    astackModelsPath: defaultAstackModelsPath(),
    ...omitUndefined({ webDistDir: options.webDistDir, skillsRoot: options.skillsRoot }),
  };
  if (preferredPort === 0) {
    return startScuttleServer({ ...baseOverrides, port: 0 });
  }
  try {
    return await startScuttleServer({ ...baseOverrides, port: preferredPort });
  } catch {
    return startScuttleServer({ ...baseOverrides, port: 0 });
  }
};

const devUrl = process.env.SCUTTLE_WEB_DEV_URL?.trim();
const externalServerUrl = process.env.SCUTTLE_SERVER_URL?.trim();
const isDevServer = devUrl !== undefined && devUrl.length > 0;
const hasExternalServer = externalServerUrl !== undefined && externalServerUrl.length > 0;

const buildConfig = BuildConfig.getSync();
const runtimeChannel = buildConfig.runtime?.["scuttleChannel"];
const scuttleChannel =
  runtimeChannel === "dev" || runtimeChannel === "canary" || runtimeChannel === "stable"
    ? runtimeChannel
    : buildConfig.channel;

const appIdentity =
  scuttleChannel === "dev"
    ? { appUserModelId: "dev.scuttle.app.dev", displayName: "Scuttle Dev" }
    : scuttleChannel === "canary"
      ? { appUserModelId: "dev.scuttle.app.canary", displayName: "Scuttle Canary" }
      : { appUserModelId: "dev.scuttle.app", displayName: "Scuttle" };

initDesktopAppIdentity(appIdentity);
installApplicationMenu({
  platform: process.platform,
  appName: appIdentity.displayName,
  setApplicationMenu: ApplicationMenu.setApplicationMenu,
});

const webDistDir = isDevServer ? undefined : resolveBundledWebDistDir();
const skillsRoot = isDevServer ? undefined : resolveBundledSkillsRoot();
const wslServerScript = isDevServer ? undefined : resolveBundledWslServerScript();
const buildDefaultWslDistro =
  typeof buildConfig.runtime?.["scuttleDefaultWslDistro"] === "string"
    ? buildConfig.runtime["scuttleDefaultWslDistro"]
    : null;

const runtimeVersion = buildConfig.runtime?.["scuttleVersion"];
const releaseVersion = typeof runtimeVersion === "string" ? runtimeVersion : "0.0.0";
const appVersion =
  isDevServer || scuttleChannel === "dev"
    ? `${releaseVersion}-dev`
    : scuttleChannel === "canary"
      ? `${releaseVersion}-canary`
      : releaseVersion;

let activeMainWindow: BrowserWindow | null = null;
let activeAppUrl = "";

const runtimeController =
  isDevServer || hasExternalServer
    ? undefined
    : createDesktopRuntimeController({
        platform: process.platform,
        userDataDir,
        buildDefaultWslDistro,
        startLocalServer: async () => {
          await hydrateShellPath();

          const dbPath = resolveDatabasePath();
          const bunExecutable = resolveBundledBunExecutable();
          if (wslServerScript !== undefined && bunExecutable !== null) {
            return startLocalServerSubprocess({
              bunExecutable,
              serverScript: wslServerScript,
              dbPath,
              preferredPort: resolvePreferredPort(),
              logDir: serverLogDir,
              ...omitUndefined({ webDistDir, skillsRoot }),
            });
          }
          return startEmbeddedServer({
            dbPath,
            webDistDir,
            skillsRoot,
          });
        },
        startWslServer: async (distro) => {
          if (wslServerScript === undefined) {
            throw new Error("Bundled WSL server entrypoint (wsl-server/server.mjs) not found.");
          }
          return startWslScuttleServer({
            distro,
            serverScriptWin: wslServerScript,
            webDistWin: webDistDir,
            skillsRootWin: skillsRoot,
            channel: scuttleChannel,
            preferredPort: resolvePreferredPort(),
            logDir: serverLogDir,
          });
        },
        onEvent: (event) => {
          desktopLog.log(event.kind === "backend-restarted" ? "info" : "warn", event.kind, event);
        },
        onNavigate: (nextUrl) => {
          activeAppUrl = nextUrl;
          try {
            activeMainWindow?.webview?.executeJavascript(
              `window.location.replace(${JSON.stringify(nextUrl)});`,
            );
          } catch {
            // Ignore if webview is already disposed.
          }
        },
      });

desktopLog.log("info", "app-start", {
  version: appVersion,
  channel: scuttleChannel,
  platform: process.platform,
  pid: process.pid,
});
const startBackend = async (controller: DesktopRuntimeController) => {
  try {
    await controller.startInitial();
  } catch (error) {
    desktopLog.log("error", "backend-start-failed", error);
    return;
  }

  const runtimeState = controller.getState();
  desktopLog.log(runtimeState.error === null ? "info" : "warn", "backend-started", {
    mode: runtimeState.activeMode,
    distro: runtimeState.activeWslDistro,
    url: controller.getServerUrl(),
    error: runtimeState.error,
  });
};

if (runtimeController !== undefined) await startBackend(runtimeController);

const resolvedServerUrl = hasExternalServer
  ? externalServerUrl
  : (runtimeController?.getServerUrl() ?? "");
const windowUrl = isDevServer
  ? devUrl
  : resolvedServerUrl.length > 0 && webDistDir !== undefined
    ? resolvedServerUrl
    : "views://mainview/index.html";
activeAppUrl = windowUrl;

const updateTrack = readUpdateTrack(userDataDir, defaultReleaseTrack(appVersion));

const preload = buildDesktopBridgePreload({
  platform: resolveDesktopPlatform(process.platform),
  appVersion,
  serverUrl: resolvedServerUrl,
  channel: scuttleChannel,
  track: updateTrack,
  initialRuntimeState: runtimeController?.getState(),
});

const quitGate = createQuitGate({
  cleanUp: async () => {
    voiceHotkey.dispose();
    voiceHud.dispose();
    desktopUpdater.dispose();
    if (runtimeController !== undefined) {
      await runtimeController.stop();
    }
  },
  quit: () => {
    Utils.quit();
  },
  onFirstQuitRequest: () => {
    desktopLog.log("info", "quit-requested");
    windowFrame.flush();
    try {
      mainWindow.webview?.executeJavascript(
        `window.__scuttleDesktopEmit?.({ kind: "before-quit" });`,
      );
    } catch {
      // The webview may already be gone; quitting must not wait on it.
    }
  },
  onCleanUpError: (error) => {
    desktopLog.log("error", "cleanup-failed", error);
  },
});

const desktopUpdater = createDesktopUpdater({
  appVersion,
  channel: scuttleChannel,
  track: updateTrack,
  saveTrack: (track) => writeUpdateTrack(userDataDir, track),
  direct: createDirectUpdater({
    repo: process.env.SCUTTLE_UPDATE_REPO?.trim() || DEFAULT_UPDATE_REPO,
    platform: process.platform,
    arch: process.arch,
    execPath: process.execPath,
    userDataDir,
    pid: process.pid,
    tarPath: defaultTarPath(process.platform, process.env.SystemRoot),
    quit: () => Utils.quit(),
  }),
  nativeUpdater: Updater,
  runApply: (apply) =>
    quitGate.runUpdate({
      prepare: async () => {
        await runtimeController?.suspend();
      },
      apply,
      restore: async () => {
        await runtimeController?.resume();
      },
    }),
});

desktopUpdater.startBackgroundChecks();

const mainWindow = new BrowserWindow({
  title: appIdentity.displayName,
  url: windowUrl,
  preload,
  ...DESKTOP_WINDOW_CHROME,
  frame: readWindowFrame(
    userDataDir,
    Screen.getAllDisplays().map((display) => display.workArea),
  ),
});
activeMainWindow = mainWindow;
installWebViewFocusOnLoad({ platform: process.platform, host: mainWindow });
const windowFrame = persistWindowFrame(mainWindow, userDataDir);
attachNewWindowOpen({
  window: mainWindow,
  appUrl: () => activeAppUrl,
  subscribe: (eventName, listener) => Electrobun.events.on(eventName, listener),
  openExternal: (url) => Utils.openExternal(url),
});

let isMainWindowFocused = true;
mainWindow.on("focus", () => {
  isMainWindowFocused = true;
});
mainWindow.on("blur", () => {
  isMainWindowFocused = false;
});

const voiceHotkey = createGlobalVoiceHotkeyController({
  globalShortcut: GlobalShortcut,
  isWindowFocused: () => {
    try {
      if (mainWindow.isMinimized()) {
        return false;
      }
    } catch {
      // Ignore if platform lacks minimize query.
    }
    return isMainWindowFocused;
  },
  onTrigger: (event) => {
    try {
      mainWindow.webview?.executeJavascript(
        `window.__scuttleDesktopEmit?.(${JSON.stringify({ kind: "voice-hotkey", event })});`,
      );
    } catch {
      // Ignore if webview is already disposed during shutdown.
    }
  },
});

const voiceHud = createVoiceHudController();

attachWindowControls(mainWindow, {
  updater: desktopUpdater,
  voiceHotkey,
  voiceHud,
  runtime: runtimeController,
  fileSaver: createDesktopFileSaver({ directory: Utils.paths.downloads }),
  onHostCommandError: (kind, error) => {
    desktopLog.log("error", "ipc-error", { command: kind, error });
  },
  onRendererError: (report) => {
    desktopLog.log("error", "renderer-error", report);
  },
});

Electrobun.events.on("before-quit", (event) => {
  quitGate.onBeforeQuit(event);
});

mainWindow.on("close", () => {
  quitGate.requestQuit();
});
