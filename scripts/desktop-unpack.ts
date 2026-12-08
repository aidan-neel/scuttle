import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { capture, psQuote, runPowerShell, toWindowsPath } from "./desktop-wsl.ts";

const runChecked = async (argv: readonly string[], cwd?: string): Promise<string> => {
  const result = await capture(argv, cwd);
  if (result.exitCode !== 0) {
    const name = NodePath.basename(argv[0] ?? "command");
    throw new Error(
      `${name} ${argv.slice(1).join(" ")} exited with ${result.exitCode}: ${result.stderr || result.stdout}`,
    );
  }
  return result.stdout;
};

// NSIS reads /D= and _?= only as the last argument and only unquoted, even with spaces in the path.
export const nsisInstallArgs = (installDirWin: string | undefined): readonly string[] =>
  installDirWin === undefined ? ["/S"] : ["/S", `/D=${installDirWin}`];

// Without _?= the NSIS uninstaller copies itself to %TEMP% and returns before it finishes.
export const nsisUninstallArgs = (waitInDirWin: string | undefined): readonly string[] =>
  waitInDirWin === undefined ? ["/S"] : ["/S", `_?=${waitInDirWin}`];

// Bun and WSL interop quote any argument with a space, so Start-Process gets one verbatim string.
// Reading Handle before the wait keeps ExitCode available in Windows PowerShell.
export const nsisLaunchScript = (exeWinPath: string, args: readonly string[]): string => `
$ErrorActionPreference = 'Stop'
$process = Start-Process -FilePath ${psQuote(exeWinPath)} -ArgumentList ${psQuote(args.join(" "))} -PassThru
$null = $process.Handle
$process.WaitForExit()
exit $process.ExitCode
`;

const runNsis = async (exe: string, args: readonly string[]): Promise<void> => {
  const script = nsisLaunchScript(await toWindowsPath(exe), args);
  try {
    await runPowerShell(script);
  } catch (error) {
    throw new Error(`${NodePath.basename(exe)} ${args.join(" ")} failed.`, { cause: error });
  }
};

export const installNsisSilently = async (
  setupExe: string,
  installDir: string | undefined,
): Promise<void> => {
  const installDirWin = installDir === undefined ? undefined : await toWindowsPath(installDir);
  await runNsis(setupExe, nsisInstallArgs(installDirWin));
};

export const uninstallNsisSilently = async (
  installDir: string,
  options: { readonly wait: boolean },
): Promise<boolean> => {
  const uninstaller = NodePath.join(installDir, "uninstall.exe");
  if (!NodeFS.existsSync(uninstaller)) return false;

  const waitInDirWin = options.wait ? await toWindowsPath(installDir) : undefined;
  await runNsis(uninstaller, nsisUninstallArgs(waitInDirWin));
  return true;
};

export const extractAppImage = async (appImage: string, workDir: string): Promise<string> => {
  const copy = NodePath.join(workDir, "Scuttle.AppImage");
  NodeFS.copyFileSync(appImage, copy);
  NodeFS.chmodSync(copy, 0o755);
  await runChecked([copy, "--appimage-extract"], workDir);
  return NodePath.join(workDir, "squashfs-root");
};

export const extractDeb = async (deb: string, into: string): Promise<string> => {
  await runChecked(["dpkg-deb", "-x", deb, into]);
  return into;
};

export const readDebFields = async (
  deb: string,
  fields: readonly string[],
): Promise<Readonly<Record<string, string>>> => {
  const output = await runChecked(["dpkg-deb", "-f", deb, ...fields]);
  return Object.fromEntries(
    output
      .split("\n")
      .map((line) => /^([\w-]+):\s*(.*)$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map((match) => [match[1]!, match[2]!.trim()]),
  );
};
