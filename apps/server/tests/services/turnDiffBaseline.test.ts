import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ThreadCheckpoint } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnResult } from "../../src/providers/types.ts";
import { checkpointWorkSettled } from "../../src/services/checkpointQueue.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { gitSync } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const FILES = { "a.txt": "a0\n", "b.txt": "b0\n", "shared.txt": "s0\n", "e.txt": "e0\n" };

const BOT_EDITS: Record<string, (cwd: string) => void> = {
  "Turn one": (cwd) => NodeFS.appendFileSync(NodePath.join(cwd, "a.txt"), "a1\n"),
  "Turn two": (cwd) => {
    NodeFS.writeFileSync(NodePath.join(cwd, "d.txt"), "d0\n");
    NodeFS.appendFileSync(NodePath.join(cwd, "shared.txt"), "bot\n");
  },
  "Turn three": () => {},
};

const diffOf = (checkpoint: ThreadCheckpoint | undefined) => ({
  filesChanged: checkpoint?.filesChanged,
  insertions: checkpoint?.insertions,
  deletions: checkpoint?.deletions,
});

const listScuttleRefs = (repo: string) =>
  gitSync(repo, "for-each-ref", "--format=%(refname)", "refs/scuttle").split("\n").filter(Boolean);

describe("Turn diff baseline", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("credits a turn only with edits made while it ran, not hand edits made between turns", async () => {
    const { repo } = temp.gitRepo("scuttle-turn-diff-", FILES);
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input): Promise<HarnessTurnResult> => {
        const edit = Object.entries(BOT_EDITS).find(([prompt]) => input.prompt.endsWith(prompt));
        edit?.[1](input.cwd);
        return { finalText: "Done", providerSessionId: "s-1" };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "turn-diff", "Turn one");
        const tid = created.thread.id;
        yield* awaitTurn(events, { userMessage: "Turn one" });
        yield* checkpointWorkSettled({ cwd: repo });

        NodeFS.appendFileSync(NodePath.join(repo, "b.txt"), "b1\nb2\n");
        gitSync(repo, "add", "b.txt");
        NodeFS.writeFileSync(NodePath.join(repo, "c.txt"), "c0\nc1\nc2\n");
        NodeFS.appendFileSync(NodePath.join(repo, "shared.txt"), "user\n");
        yield* threads.sendTurn(tid, { prompt: "Turn two" });
        yield* awaitTurn(events, { userMessage: "Turn two" });
        yield* checkpointWorkSettled({ cwd: repo });

        NodeFS.appendFileSync(NodePath.join(repo, "e.txt"), "e1\n");
        yield* threads.sendTurn(tid, { prompt: "Turn three" });
        yield* awaitTurn(events, { userMessage: "Turn three" });
        yield* checkpointWorkSettled({ cwd: repo });

        const checkpoints = (yield* threads.getDetail(tid)).checkpoints ?? [];
        expect(checkpoints.map((cp) => cp.ordinal)).toEqual([0, 1, 2, 3]);
        expect(diffOf(checkpoints[1])).toEqual({ filesChanged: 1, insertions: 1, deletions: 0 });
        expect(diffOf(checkpoints[2])).toEqual({ filesChanged: 2, insertions: 2, deletions: 0 });
        expect(checkpoints[2]?.files).toEqual([
          { path: "d.txt", insertions: 1, deletions: 0 },
          { path: "shared.txt", insertions: 1, deletions: 0 },
        ]);
        expect(diffOf(checkpoints[3])).toEqual({ filesChanged: 0, insertions: 0, deletions: 0 });
        expect(listScuttleRefs(repo)).toEqual(checkpoints.map((cp) => cp.ref));

        const rewound = yield* threads.rewindThread(tid, {
          checkpointOrdinal: 2,
          restoreFiles: true,
        });
        expect(rewound.filesRestored).toBe(true);
        expect(rewound.checkpoints.map((cp) => cp.ordinal)).toEqual([0, 1, 2]);
        const read = (file: string) => NodeFS.readFileSync(NodePath.join(repo, file), "utf8");
        expect(read("b.txt")).toBe("b0\nb1\nb2\n");
        expect(read("c.txt")).toBe("c0\nc1\nc2\n");
        expect(read("d.txt")).toBe("d0\n");
        expect(read("shared.txt")).toBe("s0\nuser\nbot\n");
        expect(read("e.txt")).toBe("e0\n");
        expect(listScuttleRefs(repo)).toEqual(rewound.checkpoints.map((cp) => cp.ref));

        yield* threads.remove(tid);
        expect(listScuttleRefs(repo)).toEqual([]);
      }),
    );
  });
});
