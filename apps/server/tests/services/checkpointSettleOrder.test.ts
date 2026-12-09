import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnResult } from "../../src/providers/types.ts";
import { checkpointWorkSettled, queueCheckpointWork } from "../../src/services/checkpointQueue.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

describe("post-turn checkpoint ordering", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("settles the turn while its checkpoint is pending and starts the next turn only after it", async () => {
    const { repo } = temp.gitRepo("scuttle-ckpt-order-", { "app.txt": "v0\n" });
    const slowCheckout = Promise.withResolvers<void>();
    const started: string[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input): Promise<HarnessTurnResult> => {
        started.push(input.prompt);
        if (started.length === 1) {
          void queueCheckpointWork({ cwd: repo }, () => slowCheckout.promise);
        }
        NodeFS.writeFileSync(NodePath.join(input.cwd, `turn${started.length}.txt`), "x\n");
        return { finalText: "Done", providerSessionId: "s-1" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "order", "First");
        const tid = created.thread.id;
        yield* awaitTurn(events, { userMessage: "First" });
        const settled = yield* threads.getDetail(tid);
        expect(settled.thread.status.kind).toBe("idle");
        expect(settled.checkpoints?.map((cp) => cp.ordinal)).toEqual([0]);

        yield* threads.sendTurn(tid, { prompt: "Second" });
        yield* Effect.promise(() => Bun.sleep(150));
        expect(started).toHaveLength(1);

        slowCheckout.resolve();
        yield* awaitTurn(events, { userMessage: "Second" });
        yield* checkpointWorkSettled({ cwd: repo });
        const done = yield* threads.getDetail(tid);
        expect(done.checkpoints?.map((cp) => [cp.ordinal, cp.filesChanged])).toEqual([
          [0, 0],
          [1, 1],
          [2, 1],
        ]);
      }),
    );
  });
});
