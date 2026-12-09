import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const emitUsage = (input: HarnessTurnInput, from: number, to: number) => {
  for (let tokens = from; tokens <= to; tokens += 1) {
    input.emit({ kind: "assistant.delta", text: "x" });
    input.emit({ kind: "usage", usage: { inputTokens: 10, outputTokens: tokens } });
  }
};

describe("usage broadcasts while a turn streams", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("coalesces a burst, sends the latest after the interval, and flushes the rest on finish", async () => {
    const { repo } = temp.gitRepo("scuttle-usage-");
    const seen: Array<Array<readonly [number, number]>> = [];
    let events: ReadonlyArray<ServerPushEvent> = [];
    const broadcasts = () =>
      events.flatMap((event) =>
        event.kind === "turn.upserted" && event.turn.status === "running" && event.turn.usage
          ? [[event.turn.usage.outputTokens, event.turn.assistantMessage.length] as const]
          : [],
      );
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input): Promise<HarnessTurnResult> => {
        emitUsage(input, 1, 40);
        seen.push(broadcasts());
        await Bun.sleep(650);
        seen.push(broadcasts());
        emitUsage(input, 41, 60);
        return { finalText: "Done", providerSessionId: "s-1" };
      },
    );

    await runApp((published) =>
      Effect.gen(function* () {
        events = published;
        yield* startThread(repo, "usage", "Stream");
        yield* awaitTurn(published, { userMessage: "Stream" });
      }),
    );

    expect(seen[0]).toEqual([[1, 1]]);
    expect(seen[1]).toEqual([
      [1, 1],
      [40, 40],
    ]);
    expect(broadcasts().at(-1)).toEqual([60, 60]);
    expect(broadcasts().length).toBeLessThanOrEqual(4);
  });
});
