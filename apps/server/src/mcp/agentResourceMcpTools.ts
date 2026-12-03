import {
  type AgentIssue,
  type AgentIssueAssignee,
  AgentIssuePriority,
  AgentIssueState,
  AgentMemoryCategory,
} from "@scuttle/contracts";
import { AgentId, AgentMemoryId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as AgentService from "../services/AgentService.ts";
import { unknownIssueMessage } from "./issueRefs.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));
const Limit = Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 200 }));
const AssigneeShorthand = Schema.Literals(["self", "user", "unassigned"]);

const IssueListArgs = Schema.Struct({
  issue: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  scope: Schema.optionalKey(Schema.Literals(["agent", "workspace"])),
  state: Schema.optionalKey(AgentIssueState),
  limit: Schema.optionalKey(Limit),
});
const IssueFields = {
  description: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(AgentIssueState),
  priority: Schema.optionalKey(AgentIssuePriority),
  assignee: Schema.optionalKey(AssigneeShorthand),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
};
const IssueFieldArgs = Schema.Struct(IssueFields);
const IssueCreateArgs = Schema.Struct({ title: NonEmpty, ...IssueFields });
const IssueUpdateArgs = Schema.Struct({
  issue: NonEmpty,
  title: Schema.optionalKey(NonEmpty),
  comment: Schema.optionalKey(NonEmpty),
  ...IssueFields,
});
const MemoryListArgs = Schema.Struct({
  query: Schema.optionalKey(Schema.String),
  limit: Schema.optionalKey(Limit),
});
const MemorySaveArgs = Schema.Struct({
  category: AgentMemoryCategory,
  title: NonEmpty,
  content: NonEmpty,
  pinned: Schema.optionalKey(Schema.Boolean),
  supersedes: Schema.optionalKey(Schema.Array(AgentMemoryId)),
});
const MemoryDeleteArgs = Schema.Struct({ memoryId: NonEmpty });

const enumProp = (values: ReadonlyArray<string>, description: string) => ({
  type: "string",
  enum: values,
  description,
});
const issueFieldProps = {
  description: { type: "string", description: "Markdown body." },
  state: enumProp(AgentIssueState.literals, "Workflow state (default todo on create)."),
  priority: enumProp(AgentIssuePriority.literals, "Priority (default normal on create)."),
  assignee: enumProp(
    AssigneeShorthand.literals,
    "self = this agent, user = escalate to the human, unassigned = nobody.",
  ),
  labels: { type: "array", items: { type: "string" } },
};

export const AGENT_RESOURCE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_issue_list",
    title: "List Issues",
    description:
      "List this agent's Scuttle issues (or every workspace issue with scope: 'workspace'), newest first. The response echoes the `scope` it used (and `agentId` for agent scope). Each issue has key, state, priority, assignee, and a ready `link` such as [SCUT-3](scuttle-issue://<id>); paste the link verbatim when you mention the issue. Pass `issue` (key or id) to read one issue with its `activities`: comments as saved and every state change, including the ones Scuttle makes when a linked worker starts or finishes. When the issue has images, that read also returns `attachmentFiles` with a local `path` for each one; open the path to see the image.",
    inputSchema: {
      type: "object",
      properties: {
        issue: {
          type: "string",
          description: "Key (SCUT-3) or id of one issue to read with its comments and history.",
        },
        scope: { type: "string", enum: ["agent", "workspace"], default: "agent" },
        state: enumProp(AgentIssueState.literals, "Only issues in this state."),
        limit: { type: "number", minimum: 1, maximum: 200, default: 50 },
      },
      required: [],
    },
  },
  {
    name: "scuttle_issue_create",
    title: "Create Issue",
    description:
      "Create a Scuttle issue for this agent. Returns the issue with its key and a ready `link` to paste verbatim. Set state needs_you with assignee user to escalate to the human.",
    inputSchema: {
      type: "object",
      properties: { title: { type: "string", minLength: 1 }, ...issueFieldProps },
      required: ["title"],
    },
  },
  {
    name: "scuttle_issue_update",
    title: "Update Issue",
    description:
      "Update one of this agent's issues by key (SCUT-3) or id: title, description, state, priority, assignee, labels. Pass `comment` to add a comment in the same call. Returns the updated issue with its `link`, and the added `comment` as saved (id and Markdown body).",
    inputSchema: {
      type: "object",
      properties: {
        issue: { type: "string", minLength: 1, description: "Issue key (SCUT-3) or id." },
        title: { type: "string", minLength: 1 },
        comment: {
          type: "string",
          minLength: 1,
          description:
            "Comment to add, shown to the user as Markdown. A known issue or worker key (SCUT-3) and a pasted `link` both render clickable.",
        },
        ...issueFieldProps,
      },
      required: ["issue"],
    },
  },
  {
    name: "scuttle_memory_list",
    title: "List Memories",
    description:
      "List this agent's saved memories, or search them with `query`, best match first. Each memory has id, category, title, content, and pinned.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Full-text search terms. A memory matches when any one term, another form of it, or a word starting with it appears.",
        },
        limit: { type: "number", minimum: 1, maximum: 200, default: 50 },
      },
      required: [],
    },
  },
  {
    name: "scuttle_memory_save",
    title: "Save Memory",
    description:
      "Save a durable memory for this agent. A memory with the same category and title is updated instead of duplicated. When this memory replaces outdated or contradicted ones, pass their ids in `supersedes` so they are never recalled again. Pinned memories are injected into every turn; keep them for true invariants. Do not save the current checkout branch; it changes, and every turn shows the live one.",
    inputSchema: {
      type: "object",
      properties: {
        category: enumProp(AgentMemoryCategory.literals, "Memory category."),
        title: { type: "string", minLength: 1 },
        content: { type: "string", minLength: 1 },
        pinned: { type: "boolean", default: false },
        supersedes: {
          type: "array",
          items: { type: "string" },
          description:
            "Ids (from scuttle_memory_list) of memories this one replaces. A replaced pinned memory passes its pin on.",
        },
      },
      required: ["category", "title", "content"],
    },
  },
  {
    name: "scuttle_memory_delete",
    title: "Delete Memory",
    description: "Delete one of this agent's memories by id (from scuttle_memory_list).",
    inputSchema: {
      type: "object",
      properties: { memoryId: { type: "string", minLength: 1 } },
      required: ["memoryId"],
    },
  },
];

