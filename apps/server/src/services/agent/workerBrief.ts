import { AFTER_DISPATCH } from "./agentAutonomy.ts";
import type { AgentDelegationKind, AgentModelRole } from "@scuttle/contracts";

const prWorkflowSection = (kind: AgentDelegationKind): ReadonlyArray<string> =>
  kind === "pr"
    ? [
        "",
        "## E2E PR Workflow",
        '1. Work cleanly in this branch/worktree, make focused edits, and verify them as described in "Before You Reply".',
        "2. Commit your changes with a clear commit message and push the branch.",
        "3. Open a pull request (e.g. via `gh pr create` or Scuttle's git PR endpoint): a draft if the brief asks for one, otherwise ready for review. Include the final PR URL and verification output in your response.",
      ]
    : [];

const finishBeforeReplySection: ReadonlyArray<string> = [
  "",
  "## Before You Reply",
  "Run the narrowest tests that cover your change, plus the project's type checker and linter on what you changed. Use the test runner's failure-only or quiet output if it has one, and search long logs for failures instead of printing them. Run the full suite at most once, and leave it to CI if CI runs it on the pull request. When a command is slow, wait with the longest blocking call your command tool allows instead of checking on it repeatedly. Never send your final reply while a verification or background command is still running. Start dev servers with `scuttle_dev_server_start`, not a background command.",
  "Summarize changed files, verification commands and results, and any doubts or skipped checks in the first 800 characters of your final report.",
];

export const workerTaskSection = (input: {
  readonly kind: AgentDelegationKind;
  readonly role?: AgentModelRole;
  readonly isWorktree?: boolean;
  readonly sharedBranch?: string | undefined;
}): ReadonlyArray<string> => {
  const review = input.kind === "review" || input.role === "review";
  const boundaries = worktreeBoundarySection(input.isWorktree === true, review, input.sharedBranch);
  if (!review)
    return [...boundaries, ...prWorkflowSection(input.kind), ...finishBeforeReplySection];
  return [
    ...boundaries,
    "",
    "## Review Scope",
    "Make one read-only pass over the diff and directly touched code. Report only concrete bugs, regressions, spec gaps or security issues with locations and impact. Skip style nits and speculative refactors.",
    "Do not write scratch fuzzers, oracles or new test harnesses. Use an existing targeted check only to confirm a specific concern. Stop after this pass and report any limits or no findings.",
  ];
};

const worktreeBoundarySection = (
  isWorktree: boolean,
  review: boolean,
  sharedBranch?: string,
): ReadonlyArray<string> =>
  isWorktree && sharedBranch !== undefined
    ? [
        "",
        "## Shared Worktree",
        `You share this worktree and branch \`${sharedBranch}\` with at least one other worker, possibly at the same time.`,
        ...(review
          ? []
          : [
              `Edit only the files your brief gives you. Commit only your own paths (\`git add <paths>\`, then \`git commit -- <paths>\`). Never run \`git add -A\`, stash, reset, checkout, rebase, or clean here: they destroy the other worker's work. Push to this branch, and reuse its pull request if one is open. Never open a second one.`,
            ]),
        "Don't read or copy from `refs/scuttle/*` checkpoint refs, other worktrees, or the main checkout: they can hold the user's private uncommitted work.",
      ]
    : isWorktree
      ? [
          "",
          "## Workspace Boundaries",
          "Your worktree starts from committed history. Work only inside it. Never read, diff, check out, or copy from `refs/scuttle/*` checkpoint refs, other worktrees, or the main checkout: they can hold the user's private uncommitted work. `--all` includes those refs, so search history from `HEAD` instead. If something you need is missing, ask your parent or report it.",
        ]
      : [];

export const SEND_IMAGE_HINT =
  "To show the user a screenshot or other image, call `scuttle_send_image` with its path; when comparing visuals or UI states, paste the `markdown` it returns inline instead.";

export const ASK_PARENT_TOOL_HINT =
  "Prefer the `scuttle_ask_parent` MCP tool: it blocks until the answer arrives and returns `status` and `answer`. Use the HTTP request below only if that tool is unavailable.";

export interface RoleModelLine {
  readonly role: AgentModelRole;
  readonly model: string;
}

export const modelStackSection = (input: {
  readonly roles: ReadonlyArray<RoleModelLine>;
  readonly canDelegate: boolean;
  readonly isWorktree: boolean;
}): ReadonlyArray<string> => [
  "",
  "## Model Stack & Peer Collaboration",
  input.roles.length > 0
    ? `Roles here: ${input.roles.map(({ role, model }) => `${role} ${model}`).join(", ")}. Any other role runs on your own model.`
    : "No role has its own model here, so every role runs on your own model.",
  ...(input.canDelegate
    ? [
        `Only if your workflow brief explicitly permits delegation, you can start your own workers with \`scuttle_delegate_task\` (get its schema from \`scuttle_tool_search\`, then run it with \`scuttle_tool_call\`): a \`medium\` worker for lookups, tests, or bounded slices, or \`high\` for complex changes${input.isWorktree ? ' (`shareWorktreeWith: "self"` puts it in your worktree, on your branch)' : ""}. Reserve \`ultra\` only for max-intelligence problems that truly require it. ${AFTER_DISPATCH} Your task stays open until the last worker settles.`,
      ]
    : ["You are at the deepest delegation level, so do this work yourself."]),
  `\`scuttle_team_list\` shows your parent, peers, and workers. \`scuttle_peer_message\` messages a peer directly. \`scuttle_findings\` shares a discovery or decision with the whole crew, and lists what the others shared.${input.isWorktree ? " A peer with your `worktreePath` edits the same checkout, so agree on files first and commit only your own paths." : ""}`,
];
