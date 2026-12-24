const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ANSI_PATTERN = new RegExp(
  `${ESC}(?:\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|\\[[0-?]*[ -/]*[@-~]|[@-Z\\\\-_])`,
  "g",
);

const EXPLICIT_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\bxai-[A-Za-z0-9_-]{10,}/g,
  /\bcog_[A-Za-z0-9_-]+/g,
  /\bsk-ant-[A-Za-z0-9_-]{6,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bAIza[A-Za-z0-9_-]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

const GENERIC_SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\b[A-Za-z0-9+/_-]{40,}={0,2}/g,
  /\b[0-9a-fA-F]{32,}\b/g,
  /\b[A-Za-z0-9]{32}\b/g,
];

const ANY_URL_PATTERN = /https?:\/\/[^\s"'<>]+/g;
const URL_PATTERN = /https:\/\/[^\s"'<>]+/;
const URL_CONTINUATION = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/;
const WRAPPED_LINE_MIN = 60;
const DEVICE_CODE_PATTERN = /\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/;
const LABELLED_CODE_PATTERN = /\bcode\b[^\n]{0,24}?\b([A-Z0-9]{8})\b/i;
const PASTE_PATTERN = /\bpaste\b[^\n]*\bcode\b|\bcode here\b|\benter the code (?:below|here)\b/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

export interface ParsedLoginOutput {
  readonly url: string | null;
  readonly code: string | null;
  readonly acceptsCode: boolean;
  readonly message: string;
}

export const stripAnsi = (text: string): string => text.replace(ANSI_PATTERN, "");

const applyPatterns = (text: string, patterns: ReadonlyArray<RegExp>): string =>
  patterns.reduce((out, pattern) => out.replace(pattern, "[redacted]"), text);

/** Hides credentials with a known shape, and keeps other long words such as branch names. */
export const redactKnownSecrets = (text: string): string =>
  applyPatterns(text, EXPLICIT_SECRET_PATTERNS);

export const redactSecrets = (text: string): string => {
  const afterExplicit = redactKnownSecrets(text);
  let result = "";
  let lastIndex = 0;
  for (const match of afterExplicit.matchAll(ANY_URL_PATTERN)) {
    const start = match.index ?? 0;
    result += applyPatterns(afterExplicit.slice(lastIndex, start), GENERIC_SECRET_PATTERNS);
    result += match[0];
    lastIndex = start + match[0].length;
  }
  result += applyPatterns(afterExplicit.slice(lastIndex), GENERIC_SECRET_PATTERNS);
  return result;
};

export const truncate = (text: string, max = 200): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

export const safeErrorLine = (text: string, max = 200): string =>
  truncate(redactSecrets(stripAnsi(text)).replace(/\s+/g, " ").trim(), max);

const isLocalUrl = (candidate: string): boolean => {
  try {
    return LOCAL_HOSTS.has(new URL(candidate).hostname);
  } catch {
    return true;
  }
};

const trimUrlTail = (candidate: string): string => candidate.replace(/[.,;:!?)\]}>]+$/, "");

const joinWrappedUrls = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  const joined: string[] = [];
  let previousRaw = "";
  for (const line of lines) {
    const last = joined.at(-1);
    const wraps =
      last !== undefined &&
      previousRaw.length >= WRAPPED_LINE_MIN &&
      URL_PATTERN.test(last) &&
      !/\s/.test(last.slice(last.indexOf("https://"))) &&
      URL_CONTINUATION.test(line);
    if (wraps) joined[joined.length - 1] = last + line;
    else joined.push(line);
    previousRaw = line;
  }
  return joined;
};

const cleanLines = (raw: string): ReadonlyArray<string> =>
  stripAnsi(raw)
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

export const lastMeaningfulLine = (raw: string): string | null => {
  const line = cleanLines(raw).at(-1);
  return line === undefined ? null : safeErrorLine(line.replace(/\s*>\s*$/, ""));
};

const findUrl = (lines: ReadonlyArray<string>): string | null => {
  const urls = lines.flatMap((line) => {
    const match = URL_PATTERN.exec(line);
    return match ? [trimUrlTail(match[0])] : [];
  });
  return urls.find((candidate) => !isLocalUrl(candidate)) ?? null;
};

const findCode = (lines: ReadonlyArray<string>): string | null => {
  const text = lines.map((line) => line.replace(/https:\/\/\S+/g, " ")).join("\n");
  const dashed = DEVICE_CODE_PATTERN.exec(text)?.[1];
  if (dashed !== undefined) return dashed;
  const labelled = LABELLED_CODE_PATTERN.exec(text)?.[1];
  return labelled !== undefined && /\d/.test(labelled) ? labelled.toUpperCase() : null;
};

export const loginMessage = (
  parsed: Omit<ParsedLoginOutput, "message">,
  fallback: string,
): string => {
  if (parsed.url !== null && parsed.code !== null)
    return "Open the link, then enter the code shown here.";
  if (parsed.url !== null && parsed.acceptsCode)
    return "Finish signing in in your browser, then paste the code it shows.";
  if (parsed.url !== null) return "Finish signing in in your browser.";
  if (parsed.acceptsCode) return "Paste the sign-in code to continue.";
  return fallback;
};

const isAntigravityCodeCallbackUrl = (candidate: string | null): boolean => {
  if (candidate === null) return false;
  try {
    const parsed = new URL(candidate);
    return (
      parsed.hostname === "accounts.google.com" &&
      parsed.searchParams.get("redirect_uri") === "https://antigravity.google/oauth-callback"
    );
  } catch {
    return false;
  }
};

export const parseLoginOutput = (raw: string): ParsedLoginOutput => {
  const lines = joinWrappedUrls(cleanLines(raw));
  const url = findUrl(lines);
  const code = findCode(lines);
  const acceptsCode = PASTE_PATTERN.test(lines.join("\n")) || isAntigravityCodeCallbackUrl(url);
  const fallback = lastMeaningfulLine(raw) ?? "Waiting for the sign-in to finish.";

  return { url, code, acceptsCode, message: loginMessage({ url, code, acceptsCode }, fallback) };
};