export const AGENT_RESOURCE_MCP_TOOL_NAMES = AGENT_RESOURCE_MCP_TOOLS.map((tool) => tool.name);

const toAssignee = (value: typeof AssigneeShorthand.Type, agentId: AgentId): AgentIssueAssignee =>
  value === "self" ? { kind: "agent", agentId } : { kind: value };

const issueFieldsInput = (args: typeof IssueFieldArgs.Type, agentId: AgentId) => ({
  ...(args.description !== undefined ? { description: args.description } : {}),
  ...(args.state !== undefined ? { state: args.state } : {}),
  ...(args.priority !== undefined ? { priority: args.priority } : {}),
  ...(args.assignee !== undefined ? { assignee: toAssignee(args.assignee, agentId) } : {}),
  ...(args.labels !== undefined ? { labels: args.labels } : {}),
});

const matchIssue = (issues: ReadonlyArray<AgentIssue>, ref: string): AgentIssue | undefined => {
  const needle = ref.trim();
  return issues.find((i) => i.id === needle || i.key.toUpperCase() === needle.toUpperCase());
};

export const dispatchAgentResourceMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  agentIdRaw: string | null,
  agents: AgentService.AgentService["Service"],
): Promise<unknown> => {
  if (agentIdRaw === null) {
    throw new Error(
      `${name} needs a Scuttle agent thread. This thread belongs to no agent; open the agent's own thread or one of its delegated workers.`,
    );
  }
  const agentId = AgentId.make(agentIdRaw);
  const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
  switch (name) {
    case "scuttle_issue_list": {
      const parsed = Schema.decodeUnknownSync(IssueListArgs)(args);
      if (parsed.issue !== undefined) {
        const issues = await run(agents.listIssues(agentId));
        const target = matchIssue(issues, parsed.issue);
        if (!target) {
          throw new Error(
            unknownIssueMessage(parsed.issue, await run(agents.listDelegations(agentId)), issues),
          );
        }
        const attachmentFiles = await run(agents.listIssueAttachmentFiles(agentId, target.id));
        return {
          scope: "agent",
          agentId,
          issue: target,
          ...(attachmentFiles.length > 0 ? { attachmentFiles } : {}),
          activities: await run(agents.listIssueActivities(agentId, target.id)),
        };
      }
      const all = await run(
        parsed.scope === "workspace" ? agents.listAllIssues() : agents.listIssues(agentId),
      );
      const issues = all.filter((i) => parsed.state === undefined || i.state === parsed.state);
      const limit = parsed.limit ?? 50;
      const scope = parsed.scope ?? "agent";
      return {
        scope,
        ...(scope === "agent" ? { agentId } : {}),
        total: issues.length,
        issues: issues.slice(0, limit),
      };
    }
    case "scuttle_issue_create": {
      const parsed = Schema.decodeUnknownSync(IssueCreateArgs)(args);
      return await run(
        agents.createIssue(agentId, {
          title: parsed.title,
          ...issueFieldsInput(parsed, agentId),
          createdBy: "agent",
          actor: "agent",
        }),
      );
    }
    case "scuttle_issue_update": {
      const {
        issue: ref,
        title,
        comment,
        ...rest
      } = Schema.decodeUnknownSync(IssueUpdateArgs)(args);
      const issues = await run(agents.listIssues(agentId));
      const target = matchIssue(issues, ref);
      if (!target) {
        throw new Error(
          unknownIssueMessage(ref, await run(agents.listDelegations(agentId)), issues),
        );
      }
      const fields = {
        ...(title !== undefined ? { title } : {}),
        ...issueFieldsInput(rest, agentId),
      };
      const updated =
        Object.keys(fields).length > 0
          ? await run(
              agents.updateIssue(agentId, target.id, {
                ...fields,
                actor: "agent",
              }),
            )
          : target;
      const added =
        comment === undefined
          ? undefined
          : await run(
              agents.addIssueComment(agentId, target.id, {
                body: comment,
                actor: "agent",
                actorAgentId: agentId,
              }),
            );
      const saved = matchIssue(await run(agents.listIssues(agentId)), target.id);
      return {
        ...updated,
        commentCount: saved?.commentCount ?? 0,
        ...(added !== undefined ? { comment: { id: added.id, body: added.body } } : {}),
      };
    }
    case "scuttle_memory_list": {
      const parsed = Schema.decodeUnknownSync(MemoryListArgs)(args);
      const memories = await run(agents.listMemories(agentId, parsed.query));
      return { agentId, total: memories.length, memories: memories.slice(0, parsed.limit ?? 50) };
    }
    case "scuttle_memory_save": {
      const parsed = Schema.decodeUnknownSync(MemorySaveArgs)(args);
      return await run(agents.createMemory(agentId, { ...parsed, source: "agent" }));
    }
    case "scuttle_memory_delete": {
      const { memoryId } = Schema.decodeUnknownSync(MemoryDeleteArgs)(args);
      await run(agents.deleteMemory(agentId, AgentMemoryId.make(memoryId)));
      return { deleted: true, memoryId };
    }
    default:
      throw new Error(`Unknown agent resource MCP tool: ${name}`);
  }
};
