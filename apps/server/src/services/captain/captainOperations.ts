import type {
  CreateSideChatRequest,
  ForkThreadRequest,
  PromoteCaptainRequest,
  SpawnSubagentRequest,
  UpsertHunkVerdictRequest,
} from "@scuttle/contracts";
import { ThreadId, type TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { DriveService } from "../drive/DriveService.ts";
import { ThreadService } from "../ThreadService.ts";
import { WorktreeService } from "../WorktreeService.ts";
import { ProjectService } from "../ProjectService.ts";
import {
  deleteHunkVerdict,
  listHunkVerdicts,
  upsertHunkVerdict,
} from "../review/hunkVerdictStore.ts";
import { CaptainService } from "./CaptainService.ts";
import { WorkSplitService } from "./WorkSplitService.ts";
import { attempt, invalid } from "./captainError.ts";

export const promote = Effect.fn("Captain.promote")(function* (
  id: ThreadId,
  input: PromoteCaptainRequest,
) {
  const drive = yield* DriveService;
  yield* (yield* ThreadService).get(id);
  yield* drive.ensureCaptainDrive(id, {
    name: input.name,
    description: input.description ?? undefined,
  });
  return yield* (yield* CaptainService).promoteThread(id, input);
});

const fork = Effect.fn("Captain.fork")(function* (id: ThreadId, input: ForkThreadRequest) {
  const parent = yield* (yield* ThreadService).get(id);
  if (parent.environment)
    return yield* Effect.fail(new Error("Fork on the machine hosting this thread."));
  const project = yield* (yield* ProjectService).get(parent.projectId);
  const worktrees = yield* WorktreeService;
  const splits = yield* WorkSplitService;
  const child = ThreadId.make(crypto.randomUUID());
  const { branch, worktreePath } = yield* worktrees.provision({
    project,
    baseBranch: parent.branch,
    requireBase: true,
    startFromOrigin: false,
    titleHint: input.title ?? parent.title,
    threadId: child,
  });
  return yield* splits
    .createForkRecord(id, input, { branch, worktreePath, cwd: worktreePath }, child)
    .pipe(
      Effect.tapError(() =>
        worktrees.release(project.path, worktreePath, child, { discardChanges: false }),
      ),
    );
});

export const split = Effect.fn("Captain.split")(function* (
  id: ThreadId,
  input: CreateSideChatRequest | ForkThreadRequest,
) {
  const child =
    "kind" in input
      ? yield* fork(id, input)
      : yield* (yield* WorkSplitService).createSideChat(id, input);
  if (!input.prompt?.trim()) return child;
  const threads = yield* ThreadService;
  yield* threads.sendTurn(child.id, { prompt: input.prompt });
  return yield* threads.get(child.id);
});

export const spawn = Effect.fn("Captain.spawn")(function* (
  id: ThreadId,
  input: SpawnSubagentRequest,
) {
  const splits = yield* WorkSplitService;
  const threads = yield* ThreadService;
  const run = yield* splits.spawnSubagentRecord(id, input);
  yield* threads
    .sendTurn(run.childThreadId, { prompt: input.prompt })
    .pipe(Effect.tapError((e) => splits.completeSubagentRun(run.id, "failed", e.message)));
  return run;
});

export const version = Effect.fn("Captain.version")(function* (turn: TurnId, message: string) {
  const { db } = yield* SqliteDatabase;
  const id = yield* attempt(
    () =>
      db.query<{ thread_id: string }, [string]>("SELECT thread_id FROM turns WHERE id=?").get(turn)
        ?.thread_id ?? invalid("Turn not found."),
  );
  return yield* (yield* WorkSplitService).recordMessageVersion(ThreadId.make(id), turn, message);
});

export const verdicts = Effect.fn("Captain.verdicts")(function* (
  threadId: ThreadId,
  input?: UpsertHunkVerdictRequest | Pick<UpsertHunkVerdictRequest, "filePath" | "contentHash">,
) {
  const { db } = yield* SqliteDatabase;
  yield* (yield* ThreadService).get(threadId);
  return yield* attempt(() => {
    if (!input) return listHunkVerdicts(db, threadId);
    if ("verdict" in input) return upsertHunkVerdict(db, { threadId, ...input });
    return deleteHunkVerdict(db, threadId, input.filePath, input.contentHash);
  });
});
