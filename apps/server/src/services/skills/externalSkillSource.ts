import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  type AddExternalSkillInput,
  DEFAULT_EXTERNAL_SKILL_CHECK_HOURS,
  expandRepoShorthand,
  type ExternalSkillActivation,
  parseGitRemote,
} from "@scuttle/contracts";

const KEBAB_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ID_LENGTH = 64;
const BRANCH_RE = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;

type Parsed<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: string };

const accept = <A>(value: A): Parsed<A> => ({ ok: true, value });
const reject = (reason: string): Parsed<never> => ({ ok: false, reason });

interface RepoSource {
  readonly url: string;
  readonly name: string;
}

const isNetworkPath = (path: string): boolean => /^(?:\\\\|\/\/)/.test(path);

const parseLocalRepo = (path: string): Parsed<RepoSource> => {
  if (isNetworkPath(path)) return reject("Network folders can't be used as a repository.");
  if (!NodeFS.existsSync(path)) return reject(`There is no folder at ${path}.`);

  return accept({ url: NodePath.resolve(path), name: NodePath.basename(path, ".git") });
};

const hasCredentials = (url: string): boolean => {
  const userInfo = /^([a-z][a-z0-9+.-]*):\/\/([^/@]*)@/i.exec(url);
  if (userInfo === null) return false;

  return userInfo[1]!.toLowerCase() !== "ssh" || userInfo[2]!.includes(":");
};

const parseRepoSource = (input: string): Parsed<RepoSource> => {
  const raw = input.trim();
  if (NodePath.isAbsolute(raw)) return parseLocalRepo(raw);
  if (hasCredentials(raw)) {
    return reject("Remove the username, password or token from the repository URL.");
  }
  const parsed = parseGitRemote(expandRepoShorthand(raw));

  return parsed.ok
    ? accept({ url: parsed.remote.url, name: parsed.remote.name })
    : reject(parsed.reason);
};

const toKebabCase = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_ID_LENGTH)
    .replace(/-+$/, "");

const isSafeBranch = (branch: string): boolean =>
  BRANCH_RE.test(branch) && !/\.\.|\/\/|\/\.|\.lock(?:\/|$)|[/.]$/.test(branch);

const presentOr = <A>(value: string | undefined, fallback: A): string | A => {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : fallback;
};

export interface ExternalSkillDeclaration {
  readonly id: string;
  readonly repoUrl: string;
  /** Null clones whatever branch the remote has as its default. */
  readonly branch: string | null;
  readonly activation: ExternalSkillActivation;
  readonly autoUpdate: boolean;
  readonly checkIntervalHours: number;
}

export const parseExternalSkillDeclaration = (
  input: AddExternalSkillInput,
): Parsed<ExternalSkillDeclaration> => {
  const source = parseRepoSource(input.repoUrl);
  if (!source.ok) return source;

  const id = presentOr(input.id, toKebabCase(source.value.name));
  if (id.length > MAX_ID_LENGTH || !KEBAB_ID_RE.test(id)) {
    return reject("Skill names use lowercase letters, digits and single dashes (up to 64).");
  }
  const branch = presentOr(input.branch, null);
  if (branch !== null && !isSafeBranch(branch)) {
    return reject(`“${branch}” is not a valid branch name.`);
  }

  return accept({
    id,
    repoUrl: source.value.url,
    branch,
    activation: input.activation ?? "slash",
    autoUpdate: input.autoUpdate ?? true,
    checkIntervalHours: input.checkIntervalHours ?? DEFAULT_EXTERNAL_SKILL_CHECK_HOURS,
  });
};
