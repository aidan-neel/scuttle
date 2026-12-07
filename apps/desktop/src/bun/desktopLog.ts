import { createRotatingLogWriter } from "./serverLog.ts";

const MAX_DESKTOP_LOG_BYTES = 2 * 1024 * 1024;
const MAX_FIELD_CHARS = 4_000;
const SECRET_KEY_RE = /token|secret|password|passwd|authorization|cookie|api[-_]?key|credential/i;
const SECRET_ASSIGNMENT_RE =
  /\b([\w.-]*(?:token|secret|passw(?:or)?d|api[-_]?key|private[-_]?key|credential|cookie)[\w.-]*)("?\s*[=:]\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;&"'}]+)/gi;
const SECRET_VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b([a-z][\w+.-]*:\/\/)[^\s/@"'<>]+@/gi, "$1[redacted]@"],
  [/\b([a-z][\w+.-]*:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/gi, "$1?[redacted]"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, "$1-[redacted]"],
  [/\b(gh[pousr]|github_pat)_[A-Za-z0-9_]{8,}/g, "$1_[redacted]"],
  [SECRET_ASSIGNMENT_RE, "$1$2[redacted]"],
  [/\b(authorization)("?\s*[=:]\s*)("(?:[^"\\]|\\.)*"|[^\r\n,;}]+)/gi, "$1$2[redacted]"],
];

export type DesktopLogLevel = "info" | "warn" | "error";

export interface DesktopLogger {
  readonly log: (level: DesktopLogLevel, event: string, detail?: unknown) => void;
}

export const redactText = (text: string): string => {
  const redacted = SECRET_VALUE_PATTERNS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    text,
  );

  return redacted.length > MAX_FIELD_CHARS
    ? `${redacted.slice(0, MAX_FIELD_CHARS)}… (${redacted.length - MAX_FIELD_CHARS} more chars)`
    : redacted;
};

export const sanitizeLogDetail = (value: unknown, depth = 0): unknown => {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      ...(value.stack === undefined ? {} : { stack: redactText(value.stack) }),
    };
  }
  if (typeof value === "string") return redactText(value);
  if (typeof value !== "object" || value === null) return value;
  if (depth >= 4) return "[nested]";
  if (Array.isArray(value))
    return value.slice(0, 50).map((item) => sanitizeLogDetail(item, depth + 1));

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEY_RE.test(key) ? "[redacted]" : sanitizeLogDetail(item, depth + 1),
    ]),
  );
};

export const createDesktopLogger = (options: {
  readonly logDir: string;
  readonly maxBytes?: number;
  readonly now?: () => Date;
}): DesktopLogger => {
  const write = createRotatingLogWriter(
    options.logDir,
    "desktop-main.log",
    options.maxBytes ?? MAX_DESKTOP_LOG_BYTES,
  );
  const now = options.now ?? (() => new Date());

  return {
    log: (level, event, detail) => {
      const entry = {
        ts: now().toISOString(),
        level,
        event,
        ...(detail === undefined ? {} : { detail: sanitizeLogDetail(detail) }),
      };
      try {
        write(`${JSON.stringify(entry)}\n`);
      } catch {
        write(`${JSON.stringify({ ...entry, detail: "[unserializable]" })}\n`);
      }
    },
  };
};
