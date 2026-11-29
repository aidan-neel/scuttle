export type PrForge = "github" | "gitlab";

export interface PrRef {
  readonly kind: "pr";
  readonly url: string;
  readonly canonicalUrl: string;
  readonly forge: PrForge;
  readonly repo: string;
  readonly number: number;
}

export interface ThreadRef {
  readonly kind: "thread";
  readonly threadId: string;
}

export interface IssueRef {
  readonly kind: "issue";
  readonly key: string;
}

export type EntityRef = PrRef | ThreadRef | IssueRef;

export type TextSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "entity"; readonly ref: EntityRef; readonly text: string };

const THREAD_SCHEME = "scuttle-thread://";
const THREAD_ID = /^[A-Za-z0-9_-]+$/;
const ISSUE_KEY = /^[A-Z]{2,10}-\d+$/;
const ISSUE_KEY_IN = /\b([A-Z]{2,10}-\d+)\b/;
const GITHUB_PR =
  /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i;
const GITLAB_MR =
  /^(https?:\/\/[^/\s]+)\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)(?:[/?#].*)?$/i;
const TOKEN = /scuttle-thread:\/\/[A-Za-z0-9_-]+|https?:\/\/[^\s<>]+|\b[A-Z]{2,10}-\d+\b/g;
const TRAILING_PUNCTUATION = /[.,;:!?'")\]]+$/;
const ENTITY_HINT = /scuttle-thread:\/\/|https?:\/\/|\b[A-Z]{2,10}-\d/;

export const parsePrUrl = (url: string): PrRef | null => {
  const github = GITHUB_PR.exec(url);
  if (github?.[1] !== undefined && github[2] !== undefined) {
    const repo = github[1];
    const number = Number(github[2]);
    const canonicalUrl = `https://github.com/${repo}/pull/${number}`;
    return { kind: "pr", url, canonicalUrl, forge: "github", repo, number };
  }
  const gitlab = GITLAB_MR.exec(url);
  if (gitlab?.[1] !== undefined && gitlab[2] !== undefined && gitlab[3] !== undefined) {
    const repo = gitlab[2];
    const number = Number(gitlab[3]);
    const canonicalUrl = `${gitlab[1]}/${repo}/-/merge_requests/${number}`;
    return { kind: "pr", url, canonicalUrl, forge: "gitlab", repo, number };
  }
  return null;
};

export const parseThreadTarget = (href: string): ThreadRef | null => {
  let id: string | null = null;
  if (href.startsWith(THREAD_SCHEME)) id = href.slice(THREAD_SCHEME.length);
  else if (href.startsWith("/threads/")) id = href.slice("/threads/".length);
  if (id === null) return null;
  const clean = id.replace(/[/?#].*$/, "");
  return THREAD_ID.test(clean) ? { kind: "thread", threadId: clean } : null;
};

const parseIssueTarget = (href: string, label: string): IssueRef | null => {
  if (href !== "/issues" && !href.startsWith("/issues/") && !href.startsWith("/issues?")) {
    return null;
  }
  const key = ISSUE_KEY_IN.exec(href)?.[1] ?? ISSUE_KEY_IN.exec(label)?.[1];
  return key === undefined ? null : { kind: "issue", key };
};

export const classifyLinkTarget = (href: string, label = ""): EntityRef | null =>
  parseThreadTarget(href) ?? parsePrUrl(href) ?? parseIssueTarget(href, label.trim());

export const prNumberLabel = (pr: Pick<PrRef, "forge" | "number">): string =>
  `${pr.forge === "gitlab" ? "!" : "#"}${pr.number}`;

const normalizeUrl = (value: string) => value.trim().replace(/\/+$/, "").toLowerCase();

export const isGenericPrLabel = (pr: PrRef, label: string): boolean => {
  const text = label.trim();
  if (text.length === 0) return true;
  if (normalizeUrl(text) === normalizeUrl(pr.url)) return true;
  if (normalizeUrl(text) === normalizeUrl(pr.canonicalUrl)) return true;
  if (parsePrUrl(text)?.number === pr.number) return true;
  const n = String(pr.number);
  const repo = pr.repo.toLowerCase();
  const lower = text.toLowerCase().replace(/\s+/g, " ");
  return (
    lower === `#${n}` ||
    lower === `!${n}` ||
    lower === `pr #${n}` ||
    lower === `pr ${n}` ||
    lower === `mr !${n}` ||
    lower === `mr ${n}` ||
    lower === `pull request #${n}` ||
    lower === `merge request !${n}` ||
    lower === `${repo}#${n}` ||
    lower === `${repo}!${n}`
  );
};

export const hasCustomLabel = (entity: EntityRef, label: string, href: string): boolean => {
  const text = label.trim();
  if (text.length === 0 || text === href.trim()) return false;
  if (entity.kind === "pr") return !isGenericPrLabel(entity, text);
  if (entity.kind === "thread") return parseThreadTarget(text)?.threadId !== entity.threadId;
  return true;
};

export const isIssueKey = (value: string): boolean => ISSUE_KEY.test(value);

export const mayContainEntity = (text: string): boolean => ENTITY_HINT.test(text);

const pushText = (segments: Array<TextSegment>, text: string) => {
  if (text.length === 0) return;
  const last = segments.at(-1);
  if (last?.kind === "text") {
    segments[segments.length - 1] = { kind: "text", text: last.text + text };
  } else {
    segments.push({ kind: "text", text });
  }
};

const classifyToken = (
  raw: string,
  isKnownIssueKey: (key: string) => boolean,
): { readonly ref: EntityRef; readonly text: string } | null => {
  if (raw.startsWith(THREAD_SCHEME)) {
    const ref = parseThreadTarget(raw);
    return ref === null ? null : { ref, text: raw };
  }
  if (raw.startsWith("http")) {
    const text = raw.replace(TRAILING_PUNCTUATION, "");
    const ref = parsePrUrl(text);
    return ref === null ? null : { ref, text };
  }
  return isKnownIssueKey(raw) ? { ref: { kind: "issue", key: raw }, text: raw } : null;
};

export const linkifyText = (
  text: string,
  isKnownIssueKey: (key: string) => boolean,
): ReadonlyArray<TextSegment> => {
  if (!mayContainEntity(text)) return [{ kind: "text", text }];
  const segments: Array<TextSegment> = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index;
    const hit = classifyToken(match[0], isKnownIssueKey);
    if (hit === null) continue;
    pushText(segments, text.slice(cursor, start));
    segments.push({ kind: "entity", ref: hit.ref, text: hit.text });
    cursor = start + hit.text.length;
  }
  pushText(segments, text.slice(cursor));
  return segments.length > 0 ? segments : [{ kind: "text", text }];
};
