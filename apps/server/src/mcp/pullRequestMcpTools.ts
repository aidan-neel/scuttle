import {
  CreatePullRequestInput,
  LinkPrInput,
  PrMergeInput,
  PrRespondInput,
  PrReviewInput,
  PrUpdateInput,
  UnlinkPrInput,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as GitForgeService from "../services/GitForgeService.ts";
import type { PrWatchServiceShape } from "../services/PrWatchService.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const str = (description: string) => ({ type: "string", description });
const TARGET_PROPS = {
  url: str("Full GitHub PR or GitLab MR URL."),
  repo: str("Repository slug (owner/repo)."),
  number: { type: "integer", minimum: 1, description: "PR or MR number." },
  threadId: str("Thread. Default: this thread."),
  projectId: str("Project. Default: this thread's project."),
};
const HEAD_SHA = str("headSha from scuttle_pr_read. Refuses if the PR head moved.");

const object = (properties: Record<string, unknown>, required: ReadonlyArray<string> = []) => ({
  type: "object",
  properties,
  required,
});

export const PULL_REQUEST_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_pr_link",
    title: "Link Pull Request",
    description:
      "Link a PR/MR to this thread without watching it. Linked PRs show on the thread and resolve by number in other PR tools.",
    inputSchema: object({
      url: TARGET_PROPS.url,
      repo: TARGET_PROPS.repo,
      number: TARGET_PROPS.number,
      threadId: TARGET_PROPS.threadId,
    }),
  },
  {
    name: "scuttle_pr_unlink",
    title: "Unlink Pull Request",
    description:
      "Remove a PR/MR link from this thread. Without repo or number, removes every link.",
    inputSchema: object({
      repo: TARGET_PROPS.repo,
      number: TARGET_PROPS.number,
      threadId: TARGET_PROPS.threadId,
    }),
  },
  {
    name: "scuttle_pr_list_thread",
    title: "List Thread Pull Requests",
    description: "List the PRs/MRs linked to this thread, and whether each one is watched.",
    inputSchema: object({ threadId: TARGET_PROPS.threadId }),
  },
  {
    name: "scuttle_pr_list",
    title: "List Pull Requests",
    description: "List open PRs/MRs in this thread's repository with check and review status.",
    inputSchema: object({}),
  },
  {
    name: "scuttle_pr_create",
    title: "Create Pull Request",
    description:
      "Push this thread's branch, open its PR/MR, and link it to the thread. Returns the open PR with created: false when the branch already has one.",
    inputSchema: object(
      {
        title: str("PR title."),
        body: str("PR description in Markdown."),
        base: str("Base branch. Default: the repository's default branch."),
        draft: { type: "boolean", default: false },
      },
      ["title"],
    ),
  },
  {
    name: "scuttle_pr_merge",
    title: "Merge Pull Request",
    description:
      "Merge a PR/MR, or turn on auto-merge. Refuses if the head moved from expectedHeadSha. Never bypasses branch protection.",
    inputSchema: object(
      {
        ...TARGET_PROPS,
        expectedHeadSha: HEAD_SHA,
        method: { type: "string", enum: ["squash", "merge", "rebase"], default: "squash" },
        auto: {
          type: "boolean",
          default: false,
          description: "Merge once required checks pass, instead of now.",
        },
      },
      ["expectedHeadSha"],
    ),
  },
  {
    name: "scuttle_pr_update",
    title: "Update Pull Request",
    description: "Edit a PR/MR title or body, or set ready (false: back to draft).",
    inputSchema: object({
      ...TARGET_PROPS,
      title: str("New title."),
      body: str("New description."),
      ready: { type: "boolean", description: "true: ready for review. false: draft." },
    }),
  },
  {
    name: "scuttle_pr_respond",
    title: "Respond on Pull Request",
    description:
      "Reply to, resolve, or reopen a review thread (reviewThreadId from scuttle_pr_read with include threads). Without reviewThreadId, comment on the PR.",
    inputSchema: object({
      ...TARGET_PROPS,
      reviewThreadId: str("Review thread ID from scuttle_pr_read."),
      body: str("Reply or comment text."),
      resolved: { type: "boolean", description: "true resolves the thread, false reopens it." },
    }),
  },
  {
    name: "scuttle_pr_review",
    title: "Review Pull Request",
    description:
      "Submit a review: APPROVE, REQUEST_CHANGES, or COMMENT, with optional line comments. Approving needs expectedHeadSha.",
    inputSchema: object(
      {
        ...TARGET_PROPS,
        event: { type: "string", enum: ["COMMENT", "APPROVE", "REQUEST_CHANGES"] },
        body: str("Review summary."),
        expectedHeadSha: HEAD_SHA,
        comments: {
          type: "array",
          maxItems: 50,
          items: object(
            {
              path: str("File path."),
              line: { type: "integer", minimum: 1 },
              startLine: { type: "integer", minimum: 1 },
              side: {
                type: "string",
                enum: ["new", "old"],
                description: "Default new. old: base line numbers, for removed lines.",
              },
              body: str("Comment text."),
            },
            ["path", "line", "body"],
          ),
        },
      },
      ["event"],
    ),
  },
];

