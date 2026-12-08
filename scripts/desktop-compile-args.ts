import desktopPackage from "../apps/desktop/package.json" with { type: "json" };

export type DesktopCompileEnv = "dev" | "stable";

export interface DesktopCompileOptions {
  readonly env: DesktopCompileEnv;
  readonly install: boolean;
  readonly launch: boolean;
  readonly uninstall: boolean;
  readonly purgeData: boolean;
  readonly updaterArtifacts: boolean;
  readonly installDir: string | undefined;
  readonly help: boolean;
}

export interface DesktopChannelMeta {
  readonly env: DesktopCompileEnv;
  readonly productName: string;
  readonly identifier: string;
  readonly version: string;
}

export const DESKTOP_CHANNEL_META: Record<DesktopCompileEnv, DesktopChannelMeta> = {
  dev: {
    env: "dev",
    productName: "Scuttle Dev",
    identifier: "dev.scuttle.app.dev",
    version: desktopPackage.version,
  },
  stable: {
    env: "stable",
    productName: "Scuttle",
    identifier: "dev.scuttle.app",
    version: desktopPackage.version,
  },
};

export const DESKTOP_COMPILE_USAGE = `Usage: bun run desktop:compile [options]

Builds the Scuttle desktop app with Tauri v2 (web UI + bundled server + scuttle-bun sidecar)
and installs or updates it in place. Windows builds a single-file NSIS installer, macOS a .app
and .dmg, and Linux an AppImage and .deb. Inside WSL it builds and installs the native Windows app.

Options:
  --env=dev|stable          Build channel (default: dev, a separate "Scuttle Dev" app)
  --launch, --open          Launch the installed app after compiling
  --no-install              Compile only and copy the release files to apps/desktop/artifacts
  --updater-artifacts       Also sign updater artifacts (needs TAURI_SIGNING_PRIVATE_KEY)
  --install-dir=<path>      Override the installation directory
  --uninstall               Remove the installed app for this channel
  --purge-data              With --uninstall, also remove the app data (SQLite DB, WebView profile)
  -h, --help                Show this help

Examples:
  bun run desktop:compile          # Compile and install or update Scuttle Dev
  bun run desktop:install          # Compile, install or update, and launch Scuttle Dev
  bun run build:desktop            # Compile only; release files land in apps/desktop/artifacts
  bun run desktop:uninstall        # Remove Scuttle Dev
`;

const parseEnvValue = (raw: string): DesktopCompileEnv => {
  if (raw === "dev" || raw === "stable") return raw;
  throw new Error(`Invalid --env value "${raw}". Expected dev or stable.`);
};

const requireValue = (flag: string, value: string | undefined): string => {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length === 0) throw new Error(`Missing value after ${flag}.`);
  return trimmed;
};

export const parseDesktopCompileArgs = (argv: readonly string[]): DesktopCompileOptions => {
  let env: DesktopCompileEnv = "dev";
  let install = true;
  let launch = false;
  let uninstall = false;
  let purgeData = false;
  let updaterArtifacts = false;
  let installDir: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;

    if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--launch" || arg === "--open") launch = true;
    else if (arg === "--no-install") install = false;
    else if (arg === "--uninstall") uninstall = true;
    else if (arg === "--purge-data") purgeData = true;
    else if (arg === "--updater-artifacts") updaterArtifacts = true;
    else if (arg.startsWith("--env=")) env = parseEnvValue(arg.slice("--env=".length));
    else if (arg === "--env") {
      env = parseEnvValue(requireValue("--env", argv[i + 1]));
      i += 1;
    } else if (arg.startsWith("--install-dir=")) {
      installDir = requireValue("--install-dir", arg.slice("--install-dir=".length));
    } else if (arg === "--install-dir") {
      installDir = requireValue("--install-dir", argv[i + 1]);
      i += 1;
    } else {
      throw new Error(`Unknown option "${arg}". Run with --help to see available options.`);
    }
  }

  if (purgeData && !uninstall) throw new Error("--purge-data only works with --uninstall.");

  return { env, install, launch, uninstall, purgeData, updaterArtifacts, installDir, help };
};
