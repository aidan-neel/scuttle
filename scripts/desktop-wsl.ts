import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface WindowsHostDirs {
  readonly localAppDataWin: string;
  readonly appDataWin: string;
  readonly userProfileWin: string;
}

export interface WindowsHostEnv extends WindowsHostDirs {
  readonly bunWinPath: string;
  readonly bunExeExecPath: string;
  readonly rustcWinPath: string;
  readonly rustcExeExecPath: string;
  readonly extraWinPathDirs: readonly string[];
}

export interface ResolvedWindowsExecutable {
  readonly winPath: string;
  readonly fromPath: boolean;
}

export const isWslHost = (): boolean =>
  process.platform === "linux" &&
  process.env.SCUTTLE_DESKTOP_FORCE_LINUX !== "1" &&
  (Boolean(process.env.WSL_DISTRO_NAME) || Boolean(process.env.WSL_INTEROP));

export const isWindowsDesktopTarget = (): boolean => process.platform === "win32" || isWslHost();

export const withWslEnv = (keys: readonly string[]): Record<string, string | undefined> => {
  const existing = process.env.WSLENV?.trim();
  const merged = existing ? `${existing}:${keys.join(":")}` : keys.join(":");
  return {
    ...process.env,
    WSLENV: merged,
  };
};

const WINDOWS_CWD = process.platform === "win32" ? undefined : "/mnt/c";

