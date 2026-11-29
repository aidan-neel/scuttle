import type { AgentDelegationKind } from "@scuttle/contracts";

export const prWorkflowSection = (kind: AgentDelegationKind): ReadonlyArray<string> =>
  kind === "pr"
    ? [
        "",
        "## E2E PR Workflow",
        "1. Work cleanly in this branch/worktree, make focused edits, and run the project's verification checks (tests, lint, typecheck).",
        "2. Commit your changes with a clear commit message and push the branch.",
        "3. Open a pull request (e.g. via `gh pr create` or Scuttle's git PR endpoint): a draft if the brief asks for one, otherwise ready for review. Include the final PR URL and verification output in your response.",
      ]
    : [];

export const worktreeBoundarySection = (isWorktree: boolean): ReadonlyArray<string> =>
  isWorktree
    ? [
        "",
        "## Workspace Boundaries",
        "Your worktree starts from committed history. Work only inside it. Never read, diff, check out, or copy from `refs/scuttle/*` checkpoint refs, other worktrees, or the main checkout: they can hold the user's private uncommitted work. `--all` includes those refs, so search history from `HEAD` instead. If something you need is missing, ask your parent or report it.",
      ]
    : [];

export const ASK_PARENT_TOOL_HINT =
  "Prefer the `scuttle_ask_parent` MCP tool: it blocks until the answer arrives and returns `status` and `answer`. Use the HTTP request below only if that tool is unavailable.";
