export interface ThreadLinkTarget {
  readonly threadId: string;
  readonly environmentId?: string;
}

const THREAD_SCHEME = "scuttle-thread://";
const THREADS_PATH = "/threads/";
const ENVIRONMENT_THREADS_PREFIX = "/e/";
const PATH_SEPARATOR = /[/\\]/;
const RAW_WHITESPACE = /\s/;

const hasControlCharacter = (value: string): boolean => {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
};

const stripQueryAndHash = (href: string): string => {
  const cut = href.search(/[?#]/);
  return cut === -1 ? href : href.slice(0, cut);
};

const decodeSegment = (raw: string): string | null => {
  if (raw.length === 0 || RAW_WHITESPACE.test(raw)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (decoded.length === 0 || decoded.trim().length === 0) return null;
  if (decoded === "." || decoded === "..") return null;
  if (hasControlCharacter(decoded) || PATH_SEPARATOR.test(decoded)) return null;
  return decoded;
};

export const parseThreadLinkTarget = (href: string): ThreadLinkTarget | null => {
  const clean = stripQueryAndHash(href);
  if (clean.startsWith(THREAD_SCHEME)) {
    const rest = clean.slice(THREAD_SCHEME.length);
    const segments = rest.split("/");
    if (segments.length === 1) {
      const threadId = decodeSegment(segments[0]!);
      return threadId === null ? null : { threadId };
    }
    if (segments.length === 2) {
      const environmentId = decodeSegment(segments[0]!);
      const threadId = decodeSegment(segments[1]!);
      if (environmentId === null || threadId === null) return null;
      return { threadId, environmentId };
    }
    return null;
  }
  if (clean.startsWith(THREADS_PATH)) {
    const rest = clean.slice(THREADS_PATH.length);
    if (rest.includes("/")) return null;
    const threadId = decodeSegment(rest);
    return threadId === null ? null : { threadId };
  }
  if (clean.startsWith(ENVIRONMENT_THREADS_PREFIX)) {
    const segments = clean.slice(ENVIRONMENT_THREADS_PREFIX.length).split("/");
    if (segments.length !== 3 || segments[1] !== "threads") return null;
    const environmentId = decodeSegment(segments[0]!);
    const threadId = decodeSegment(segments[2]!);
    if (environmentId === null || threadId === null) return null;
    return { threadId, environmentId };
  }
  return null;
};

export const formatThreadHref = (threadId: string, environmentId?: string | null): string => {
  const encodedThread = encodeURIComponent(threadId);
  const encodedEnvironment =
    environmentId === undefined || environmentId === null || environmentId.length === 0
      ? ""
      : encodeURIComponent(environmentId);
  return encodedEnvironment.length === 0
    ? `${THREAD_SCHEME}${encodedThread}`
    : `${THREAD_SCHEME}${encodedEnvironment}/${encodedThread}`;
};

export const formatThreadMarkdownLink = (
  title: string,
  threadId: string,
  environmentId?: string | null,
): string => {
  const label = title.trim() || "Thread";
  const escaped = label.replace(/[[\]]/g, "\\$&");
  return `[${escaped}](${formatThreadHref(threadId, environmentId)})`;
};
