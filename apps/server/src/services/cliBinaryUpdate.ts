import { createHash } from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { GithubReleaseInfo } from "./updateHelpers.ts";

const MAX_CHECKSUMS_BYTES = 256 * 1024;
const MAX_BINARY_BYTES = 256 * 1024 * 1024;
const CHECKSUM_LINE_RE = /^([0-9a-f]{64})\s+\*?(.+)$/iu;

const DISABLED_VALUES = new Set(["0", "false", "off", "no"]);

export interface CliReleaseAssets {
  readonly assetName: string;
  readonly assetUrl: string;
  readonly sha256SumsUrl: string;
}

export interface InstallCliBinaryOptions {
  readonly binaryPath: string;
  readonly assetName: string;
  readonly assetUrl: string;
  readonly sha256SumsUrl: string;
  readonly version: string;
  readonly fetchFn?: typeof fetch;
  readonly platform?: NodeJS.Platform;
}

export interface InstallCliBinaryResult {
  readonly targetPath: string;
  readonly version: string;
}

export const isAutoUpdateEnabled = (
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean => {
  const raw = env.SCUTTLE_AUTO_UPDATE?.trim().toLowerCase();

  return raw === undefined || !DISABLED_VALUES.has(raw);
};

export const isDevVersion = (version: string): boolean =>
  version.trim().length === 0 || version === "0.0.0-dev" || version.endsWith("-dev");

export const cliAssetName = (platform: string, arch: string): string | null => {
  if (platform === "darwin" && arch === "arm64") return "scuttle-darwin-arm64";
  if (platform === "darwin" && arch === "x64") return "scuttle-darwin-x64";
  if (platform === "linux" && arch === "arm64") return "scuttle-linux-arm64";
  if (platform === "linux" && arch === "x64") return "scuttle-linux-x64";
  if (platform === "win32" && arch === "x64") return "scuttle-cli-windows-x64.exe";

  return null;
};

export const findCliReleaseAssets = (
  release: GithubReleaseInfo | null,
  platform: string = process.platform,
  arch: string = process.arch,
): CliReleaseAssets | null => {
  if (release?.assets === undefined || release.assets.length === 0) return null;

  const assetName = cliAssetName(platform, arch);
  if (assetName === null) return null;

  let assetUrl: string | undefined;
  let sha256SumsUrl: string | undefined;

  for (const asset of release.assets) {
    if (asset.name === assetName) assetUrl = asset.url;
    else if (asset.name === "SHA256SUMS") sha256SumsUrl = asset.url;
  }

  if (assetUrl === undefined || sha256SumsUrl === undefined) return null;

  return { assetName, assetUrl, sha256SumsUrl };
};

export const parseSha256Sums = (content: string): ReadonlyMap<string, string> => {
  const sums = new Map<string, string>();

  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;

    const match = CHECKSUM_LINE_RE.exec(line);
    if (!match) continue;

    const hash = match[1]?.toLowerCase();
    const file = match[2]?.trim();
    if (hash && file) sums.set(file, hash);
  }

  return sums;
};

const resolveTargetPath = (binaryPath: string): string => {
  try {
    return NodeFS.realpathSync(binaryPath);
  } catch {
    return NodePath.resolve(binaryPath);
  }
};

const fetchBoundedBytes = async (
  url: string,
  fetchFn: typeof fetch,
  maxBytes: number,
  timeoutMs: number,
  label: string,
): Promise<Uint8Array> => {
  const response = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${label} download failed (HTTP ${response.status}).`);

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) throw new Error(`${label} download was empty.`);
  if (bytes.byteLength > maxBytes) throw new Error(`${label} download exceeded size limit.`);

  return bytes;
};

const replaceBinary = (stagedPath: string, targetPath: string, platform: NodeJS.Platform) => {
  if (platform !== "win32") {
    NodeFS.renameSync(stagedPath, targetPath);

    return;
  }

  const backupPath = `${targetPath}.old`;
  NodeFS.rmSync(backupPath, { force: true });

  const hadExisting = NodeFS.existsSync(targetPath);
  if (hadExisting) NodeFS.renameSync(targetPath, backupPath);

  try {
    NodeFS.renameSync(stagedPath, targetPath);
  } catch (error) {
    if (hadExisting && !NodeFS.existsSync(targetPath) && NodeFS.existsSync(backupPath)) {
      try {
        NodeFS.renameSync(backupPath, targetPath);
      } catch {
        // Best-effort rollback on Windows rename failure.
      }
    }

    throw error;
  }
};

export const installCliBinary = async (
  options: InstallCliBinaryOptions,
): Promise<InstallCliBinaryResult> => {
  const fetchFn = options.fetchFn ?? fetch;
  const platform = options.platform ?? process.platform;
  const targetPath = resolveTargetPath(options.binaryPath);
  const targetDir = NodePath.dirname(targetPath);

  try {
    NodeFS.accessSync(targetDir, NodeFS.constants.W_OK);
  } catch {
    throw new Error(`Cannot write to ${targetDir} to update Scuttle.`);
  }

  const checksumsBytes = await fetchBoundedBytes(
    options.sha256SumsUrl,
    fetchFn,
    MAX_CHECKSUMS_BYTES,
    30_000,
    "SHA256SUMS",
  );
  const sums = parseSha256Sums(new TextDecoder().decode(checksumsBytes));
  const expectedHash = sums.get(options.assetName);

  if (expectedHash === undefined) {
    throw new Error(`SHA256SUMS has no entry for ${options.assetName}.`);
  }

  const binaryBytes = await fetchBoundedBytes(
    options.assetUrl,
    fetchFn,
    MAX_BINARY_BYTES,
    120_000,
    options.assetName,
  );
  const actualHash = createHash("sha256").update(binaryBytes).digest("hex");

  if (actualHash !== expectedHash) {
    throw new Error(
      `Checksum mismatch for ${options.assetName} (expected ${expectedHash.slice(0, 12)}, got ${actualHash.slice(0, 12)}).`,
    );
  }

  const stagedPath = NodePath.join(
    targetDir,
    `.${NodePath.basename(targetPath)}.update-${process.pid}-${Date.now()}`,
  );

  try {
    NodeFS.writeFileSync(stagedPath, binaryBytes, { mode: 0o755 });
    if (platform !== "win32") NodeFS.chmodSync(stagedPath, 0o755);
    replaceBinary(stagedPath, targetPath, platform);

    return { targetPath, version: options.version };
  } finally {
    NodeFS.rmSync(stagedPath, { force: true });
  }
};
