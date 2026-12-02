import { BrowserWindow, BuildConfig } from "electrobun/bun";
import { buildDesktopBridgePreload, resolveDesktopPlatform } from "./bridgePreload.ts";
import { attachWindowControls, DESKTOP_WINDOW_CHROME } from "./windowControls.ts";
import { initDesktopAppIdentity } from "./windowIcon.ts";

initDesktopAppIdentity({
  appUserModelId: "dev.scuttle.app.dev",
  displayName: "Scuttle Dev",
});

const devUrl = process.env.SCUTTLE_WEB_DEV_URL?.trim() || "http://127.0.0.1:5173";

const runtimeVersion = BuildConfig.getSync().runtime?.["scuttleVersion"];

const preload = buildDesktopBridgePreload({
  platform: resolveDesktopPlatform(process.platform),
  appVersion: `${typeof runtimeVersion === "string" ? runtimeVersion : "0.0.0"}-dev`,
  serverUrl: "",
});

const mainWindow = new BrowserWindow({
  title: "Scuttle Dev",
  url: devUrl,
  preload,
  ...DESKTOP_WINDOW_CHROME,
  frame: {
    x: 120,
    y: 120,
    width: 1280,
    height: 820,
  },
});

attachWindowControls(mainWindow);

mainWindow.on("close", () => {
  process.exit(0);
});
