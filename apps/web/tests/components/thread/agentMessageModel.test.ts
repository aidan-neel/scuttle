import { describe, expect, test } from "bun:test";
import type {
  ActivityItem,
  Agent,
  AgentDelegation,
  ModelSelection,
  Thread,
} from "@scuttle/contracts";
import { formatParentSteer } from "@scuttle/shared/crewSteer";
import {
  ActivityId,
  AgentDelegationId,
  AgentId,
  ProviderId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import {
  clusterSentMessages,
  extractSentAgentMessages,
  handoffWords,
  isLongMessage,
  parseInboundAgentMessage,
  resolveAgentCounterparty,
  resolveThreadSelf,
  type SentAgentMessage,
} from "@/components/thread/agentMessageModel.ts";

const NOW = "2026-12-17T10:00:00.000Z";
const MODEL: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-sonnet-4-6",
};

const activity = (fields: {
  readonly id: string;
  readonly kind?: ActivityItem["kind"];
  readonly label: string;
  readonly activeLabel: string;
  readonly status: ActivityItem["status"];
  readonly detail?: string;
  readonly completedAt?: string;
}): ActivityItem => ({
  id: ActivityId.make(fields.id),
  turnId: TurnId.make("turn_1"),
  threadId: ThreadId.make("thr_1"),
  kind: fields.kind ?? "tool",
  label: fields.label,
  activeLabel: fields.activeLabel,
  status: fields.status,
  startedAt: NOW,
  ...(fields.detail === undefined ? {} : { detail: fields.detail }),
  ...(fields.completedAt === undefined ? {} : { completedAt: fields.completedAt }),
});

