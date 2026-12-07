import type { DesktopWslDistro } from "@scuttle/contracts";

const IGNORED_WSL_DISTROS = new Set(["docker-desktop", "docker-desktop-data"]);
const WSL_LIST_TIMEOUT_MS = 10_000;

const decodeWslOutput = (rawBytes: Uint8Array | string): string => {
  if (typeof rawBytes === "string") return rawBytes.replace(/^\uFEFF/, "").replaceAll("\u0000", "");
  if (rawBytes.length >= 2 && rawBytes[0] === 0xff && rawBytes[1] === 0xfe) {
    return Buffer.from(rawBytes.subarray(2)).toString("utf16le").replaceAll("\u0000", "");
  }
  if (
    rawBytes.length >= 3 &&
    rawBytes[0] === 0xef &&
    rawBytes[1] === 0xbb &&
    rawBytes[2] === 0xbf
  ) {
    return Buffer.from(rawBytes.subarray(3)).toString("utf8").replaceAll("\u0000", "");
  }
  const sampleLimit = Math.min(rawBytes.length, 64);
  let looksUtf16Le = false;
  for (let i = 1; i < sampleLimit; i += 2) {
    if (rawBytes[i] === 0x00 && rawBytes[i - 1] !== 0x00) {
      looksUtf16Le = true;
      break;
    }
  }
  return Buffer.from(rawBytes)
    .toString(looksUtf16Le ? "utf16le" : "utf8")
    .replace(/^\uFEFF/, "")
    .replaceAll("\u0000", "");
};

export const parseWslListVerbose = (
  rawBytes: Uint8Array | string,
): ReadonlyArray<DesktopWslDistro> => {
  const distros: DesktopWslDistro[] = [];
  for (const rawLine of decodeWslOutput(rawBytes).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\*)?\s*(.+?)\s+(\S+)\s+(\d+)\s*$/.exec(line);
    if (!match) continue;
    const name = match[2]!.trim();
    const version = Number.parseInt(match[4]!, 10);
    if (!name || !Number.isFinite(version) || version <= 0) continue;
    if (IGNORED_WSL_DISTROS.has(name.toLowerCase())) continue;
    distros.push({ name, isDefault: match[1] === "*", state: match[3]!.trim(), version });
  }
  return distros;
};

export const listWslDistros = async (
  command: ReadonlyArray<string> = ["wsl.exe", "-l", "-v"],
  timeoutMs = WSL_LIST_TIMEOUT_MS,
): Promise<ReadonlyArray<DesktopWslDistro>> => {
  try {
    const proc = Bun.spawn([...command], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      windowsHide: true,
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    const [rawBytes, exitCode] = await Promise.all([
      new Response(proc.stdout).bytes(),
      proc.exited,
    ]);
    return exitCode === 0 ? parseWslListVerbose(rawBytes) : [];
  } catch {
    return [];
  }
};