export const capture = async (argv: ReadonlyArray<string>, cwd?: string) => {
  const proc = Bun.spawn([...argv], {
    ...(cwd === undefined ? {} : { cwd }),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
};

type Captured = Awaited<ReturnType<typeof capture>>;

const INTEROP_RETRY_DELAYS_MS = [500, 1500, 3000];

export const isInteropLaunchFailure = (result: Captured): boolean =>
  result.exitCode !== 0 && /UtilAcceptVsock|accept4 failed/.test(result.stderr);

export const retryInteropLaunch = async (
  run: () => Promise<Captured>,
  delaysMs: readonly number[] = INTEROP_RETRY_DELAYS_MS,
  sleep: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<Captured> => {
  let result = await run();
  for (const delayMs of delaysMs) {
    if (!isInteropLaunchFailure(result)) return result;
    await sleep(delayMs);
    result = await run();
  }
  if (!isInteropLaunchFailure(result)) return result;

  throw new Error(
    `WSL could not start a Windows process after ${delaysMs.length + 1} tries (${result.stderr}). Run \`wsl --shutdown\` in PowerShell, reopen your WSL terminal, and try again.`,
  );
};

const captureWindows = (argv: ReadonlyArray<string>) =>
  retryInteropLaunch(() => capture(argv, WINDOWS_CWD));

export const readWindowsCommandOutput = async (command: string): Promise<string> => {
  const { stdout, stderr, exitCode } = await captureWindows(["cmd.exe", "/c", command]);
  if (exitCode !== 0) {
    throw new Error(`Windows command failed (${exitCode}): ${stderr || command}`);
  }
  return stdout;
};

export const runPowerShell = async (script: string): Promise<string> => {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout, stderr, exitCode } = await captureWindows([
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-EncodedCommand",
    encoded,
  ]);
  if (exitCode !== 0) throw new Error(`PowerShell failed (${exitCode}): ${stderr || stdout}`);
  return stdout;
};

export const toHostFsPath = async (windowsPath: string): Promise<string> => {
  if (process.platform === "win32") return windowsPath;
  const { stdout, stderr, exitCode } = await capture(["wslpath", "-u", windowsPath]);
  if (exitCode !== 0) {
    throw new Error(`Failed to convert Windows path "${windowsPath}": ${stderr}`);
  }
  return stdout;
};

export const toWindowsPath = async (fsPath: string): Promise<string> => {
  if (process.platform === "win32" || /^[a-zA-Z]:[\\/]/.test(fsPath) || fsPath.startsWith("\\\\")) {
    return fsPath.replace(/\//g, "\\");
  }
  const { stdout, stderr, exitCode } = await capture(["wslpath", "-w", fsPath]);
  if (exitCode !== 0) {
    throw new Error(`Failed to convert path "${fsPath}" to Windows path: ${stderr}`);
  }
  return stdout;
};

const firstLine = (output: string): string | undefined =>
  output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);

const whereWindowsCommand = async (command: string): Promise<string | undefined> => {
  const { stdout, exitCode } = await captureWindows(["cmd.exe", "/c", `where ${command}`]);
  return exitCode === 0 ? firstLine(stdout) : undefined;
};

const windowsPathExists = async (winPath: string): Promise<boolean> => {
  try {
    return NodeFS.existsSync(await toHostFsPath(winPath));
  } catch {
    return false;
  }
};

const windowsDirname = (winPath: string): string => {
  const index = Math.max(winPath.lastIndexOf("\\"), winPath.lastIndexOf("/"));
  return index > 0 ? winPath.slice(0, index) : winPath;
};

export const findWindowsExecutable = async (
  command: string,
  fallbackWinPaths: readonly string[],
  deps: {
    readonly where?: (cmd: string) => Promise<string | undefined>;
    readonly exists?: (winPath: string) => Promise<boolean>;
  } = {},
): Promise<ResolvedWindowsExecutable | undefined> => {
  const where = deps.where ?? whereWindowsCommand;
  const fromPath = await where(command);
  if (fromPath !== undefined) return { winPath: fromPath, fromPath: true };

  const exists = deps.exists ?? windowsPathExists;
  for (const candidate of fallbackWinPaths) {
    if (await exists(candidate)) return { winPath: candidate, fromPath: false };
  }
  return undefined;
};

export const parseWindowsHostDirs = (output: string): WindowsHostDirs => {
  const [localAppDataWin, appDataWin, userProfileWin] = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (!localAppDataWin || !appDataWin || !userProfileWin || output.includes("%")) {
    throw new Error(`Could not read the Windows user folders from cmd.exe output: ${output}`);
  }

  return { localAppDataWin, appDataWin, userProfileWin };
};

export const readWindowsHostDirs = async (): Promise<WindowsHostDirs> => {
  const output = await readWindowsCommandOutput(
    "echo %LOCALAPPDATA%& echo %APPDATA%& echo %USERPROFILE%",
  );
  return parseWindowsHostDirs(output);
};

const BUN_WINDOWS_ASSET = "bun-windows-x64.zip";

export const bunWindowsDownloadUrls = (version: string) => {
  const clean = version.trim().replace(/^v/, "");
  const base = `https://github.com/oven-sh/bun/releases/download/bun-v${clean}`;
  return {
    assetName: BUN_WINDOWS_ASSET,
    zipUrl: `${base}/${BUN_WINDOWS_ASSET}`,
    shaUrl: `${base}/SHASUMS256.txt`,
  };
};

export const parseBunWindowsSha256 = (
  shasumsText: string,
  assetName = BUN_WINDOWS_ASSET,
): string => {
  for (const rawLine of shasumsText.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(\S+)\s*$/.exec(rawLine.trim());
    if (match?.[2] === assetName) return match[1]!.toLowerCase();
  }
  throw new Error(`SHASUMS256.txt did not list ${assetName}.`);
};

const readPinnedBunVersion = (): string => {
  const versionFile = NodePath.resolve(import.meta.dirname, "../.bun-version");
  const version = NodeFS.readFileSync(versionFile, "utf8").trim();
  if (version.length === 0) throw new Error(`.bun-version at ${versionFile} is empty.`);
  return version;
};

const findFileNamed = (dir: string, targetName: string): string | undefined => {
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) return full;
    if (entry.isDirectory()) {
      const nested = findFileNamed(full, targetName);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
};

const downloadBytes = async (url: string): Promise<Uint8Array> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download ${url} (${response.status} ${response.statusText}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
};

const ensureCachedWindowsBun = async (localAppDataWin: string): Promise<string> => {
  const version = readPinnedBunVersion();
  const cacheDirWin = `${localAppDataWin}\\Scuttle\\cache\\bun-${version}`;
  const cachedWinPath = `${cacheDirWin}\\bun.exe`;
  const cacheDirFs = await toHostFsPath(cacheDirWin);
  const cachedFsPath = NodePath.join(cacheDirFs, "bun.exe");
  if (NodeFS.existsSync(cachedFsPath)) return cachedWinPath;

  const { assetName, zipUrl, shaUrl } = bunWindowsDownloadUrls(version);
  process.stdout.write(`Downloading Windows Bun ${version} into ${cacheDirWin}...\n`);
  const [shaBytes, zipBytes] = await Promise.all([downloadBytes(shaUrl), downloadBytes(zipUrl)]);
  const expectedSha = parseBunWindowsSha256(new TextDecoder().decode(shaBytes), assetName);
  const actualSha = new Bun.CryptoHasher("sha256").update(zipBytes).digest("hex");
  if (actualSha !== expectedSha) {
    throw new Error(
      `SHA-256 mismatch for ${assetName} (expected ${expectedSha}, got ${actualSha}).`,
    );
  }

  const stageDirFs = `${cacheDirFs}.stage-${process.pid}`;
  NodeFS.rmSync(stageDirFs, { recursive: true, force: true });
  NodeFS.mkdirSync(stageDirFs, { recursive: true });
  try {
    const zipFs = NodePath.join(stageDirFs, assetName);
    const extractDirFs = NodePath.join(stageDirFs, "extract");
    NodeFS.writeFileSync(zipFs, zipBytes);
    const [zipWin, extractWin] = await Promise.all([
      toWindowsPath(zipFs),
      toWindowsPath(extractDirFs),
    ]);
    await runPowerShell(
      `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath ${psQuote(zipWin)} -DestinationPath ${psQuote(extractWin)} -Force`,
    );
    const extractedExe = findFileNamed(extractDirFs, "bun.exe");
    if (extractedExe === undefined) {
      throw new Error(`Archive ${assetName} did not contain bun.exe.`);
    }
    NodeFS.mkdirSync(cacheDirFs, { recursive: true });
    NodeFS.copyFileSync(extractedExe, cachedFsPath);
    return cachedWinPath;
  } finally {
    NodeFS.rmSync(stageDirFs, { recursive: true, force: true });
  }
};

export const readWindowsHostEnv = async (): Promise<WindowsHostEnv> => {
  const dirs = await readWindowsHostDirs();
  const [foundBun, rustc] = await Promise.all([
    findWindowsExecutable("bun", [`${dirs.userProfileWin}\\.bun\\bin\\bun.exe`]),
    findWindowsExecutable("rustc", [`${dirs.userProfileWin}\\.cargo\\bin\\rustc.exe`]),
  ]);

  if (rustc === undefined) {
    throw new Error(
      "Could not find rustc.exe on Windows. Install Windows Rust in PowerShell: winget install Rustlang.Rustup (or download the prebuilt installer from https://github.com/aidan-neel/scuttle/releases/latest).",
    );
  }

  const bun: ResolvedWindowsExecutable = foundBun ?? {
    winPath: await ensureCachedWindowsBun(dirs.localAppDataWin),
    fromPath: false,
  };

  const extraWinPathDirs = [bun, rustc]
    .filter((tool) => !tool.fromPath)
    .map((tool) => windowsDirname(tool.winPath));
  const [bunExeExecPath, rustcExeExecPath] = await Promise.all([
    toHostFsPath(bun.winPath),
    toHostFsPath(rustc.winPath),
  ]);

  return {
    ...dirs,
    bunWinPath: bun.winPath,
    bunExeExecPath,
    rustcWinPath: rustc.winPath,
    rustcExeExecPath,
    extraWinPathDirs: [...new Set(extraWinPathDirs)],
  };
};

export const psQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

export const windowsBunCommand = (
  win: Pick<WindowsHostEnv, "bunWinPath" | "bunExeExecPath" | "extraWinPathDirs">,
  args: readonly string[],
): readonly string[] => {
  if (win.extraWinPathDirs.length === 0) return [win.bunExeExecPath, ...args];

  const prefix = psQuote(`${win.extraWinPathDirs.join(";")};`);
  const quotedArgs = args.map(psQuote).join(" ");
  const script = `$env:PATH = ${prefix} + $env:PATH; & ${psQuote(win.bunWinPath)} ${quotedArgs}; exit $LASTEXITCODE`;
  return [
    "powershell.exe",
    "-NoProfile",
    "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64"),
  ];
};

export const stopWindowsProcessesInDir = async (dirWinPath: string): Promise<number> => {
  const normalized = dirWinPath.replace(/\//g, "\\").replace(/\\+$/, "");
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$prefix = ${psQuote(`${normalized}\\`)}
$needle = ${psQuote(normalized)}
$procs = Get-CimInstance Win32_Process | Where-Object {
  ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) -or
  ($_.CommandLine -and $_.CommandLine.IndexOf($needle, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.Name -notmatch '^(powershell|pwsh|cmd|wsl)')
}
$pids = @($procs | Select-Object -ExpandProperty ProcessId -Unique)
foreach ($procId in $pids) {
  & taskkill.exe /F /T /PID $procId 2>$null | Out-Null
}
if ($pids.Count -gt 0) {
  $deadline = [DateTime]::UtcNow.AddSeconds(4)
  while ([DateTime]::UtcNow -lt $deadline) {
    $alive = Get-CimInstance Win32_Process | Where-Object {
      $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
    }
    if (-not $alive) { break }
    Start-Sleep -Milliseconds 150
  }
}
Write-Output $pids.Count
`;
  const output = await runPowerShell(script);
  const parsed = Number.parseInt(output.trim(), 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const removeWindowsDirectory = async (targetWinPath: string): Promise<void> => {
  const target = targetWinPath.replace(/\//g, "\\").replace(/\\+$/, "");
  const script = `
$ErrorActionPreference = 'Stop'
$target = ${psQuote(target)}
if (!(Test-Path -LiteralPath $target)) { exit 0 }
for ($attempt = 1; $attempt -le 6; $attempt++) {
  try {
    Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop
    exit 0
  } catch {
    if ($attempt -eq 6) { throw }
    Start-Sleep -Milliseconds (250 * $attempt)
  }
}
`;
  await runPowerShell(script);
};

export const launchWindowsExecutable = async (
  exeWinPath: string,
  workingDirWinPath: string,
): Promise<void> => {
  const script = `
$ErrorActionPreference = 'Stop'
Start-Process -FilePath ${psQuote(exeWinPath)} -WorkingDirectory ${psQuote(workingDirWinPath)}
`;
  await runPowerShell(script);
};
