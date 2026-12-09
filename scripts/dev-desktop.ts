import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DESKTOP_DIR, REPO_ROOT } from "./compile-desktop-shared.ts";
import {
  DEV_ICON_CONFIG,
  mirrorCrateSources,
  TAURI_DIR_REL,
  tauriCliSpec,
} from "./desktop-tauri.ts";
import {
  isWslHost,
  readWindowsHostEnv,
  toHostFsPath,
  windowsBunCommand,
  withWslEnv,
} from "./desktop-wsl.ts";

const WEB_DEV_URL = process.env.SCUTTLE_WEB_DEV_URL ?? "http://127.0.0.1:5173";
const DEV_CONFIG_FILE = "tauri.dev.conf.json";
const DEV_ARGS = ["dev", "--config", `src-tauri/${DEV_CONFIG_FILE}`];

const waitForHttp = async (url: string, timeoutMs: number): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await fetch(url)
      .then((response) => response.ok)
      .catch(() => false);
    if (ok) return;
    await Bun.sleep(200);
  }
  throw new Error(`Timed out waiting for ${url} to become ready.`);
};

// The dev servers already run, so Tauri points at Vite instead of starting its own command.
const writeDevConfig = (tauriDir: string) => {
  const config = {
    build: { devUrl: WEB_DEV_URL, beforeDevCommand: null },
    bundle: { icon: DEV_ICON_CONFIG.icon },
  };
  NodeFS.writeFileSync(
    NodePath.join(tauriDir, DEV_CONFIG_FILE),
    `${JSON.stringify(config, null, 2)}\n`,
  );
};

const spawnTauriDev = async (): Promise<Bun.Subprocess> => {
  if (!isWslHost()) {
    writeDevConfig(NodePath.join(REPO_ROOT, TAURI_DIR_REL));
    return Bun.spawn(["bun", "run", "tauri", ...DEV_ARGS], {
      cwd: DESKTOP_DIR,
      env: { ...process.env, SCUTTLE_WEB_DEV_URL: WEB_DEV_URL },
      stdio: ["inherit", "inherit", "inherit"],
    });
  }

  const win = await readWindowsHostEnv();
  const stageRoot = await toHostFsPath(`${win.localAppDataWin}\\Scuttle\\desktop-dev`);
  await mirrorCrateSources(stageRoot);
  const tauriDir = NodePath.join(stageRoot, TAURI_DIR_REL);
  writeDevConfig(tauriDir);
  return Bun.spawn([...windowsBunCommand(win, ["x", tauriCliSpec(), ...DEV_ARGS])], {
    cwd: NodePath.dirname(tauriDir),
    env: { ...withWslEnv(["SCUTTLE_WEB_DEV_URL"]), SCUTTLE_WEB_DEV_URL: WEB_DEV_URL },
    stdio: ["ignore", "inherit", "inherit"],
  });
};

const spawnDevServer = (filter: string) =>
  Bun.spawn(["bun", "--filter", filter, "dev"], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "inherit", "inherit"],
  });

const server = spawnDevServer("@scuttle/server");
const web = spawnDevServer("@scuttle/web");
let desktop: Bun.Subprocess | null = null;

const shutdown = () => {
  desktop?.kill();
  web.kill();
  server.kill();
};

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    shutdown();
    process.exit(0);
  });
}

try {
  await waitForHttp(WEB_DEV_URL, 20_000);
  desktop = await spawnTauriDev();
  const exitCode = await Promise.race([desktop.exited, server.exited, web.exited]);
  shutdown();
  process.exit(exitCode);
} catch (error) {
  shutdown();
  throw error;
}
