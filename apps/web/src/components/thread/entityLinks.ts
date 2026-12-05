type PrForge = "github" | "gitlab";

export interface PrRef {
  readonly kind: "pr";
  readonly url: string;
  readonly canonicalUrl: string;
  readonly forge: PrForge;
  readonly repo: string;
  readonly number: number;
}

interface ThreadRef {
  readonly kind: "thread";
  readonly threadId: string;
}

interface IssueRef {
  readonly kind: "issue";
  readonly key: string | null;
  readonly issueId?: string;
}

export type EntityRef = PrRef | ThreadRef | IssueRef;

type TextSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "entity";
      readonly ref: EntityRef;
      readonly text: string;
      /** Matched a worker bot's name rather than a key or URL. */
      readonly named?: true;
    };

export interface NamedThread {
  readonly name: string;
  readonly threadId: string;
}

const THREAD_SCHEME = "scuttle-thread://";
const ISSUE_SCHEME = "scuttle-issue://";
const THREAD_ID = /^[A-Za-z0-9_-]+$/;
const ISSUE_KEY = /^[A-Z]{2,10}-\d+$/;
const ISSUE_KEY_IN = /\b([A-Z]{2,10}-\d+)\b/;
const GITHUB_PR =
  /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i;
const GITLAB_MR =
  /^(https?:\/\/[^/\s]+)\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)(?:[/?#].*)?$/i;
const JOINS_KEY_BEFORE = String.raw`[\p{L}\p{N}_\-/\\.@#=&?%~$]`;
const JOINS_KEY_AFTER = String.raw`[\p{L}\p{N}_/\\]|[\-.@:=]+[\p{L}\p{N}_]`;
const BARE_KEY = String.raw`(?<!${JOINS_KEY_BEFORE})[A-Z]{2,10}-\d+(?!${JOINS_KEY_AFTER})`;
const TOKEN = new RegExp(
  String.raw`scuttle-(?:thread|issue):\/\/[A-Za-z0-9_-]+|https?:\/\/[^\s<>]+|${BARE_KEY}`,
  "gu",
);
const TRAILING_PUNCTUATION = /[.,;:!?'")\]]+$/;
const MAY_STILL_GROW = /^[-./\\:@=*~]*$/;
const UNCLOSED_CODE_OR_LINK = /`|\[[^\]]*$/;
const USER_VERBATIM = /```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\s]*\)/g;
const ENTITY_HINT = /scuttle-(?:thread|issue):\/\/|https?:\/\/|\b[A-Z]{2,10}-\d/;
const UNTERMINATED_LINK =
  /\[([^\]\n]*)\]\((?:scuttle-(?:thread|issue)|https?):\/\/[^)\s]*(?=\s|$)/g;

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
  if (href.startsWith(ISSUE_SCHEME)) {
    const issueId = href.slice(ISSUE_SCHEME.length).replace(/[/?#].*$/, "");
    if (!THREAD_ID.test(issueId)) return null;
    return { kind: "issue", key: ISSUE_KEY_IN.exec(label)?.[1] ?? null, issueId };
  }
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
  return text !== entity.key;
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

type KeyResolver = (key: string) => IssueRef | ThreadRef | null;

interface KeyedIssue {
  readonly key: string;
  readonly agentId?: string;
}

interface KeyedWorker {
  readonly key?: string;
  readonly childThreadId: string;
}

interface KeyScope {
  readonly issue: (issue: KeyedIssue) => boolean;
  readonly worker: (worker: KeyedWorker) => boolean;
}

interface InProject {
  readonly id: string;
  readonly projectId: string;
}

const EVERY_PROJECT: KeyScope = { issue: () => true, worker: () => true };

export const projectKeyScope = (
  projectId: string | null,
  directory: {
    readonly agents: ReadonlyArray<InProject>;
    readonly threads: ReadonlyArray<InProject>;
  },
): KeyScope => {
  if (projectId === null) return EVERY_PROJECT;
  const holds = (items: ReadonlyArray<InProject>, id: string | undefined) =>
    items.some((item) => item.id === id && item.projectId === projectId);
  return {
    issue: (issue) => holds(directory.agents, issue.agentId),
    worker: (worker) => holds(directory.threads, worker.childThreadId),
  };
};

/** Issues and workers draw keys from one project counter, so a bare key names at most one. */
export const keyResolver =
  (
    issues: ReadonlyArray<KeyedIssue>,
    workers: ReadonlyArray<KeyedWorker>,
    scope: KeyScope = EVERY_PROJECT,
  ): KeyResolver =>
  (key) => {
    if (issues.some((issue) => issue.key === key && scope.issue(issue))) {
      return { kind: "issue", key };
    }
    const worker = workers.find((candidate) => candidate.key === key && scope.worker(candidate));
    return worker === undefined ? null : { kind: "thread", threadId: worker.childThreadId };
  };

const classifyToken = (
  raw: string,
  resolveKey: KeyResolver,
): { readonly ref: EntityRef; readonly text: string } | null => {
  if (raw.startsWith(THREAD_SCHEME)) {
    const ref = parseThreadTarget(raw);
    return ref === null ? null : { ref, text: raw };
  }
  if (raw.startsWith(ISSUE_SCHEME)) {
    const ref = parseIssueTarget(raw, "");
    return ref === null ? null : { ref, text: raw };
  }
  if (raw.startsWith("http")) {
    const text = raw.replace(TRAILING_PUNCTUATION, "");
    const ref = parsePrUrl(text);
    return ref === null ? null : { ref, text };
  }
  const ref = resolveKey(raw);
  return ref === null ? null : { ref, text: raw };
};

export interface LinkifyOptions {
  readonly holdGrowingKeys?: boolean;
  readonly userPlainText?: boolean;
  readonly names?: ReadonlyArray<NamedThread>;
}

const NAME_EDGE = String.raw`[\p{L}\p{N}_]`;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const mentionsName = (text: string, names: ReadonlyArray<NamedThread>): boolean =>
  names.some((named) => text.includes(named.name));

const splitNames = (
  segments: ReadonlyArray<TextSegment>,
  names: ReadonlyArray<NamedThread>,
): ReadonlyArray<TextSegment> => {
  const usable = names.filter((named) => named.name.trim().length > 0);
  if (usable.length === 0) return segments;
  const alternatives = usable
    .map((named) => escapeRegExp(named.name))
    .toSorted((a, b) => b.length - a.length)
    .join("|");
  const pattern = new RegExp(`(?<!${NAME_EDGE})(?:${alternatives})(?!${NAME_EDGE})`, "gu");
  const threadByName = new Map(usable.map((named) => [named.name, named.threadId]));
  const out: Array<TextSegment> = [];
  for (const segment of segments) {
    if (segment.kind !== "text") {
      out.push(segment);
      continue;
    }
    let cursor = 0;
    for (const match of segment.text.matchAll(pattern)) {
      const threadId = threadByName.get(match[0]);
      if (threadId === undefined) continue;
      pushText(out, segment.text.slice(cursor, match.index));
      out.push({ kind: "entity", ref: { kind: "thread", threadId }, text: match[0], named: true });
      cursor = match.index + match[0].length;
    }
    pushText(out, segment.text.slice(cursor));
  }
  return out;
};

const isHeld = (text: string, start: number, end: number): boolean =>
  MAY_STILL_GROW.test(text.slice(end)) || UNCLOSED_CODE_OR_LINK.test(text.slice(0, start));

export const linkifyText = (
  source: string,
  resolveKey: KeyResolver,
  { holdGrowingKeys = false, userPlainText = false, names = [] }: LinkifyOptions = {},
): ReadonlyArray<TextSegment> => {
  const named = userPlainText ? [] : names;
  if (!mayContainEntity(source)) return splitNames([{ kind: "text", text: source }], named);
  const text = userPlainText ? source : source.replace(UNTERMINATED_LINK, "$1");
  const verbatim = userPlainText ? [...text.matchAll(USER_VERBATIM)] : [];
  const segments: Array<TextSegment> = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index;
    const isKey = isIssueKey(match[0]);
    if (userPlainText && !isKey) continue;
    if (!isKey && text.slice(start - 2, start) === "](") continue;
    if (verbatim.some((v) => start >= v.index && start < v.index + v[0].length)) continue;
    if (holdGrowingKeys && isKey && isHeld(text, start, start + match[0].length)) continue;
    const hit = classifyToken(match[0], resolveKey);
    if (hit === null) continue;
    pushText(segments, text.slice(cursor, start));
    segments.push({ kind: "entity", ref: hit.ref, text: hit.text });
    cursor = start + hit.text.length;
  }
  pushText(segments, text.slice(cursor));
  return splitNames(segments.length > 0 ? segments : [{ kind: "text", text }], named);
};
