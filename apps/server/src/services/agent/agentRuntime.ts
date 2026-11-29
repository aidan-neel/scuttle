import type { ThreadRuntime } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as GitService from "../GitService.ts";

export const supportedRuntime = (
  git: GitService.GitService["Service"],
  projectPath: string,
  requested: ThreadRuntime,
) =>
  requested === "worktree"
    ? git
        .status(projectPath, { github: [], gitlab: [] })
        .pipe(
          Effect.map((status): ThreadRuntime =>
            status.kind === "repo" && status.hasCommits ? "worktree" : "local",
          ),
        )
    : Effect.succeed(requested);
