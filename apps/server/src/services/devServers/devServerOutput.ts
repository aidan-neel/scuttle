import type { DevServerLogLine } from "@scuttle/contracts";

export const MAX_LOG_LINES = 500;
export const MAX_LOG_BYTES = 128 * 1024;
const MAX_LINE_CHARS = 4_000;

const ANSI_PATTERN = new RegExp(
  [
    "\\u001B\\][^\\u0007\\u001B]*(?:\\u0007|\\u001B\\\\)",
    "\\u001B\\[[0-9;?]*[ -/]*[@-~]",
    "\\u001B[@-Z\\\\-_]",
  ].join("|"),
  "g",
);

const LOCAL_URL_PATTERN =
  /\b(https?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{1,5})/i;

export const stripAnsi = (text: string): string => text.replace(ANSI_PATTERN, "");

export interface DetectedUrl {
  readonly port: number;
  readonly url: string;
}

export const parseLocalUrl = (text: string): DetectedUrl | null => {
  const match = LOCAL_URL_PATTERN.exec(text);
  if (match === null) return null;

  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;

  return { port, url: `${match[1]?.toLowerCase()}://127.0.0.1:${port}` };
};

export interface LogBuffer {
  lines: DevServerLogLine[];
  bytes: number;
  truncated: boolean;
}

export const createLogBuffer = (): LogBuffer => ({ lines: [], bytes: 0, truncated: false });

const lineBytes = (line: DevServerLogLine): number => line.text.length + 16;

export const pushLogLine = (buffer: LogBuffer, line: DevServerLogLine): void => {
  buffer.lines.push(line);
  buffer.bytes += lineBytes(line);

  let drop = 0;
  while (
    buffer.lines.length - drop > 1 &&
    (buffer.lines.length - drop > MAX_LOG_LINES || buffer.bytes > MAX_LOG_BYTES)
  ) {
    const dropped = buffer.lines[drop];
    if (dropped === undefined) break;
    buffer.bytes -= lineBytes(dropped);
    drop += 1;
  }

  if (drop === 0) return;
  buffer.lines.splice(0, drop);
  buffer.truncated = true;
};

export const tailLogLines = (
  buffer: LogBuffer,
  tail: number | undefined,
): { readonly lines: ReadonlyArray<DevServerLogLine>; readonly truncated: boolean } => {
  if (tail === undefined || tail >= buffer.lines.length) {
    return { lines: [...buffer.lines], truncated: buffer.truncated };
  }

  const count = Math.max(0, Math.floor(tail));
  return { lines: count === 0 ? [] : buffer.lines.slice(-count), truncated: true };
};

export interface LineSplitter {
  readonly push: (chunk: string) => void;
  readonly flush: () => void;
}

export const createLineSplitter = (onLine: (line: string) => void): LineSplitter => {
  let pending = "";

  const emit = (raw: string) => {
    const line = stripAnsi(raw.replace(/\r$/, "")).slice(0, MAX_LINE_CHARS);
    if (line.length > 0) onLine(line);
  };

  return {
    push: (chunk) => {
      pending += chunk;
      const parts = pending.split("\n");
      pending = (parts.pop() ?? "").slice(-MAX_LINE_CHARS * 2);
      for (const part of parts) emit(part);
    },
    flush: () => {
      const rest = pending;
      pending = "";
      emit(rest);
    },
  };
};
