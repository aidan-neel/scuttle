import { describe, expect, it } from "bun:test";
import { ActivityItem } from "@scuttle/contracts";
import { TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  blockedOnParentMs,
  describeRunningRun,
  describeWorkerActivity,
} from "../../src/mcp/taskProgress.ts";

const activity = (
  kind: ActivityItem["kind"],
  status: ActivityItem["status"],
  detail: string,
  id = detail,
) =>
  Schema.decodeUnknownSync(ActivityItem)({
    id,
    turnId: "u1",
    threadId: "t1",
    kind,
    label: "Ran command",
    activeLabel: "Running command",
    detail,
    status,
    startedAt: "2026-11-29T00:00:00.000Z",
  });

describe("describeWorkerActivity", () => {
  it("names the running tool call and its position in the turn", () => {
    expect(
      describeWorkerActivity([
        activity("command", "completed", "ls"),
        activity("thinking", "completed", "hm"),
        activity("command", "running", "bun test"),
      ]),
    ).toBe("Running command: bun test (tool call 2 of this turn)");
  });

  it("names the last finished call when the worker is between tool calls", () => {
    expect(
      describeWorkerActivity([
        activity("command", "failed", "bun test"),
        activity("thinking", "running", "hm"),
      ]),
    ).toBe("Between tool calls (1 so far in this turn). Last: Ran command: bun test (failed)");
  });

  it("names a running compaction without counting it as a tool call", () => {
    const compaction = {
      ...activity("compaction", "running", "Compacting"),
      label: "Compacted context",
      activeLabel: "Compacting context",
    };
    expect(describeWorkerActivity([activity("command", "completed", "ls"), compaction])).toBe(
      "Compacting context (1 tool calls so far in this turn)",
    );
    expect(
      describeWorkerActivity([
        activity("command", "completed", "ls"),
        { ...compaction, status: "completed" },
      ]),
    ).toBe("Between tool calls (1 so far in this turn). Last: Ran command: ls");
  });

  it("says the worker is thinking before its first tool call", () => {
    expect(describeWorkerActivity([activity("thinking", "running", "hm")])).toBe(
      "Thinking; no tool calls yet in this turn",
    );
  });
});

const askCall = Schema.decodeUnknownSync(ActivityItem)({
  id: "ask",
  turnId: "u1",
  threadId: "t1",
  kind: "tool",
  label: "Ran scuttle ask parent",
  activeLabel: "Running scuttle ask parent",
  status: "running",
  startedAt: "2026-11-29T00:00:05.000Z",
});

describe("describeWorkerActivity after a parent answer", () => {
  it("says the worker resumed while its ask call is still closing", () => {
    expect(describeWorkerActivity([askCall], "2026-11-29T00:00:09.000Z")).toBe(
      "Resumed after the parent answered (tool call 1 of this turn)",
    );
  });

  const curlAsk = (url: string) =>
    Schema.decodeUnknownSync(ActivityItem)({
      ...askCall,
      label: "Asked for guidance",
      activeLabel: "Asking for guidance",
      kind: "command",
      detail: `curl -sS -X POST "${url}" -H 'content-type: application/json' -d '{"question":"A or B?"}'`,
    });

  it.each([
    "$SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/ask",
    "${SCUTTLE_API_URL}/api/delegations/${SCUTTLE_DELEGATION_ID}/ask",
    "http://127.0.0.1:4500/api/agents/a1/delegations/d1/ask",
  ])("says a worker on the HTTP bridge resumed: %s", (url) => {
    expect(describeWorkerActivity([curlAsk(url)], "2026-11-29T00:00:09.000Z")).toBe(
      "Resumed after the parent answered (tool call 1 of this turn)",
    );
  });

  it("keeps naming a shell call that only reads the questions list", () => {
    const poll = curlAsk("$SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/questions");
    expect(describeWorkerActivity([poll], "2026-11-29T00:00:09.000Z")).toStartWith(
      "Asking for guidance: curl",
    );
  });

  it("keeps naming a new question asked after the last answer", () => {
    expect(describeWorkerActivity([askCall], "2026-11-29T00:00:01.000Z")).toBe(
      "Running scuttle ask parent (tool call 1 of this turn)",
    );
  });
});

describe("blockedOnParentMs", () => {
  const run = { startedAt: "2026-11-29T00:00:10.000Z", endedAt: "2026-11-29T00:01:00.000Z" };

  it("adds the waits of this run only, counting an open question up to the end", () => {
    expect(
      blockedOnParentMs(
        [
          { createdAt: "2026-11-29T00:00:01.000Z", answeredAt: "2026-11-29T00:00:09.000Z" },
          { createdAt: "2026-11-29T00:00:20.000Z", answeredAt: "2026-11-29T00:00:27.000Z" },
          { createdAt: "2026-11-29T00:00:50.000Z" },
        ],
        run,
      ),
    ).toBe(17_000);
  });

  it("stops counting at the end of the run when the answer came later", () => {
    expect(
      blockedOnParentMs(
        [{ createdAt: "2026-11-29T00:00:55.000Z", answeredAt: "2026-11-29T00:05:00.000Z" }],
        run,
      ),
    ).toBe(5_000);
  });
});

describe("describeRunningRun", () => {
  const turn = {
    id: TurnId.make("u1"),
    startedAt: "2026-11-29T00:00:00.000Z",
    activities: [activity("command", "completed", "ls"), activity("thinking", "running", "hm")],
  };
  const nowMs = Date.parse("2026-11-29T00:00:30.000Z");

  it("explains missing token counts instead of leaving them out", () => {
    expect(describeRunningRun(turn, 4_000, nowMs)).toEqual({
      scope: "running",
      turnId: TurnId.make("u1"),
      elapsedMs: 30_000,
      blockedOnParentMs: 4_000,
      toolCalls: 1,
      compactionCount: 0,
      compactionDurationMs: 0,
      lastCallUsage: null,
      tokensUnavailableReason:
        "No token usage has been reported for this run yet; it arrives after the first model call completes, or only at the end for some providers.",
    });
  });

  it("passes on the provider's usage as soon as it reports one", () => {
    const usage = { inputTokens: 12, outputTokens: 34 };
    const snapshot = describeRunningRun({ ...turn, usage }, 0, nowMs);
    expect(snapshot.lastCallUsage).toEqual(usage);
    expect(snapshot).not.toHaveProperty("tokensUnavailableReason");
  });
});

describe("describeWorkerActivity detail and finished asks", () => {
  it("cuts a long detail at a word boundary and marks the cut", () => {
    const words = "alpha ".repeat(60).trim();
    const text = describeWorkerActivity([activity("command", "running", words, "long")]);
    expect(text).toMatch(/^Running command: (alpha )*alpha… \(tool call 1 of this turn\)$/);
  });

  const finishedAsk = Schema.decodeUnknownSync(ActivityItem)({ ...askCall, status: "completed" });

  it("says the worker resumed when its answered ask is the last finished call", () => {
    expect(describeWorkerActivity([finishedAsk], "2026-11-29T00:00:09.000Z")).toBe(
      "Resumed after the parent answered; between tool calls (1 so far in this turn)",
    );
  });

  it("names the last call as usual when the answer predates it", () => {
    expect(describeWorkerActivity([finishedAsk], "2026-11-29T00:00:01.000Z")).toStartWith(
      "Between tool calls (1 so far in this turn). Last: Ran scuttle ask parent",
    );
  });
});
