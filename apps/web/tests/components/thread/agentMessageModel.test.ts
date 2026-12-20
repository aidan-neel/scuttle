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
  extractSentAgentMessages,
  messagePreviewLine,
  outboundActionCopy,
  parseInboundAgentMessage,
  resolveAgentCounterparty,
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
    };

    const byAgentName = resolveAgentCounterparty("crab", directory);
    expect(byAgentName.label).toBe("Crab");
    expect(byAgentName.avatar).toBeDefined();

    const byDelegation = resolveAgentCounterparty("dlg_42", directory);
    expect(byDelegation).toEqual({ label: "Build macOS bundle", subtitle: "SCUT-42" });

    const byThread = resolveAgentCounterparty("thr_release", directory);
    expect(byThread).toEqual({ label: "Release v0.9.2" });

    const fallback = resolveAgentCounterparty("parent", directory);
    expect(fallback).toEqual({ label: "parent" });
  });

  test("formats outbound action copy and compact preview lines", () => {
    expect(outboundActionCopy("message", "sending")).toBe("Sending message to");
    expect(outboundActionCopy("message", "sent")).toBe("Sent message to");
    expect(outboundActionCopy("message", "failed")).toBe("Failed to message");
    expect(outboundActionCopy("answer", "sent")).toBe("Sent answer to");
    expect(outboundActionCopy("steer", "sent")).toBe("Steered");

    expect(messagePreviewLine("### Update\n- Ready to **merge**\n  now")).toBe(
      "Update - Ready to merge now",
    );
  });
});
