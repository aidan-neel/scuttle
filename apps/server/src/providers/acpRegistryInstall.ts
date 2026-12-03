import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as Schema from "effect/Schema";
import {
  type AcpRegistryAgent,
  type AcpRegistryBinaryTarget,
  type AcpRegistryDistributionPreference,
  assertHttps,
  type EnvMap,
  type ErrReason,
  fail,
  mkdirP,
  NPX_RE,
  pin,
  readStream,
  resolveDistribution,
  rmRf,
  UVX_RE,
} from "./acpRegistry.ts";

const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;

const BinName = Schema.String.check(Schema.isMaxLength(1_024));
const BinManifest = Schema.fromJsonString(
  Schema.Struct({ bin: Schema.Union([BinName, Schema.Record(Schema.String, BinName)]) }),
);

interface InstalledRegistryAgent {
  readonly command: string;
  readonly args: string[];
  readonly env: Record<string, string>;
  readonly installDir: string;
  readonly distributionKind: "binary" | "npx" | "uvx";
  readonly version: string;
}

interface InstallRegistryAgentInput {
  readonly agent: AcpRegistryAgent;
  readonly dataDir: string;
  readonly preference?: AcpRegistryDistributionPreference;
  readonly fetchFn?: typeof fetch;
  readonly env?: Readonly<EnvMap>;
  readonly platform?: NodeJS.Platform;
  readonly arch?: NodeJS.Architecture;
  readonly maxArchiveBytes?: number;
}

const safeSegments = (entry: string): ReadonlyArray<string> | undefined => {
  const normalized = entry.trim().replaceAll("\\", "/").replace(/^\.\//u, "");
  const segments = normalized.split("/").filter(Boolean);
  return !segments.length ||
    normalized[0] === "/" ||
    /^[A-Za-z]:/u.test(normalized) ||
    segments.some((segment) => segment === "." || segment === "..")
    ? undefined
    : segments;
};

export const validateArchiveEntries = (listing: string): boolean =>
  listing
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .every((line) => line === "./" || safeSegments(line) !== undefined);

const runCommand = async (
  command: string,
  args: ReadonlyArray<string>,
  env: EnvMap,
  reason: ErrReason = "archive_invalid",
): Promise<string> => {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn([command, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env,
      windowsHide: true,
    });
  } catch (cause) {
    return fail("runner_unavailable", `Failed to spawn '${command}'.`, cause);
  }
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout as ReadableStream<Uint8Array>).text(),
    new Response(proc.stderr as ReadableStream<Uint8Array>).text(),
    proc.exited,
  ]);
  if (code !== 0) fail(reason, `'${command}' exited ${code}: ${stderr.trim().slice(-600)}`);
  return stdout;
};

const assertExecutable = (
  root: string,
  executable: string,
  chmodExec: boolean,
  platform: NodeJS.Platform,
): string => {
  const real = fs.realpathSync(executable);
  const relative = path.relative(fs.realpathSync(root), real);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    fail("archive_invalid", `Command escapes '${root}'.`);
  if (chmodExec && platform !== "win32") fs.chmodSync(real, 0o755);
  const stat = fs.statSync(real);
  if (!stat.isFile() || (platform !== "win32" && (stat.mode & 0o111) === 0))
    fail("archive_invalid", `Not executable: ${real}`);
  return real;
};

const TAR_FLAGS = {
  tar_gz: ["-tzf", "-xzf"],
  tar_bz2: ["-tjf", "-xjf"],
  zip_tar: ["-tf", "-xf"],
} as const;

const archiveKind = (url: string) => {
  const pathname = new URL(url).pathname.toLowerCase();
  if (pathname.endsWith(".tar.gz") || pathname.endsWith(".tgz")) return "tar_gz";
  if (pathname.endsWith(".tar.bz2") || pathname.endsWith(".tbz2")) return "tar_bz2";
  return pathname.endsWith(".zip") ? "zip" : "raw";
};

