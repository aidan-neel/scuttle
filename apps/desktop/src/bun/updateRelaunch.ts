import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface RelaunchPlan {
  readonly platform: "darwin" | "win32";
  readonly pid: number;
  readonly targetApp: string;
  readonly stagedApp: string;
  readonly stageRoot: string;
}

export type SpawnDetached = (command: string, args: ReadonlyArray<string>) => void;

const shQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;

const psQuote = (value: string): string => `'${value.replaceAll("'", "''")}'`;

export const renderMacRelaunchScript = (plan: RelaunchPlan): string => `#!/bin/sh
PID=${plan.pid}
TARGET=${shQuote(plan.targetApp)}
STAGED=${shQuote(plan.stagedApp)}
STAGE_ROOT=${shQuote(plan.stageRoot)}
BACKUP="$TARGET.bak"

i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then
    exit 1
  fi
  sleep 0.2
done

rm -rf "$BACKUP"
if mv "$TARGET" "$BACKUP"; then
  if mv "$STAGED" "$TARGET"; then
    xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true
    rm -rf "$BACKUP"
  else
    rm -rf "$TARGET"
    mv "$BACKUP" "$TARGET"
  fi
fi

rm -rf "$STAGE_ROOT"
open -n "$TARGET"
rm -f "$0"
`;

export const renderWindowsRelaunchScript = (
  plan: RelaunchPlan,
): string => `$ErrorActionPreference = 'Stop'
$target = ${psQuote(plan.targetApp)}
$staged = ${psQuote(plan.stagedApp)}
$stageRoot = ${psQuote(plan.stageRoot)}
$backup = "$target.bak"

try { Wait-Process -Id ${plan.pid} -Timeout 120 -ErrorAction SilentlyContinue } catch {}

for ($i = 0; $i -lt 60; $i++) {
  $busy = Get-Process -ErrorAction SilentlyContinue | Where-Object {
    $_.Path -and $_.Path.StartsWith($target + '\\', [System.StringComparison]::OrdinalIgnoreCase)
  }
  if (-not $busy) { break }
  Start-Sleep -Milliseconds 500
}

if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force }

$moved = $false
for ($i = 0; $i -lt 20 -and -not $moved; $i++) {
  try {
    Move-Item -LiteralPath $target -Destination $backup
    $moved = $true
  } catch {
    Start-Sleep -Milliseconds 500
  }
}

if ($moved) {
  try {
    Move-Item -LiteralPath $staged -Destination $target
    Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
  } catch {
    if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
    Move-Item -LiteralPath $backup -Destination $target
  }
}

Remove-Item -LiteralPath $stageRoot -Recurse -Force -ErrorAction SilentlyContinue
Start-Process -FilePath (Join-Path $target 'bin\\launcher.exe')
Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
`;

export const spawnDetachedProcess: SpawnDetached = (command, args) => {
  const child = NodeChildProcess.spawn(command, [...args], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.unref();
};

export const launchRelaunchHelper = (
  plan: RelaunchPlan,
  scriptDir: string,
  spawnDetached: SpawnDetached,
): void => {
  NodeFS.mkdirSync(scriptDir, { recursive: true });
  if (plan.platform === "darwin") {
    const scriptPath = NodePath.join(scriptDir, "apply-update.sh");
    NodeFS.writeFileSync(scriptPath, renderMacRelaunchScript(plan), { mode: 0o700 });
    spawnDetached("/bin/sh", [scriptPath]);
    return;
  }

  const scriptPath = NodePath.join(scriptDir, "apply-update.ps1");
  NodeFS.writeFileSync(scriptPath, renderWindowsRelaunchScript(plan));
  spawnDetached("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-WindowStyle",
    "Hidden",
    "-File",
    scriptPath,
  ]);
};
