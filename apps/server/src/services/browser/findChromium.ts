import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const BINARY_NAMES = [
  "chromium",
  "chromium-browser",
  "google-chrome",
  "google-chrome-stable",
  "microsoft-edge",
  "msedge",
];

const isExecutableFile = (candidate: string): boolean => {
  try {
    const stat = NodeFS.statSync(candidate);
    if (!stat.isFile()) return false;
    NodeFS.accessSync(candidate, NodeFS.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const scanPlaywrightCache = (cacheDir: string): string | null => {
  if (!NodeFS.existsSync(cacheDir)) return null;
  try {
    const entries = NodeFS.readdirSync(cacheDir)
      .filter((name) => /^chromium(?:_headless_shell)?-\d+$/.test(name))
      .sort()
      .reverse();
    for (const entry of entries) {
      const candidates = [
        NodePath.join(cacheDir, entry, "chrome-win64", "chrome.exe"),
        NodePath.join(cacheDir, entry, "chrome-headless-shell-win64", "chrome-headless-shell.exe"),
        NodePath.join(cacheDir, entry, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        NodePath.join(cacheDir, entry, "chrome-linux", "chrome"),
        NodePath.join(cacheDir, entry, "chrome-linux64", "chrome"),
        NodePath.join(
          cacheDir,
          entry,
          "chrome-mac",
          "Chromium.app",
          "Contents",
          "MacOS",
          "Chromium",
        ),
      ];
      for (const candidate of candidates) {
        if (isExecutableFile(candidate)) return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
};

export const findChromiumExecutable = (
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null => {
  const explicit = env["SCUTTLE_CHROMIUM_PATH"]?.trim();
  if (explicit && isExecutableFile(explicit)) return explicit;

  for (const name of BINARY_NAMES) {
    const resolved = Bun.which(name);
    if (resolved && isExecutableFile(resolved)) return resolved;
  }

  const home = NodeOS.homedir();
  if (process.platform === "win32") {
    const local = env.LOCALAPPDATA ?? NodePath.join(home, "AppData", "Local");
    const cached = scanPlaywrightCache(NodePath.join(local, "ms-playwright"));
    if (cached) return cached;
    for (const root of [env.ProgramFiles, env["ProgramFiles(x86)"], local]) {
      if (!root) continue;
      for (const path of [
        "Google/Chrome/Application/chrome.exe",
        "Microsoft/Edge/Application/msedge.exe",
      ]) {
        const candidate = NodePath.join(root, path);
        if (isExecutableFile(candidate)) return candidate;
      }
    }
    return null;
  }
  const playwright = scanPlaywrightCache(NodePath.join(home, ".cache", "ms-playwright"));
  if (playwright) return playwright;
  const wellKnown = [
    NodePath.join(home, ".local", "bin", "chromium"),
    NodePath.join(home, ".local", "bin", "google-chrome"),
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  for (const candidate of wellKnown) {
    if (isExecutableFile(candidate)) return candidate;
  }

  return null;
};
