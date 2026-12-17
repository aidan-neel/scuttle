import { describe, expect, test } from "bun:test";
import { presentToolActivity } from "../../src/providers/toolLabel.ts";

describe("presentToolActivity inter-agent messaging", () => {
  test("formats peer messages with and without MCP prefixes", () => {
    const bare = presentToolActivity("scuttle_peer_message", {
      target: "SCUT-4",
      message: "API schema is ready for you to wire up.",
    });
    expect(bare).toEqual({
      activityKind: "tool",
      activeLabel: "Sending message to SCUT-4",
      label: "Sent message to SCUT-4",
      detail: "API schema is ready for you to wire up.",
    });

    const prefixed = presentToolActivity(
      "mcp__scuttle__scuttle_peer_message",
      { target: "worker-2", message: "Splitting CSS changes." },
      "scuttle_peer_message",
    );
    expect(prefixed.activeLabel).toBe("Sending message to worker-2");
    expect(prefixed.label).toBe("Sent message to worker-2");
    expect(prefixed.detail).toBe("Splitting CSS changes.");
  });

  test("formats agent head messages including multi-segment MCP server names", () => {
    const head = presentToolActivity("mcp__scuttle_heads__scuttle_head_message", {
      bot: "Crab",
      message: "Please check the release checklist.",
    });
    expect(head).toEqual({
      activityKind: "tool",
      activeLabel: "Sending message to Crab",
      label: "Sent message to Crab",
      detail: "Please check the release checklist.",
    });
  });

  test("formats ask_parent, task_message, task_steer, task_answer, and thread_send", () => {
    expect(
      presentToolActivity("scuttle_ask_parent", { question: "Should we keep the legacy route?" }),
    ).toEqual({
      activityKind: "tool",
      activeLabel: "Sending message to parent",
      label: "Sent message to parent",
      detail: "Should we keep the legacy route?",
    });

    expect(
      presentToolActivity("scuttle_task_message", {
        delegationId: "dlg_42",
        message: "Re-run the smoke test.",
      }),
    ).toMatchObject({
      activeLabel: "Sending message to dlg_42",
      label: "Sent message to dlg_42",
      detail: "Re-run the smoke test.",
    });

    expect(
      presentToolActivity("scuttle_task_steer", {
        delegationId: "dlg_42",
        message: "Use the existing store helper instead.",
      }),
    ).toMatchObject({
      activeLabel: "Steering dlg_42",
      label: "Steered dlg_42",
      detail: "Use the existing store helper instead.",
    });

    expect(
      presentToolActivity("scuttle_task_answer", {
        delegationId: "dlg_42",
        answer: "Keep the legacy redirect.",
      }),
    ).toMatchObject({
      activeLabel: "Sending answer to dlg_42",
      label: "Sent answer to dlg_42",
      detail: "Keep the legacy redirect.",
    });

    expect(
      presentToolActivity("scuttle_thread_send", {
        threadId: "thr_99",
        message: "Syncing the release tag now.",
      }),
    ).toMatchObject({
      activeLabel: "Sending message to thr_99",
      label: "Sent message to thr_99",
      detail: "Syncing the release tag now.",
    });
  });
});
