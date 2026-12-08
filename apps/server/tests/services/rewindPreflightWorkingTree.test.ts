import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { RewindPreflight, type ServerPushEvent } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnResult } from "../../src/providers/types.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { apiRequest, awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const FILES = { "a.txt": "a0\n", "b.txt": "b0\n" };

describe("rewind preflight working-tree diff", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  const editAOnFirstTurn = () =>
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input): Promise<HarnessTurnResult> => {
        if (input.prompt.endsWith("Edit a")) {
          NodeFS.appendFileSync(NodePath.join(input.cwd, "a.txt"), "a1\n");
        }
        if (input.prompt.endsWith("Edit b")) {
          NodeFS.appendFileSync(NodePath.join(input.cwd, "b.txt"), "b1\nb2\n");
        }
        return { finalText: "ok", providerSessionId: "s" };
      },
    );

  const runTurn = (events: ServerPushEvent[], threadId: ThreadId, prompt: string) =>
    Effect.gen(function* () {
      const threads = yield* ThreadService.ThreadService;
      const before = events.filter((event) => event.kind === "checkpoint.created").length;
      yield* threads.sendTurn(threadId, { prompt });
      yield* awaitTurn(events, { userMessage: prompt });
      yield* Effect.promise(() =>
        waitUntil(
          () => events.filter((event) => event.kind === "checkpoint.created").length > before,
        ),
      );
    });

  const startFirstTurn = (events: ServerPushEvent[], repo: string) =>
    Effect.gen(function* () {
      const created = yield* startThread(repo, "preflight", "Edit a");
      yield* awaitTurn(events, { userMessage: "Edit a" });
      yield* Effect.promise(() =>
        waitUntil(() => events.filter((event) => event.kind === "checkpoint.created").length >= 2),
      );
      return created.thread.id;
    });

  const preflight = (threadId: ThreadId, checkpointOrdinal: number) =>
    Effect.flatMap(ThreadService.ThreadService, (threads) =>
      threads.rewindPreflight(threadId, checkpointOrdinal),
    );

  const handEdit = (repo: string) => {
    NodeFS.writeFileSync(NodePath.join(repo, "b.txt"), "b0\nb-hand\n");
    NodeFS.writeFileSync(NodePath.join(repo, "f-hand.txt"), "hand 1\nhand 2\n");
  };

  it("counts hand edits made between turns and flags them when the later turn edited nothing", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);
        handEdit(repo);
        yield* runTurn(events, threadId, "Noop");

        const result = yield* preflight(threadId, 1);

        expect(result.workingTreeDiff).toEqual({ filesChanged: 2, insertions: 3, deletions: 0 });
        expect(result.hasUncheckpointedEdits).toBe(true);
      }),
    );
  });

  it("counts hand edits alongside a later turn's edits to the same and other files", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);
        handEdit(repo);
        yield* runTurn(events, threadId, "Edit b");

        const result = yield* preflight(threadId, 1);

        expect(result.workingTreeDiff).toEqual({ filesChanged: 2, insertions: 5, deletions: 0 });
        expect(result.hasUncheckpointedEdits).toBe(true);
      }),
    );
  });

  it("does not flag edits that every later turn made itself", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);
        yield* runTurn(events, threadId, "Edit b");

        const fromFirstTurn = yield* preflight(threadId, 1);
        const fromStart = yield* preflight(threadId, 0);

        expect(fromFirstTurn.workingTreeDiff).toEqual({
          filesChanged: 1,
          insertions: 2,
          deletions: 0,
        });
        expect(fromFirstTurn.hasUncheckpointedEdits).toBe(false);
        expect(fromStart.workingTreeDiff).toEqual({ filesChanged: 2, insertions: 3, deletions: 0 });
        expect(fromStart.hasUncheckpointedEdits).toBe(false);
      }),
    );
  });

  it("flags hand edits made after the last turn", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);
        handEdit(repo);

        const result = yield* preflight(threadId, 1);

        expect(result.workingTreeDiff).toEqual({ filesChanged: 2, insertions: 3, deletions: 0 });
        expect(result.hasUncheckpointedEdits).toBe(true);
      }),
    );
  });

  it("reports no changes and no hand edits when the working tree matches the checkpoint", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);

        const result = yield* preflight(threadId, 1);

        expect(result.workingTreeDiff).toEqual({ filesChanged: 0, insertions: 0, deletions: 0 });
        expect(result.hasUncheckpointedEdits).toBe(false);
      }),
    );
  });

  it("counts a later turn's edits without flagging them as hand edits", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);

        const result = yield* preflight(threadId, 0);

        expect(result.workingTreeDiff).toEqual({ filesChanged: 1, insertions: 1, deletions: 0 });
        expect(result.hasUncheckpointedEdits).toBe(false);
      }),
    );
  });

  it("reads the checkpoint ordinal from the query and leaves the diff out without one", async () => {
    const { repo } = temp.gitRepo("scuttle-rwpf-", FILES);
    editAOnFirstTurn();

    await runApp((events) =>
      Effect.gen(function* () {
        const threadId = yield* startFirstTurn(events, repo);
        handEdit(repo);
        const read = (query: string) =>
          Effect.gen(function* () {
            const res = yield* apiRequest(
              "GET",
              `/api/threads/${threadId}/rewind-preflight${query}`,
            );
            return { status: res?.status, body: yield* Effect.promise(() => res!.json()) };
          });

        const withOrdinal = yield* read("?checkpointOrdinal=1");
        expect(withOrdinal.status).toBe(200);
        expect(Schema.decodeUnknownSync(RewindPreflight)(withOrdinal.body)).toEqual({
          checkoutSharedWith: null,
          workingTreeDiff: { filesChanged: 2, insertions: 3, deletions: 0 },
          hasUncheckpointedEdits: true,
        });

        const withoutOrdinal = yield* read("");
        expect(withoutOrdinal.status).toBe(200);
        expect(Schema.decodeUnknownSync(RewindPreflight)(withoutOrdinal.body)).toEqual({
          checkoutSharedWith: null,
          workingTreeDiff: null,
          hasUncheckpointedEdits: false,
        });

        expect((yield* read("?checkpointOrdinal=one")).status).toBe(400);
        expect((yield* read("?checkpointOrdinal=-1")).status).toBe(400);
        expect((yield* read("?checkpointOrdinal=9")).status).toBe(404);
      }),
    );
  });
});
