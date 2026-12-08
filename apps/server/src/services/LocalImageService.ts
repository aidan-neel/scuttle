import * as NodeOS from "node:os";
import type { LocalImageStatus } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { AttachmentServiceError, type SaveUploadInput } from "./AttachmentService.ts";
import { inspectLocalImage, readLocalImage } from "./localImage.ts";
import { localImageRoots, realRoots, resolveLocalImagePath } from "./localImagePaths.ts";
import { readThreadById } from "./threadStore.ts";

export class LocalImageService extends Context.Service<
  LocalImageService,
  {
    readonly readThreadImage: (
      threadId: ThreadId,
      target: string,
    ) => Effect.Effect<SaveUploadInput, AttachmentServiceError>;
    readonly threadImageStatus: (
      threadId: ThreadId,
      target: string,
    ) => Effect.Effect<LocalImageStatus>;
  }
>()("scuttle/server/LocalImageService") {}

const notFound = (detail: string) => new AttachmentServiceError({ reason: "not_found", detail });

interface LocalImageServiceOptions {
  readonly homeDir?: string;
  readonly tmpDir?: string;
}

const make = Effect.fn("LocalImageService.make")(function* (options: LocalImageServiceOptions) {
  const config = yield* ServerConfig.ServerConfig;
  const { db } = yield* Sqlite.SqliteDatabase;
  const homeDir = options.homeDir ?? NodeOS.homedir();
  const tmpDir = options.tmpDir ?? NodeOS.tmpdir();

  const resolveThreadImage = Effect.fn("LocalImageService.resolveThreadImage")(function* (
    threadId: ThreadId,
    target: string,
  ) {
    const thread = readThreadById(db, threadId);
    if (thread === null) return yield* notFound(`Thread "${threadId}" was not found.`);
    const projectPath = db
      .query<{ readonly path: string }, [string]>("SELECT path FROM projects WHERE id = ?")
      .get(thread.projectId)?.path;
    const roots = localImageRoots({
      cwd: thread.cwd,
      worktreePath: thread.worktreePath,
      projectPath,
      dataDir: config.dataDir,
      homeDir,
      tmpDir,
    });
    const path = resolveLocalImagePath(target, thread.worktreePath ?? thread.cwd, realRoots(roots));
    if (path === null) {
      return yield* notFound(
        `No image at "${target}" inside this thread's workspace, its project, the temp folder, or ~/scratchpad.`,
      );
    }
    return path;
  });

  const readThreadImage = Effect.fn("LocalImageService.readThreadImage")(function* (
    threadId: ThreadId,
    target: string,
  ) {
    const path = yield* resolveThreadImage(threadId, target);
    return yield* readLocalImage(path, "viewable");
  });

  const threadImageStatus = Effect.fn("LocalImageService.threadImageStatus")(function* (
    threadId: ThreadId,
    target: string,
  ) {
    return yield* resolveThreadImage(threadId, target).pipe(
      Effect.flatMap((path) => inspectLocalImage(path, "viewable")),
      Effect.map(({ mimeType }): LocalImageStatus => ({ kind: "viewable", mimeType })),
      Effect.catch((error) =>
        Effect.succeed<LocalImageStatus>({ kind: "unavailable", reason: error.message }),
      ),
    );
  });

  return LocalImageService.of({ readThreadImage, threadImageStatus });
});

export const layer = (options: LocalImageServiceOptions = {}) =>
  Layer.effect(LocalImageService, make(options));
