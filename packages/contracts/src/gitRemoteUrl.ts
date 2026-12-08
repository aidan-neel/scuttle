import { CloudProjectId } from "./cloud.ts";

/** A Git remote with every credential stripped, plus the key that names it on every machine. */
export interface SanitizedGitRemote {
  readonly url: string;
  readonly host: string;
  readonly path: string;
  readonly name: string;
  readonly githubRepo: string | null;
  readonly projectId: CloudProjectId;
}

export type GitRemoteParse =
  | { readonly ok: true; readonly remote: SanitizedGitRemote }
  | { readonly ok: false; readonly reason: string };

const MAX_URL_LENGTH = 2048;

const MAX_PROJECT_ID_LENGTH = 128;

const SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i;

const SCP_LIKE = /^([A-Za-z0-9._-]+)@([^:/]+):(.+)$/;

const HOSTNAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

const USERNAME = /^[A-Za-z0-9._-]+$/;

const PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/;

const DOT_SEGMENT = /(?:^|[/:])(?:\.|%2e){1,2}(?:\/|$)/i;

const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "ssh.github.com"]);

const SHORTHAND = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

const HELP = "Use an https://, ssh://, or git@host:owner/repo URL.";

const fail = (reason: string): GitRemoteParse => ({ ok: false, reason });

const splitPath = (rawPath: string): ReadonlyArray<string> | string => {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return "The repository path has an invalid %-escape.";
  }

  const segments = decoded
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .split("/")
    .filter((segment) => segment.length > 0);
  if (segments.length < 2) return "Include the owner and repository, like owner/repo.";

  const bad = segments.find(
    (segment) =>
      segment === "." || segment === ".." || segment.startsWith("-") || !PATH_SEGMENT.test(segment),
  );

  return bad === undefined ? segments : `“${bad}” is not a valid part of a repository path.`;
};

const build = (url: string, rawHost: string, rawPath: string): GitRemoteParse => {
  const host = rawHost.toLowerCase();
  if (!HOSTNAME.test(host)) return fail(`“${rawHost}” is not a valid host name.`);

  const segments = splitPath(rawPath);
  if (typeof segments === "string") return fail(segments);

  const path = segments.join("/");
  const github = GITHUB_HOSTS.has(host);
  const projectId = (
    github ? `github:${path}` : `git:${host.replace(/^www\./, "")}/${path}`
  ).toLowerCase();
  if (projectId.length > MAX_PROJECT_ID_LENGTH) {
    return fail("This repository path is too long to sync.");
  }

  return {
    ok: true,
    remote: {
      url,
      host,
      path,
      name: segments.at(-1) ?? path,
      githubRepo: github && segments.length === 2 ? path : null,
      projectId: CloudProjectId.make(projectId),
    },
  };
};

const parseSchemeUrl = (raw: string, scheme: string): GitRemoteParse => {
  if (scheme === "file") return fail("Local file:// remotes can't be synced or cloned.");
  if (scheme !== "https" && scheme !== "http" && scheme !== "ssh") return fail(HELP);

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return fail(`That URL can't be read. ${HELP}`);
  }

  const port = parsed.port.length > 0 ? `:${parsed.port}` : "";
  const user =
    scheme === "ssh" && parsed.username.length > 0 && USERNAME.test(parsed.username)
      ? `${parsed.username}@`
      : "";
  const url = `${scheme}://${user}${parsed.hostname}${port}${parsed.pathname}`;

  return build(url, parsed.hostname, parsed.pathname);
};

/**
 * Parses a Git remote and strips every credential: the user and password of an http(s) URL, an
 * ssh password, and any query or fragment. Rejects file:// remotes, control characters,
 * whitespace, and anything that could read as a command-line flag.
 */
export const parseGitRemote = (input: string): GitRemoteParse => {
  const raw = input.trim();
  if (raw.length === 0) return fail("Enter a Git repository URL.");
  if (raw.length > MAX_URL_LENGTH) return fail("That repository URL is too long.");
  if (/[\s\p{Cc}]/u.test(raw)) {
    return fail("Repository URLs can't contain spaces or control characters.");
  }
  if (raw.startsWith("-")) return fail("Repository URLs can't start with “-”.");
  if (DOT_SEGMENT.test(raw)) return fail("Repository paths can't contain “.” or “..” parts.");

  const scheme = SCHEME.exec(raw);
  if (scheme !== null) return parseSchemeUrl(raw, scheme[1]!.toLowerCase());

  const scp = SCP_LIKE.exec(raw);
  if (scp === null) return fail(HELP);

  const [, user, host, path] = scp;

  return build(`${user}@${host!.toLowerCase()}:${path}`, host!, path!);
};

/** Expands `owner/repo` and `github.com/owner/repo` to an https GitHub URL; leaves anything else alone. */
export const expandRepoShorthand = (input: string): string => {
  const raw = input.trim();
  const bare = raw.replace(/^(?:www\.)?github\.com\//i, "");
  if (!SHORTHAND.test(bare)) return raw;

  return `https://github.com/${bare.replace(/\.git$/i, "")}.git`;
};

/** What a person types into a "Git URL" field: a remote URL or `owner/repo` shorthand. */
export const parseRepoInput = (input: string): GitRemoteParse =>
  parseGitRemote(expandRepoShorthand(input));
