import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const gitSync = (cwd: string, ...args: string[]): string => {
  const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString()}`);
  }
  return res.stdout.toString().trim();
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
  NodeFS.mkdirSync(repo, { recursive: true });
  gitSync(repo, "init", "-q", "-b", "main");
  gitSync(repo, "config", "user.email", "agent@example.com");
  gitSync(repo, "config", "user.name", "Agent");
  if (options.withCommit ?? true) {
    const files = options.files ?? { "README.md": `# ${name}\n` };
    for (const [file, content] of Object.entries(files)) {
      NodeFS.writeFileSync(NodePath.join(repo, file), content);
    }
    gitSync(repo, "add", ".");
    gitSync(repo, "commit", "-qm", "init");
    if (options.origin !== undefined) gitSync(repo, "remote", "add", "origin", options.origin);
  }
  return repo;
};

export const makeRepoWithLocalOrigin = (rootDir: string, name: string) => {
  const origin = NodePath.join(rootDir, `${name}-origin.git`);
  gitSync(rootDir, "init", "-q", "--bare", "-b", "main", origin);
  const repo = makeTempGitRepo(rootDir, name, { origin });
  gitSync(repo, "push", "-q", "origin", "main");
  const upstream = NodePath.join(rootDir, `${name}-upstream`);
  gitSync(rootDir, "clone", "-q", origin, upstream);
  gitSync(upstream, "config", "user.email", "up@example.com");
  gitSync(upstream, "config", "user.name", "Upstream");
  const pushUpstreamCommit = (file: string) => {
    NodeFS.writeFileSync(NodePath.join(upstream, file), `${file}\n`);
    gitSync(upstream, "add", ".");
    gitSync(upstream, "commit", "-qm", `add ${file}`);
    gitSync(upstream, "push", "-q", "origin", "main");
  };
  return { repo, origin, pushUpstreamCommit };
};
