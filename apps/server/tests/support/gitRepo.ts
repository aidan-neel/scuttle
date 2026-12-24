import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const gitSync = (cwd: string, ...args: string[]): string => {
  const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString()}`);
  }
  return res.stdout.toString().trim();
};

const IS_WINDOWS = process.platform === "win32";

// Commits start `git maintenance` in the background, which outlives them and holds the folder open.
const coreConfig = (bare: boolean) => `[core]
\trepositoryformatversion = 0
\tbare = ${bare}
\tlogallrefupdates = true
\tfilemode = ${!IS_WINDOWS}
\tsymlinks = ${!IS_WINDOWS}
\tignorecase = ${process.platform !== "linux"}
[maintenance]
\tauto = false
`;

const userConfig = (name: string, email: string) =>
  `[user]\n\tname = ${name}\n\temail = ${email}\n`;

const originConfig = (url: string) =>
  `[remote "origin"]\n\turl = ${JSON.stringify(url)}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;

const AGENT = userConfig("Agent", "agent@example.com");

type FileTree = ReadonlyMap<string, Uint8Array | string>;

const writeTree = (dir: string, files: FileTree) => {
  for (const [path, content] of files) {
    const target = NodePath.join(dir, path);
    NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
    NodeFS.writeFileSync(target, content);
  }
};

const readTree = (dir: string): FileTree =>
  new Map(
    NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => NodePath.join(entry.parentPath, entry.name))
      .map((path) => [NodePath.relative(dir, path), NodeFS.readFileSync(path)]),
  );

/**
 * Makes `gitDir` an empty repo on `main` by writing the files `git init` and `git config` would.
 * Starting git is slow on Windows, and most tests need several repos.
 */
const writeGitDir = (gitDir: string, config: string): void => {
  NodeFS.mkdirSync(NodePath.join(gitDir, "objects"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(gitDir, "refs", "heads"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(gitDir, "HEAD"), "ref: refs/heads/main\n");
  NodeFS.writeFileSync(NodePath.join(gitDir, "config"), config);
};

export const initGitRepo = (dir: string, name: string, email: string): void =>
  writeGitDir(NodePath.join(dir, ".git"), coreConfig(false) + userConfig(name, email));

const commitAll = (repo: string) => {
  gitSync(repo, "add", ".");
  gitSync(repo, "commit", "-qm", "init");
};

const DEFAULT_FILES: FileTree = new Map([["README.md", "# Fixture\n"]]);
let defaultCommit: FileTree | undefined;

/** Commits the default files. After the first repo in a process it copies that commit instead. */
const commitDefaultFiles = (repo: string) => {
  const gitDir = NodePath.join(repo, ".git");
  writeTree(repo, DEFAULT_FILES);
  if (defaultCommit !== undefined) {
    writeTree(gitDir, defaultCommit);
    return;
  }

  commitAll(repo);
  defaultCommit = new Map([...readTree(gitDir)].filter(([path]) => path !== "config"));
};

export const makeTempGitRepo = (
  rootDir: string,
  name: string,
  options: {
    readonly withCommit?: boolean;
    readonly origin?: string;
    readonly files?: Readonly<Record<string, string>>;
  } = {},
): string => {
  const repo = NodePath.join(rootDir, name);
  const remote = options.origin === undefined ? "" : originConfig(options.origin);
  writeGitDir(NodePath.join(repo, ".git"), coreConfig(false) + AGENT + remote);
  if (options.withCommit === false) return repo;

  if (options.files === undefined) {
    commitDefaultFiles(repo);
  } else {
    writeTree(repo, new Map(Object.entries(options.files)));
    commitAll(repo);
  }
  return repo;
};

export const makeRepoWithLocalOrigin = (rootDir: string, name: string) => {
  const origin = NodePath.join(rootDir, `${name}-origin.git`);
  writeGitDir(origin, coreConfig(true));
  const repo = makeTempGitRepo(rootDir, name, { origin });
  gitSync(repo, "push", "-q", "origin", "main");
  const upstream = makeTempGitRepo(rootDir, `${name}-upstream`, { origin });
  const pushUpstreamCommit = (file: string) => {
    NodeFS.writeFileSync(NodePath.join(upstream, file), `${file}\n`);
    gitSync(upstream, "add", ".");
    gitSync(upstream, "commit", "-qm", `add ${file}`);
    gitSync(upstream, "push", "-q", "origin", "main");
  };
  return { repo, origin, pushUpstreamCommit };
};
