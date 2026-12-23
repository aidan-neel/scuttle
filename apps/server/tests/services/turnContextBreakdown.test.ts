import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  CONTEXT_BREAKDOWN_KEYS,
  contextOccupancyTokens,
  type ContextBreakdown,
  type ServerPushEvent,
  type TurnUsage,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { makeMcpSessionRegistry } from "../../src/mcp/McpSessionRegistry.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, findTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const layerWithMcp = () =>
  makeAppLayer({ dbPath: ":memory:" }, undefined, undefined, makeMcpSessionRegistry());

const sum = (breakdown: ContextBreakdown) =>
  CONTEXT_BREAKDOWN_KEYS.reduce((total, key) => total + breakdown[key], 0);

const lastThreadUsage = (events: ReadonlyArray<ServerPushEvent>) =>
  events.findLast(
    (event): event is Extract<ServerPushEvent, { kind: "thread.upserted" }> =>
      event.kind === "thread.upserted" && event.thread.lastUsage?.contextBreakdown !== undefined,
  )?.thread.lastUsage;

describe("context breakdown on a settled turn", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("persists a breakdown that sums to the provider's occupancy on the turn and the thread", async () => {
    const { repo } = temp.gitRepo("scuttle-breakdown-");
    const finalUsage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 30_000,
      outputTokens: 120,
      contextWindowTokens: 200_000,
      startContextTokens: 24_000,
    };
    const liveUsage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 24_000,
      outputTokens: 5,
      startContextTokens: 24_000,
    };
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        input.emit({ kind: "session", providerSessionId: "s-1" });
        input.emit({
          kind: "activity.started",
          key: "read",
          activityKind: "command",
          label: "read",
          activeLabel: "reading",
        });
        input.emit({ kind: "usage", usage: liveUsage });
        input.emit({
          kind: "activity.updated",
          key: "read",
          status: "completed",
          resultChars: 20400,
        });
        return { finalText: "Done", providerSessionId: "s-1", usage: finalUsage };
      },
    );
    let events: ReadonlyArray<ServerPushEvent> = [];

    await runApp(
      (published) =>
        Effect.gen(function* () {
          events = published;
          yield* startThread(repo, "breakdown", "Look at the repo");
          yield* awaitTurn(published, { userMessage: "Look at the repo" });
        }),
      layerWithMcp(),
    );

    const settled = findTurn(events, { userMessage: "Look at the repo" });
    const breakdown = settled?.usage?.contextBreakdown;
    expect(breakdown).toBeDefined();
    if (!breakdown) return;
    expect(sum(breakdown)).toBe(contextOccupancyTokens(finalUsage));
    expect(breakdown.mcp).toBeGreaterThan(0);
    expect(breakdown.system).toBeGreaterThan(0);
    expect(breakdown.tools).toBe(5_101);
    expect(breakdown.unattributed).toBeGreaterThan(0);
    expect(settled?.usage).toMatchObject(finalUsage);
    expect(lastThreadUsage(events)?.contextBreakdown).toEqual(breakdown);
  });

  it("attaches a breakdown to the usage a running turn streams", async () => {
    const { repo } = temp.gitRepo("scuttle-breakdown-live-");
    const liveUsage: TurnUsage = {
      inputTokens: 9_000,
      outputTokens: 40,
      startContextTokens: 9_000,
    };
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        input.emit({
          kind: "activity.started",
          key: "read",
          activityKind: "command",
          label: "read",
          activeLabel: "reading",
        });
        input.emit({ kind: "activity.output", key: "read", mode: "append", text: "abcdef" });
        input.emit({ kind: "activity.updated", key: "read", status: "completed" });
        input.emit({ kind: "activity.output", key: "read", mode: "replace", text: "abcd" });
        input.emit({ kind: "usage", usage: liveUsage });
        return { finalText: "Done", providerSessionId: "s-1", usage: liveUsage };
      },
    );
    let events: ReadonlyArray<ServerPushEvent> = [];

    await runApp(
      (published) =>
        Effect.gen(function* () {
          events = published;
          yield* startThread(repo, "breakdown-live", "Stream usage");
          yield* awaitTurn(published, { userMessage: "Stream usage" });
        }),
      layerWithMcp(),
    );

    const running = events.find(
      (event) => event.kind === "turn.upserted" && event.turn.usage?.contextBreakdown !== undefined,
    );
    expect(running?.kind === "turn.upserted" && running.turn.usage?.contextBreakdown?.tools).toBe(
      2,
    );
  });

  it("counts a later turn's earlier turns as conversation", async () => {
    const { repo } = temp.gitRepo("scuttle-breakdown-prior-");
    const earlier = "word ".repeat(2_000);
    const usage: TurnUsage = { inputTokens: 40_000, outputTokens: 10 };
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        input.emit({ kind: "session", providerSessionId: "s-1" });
        return { finalText: "ok", providerSessionId: "s-1", usage };
      },
    );
    let events: ReadonlyArray<ServerPushEvent> = [];

    await runApp(
      (published) =>
        Effect.gen(function* () {
          events = published;
          const { thread } = yield* startThread(repo, "breakdown-prior", earlier);
          yield* awaitTurn(published, { userMessage: earlier });
          const threads = yield* ThreadService.ThreadService;
          yield* threads.dispatchTurn(thread.id, { prompt: "Second" });
          yield* awaitTurn(published, { userMessage: "Second" });
        }),
      layerWithMcp(),
    );

    const second = findTurn(events, { userMessage: "Second" })?.usage?.contextBreakdown;
    expect(second?.conversation).toBeGreaterThanOrEqual(2_500);
  });
});
