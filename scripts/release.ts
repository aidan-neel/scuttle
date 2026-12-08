import { parseArgs } from "node:util";
import {
  isPrereleaseVersion,
  nextReleaseVersion,
  RELEASE_BUMPS,
  releaseVersionProblems,
} from "./release/version.ts";
import {
  DESKTOP_MANIFEST,
  readWorkspaceManifests,
  releaseVersionPaths,
  REPO_ROOT,
  writeReleaseVersion,
} from "./release/workspace.ts";

const USAGE = `Usage:
  bun run release <${RELEASE_BUMPS.join("|")}|x.y.z> [--preid rc] [--dry-run]
      Open a pull request that sets every workspace package, tauri.conf.json, and the Tauri
      Cargo.toml to the next version.
  bun run release publish [--dry-run]
      After that pull request merges, run the Cut Release workflow on main. It drafts the
      GitHub Release, builds the Windows, macOS, and Linux apps and the CLI, uploads them with
      the signed updater manifest (latest.json), then publishes the release.
  bun run release verify [--tag v1.2.3] [--prerelease true|false]
      Check that the tag matches every workspace package and Tauri version. Used by the release workflows.`;

const CUT_RELEASE_WORKFLOW = "cut-release.yml";

const run = (cmd: readonly string[]): string => {
  const result = Bun.spawnSync([...cmd], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    const detail = result.stderr.toString().trim() || result.stdout.toString().trim();
    throw new Error(`\`${cmd.join(" ")}\` failed${detail ? `:\n${detail}` : "."}`);
  }
  return result.stdout.toString().trim();
};

const succeeds = (cmd: readonly string[]): boolean =>
  Bun.spawnSync([...cmd], { cwd: REPO_ROOT, stdout: "ignore", stderr: "ignore" }).exitCode === 0;

const mainVersion = (): string => {
  run(["git", "fetch", "--quiet", "origin", "main"]);
  const manifest: unknown = JSON.parse(run(["git", "show", `origin/main:${DESKTOP_MANIFEST}`]));
  if (typeof manifest !== "object" || manifest === null || !("version" in manifest)) {
    throw new Error(`${DESKTOP_MANIFEST} on origin/main has no version.`);
  }
  if (typeof manifest.version !== "string") {
    throw new Error(`${DESKTOP_MANIFEST} on origin/main has a version that is not a string.`);
  }
  return manifest.version;
};

const prepare = (target: string, preid: string, dryRun: boolean): void => {
  const current = mainVersion();
  const next = nextReleaseVersion(current, target, preid);
  if (!dryRun && run(["git", "status", "--porcelain", "--untracked-files=no"]) !== "") {
    throw new Error("The working tree has uncommitted changes. Commit or stash them first.");
  }
  const branch = `release/v${next}`;
  console.log(`Release v${next} (main is ${current}) on branch ${branch} from origin/main.`);
  if (dryRun) {
    console.log("Dry run: nothing was changed. Run again without --dry-run to open the PR.");
    return;
  }
  run(["git", "switch", "--quiet", "--create", branch, "origin/main"]);
  const paths = releaseVersionPaths();
  console.log(`Setting the version in ${paths.join(", ")}.`);
  for (const path of paths) writeReleaseVersion(path, next);
  run(["bun", "install", "--lockfile-only"]);
  run(["cargo", "update", "--workspace"]);
  run(["git", "add", ...paths, "bun.lock", "Cargo.lock"]);
  run(["git", "commit", "--quiet", "--message", `chore(release): v${next}`]);
  run(["git", "push", "--quiet", "--set-upstream", "origin", branch]);
  const url = run([
    "gh",
    "pr",
    "create",
    "--base",
    "main",
    "--head",
    branch,
    "--title",
    `chore(release): v${next}`,
    "--body",
    `Sets every workspace package, tauri.conf.json, and the Tauri Cargo.toml to \`${next}\`.\n\nAfter this merges, run \`bun run release publish\` to build and publish v${next}.`,
  ]);
  console.log(`Opened ${url}`);
  console.log("When it merges, run: bun run release publish");
};

const publish = (dryRun: boolean): void => {
  const version = mainVersion();
  const tag = `v${version}`;
  if (succeeds(["git", "ls-remote", "--exit-code", "--tags", "origin", `refs/tags/${tag}`])) {
    throw new Error(
      `${tag} is already released. Bump the version first with \`bun run release <bump>\`.`,
    );
  }
  const kind = isPrereleaseVersion(version) ? "prerelease" : "stable release";
  console.log(`Cut ${tag} (${kind}) from main with the ${CUT_RELEASE_WORKFLOW} workflow.`);
  if (dryRun) {
    console.log("Dry run: the workflow was not started.");
    return;
  }
  run(["gh", "workflow", "run", CUT_RELEASE_WORKFLOW, "--ref", "main"]);
  console.log(
    `Started. Follow it with: gh run watch $(gh run list --workflow ${CUT_RELEASE_WORKFLOW} --limit 1 --json databaseId --jq '.[0].databaseId')`,
  );
};

const parsePrereleaseFlag = (value: string | undefined): boolean | null => {
  if (value === undefined) return null;
  if (value === "true" || value === "false") return value === "true";
  throw new Error(`--prerelease must be true or false, not "${value}".`);
};

const verify = (tagOption: string | undefined, prereleaseOption: string | undefined): void => {
  const manifests = readWorkspaceManifests();
  const desktop = manifests.find((manifest) => manifest.path === DESKTOP_MANIFEST);
  const tag = tagOption ?? `v${desktop?.version ?? ""}`;
  const prerelease = parsePrereleaseFlag(prereleaseOption);
  const problems = releaseVersionProblems(tag, prerelease, manifests);
  if (problems.length > 0) {
    throw new Error(`Release ${tag} is not ready:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  }
  const version = tag.slice(1);
  console.log(`tag=${tag}`);
  console.log(`version=${version}`);
  console.log(`prerelease=${prerelease ?? isPrereleaseVersion(version)}`);
};

const main = (): void => {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      preid: { type: "string", default: "rc" },
      tag: { type: "string" },
      prerelease: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help || command === undefined || rest.length > 0) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }
  if (command === "publish") return publish(values["dry-run"]);
  if (command === "verify") return verify(values.tag, values.prerelease);
  return prepare(command, values.preid, values["dry-run"]);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
