import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { DesktopCompileEnv } from "./desktop-compile-args.ts";
import {
  type InstallerMetadata,
  type MacCheck as PackageCheck,
  parseInstallerMetadata,
} from "./desktop-macos.ts";

export interface WindowsInstaller {
  readonly metadata: InstallerMetadata;
  readonly archivePath: string;
}

// Electrobun ships Setup.exe zipped next to the payload it installs, and drops the
// channel from the installer's prefix on stable only.
export const expectedWindowsReleaseArtifacts = (
  env: Exclude<DesktopCompileEnv, "dev">,
): readonly string[] => {
  const feed = `${env}-win-x64`;
  const archive = env === "stable" ? "Scuttle" : `Scuttle-${env}`;
  const installer =
    env === "stable" ? "win-x64-Scuttle-Setup.zip" : `${feed}-Scuttle-Setup-${env}.zip`;

  return [installer, `${feed}-update.json`, `${feed}-checksum.json`, `${feed}-${archive}.tar.zst`];
};

export const assertWindowsReleaseArtifacts = (env: DesktopCompileEnv, dir: string): void => {
  if (env === "dev") return;

  const missing = expectedWindowsReleaseArtifacts(env).filter((name) => {
    const stat = NodeFS.statSync(NodePath.join(dir, name), { throwIfNoEntry: false });
    return stat === undefined || stat.size === 0;
  });
  if (missing.length === 0) return;

  const found = NodeFS.existsSync(dir) ? NodeFS.readdirSync(dir).join(", ") : "";
  throw new Error(
    `The ${env} Windows build is missing ${missing.join(", ")} in ${dir} (found: ${found || "nothing"}). Check the Electrobun output above.`,
  );
};

const isWindowsExecutable = (path: string): boolean =>
  NodeFS.readFileSync(path).subarray(0, 2).toString("latin1") === "MZ";

// Setup.exe installs the metadata and archive named after it from the .installer folder.
export const readWindowsInstaller = (
  setupDir: string,
): {
  readonly checks: ReadonlyArray<PackageCheck>;
  readonly installer: WindowsInstaller | null;
} => {
  const setup = NodeFS.readdirSync(setupDir).find((name) => name.endsWith(".exe"));
  const hasSetup = setup !== undefined && isWindowsExecutable(NodePath.join(setupDir, setup));
  const setupCheck = {
    label: "installer zip holds a Setup.exe",
    ok: hasSetup,
    detail: setup ?? "no .exe at the zip root",
  };
  if (setup === undefined) return { checks: [setupCheck], installer: null };

  const stem = NodePath.join(setupDir, ".installer", setup.slice(0, -".exe".length));
  const metadataPath = `${stem}.metadata.json`;
  const archivePath = `${stem}.tar.zst`;
  const metadata = NodeFS.existsSync(metadataPath)
    ? parseInstallerMetadata(JSON.parse(NodeFS.readFileSync(metadataPath, "utf8")))
    : null;
  const hasArchive = NodeFS.existsSync(archivePath);
  const checks = [
    setupCheck,
    { label: "installer metadata is valid", ok: metadata !== null, detail: metadataPath },
    { label: "installer holds the app archive", ok: hasArchive, detail: archivePath },
  ];
  const installer = metadata !== null && hasArchive ? { metadata, archivePath } : null;
  return { checks, installer };
};
