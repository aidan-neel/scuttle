import {
  PrCiLogsInput,
  PrReadSection,
  PrSectionsInput,
  PrWatchUntil,
  WatchPrInput,
} from "@scuttle/contracts";
import { ProjectId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as PrWatchService from "../services/PrWatchService.ts";
import type { AntigravityGuard } from "./antigravityGuard.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const PosInt = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1));

const WatchArgsSchema = Schema.Struct({
  threadId: Schema.optionalKey(NonEmpty),
  url: Schema.optionalKey(NonEmpty),
  repo: Schema.optionalKey(NonEmpty),
  number: Schema.optionalKey(PosInt),
  until: Schema.optionalKey(PrWatchUntil),
});

const UnwatchArgsSchema = Schema.Struct({
  watchId: Schema.optionalKey(NonEmpty),
  threadId: Schema.optionalKey(NonEmpty),
  repo: Schema.optionalKey(NonEmpty),
  number: Schema.optionalKey(PosInt),
});

const ListWatchesArgsSchema = Schema.Struct({
  threadId: Schema.optionalKey(NonEmpty),
  allThreads: Schema.optionalKey(Schema.Boolean),
});

const ReadPrArgsSchema = Schema.Struct({
  threadId: Schema.optionalKey(NonEmpty),
  projectId: Schema.optionalKey(NonEmpty),
  url: Schema.optionalKey(NonEmpty),
  repo: Schema.optionalKey(NonEmpty),
  number: Schema.optionalKey(PosInt),
  include: Schema.optionalKey(Schema.Array(PrReadSection)),
  includeResolved: Schema.optionalKey(Schema.Boolean),
});

const DEFAULT_READ_SECTIONS: ReadonlyArray<PrReadSection> = ["checks", "comments"];

const CiArgsSchema = Schema.Struct({
  threadId: Schema.optionalKey(NonEmpty),
  projectId: Schema.optionalKey(NonEmpty),
  url: Schema.optionalKey(NonEmpty),
  repo: Schema.optionalKey(NonEmpty),
  number: Schema.optionalKey(PosInt),
  check: Schema.optionalKey(NonEmpty),
  tailLines: Schema.optionalKey(PosInt),
});

export const PR_WATCH_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_pr_watch",
    title: "Watch Pull Request",
    description:
      'Link and watch an open GitHub PR or GitLab MR for the current thread. Automatically wakes the thread on failed checks, all checks passing (with how far the base is behind, so you do not merge on a stale run), new review comments, merge conflicts, or merge/close. The default `until: "checks"` wakes as soon as CI finishes; pass `until: "merged"` to keep watching for review comments after CI passes, wait for merge/close, or when the repo has no CI checks.',
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full GitHub PR or GitLab MR URL." },
        repo: { type: "string", description: "Repository slug (owner/repo)." },
        number: { type: "integer", minimum: 1, description: "PR or MR number." },
        until: {
          type: "string",
          enum: ["checks", "merged"],
          default: "checks",
          description:
            "Stop watching once checks pass ('checks', default: wakes as soon as CI finishes) or keep watching until merged/closed ('merged': use when waiting for merge/close, for review comments after CI passes, or when the repo has no CI checks).",
        },
        threadId: {
          type: "string",
          description: "Optional target thread ID (defaults to current thread).",
        },
      },
      required: [],
    },
  },
  {
    name: "scuttle_pr_unwatch",
    title: "Unwatch Pull Request",
    description:
      "Stop watching a linked PR/MR on the current thread, by watchId or by repo/number. Pass `threadId` to remove another thread's watch.",
    inputSchema: {
      type: "object",
      properties: {
        watchId: { type: "string", description: "Watch ID to remove." },
        repo: { type: "string", description: "Repository slug (owner/repo)." },
        number: { type: "integer", minimum: 1, description: "PR or MR number." },
        threadId: {
          type: "string",
          description: "Optional target thread ID (defaults to current thread).",
        },
      },
      required: [],
    },
  },
  {
    name: "scuttle_pr_list_watches",
    title: "List PR Watches",
    description: "List PR/MR watches for the current thread or across all threads.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: {
          type: "string",
          description: "Optional thread ID filter (defaults to current thread).",
        },
        allThreads: {
          type: "boolean",
          default: false,
          description: "List watches across all threads.",
        },
      },
      required: [],
    },
  },
  {
    name: "scuttle_pr_read",
    title: "Read Pull Request Snapshot",
    description:
      "Read a PR/MR: state, headSha, mergeability, check counts, and unresolved review thread count. `include` adds sections; threads lists unresolved review threads with IDs for scuttle_pr_respond, diff returns a bounded patch.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full GitHub PR or GitLab MR URL." },
        repo: { type: "string", description: "Repository slug (owner/repo)." },
        number: { type: "integer", minimum: 1, description: "PR or MR number." },
        include: {
          type: "array",
          items: { type: "string", enum: ["body", "checks", "threads", "comments", "diff"] },
          description: "Sections to add. Default: checks and comments.",
        },
        includeResolved: {
          type: "boolean",
          default: false,
          description: "With threads, also list resolved review threads.",
        },
        threadId: { type: "string" },
        projectId: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "scuttle_pr_ci_logs",
    title: "Read PR CI Failure Logs",
    description: "Fetch tailed CI logs for failing checks (or a named check) on a PR/MR.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full GitHub PR or GitLab MR URL." },
        repo: { type: "string", description: "Repository slug (owner/repo)." },
        number: { type: "integer", minimum: 1, description: "PR or MR number." },
        check: { type: "string", description: "Optional check name filter." },
        tailLines: {
          type: "integer",
          minimum: 1,
          default: 200,
          description: "Trailing log lines to return.",
        },
        threadId: { type: "string" },
        projectId: { type: "string" },
      },
      required: [],
    },
  },
  {
    name: "scuttle_pr_ci_rerun",
    title: "Rerun Failed PR CI Checks",
    description: "Rerun failed CI jobs on a PR/MR (or a specific named check).",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full GitHub PR or GitLab MR URL." },
        repo: { type: "string", description: "Repository slug (owner/repo)." },
        number: { type: "integer", minimum: 1, description: "PR or MR number." },
        check: { type: "string", description: "Optional check name to rerun." },
        threadId: { type: "string" },
        projectId: { type: "string" },
      },
      required: [],
    },
  },
];

