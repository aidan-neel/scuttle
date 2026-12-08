interface WindowsHostEnv {
  readonly localAppDataWin: string;
  readonly appDataWin: string;
  readonly bunExeExecPath: string;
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

export const readWindowsCommandOutput = async (command: string): Promise<string> => {
  const { stdout, stderr, exitCode } = await capture(["cmd.exe", "/c", command], WINDOWS_CWD);
  if (exitCode !== 0) {
    throw new Error(`Windows command failed (${exitCode}): ${stderr || command}`);
  }
  return stdout;
};

export const runPowerShell = async (script: string): Promise<string> => {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout, stderr, exitCode } = await capture(
    ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    WINDOWS_CWD,
  );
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

export const readWindowsHostEnv = async (): Promise<WindowsHostEnv> => {
  const [localAppDataWin, appDataWin, whereBun] = await Promise.all([
    readWindowsCommandOutput("echo %LOCALAPPDATA%"),
    readWindowsCommandOutput("echo %APPDATA%"),
    readWindowsCommandOutput("where bun"),
  ]);
  const bunExeWin = firstLine(whereBun);
  if (bunExeWin === undefined) {
    throw new Error(
      'Could not find bun.exe on Windows. Install it with: powershell -c "irm bun.sh/install.ps1 | iex"',
    );
  }
  return { localAppDataWin, appDataWin, bunExeExecPath: await toHostFsPath(bunExeWin) };
};

export const psQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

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