export const PULL_REQUEST_MCP_TOOL_NAMES = PULL_REQUEST_MCP_TOOLS.map((tool) => tool.name);

export interface PullRequestMcpDeps {
  readonly prs: Pick<
    PrWatchServiceShape,
    | "listLinks"
    | "linkPr"
    | "unlinkPr"
    | "listWatches"
    | "mergePr"
    | "updatePr"
    | "respondPr"
    | "reviewPr"
  >;
  readonly forge: Pick<
    GitForgeService.GitForgeService["Service"],
    "status" | "listPullRequests" | "createPullRequest"
  >;
}

const withTarget = (args: Record<string, unknown>, session: McpSessionContext) => ({
  ...args,
  threadId: typeof args.threadId === "string" ? args.threadId : session.threadId,
  projectId: typeof args.projectId === "string" ? args.projectId : session.projectId,
});

const threadOf = (args: Record<string, unknown>, session: McpSessionContext) =>
  ThreadId.make(typeof args.threadId === "string" ? args.threadId : session.threadId);

const createPr = Effect.fn("PullRequestMcp.create")(function* (
  deps: PullRequestMcpDeps,
  session: McpSessionContext,
  input: CreatePullRequestInput,
) {
  const threadId = ThreadId.make(session.threadId);
  const target = { projectId: ProjectId.make(session.projectId), threadId };
  const status = yield* deps.forge.status(target);
  const branch = status.kind === "repo" ? status.branch : null;
  const open = yield* deps.forge.listPullRequests(target);
  const existing = open.items.find((pull) => branch !== null && pull.headBranch === branch);
  const pull = existing ?? (yield* deps.forge.createPullRequest(target, input));
  yield* deps.prs.linkPr({ threadId, url: pull.url }).pipe(Effect.ignore);
  return { ...pull, created: existing === undefined };
});

export const dispatchPullRequestMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: PullRequestMcpDeps,
): Promise<unknown> => {
  const run = Effect.runPromise;
  switch (name) {
    case "scuttle_pr_link":
      return await run(
        deps.prs.linkPr(Schema.decodeUnknownSync(LinkPrInput)(withTarget(args, session))),
      );
    case "scuttle_pr_unlink": {
      const input = Schema.decodeUnknownSync(UnlinkPrInput)({
        ...args,
        threadId: threadOf(args, session),
      });
      const removedCount = await run(deps.prs.unlinkPr(input));
      return { unlinked: removedCount > 0, removedCount };
    }
    case "scuttle_pr_list_thread": {
      const threadId = threadOf(args, session);
      const [links, watches] = await Promise.all([
        run(deps.prs.listLinks(threadId)),
        run(deps.prs.listWatches(threadId)),
      ]);
      const watching = (repo: string, number: number) =>
        watches.some((w) => w.repo === repo && w.number === number && w.status === "watching");
      return {
        pullRequests: links.map((link) => ({ ...link, watched: watching(link.repo, link.number) })),
      };
    }
    case "scuttle_pr_list":
      return await run(
        deps.forge.listPullRequests({
          projectId: ProjectId.make(session.projectId),
          threadId: ThreadId.make(session.threadId),
        }),
      );
    case "scuttle_pr_create":
      return await run(
        createPr(deps, session, Schema.decodeUnknownSync(CreatePullRequestInput)(args)),
      );
    case "scuttle_pr_merge":
      return await run(
        deps.prs.mergePr(Schema.decodeUnknownSync(PrMergeInput)(withTarget(args, session))),
      );
    case "scuttle_pr_update":
      return await run(
        deps.prs.updatePr(Schema.decodeUnknownSync(PrUpdateInput)(withTarget(args, session))),
      );
    case "scuttle_pr_respond":
      return await run(
        deps.prs.respondPr(Schema.decodeUnknownSync(PrRespondInput)(withTarget(args, session))),
      );
    case "scuttle_pr_review":
      return await run(
        deps.prs.reviewPr(Schema.decodeUnknownSync(PrReviewInput)(withTarget(args, session))),
      );
    default:
      throw new Error(`Unknown pull request MCP tool: ${name}`);
  }
};
