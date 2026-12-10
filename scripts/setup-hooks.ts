import * as NodePath from "node:path";

const HOOKS_PATH = ".githooks";

const git = (args: ReadonlyArray<string>, cwd: string) =>
  Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });

const main = () => {
  if (process.env.CI) return 0;

  const root = NodePath.join(import.meta.dirname, "..");
  const inside = git(["rev-parse", "--is-inside-work-tree"], root);

  if (inside.exitCode !== 0 || inside.stdout.toString().trim() !== "true") return 0;

  const result = git(["config", "core.hooksPath", HOOKS_PATH], root);

  if (result.exitCode !== 0) {
    console.error(
      `setup-hooks: could not set core.hooksPath: ${result.stderr.toString().trim()}. Run \`git config core.hooksPath ${HOOKS_PATH}\` by hand.`,
    );

    return 1;
  }

  console.log(`setup-hooks: git hooks now run from ${HOOKS_PATH}/ (skip once with SKIP_HOOKS=1).`);

  return 0;
};

process.exit(main());