const downloadArchive = async (
  url: string,
  destination: string,
  fetchFn: typeof fetch,
  maxBytes: number,
  expectedSha256: string | undefined,
) => {
  const response = await fetchFn(url).catch((cause) =>
    fail("download_failed", `Download failed: ${url}`, cause),
  );
  if (!response.ok) fail("download_failed", `Download HTTP ${response.status}.`);

  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(destination, "w");
  try {
    await readStream(response, maxBytes, "archive_invalid", (chunk) => {
      hash.update(chunk);
      fs.writeSync(fd, chunk);
    });
  } finally {
    fs.closeSync(fd);
  }

  const matches =
    expectedSha256 === undefined ||
    hash.digest("hex").toLowerCase() === expectedSha256.toLowerCase();
  if (!matches) fail("checksum_mismatch", "SHA-256 mismatch.");
};

const unpackArchive = async (
  archivePath: string,
  url: string,
  extractDir: string,
  commandSegments: ReadonlyArray<string>,
  platform: NodeJS.Platform,
  env: EnvMap,
) => {
  const kind = archiveKind(url);
  if (kind === "raw") {
    const staged = path.join(extractDir, ...commandSegments);
    mkdirP(path.dirname(staged));
    fs.renameSync(archivePath, staged);
    return;
  }

  const unzip = kind === "zip" && platform !== "win32";
  const tool = unzip ? "unzip" : "tar";
  const [listFlag, extractFlag] = TAR_FLAGS[kind === "zip" ? "zip_tar" : kind];
  const listing = await runCommand(
    tool,
    unzip ? ["-Z1", archivePath] : [listFlag, archivePath],
    env,
  );
  if (!validateArchiveEntries(listing)) fail("archive_invalid", "Unsafe archive entries.");
  await runCommand(
    tool,
    unzip ? ["-q", archivePath, "-d", extractDir] : [extractFlag, archivePath, "-C", extractDir],
    env,
  );
};

const installBinary = async (
  input: InstallRegistryAgentInput,
  target: AcpRegistryBinaryTarget,
  installDir: string,
  platform: NodeJS.Platform,
  env: EnvMap,
): Promise<string> => {
  const url = assertHttps(target.archive, "archive_invalid");
  const segments = safeSegments(target.cmd);
  if (!segments) return fail("archive_invalid", `Unsafe command '${target.cmd}'.`);
  const finalExecutable = path.join(installDir, ...segments);
  if (fs.existsSync(finalExecutable)) {
    return assertExecutable(installDir, finalExecutable, false, platform);
  }

  mkdirP(path.dirname(installDir));
  const staging = fs.mkdtempSync(path.join(path.dirname(installDir), `.${input.agent.id}-`));
  const extractDir = path.join(staging, "e");
  mkdirP(extractDir);
  try {
    const archivePath = path.join(staging, "dl.bin");
    const maxBytes = input.maxArchiveBytes ?? MAX_ARCHIVE_BYTES;
    await downloadArchive(url, archivePath, input.fetchFn ?? fetch, maxBytes, target.sha256);
    await unpackArchive(archivePath, url, extractDir, segments, platform, env);

    const stagedExecutable = path.join(extractDir, ...segments);
    if (!fs.existsSync(stagedExecutable)) {
      fail("archive_invalid", `Archive missing '${target.cmd}'.`);
    }
    assertExecutable(extractDir, stagedExecutable, true, platform);
    rmRf(installDir);
    fs.renameSync(extractDir, installDir);
  } finally {
    rmRf(staging);
  }
  return assertExecutable(installDir, finalExecutable, false, platform);
};

const readSingleNpmBin = (dir: string, packageName: string, platform: NodeJS.Platform) => {
  const manifestPath = path.join(
    dir,
    platform === "win32" ? "node_modules" : "lib/node_modules",
    packageName,
    "package.json",
  );
  if (!fs.existsSync(manifestPath)) return undefined;
  const manifest = Schema.decodeUnknownOption(BinManifest)(fs.readFileSync(manifestPath, "utf8"));
  const binNames =
    manifest._tag === "Some" && typeof manifest.value.bin !== "string"
      ? Object.keys(manifest.value.bin)
      : [];
  return binNames.length === 1 ? binNames[0] : undefined;
};