type PrWatchServiceInstance = PrWatchService.PrWatchService["Service"];

const withSessionTarget = (
  args: {
    readonly threadId?: string | undefined;
    readonly projectId?: string | undefined;
    readonly url?: string | undefined;
    readonly repo?: string | undefined;
    readonly number?: number | undefined;
  },
  session: McpSessionContext,
) => ({
  ...args,
  threadId: args.threadId ? ThreadId.make(args.threadId) : ThreadId.make(session.threadId),
  projectId: args.projectId ? ProjectId.make(args.projectId) : ProjectId.make(session.projectId),
});

export const dispatchPrWatchMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  service: PrWatchServiceInstance,
  guard: Pick<AntigravityGuard, "assertThread">,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_pr_watch": {
      const parsed = Schema.decodeUnknownSync(WatchArgsSchema)(args);
      const input = Schema.decodeUnknownSync(WatchPrInput)({
        ...parsed,
        threadId: parsed.threadId ?? session.threadId,
      });
      guard.assertThread(input.threadId, "watching a pull request");
      return await Effect.runPromise(service.watch(input));
    }
    case "scuttle_pr_unwatch": {
      const parsed = Schema.decodeUnknownSync(UnwatchArgsSchema)(args);
      const threadId = ThreadId.make(parsed.threadId ?? session.threadId);
      if (parsed.watchId) {
        const watches = await Effect.runPromise(service.listWatches(threadId));
        if (!watches.some((watch) => watch.id === parsed.watchId)) {
          throw new Error(
            `PR watch "${parsed.watchId}" is not on thread ${threadId}. Call scuttle_pr_list_watches, or pass the threadId that owns it.`,
          );
        }
        await Effect.runPromise(service.unwatch(PrWatchId.make(parsed.watchId)));
        return { unwatched: true, watchId: parsed.watchId };
      }
      const removedCount = await Effect.runPromise(
        service.unwatchByTarget(threadId, parsed.repo, parsed.number),
      );
      return { unwatched: removedCount > 0, removedCount };
    }
    case "scuttle_pr_list_watches": {
      const parsed = Schema.decodeUnknownSync(ListWatchesArgsSchema)(args);
      const threadId = parsed.allThreads
        ? undefined
        : ThreadId.make(parsed.threadId ?? session.threadId);
      const watches = await Effect.runPromise(service.listWatches(threadId));
      return { watches };
    }
    case "scuttle_pr_read": {
      const parsed = Schema.decodeUnknownSync(ReadPrArgsSchema)(args);
      const input = Schema.decodeUnknownSync(PrSectionsInput)({
        ...withSessionTarget(parsed, session),
        include: parsed.include ?? DEFAULT_READ_SECTIONS,
      });
      return await Effect.runPromise(service.readPrSections(input));
    }
    case "scuttle_pr_ci_logs": {
      const parsed = Schema.decodeUnknownSync(CiArgsSchema)(args);
      const input = Schema.decodeUnknownSync(PrCiLogsInput)(withSessionTarget(parsed, session));
      return await Effect.runPromise(service.getCiLogs(input));
    }
    case "scuttle_pr_ci_rerun": {
      const parsed = Schema.decodeUnknownSync(CiArgsSchema)(args);
      const input = Schema.decodeUnknownSync(PrCiLogsInput)(withSessionTarget(parsed, session));
      return await Effect.runPromise(service.rerunCi(input));
    }
    default:
      throw new Error(`Unknown PR watch MCP tool: ${name}`);
  }
};
