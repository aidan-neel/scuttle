import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { Thread } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnResult } from "../../src/providers/types.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { apiRequest, awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const decodeThread = Schema.decodeUnknownSync(Thread);

const renameRequest = (threadId: string, title: string) =>
  Effect.gen(function* () {
    const response = yield* apiRequest("POST", `/api/threads/${threadId}/rename`, { title });
    const body: unknown = yield* Effect.promise(() => response!.json());
    return { status: response?.status, body };
  });

describe("thread rename", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("renames with a trimmed title, broadcasts it, and keeps the thread's place in the list", async () => {
    const { repo } = temp.gitRepo("scuttle-rename-", { "app.txt": "v0\n" });
    spyOn(claudeAdapter, "runTurn").mockResolvedValue({ finalText: "Done." });

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "rename", "set up sqlite for the server");
        const threadId = created.thread.id;
        yield* awaitTurn(events, { userMessage: "set up sqlite for the server" });
        const before = (yield* threads.getDetail(threadId)).thread;

        const renamed = yield* renameRequest(threadId, "  Database groundwork  ");
        expect(renamed.status).toBe(200);
        expect(decodeThread(renamed.body).title).toBe("Database groundwork");

        const after = (yield* threads.getDetail(threadId)).thread;
        expect(after.title).toBe("Database groundwork");
        expect(after.updatedAt).toBe(before.updatedAt);
        expect(events.at(-1)).toMatchObject({
          kind: "thread.upserted",
          thread: { id: threadId, title: "Database groundwork" },
        });
      }),
    );
  });

  it("rejects a blank or missing title and an unknown thread without changing anything", async () => {
    const { repo } = temp.gitRepo("scuttle-rename-", { "app.txt": "v0\n" });
    spyOn(claudeAdapter, "runTurn").mockResolvedValue({ finalText: "Done." });

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "rename", "set up sqlite for the server");
        const threadId = created.thread.id;
        yield* awaitTurn(events, { userMessage: "set up sqlite for the server" });
        const title = (yield* threads.getDetail(threadId)).thread.title;

        expect((yield* renameRequest(threadId, "   ")).status).toBe(400);
        expect((yield* renameRequest(threadId, "x".repeat(73))).status).toBe(400);
        const missing = yield* apiRequest("POST", `/api/threads/${threadId}/rename`, {});
        expect(missing?.status).toBe(400);
        expect((yield* renameRequest("thread-does-not-exist", "Anything")).status).toBe(400);
        expect((yield* threads.getDetail(threadId)).thread.title).toBe(title);
      }),
    );
  });

  it("keeps a title the user set while the first turn was still running", async () => {
    const { repo } = temp.gitRepo("scuttle-rename-", { "app.txt": "v0\n" });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (): Promise<HarnessTurnResult> => {
      await gate;
      return { finalText: "Done." };
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "rename", "set up sqlite for the server");
        const threadId = created.thread.id;
        yield* awaitTurn(events, { userMessage: "set up sqlite for the server" }, "running");

        expect((yield* renameRequest(threadId, "My chosen name")).status).toBe(200);
        release();
        yield* awaitTurn(events, { userMessage: "set up sqlite for the server" });

        expect((yield* threads.getDetail(threadId)).thread.title).toBe("My chosen name");
      }),
    );
  });
});