const installedPackageCommand = (
  agentId: string,
  spec: string,
  isNpx: boolean,
  installDir: string,
  binDir: string,
  platform: NodeJS.Platform,
) => {
  const versionSeparator =
    !isNpx && spec.includes("==") ? spec.lastIndexOf("==") : spec.lastIndexOf("@");
  const packageName = spec.slice(0, versionSeparator);
  const packageBase = packageName.split("/").pop() ?? packageName;
  const npmBin = isNpx ? readSingleNpmBin(installDir, packageName, platform) : undefined;
  const candidates = [
    ...(npmBin ? [npmBin] : []),
    agentId,
    packageBase,
    packageBase.replace(/-acp$/u, ""),
  ];
  return (
    candidates.map((name) => path.join(binDir, name)).find((file) => fs.existsSync(file)) ??
    path.join(binDir, agentId)
  );
};

export const installRegistryAgent = async (
  input: InstallRegistryAgentInput,
): Promise<InstalledRegistryAgent> => {
  const { agent } = input;
  const platform = input.platform ?? process.platform;
  const arch = input.arch ?? process.arch;
  const resolved = resolveDistribution(agent, input.preference ?? "auto", platform, arch);
  if (!resolved)
    return fail(
      "unsupported_distribution",
      `No distribution for '${agent.id}' (${platform}-${arch}).`,
    );

  const installed = (
    command: string,
    installDir: string,
    extraEnv: Readonly<Record<string, string>> = {},
  ): InstalledRegistryAgent => ({
    command,
    args: [...resolved.args],
    env: { ...resolved.env, ...extraEnv },
    installDir,
    distributionKind: resolved.kind,
    version: agent.version,
  });
  const env: EnvMap = { ...(input.env ?? process.env) };
  const baseDir = path.join(
    path.resolve(input.dataDir),
    "tools",
    agent.id,
    encodeURIComponent(agent.version),
  );

  if (resolved.kind === "binary" && resolved.binaryTarget && resolved.platformTarget) {
    const installDir = path.join(baseDir, resolved.platformTarget);
    const command = await installBinary(input, resolved.binaryTarget, installDir, platform, env);
    return installed(command, installDir);
  }

  if ((resolved.kind !== "npx" && resolved.kind !== "uvx") || !resolved.packageName)
    return fail("unsupported_distribution", `Incomplete distribution for '${agent.id}'.`);
  const spec = resolved.packageName;
  const isNpx = resolved.kind === "npx";
  try {
    Schema.decodeUnknownSync(pin(isNpx ? NPX_RE : UVX_RE))(spec);
  } catch (cause) {
    fail("install_failed", `Package '${spec}' must use pinned semver.`, cause);
  }

  const installDir = path.join(baseDir, isNpx ? "npm" : "python");
  const binDir = isNpx && platform === "win32" ? installDir : path.join(installDir, "bin");
  mkdirP(binDir);
  const commandEnv: EnvMap = isNpx
    ? { ...env, npm_config_prefix: installDir }
    : { ...env, UV_TOOL_DIR: installDir, UV_TOOL_BIN_DIR: binDir };
  if (isNpx) delete commandEnv.NPM_CONFIG_PREFIX;
  await runCommand(
    isNpx ? "npm" : "uv",
    isNpx ? ["install", "--global", spec] : ["tool", "install", "--force", spec],
    commandEnv,
    "install_failed",
  );

  const command = installedPackageCommand(agent.id, spec, isNpx, installDir, binDir, platform);
  const pathSeparator = platform === "win32" ? ";" : ":";
  const otherPaths =
    env.PATH?.split(pathSeparator).filter((entry) => entry && entry !== binDir) ?? [];
  return installed(command, installDir, { PATH: [binDir, ...otherPaths].join(pathSeparator) });
};