describe("agentMessageModel", () => {
  test("parses peer, MCP, parent steer, and fallback inbound agent messages", () => {
    expect(
      parseInboundAgentMessage("[Peer message from SCUT-4]:\nFinished wiring the API."),
    ).toEqual({
      kind: "peer",
      rawAuthor: "SCUT-4",
      body: "Finished wiring the API.",
    });

    expect(
      parseInboundAgentMessage(
        "[Message from Crab via the Scuttle MCP server]:\nCan you verify macOS builds?",
      ),
    ).toEqual({
      kind: "agent",
      rawAuthor: "Crab",
      body: "Can you verify macOS builds?",
    });

    expect(parseInboundAgentMessage(formatParentSteer("Pivot to option B."), "Scout")).toEqual({
      kind: "steer",
      rawAuthor: "Scout",
      body: "Pivot to option B.",
    });

    expect(parseInboundAgentMessage("Plain handoff payload", "Atlas")).toEqual({
      kind: "agent",
      rawAuthor: "Atlas",
      body: "Plain handoff payload",
    });
  });

  test("extracts outbound inter-agent messages and ignores regular tool activities", () => {
    const items = extractSentAgentMessages([
      activity({
        id: "read_1",
        kind: "file",
        label: "Read src/app.ts",
        activeLabel: "Reading src/app.ts",
        status: "completed",
      }),
      activity({
        id: "msg_1",
        label: "Sent message to Crab",
        activeLabel: "Sending message to Crab",
        detail: "Build is green on Windows.",
        status: "completed",
        completedAt: "2026-12-17T10:00:02.000Z",
      }),
      activity({
        id: "msg_2",
        label: "Sending message to SCUT-7",
        activeLabel: "Sending message to SCUT-7",
        detail: "Hold off on migrating the table.",
        status: "running",
      }),
      activity({
        id: "steer_1",
        label: "Steered dlg_1",
        activeLabel: "Steering dlg_1",
        detail: "Skip the optional flag.",
        status: "failed",
      }),
    ]);

    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      id: "msg_1",
      verb: "message",
      status: "sent",
      rawTarget: "Crab",
      body: "Build is green on Windows.",
      durationMs: 2000,
    });
    expect(items[1]).toMatchObject({
      id: "msg_2",
      verb: "message",
      status: "sending",
      rawTarget: "SCUT-7",
      durationMs: null,
    });
    expect(items[2]).toMatchObject({
      id: "steer_1",
      verb: "steer",
      status: "failed",
      rawTarget: "dlg_1",
    });
  });

  test("resolves counterparties against agents, delegations, and threads", () => {
    const agent = {
      id: AgentId.make("agent_crab"),
      name: "Crab",
      primaryThreadId: ThreadId.make("thr_crab"),
    } as Agent;
    const thread = {
      id: ThreadId.make("thr_release"),
      title: "Release v0.9.2",
    } as Thread;
    const delegation: AgentDelegation = {
      id: AgentDelegationId.make("dlg_42"),
      key: "SCUT-42",
      kind: "task",
      agentId: agent.id,
      parentThreadId: agent.primaryThreadId,
      childThreadId: ThreadId.make("thr_worker_42"),
      title: "Build macOS bundle",
      role: "Builder",
      brief: "Build the bundle",
      modelSelection: MODEL,
      status: "running",
      starting: false,
      bounceCount: 0,
      maxBounces: 2,
      createdAt: NOW,
    };
    const directory = {
      agents: [agent],
      threads: [thread],
      agentWork: { agent_crab: { delegations: [delegation] } },
      delegationLinks: [],
    };

    expect(resolveAgentCounterparty("crab", directory)).toMatchObject({
      name: "Crab",
      look: { kind: "bot" },
      threadId: "thr_crab",
    });
    expect(resolveAgentCounterparty("dlg_42", directory)).toMatchObject({
      name: "SCUT-42",
      look: { kind: "worker" },
      threadId: "thr_worker_42",
    });
    expect(resolveAgentCounterparty("thr_release", directory)).toMatchObject({
      name: "Release v0.9.2",
      threadId: "thr_release",
    });

    const parent = resolveAgentCounterparty("the parent agent", directory);
    expect(parent.name).toBe("The parent agent");
    expect(parent.threadId).toBeUndefined();

    expect(resolveThreadSelf("thr_crab", directory)?.name).toBe("Crab");
    expect(resolveThreadSelf("thr_worker_42", directory)?.name).toBe("SCUT-42");
    expect(resolveThreadSelf("thr_release", directory)).toBeUndefined();
  });

  test("names a worker known only by its delegation link", () => {
    const directory = {
      agents: [],
      threads: [],
      agentWork: {},
      delegationLinks: [
        {
          delegationId: AgentDelegationId.make("dlg_7"),
          parentThreadId: ThreadId.make("thr_lead"),
          childThreadId: ThreadId.make("thr_worker_7"),
          status: "running" as const,
          starting: false,
          key: "SCUT-7",
          title: "Replay test",
          role: "Builder",
          providerId: ProviderId.make("claude"),
          model: "claude-sonnet-4-6",
        },
      ],
    };

    expect(resolveThreadSelf("thr_worker_7", directory)).toMatchObject({
      name: "SCUT-7",
      look: { kind: "worker" },
      threadId: "thr_worker_7",
    });
  });

  test("puts messages in a row to one agent under one label", () => {
    const message = (id: string, rawTarget: string): SentAgentMessage => ({
      id,
      rawTarget,
      verb: "message",
      status: "sent",
      body: id,
      startedAt: NOW,
      durationMs: null,
    });

    const clusters = clusterSentMessages([
      message("a", "Crab"),
      message("b", "Crab"),
      message("c", "Moss"),
      message("d", "Crab"),
    ]);

    expect(clusters.map((cluster) => cluster.messages.map(({ id }) => id))).toEqual([
      ["a", "b"],
      ["c"],
      ["d"],
    ]);
  });

  test("says who handed what to whom, and folds only long messages", () => {
    expect(handoffWords("message").between).toBe("to");
    expect(handoffWords("steer").between).toBe("steered");
    expect(isLongMessage("Build is green.")).toBe(false);
    expect(isLongMessage("line\n".repeat(20))).toBe(true);
  });
});

test("uses the sender ID for local and linked avatars and leaves ambiguous names unresolved", () => {
  const first = {
    id: AgentId.make("one"),
    primaryThreadId: ThreadId.make("first"),
    name: "Lee",
    avatar: { shape: "cloud", color: "green" },
  } as Agent;
  const other = { ...first, id: AgentId.make("two"), primaryThreadId: ThreadId.make("second") };
  const directory = { agents: [first, other], threads: [], agentWork: {}, delegationLinks: [] };
  const sender = {
    name: "Lee",
    threadId: other.primaryThreadId,
    id: other.id,
    linked: false,
    avatar: { kind: "emoji" as const, color: "#fff", emoji: "L" },
  };
  expect(resolveAgentCounterparty("Lee", directory, sender)).toMatchObject({
    threadId: "second",
    look: { kind: "bot", avatar: first.avatar },
  });
  expect(resolveAgentCounterparty("Lee", directory, { ...sender, linked: true })).toEqual({
    name: "Lee",
    look: { kind: "captain", avatar: sender.avatar },
  });
  expect(
    resolveAgentCounterparty("Lee", directory, {
      ...sender,
      linked: true,
      avatar: { kind: "image", url: "https://invalid.example/avatar" },
    }).look.kind,
  ).toBe("unknown");
  expect(resolveAgentCounterparty("Lee", directory).look.kind).toBe("unknown");
  expect(resolveAgentCounterparty("lee", { ...directory, agents: [first] }).look.kind).toBe("bot");
});
