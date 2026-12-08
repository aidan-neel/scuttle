import type { HardArm } from "./hardCodingBenchModel.ts";
import type { SliceTask } from "./sweBenchProModel.ts";

export interface PromptEnv {
  readonly container: string;
  readonly repoDir: string;
  readonly runTestsPath: string;
}

/** Identical for both arms: where the code is, how to run the real toolchain, and what is graded. */
export const environmentSection = (task: Pick<SliceTask, "language">, env: PromptEnv) =>
  [
    "## Environment",
    "",
    `- Edit files in your current working directory. The same directory is mounted at \`${env.repoDir}\` inside the running Docker container \`${env.container}\`, which holds the project's real ${task.language} toolchain and installed dependencies. The container has no network.`,
    `- Run builds, tests and linters inside that container, for example: \`docker exec -w ${env.repoDir} ${env.container} bash -lc '<command>'\`.`,
    `- The project's own test runner is \`bash ${env.runTestsPath} <test files or names, comma-separated>\` inside the container.`,
    "- Do not use web search or web fetch, and do not look up the upstream fix. Work only from this repository.",
    "- When you finish, leave every change in this working directory (committed or not). Grading takes `git diff` against the base commit, discards any edits to test files, adds hidden tests and runs them in a fresh container.",
  ].join("\n");

/** Arm B only: the Bot Lead's orchestration brief, so the run exercises Scuttle's stack and skills. */
export const SCUTTLE_ORCHESTRATION = [
  "## How to work",
  "",
  "You are the Scuttle Bot Lead on this task. Use Scuttle skills where they help. Delegate independent slices of exploration, implementation or verification to your Sonnet and Haiku subagents when that is faster or cheaper than doing them yourself, and keep the hard reasoning and the final review on your own model.",
  'Every subagent must edit this same working directory: no separate worktrees, branches or clones. When you call `delegate_task`, pass `runtime: "local"` (or `shareWorktreeWith: "self"`); its default creates a separate worktree whose edits are never graded. Wait for every delegated worker to finish, check its edits landed here, and verify the result in the container before you finish.',
].join("\n");

export const taskPrompt = (
  arm: HardArm,
  task: Pick<SliceTask, "language">,
  instruction: string,
  env: PromptEnv,
) =>
  [
    instruction.trim(),
    environmentSection(task, env),
    ...(arm === "scuttle-stack" ? [SCUTTLE_ORCHESTRATION] : []),
  ].join("\n\n");
