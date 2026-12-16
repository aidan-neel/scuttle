import { environmentId } from "./toolSchema.ts";
import { WorktreeHandoffInput } from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as ThreadWorktreeService from "../services/ThreadWorktreeService.ts";
import type * as WorktreeService from "../services/WorktreeService.ts";
import type { AntigravityGuard } from "./antigravityGuard.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const HIDDEN_SAMPLE_LIMIT = 5;

const StatusArgs = Schema.Struct({ threadId: Schema.optionalKey(NonEmpty) });
const ListArgs = Schema.Struct({
  projectId: Schema.optionalKey(NonEmpty),
  scope: Schema.optionalKey(Schema.Literals(["scuttle", "all"])),
});

export interface DelegatedWorktree {
  readonly delegationId: string;
  readonly key: string | null;
  readonly title: string;
  readonly status: string;
  readonly worktreePath: string;
  readonly branch: string;
}

interface WorktreeUsage {
  readonly managed: boolean;
  readonly threads: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}
const HandoffArgs = Schema.Struct({
  ...WorktreeHandoffInput.fields,
  threadId: Schema.optionalKey(NonEmpty),
});

const threadIdProp = {
  type: "string",
  description: "Optional target thread ID (defaults to the current thread).",
};

export const WORKTREE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_worktree_status",
    title: "Worktree Status",
    description:
      "Report whether a thread (echoed as threadId, with its agentId and threadRole: agent-primary, worker, or thread) runs in a Git worktree: attached path, whether that checkout still `exists` on disk, branch, project root, dirty plus changedFileCount and up to 20 changedFiles, startFromOriginDefault, and `restorable` (a missing Scuttle-managed worktree whose branch is free, so scuttle_worktree_handoff with restore: true can recreate it), plus `delegatedWorktrees` (the worktrees of the 10 latest workers that thread delegated). changedFileCount counts each untracked file on its own (`git status --porcelain --untracked-files=all`), so it can exceed the line count of `git status --short`, which folds untracked directories. That default applies to new threads and delegated workers; scuttle_worktree_handoff carries HEAD and uncommitted changes unless you pass startFromOrigin or baseRef.",
    inputSchema: {
      type: "object",
      properties: { environmentId, threadId: threadIdProp },
      required: [],
    },
  },
  {
    name: "scuttle_worktree_list",
    title: "List Worktrees",
    description:
      "List the Git worktrees of a project (defaults to the current project) with branch, HEAD, main-checkout flag, dirty state, whether this Scuttle server owns it (`managed`), and the Scuttle threads using it (local-checkout threads count against the main checkout). Deleting a thread or agent removes its managed worktree unless another thread uses it, and the branch Scuttle created for it if that branch never got a commit. By default only the main checkout and Scuttle-managed or thread-attached worktrees are listed and `hiddenCount` counts the rest; pass scope: 'all' to include every registered worktree.",
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
        projectId: { type: "string", description: "Optional project ID." },
        scope: { type: "string", enum: ["scuttle", "all"], default: "scuttle" },
      },
      required: [],
    },
  },
  {
    name: "scuttle_worktree_handoff",
    title: "Hand Off Thread To Worktree",
    description:
      "Move a local-checkout thread into a new Git worktree on a new branch. By default the current HEAD and uncommitted changes move (not copy) into the worktree, and carriedChanges: true confirms the local checkout no longer has them; pass baseRef or startFromOrigin: true to start clean instead. When a worktree thread's Scuttle-managed worktree folder was deleted (status reports exists: false and restorable: true), pass restore: true to recreate it at the same path on its old branch instead. Runs the project's worktree setup script unless runSetupScript is false and returns `setup` (script, exitCode, timedOut, durationMs, and the script's own stdout and stderr, time-ordered and trimmed to its first and last lines); when the script fails or times out, `warnings` has a setup_failed entry. If called mid-turn, movesAtNextTurn is true and thread.cwd still shows the old checkout: end the turn, and the next turn runs in the new worktree.",
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
        threadId: threadIdProp,
        branch: { type: "string", description: "Branch name (defaults to <prefix><slug>-<id>)." },
        baseRef: { type: "string", description: "Start the worktree cleanly from this ref." },
        startFromOrigin: {
          type: "boolean",
          description:
            "Fetch the base branch from its upstream remote (origin by default) and start cleanly from that commit.",
        },
        runSetupScript: {
          type: "boolean",
          default: true,
          description: "Run the project's worktree setup script in the new worktree.",
        },
        restore: {
          type: "boolean",
          description:
            "Recreate this thread's missing worktree at its old path on its own branch. Takes no branch, baseRef, or startFromOrigin.",
        },
      },
      required: [],
    },
  },
];

export const WORKTREE_MCP_TOOL_NAMES = WORKTREE_MCP_TOOLS.map((tool) => tool.name);

export const dispatchWorktreeMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  services: {
    readonly guard: Pick<AntigravityGuard, "assertThread">;
    readonly worktrees: WorktreeService.WorktreeService["Service"];
    readonly threadWorktrees: ThreadWorktreeService.ThreadWorktreeService["Service"];
    readonly usage: (projectId: string, path: string, isMain: boolean) => WorktreeUsage;
    readonly delegatedBy: (threadId: string) => ReadonlyArray<DelegatedWorktree>;
    readonly describeThread: (threadId: string) => {
      readonly agentId: string | null;
      readonly threadRole: "agent-primary" | "worker" | "thread";
    };
  },
): Promise<unknown> => {
  switch (name) {
    case "scuttle_worktree_status": {
      const parsed = Schema.decodeUnknownSync(StatusArgs)(args);
      const threadId = ThreadId.make(parsed.threadId ?? session.threadId);
      return {
        threadId,
        ...services.describeThread(threadId),
        ...(await Effect.runPromise(services.threadWorktrees.status(threadId))),
        delegatedWorktrees: services.delegatedBy(threadId),
      };
    }
    case "scuttle_worktree_list": {
      const parsed = Schema.decodeUnknownSync(ListArgs)(args);
      const projectId = ProjectId.make(parsed.projectId ?? session.projectId);
      const all = (await Effect.runPromise(services.worktrees.listProjectWorktrees(projectId))).map(
        // `threads` already names each user, so the UI-facing usedBy titles would be noise.
        ({ usedBy: _titles, ...wt }) => ({
          ...wt,
          ...services.usage(projectId, wt.path, wt.isMain),
        }),
      );
      const worktrees =
        parsed.scope === "all"
          ? all
          : all.filter((wt) => wt.isMain || wt.managed || wt.threads.length > 0);
      const hidden = all.filter((wt) => !worktrees.includes(wt));
      const hiddenCount = hidden.length;
      return {
        projectId,
        worktrees,
        hiddenCount,
        ...(hiddenCount > 0
          ? {
              hiddenNote: `${hiddenCount} worktree(s) neither created by Scuttle nor used by a Scuttle thread are hidden; \`hiddenSample\` shows some. Pass scope: 'all' to list them.`,
              hiddenSample: hidden
                .slice(0, HIDDEN_SAMPLE_LIMIT)
                .map(({ path, branch }) => ({ path, branch })),
            }
          : {}),
      };
    }
    case "scuttle_worktree_handoff": {
      const { threadId, ...input } = Schema.decodeUnknownSync(HandoffArgs)(args);
      const target = ThreadId.make(threadId ?? session.threadId);
      if (target !== session.threadId) {
        services.guard.assertThread(target, "moving a thread to a worktree");
      }
      return await Effect.runPromise(services.threadWorktrees.handoff(target, input));
    }
    default:
      throw new Error(`Unknown worktree MCP tool: ${name}`);
  }
};
