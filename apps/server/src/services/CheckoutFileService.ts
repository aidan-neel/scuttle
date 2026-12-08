import type { CheckoutFile } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import { isSensitivePath } from "./sensitivePaths.ts";
import { readThreadById } from "./threadStore.ts";

export const MAX_CHECKOUT_FILE_BYTES = 512 * 1024;

const BINARY_SNIFF_BYTES = 8 * 1024;

const CheckoutFileErrorReason = Schema.Literals(["invalid", "not-found", "remote", "binary"]);

export class CheckoutFileError extends Schema.TaggedError<CheckoutFileError>()(
  "CheckoutFileError",
  { reason: CheckoutFileErrorReason, detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }

  get httpStatus(): number {
    if (this.reason === "not-found") return 404;
    return this.reason === "invalid" ? 400 : 422;
  }
}

const fail = (reason: CheckoutFileError["reason"], detail: string) =>
  new CheckoutFileError({ reason, detail });

const isGitInternal = (path: string): boolean =>
  path.split(NodePath.sep).some((segment) => segment.toLowerCase() === ".git");

/** Resolves a checkout-relative path, refusing anything that leaves the checkout, symlinks included. */
const resolveCheckoutPath = (root: string, relativePath: string): string => {
  const segments = relativePath.split("/");
  const unsafe =
    relativePath.length === 0 ||
    relativePath.includes("\0") ||
    relativePath.includes("\\") ||
    NodePath.isAbsolute(relativePath) ||
    segments.some((segment) => segment === ".." || segment === ".git" || segment.length === 0);
  if (unsafe) {
    throw fail("invalid", `"${relativePath}" is not a path inside the checkout.`);
  }
  const realRoot = NodeFS.realpathSync(root);
  const real = NodeFS.realpathSync(NodePath.join(realRoot, relativePath));
  if (real !== realRoot && !real.startsWith(`${realRoot}${NodePath.sep}`)) {
    throw fail("invalid", `"${relativePath}" points outside the checkout.`);
  }
  const realRelative = NodePath.relative(realRoot, real);
  if (isGitInternal(realRelative)) {
    throw fail("invalid", `"${relativePath}" points into the checkout's Git data.`);
  }
  if (isSensitivePath(relativePath) || isSensitivePath(realRelative)) {
    throw fail(
      "invalid",
      `"${relativePath}" may hold secrets, so the viewer won't open it. Read it in a terminal instead.`,
    );
  }
  return real;
};

const readOpenFile = (fd: number, path: string): CheckoutFile => {
  const stat = NodeFS.fstatSync(fd);
  if (!stat.isFile()) throw fail("invalid", `"${path}" is not a regular file.`);
  const length = Math.min(stat.size, MAX_CHECKOUT_FILE_BYTES);
  const bytes = new Uint8Array(length);
  let offset = 0;
  while (offset < length) {
    const read = NodeFS.readSync(fd, bytes, offset, length - offset, offset);
    if (read === 0) break;
    offset += read;
  }
  const body = bytes.subarray(0, offset);
  if (body.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
    throw fail("binary", `"${path}" is a binary file, so the viewer can't show it.`);
  }
  return {
    path,
    content: new TextDecoder().decode(body),
    sizeBytes: stat.size,
    truncated: stat.size > offset,
  };
};

const toCheckoutFileError = (path: string, cause: unknown): CheckoutFileError => {
  if (cause instanceof CheckoutFileError) return cause;
  const code = cause instanceof Error && "code" in cause ? cause.code : undefined;
  if (code === "ENOENT" || code === "ENOTDIR") {
    return fail("not-found", `No file exists at "${path}" in this thread's checkout.`);
  }
  return fail("invalid", `Could not read "${path}": ${String(cause)}`);
};

const openAndRead = (root: string, path: string): CheckoutFile => {
  // O_NONBLOCK keeps open() from hanging on a FIFO before fstat can reject it.
  const fd = NodeFS.openSync(
    resolveCheckoutPath(root, path),
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NONBLOCK,
  );
  try {
    return readOpenFile(fd, path);
  } finally {
    NodeFS.closeSync(fd);
  }
};

/** Throws a `CheckoutFileError` for every failure, so callers see one error type. */
export const readCheckoutFileAt = (root: string, path: string): CheckoutFile => {
  try {
    return openAndRead(root, path);
  } catch (cause) {
    throw toCheckoutFileError(path, cause);
  }
};

export class CheckoutFileService extends Context.Service<
  CheckoutFileService,
  {
    readonly read: (
      threadId: ThreadId,
      path: string,
    ) => Effect.Effect<CheckoutFile, CheckoutFileError>;
  }
>()("scuttle/server/CheckoutFileService") {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;

  const read = Effect.fn("CheckoutFileService.read")(function* (threadId: ThreadId, path: string) {
    const thread = readThreadById(db, threadId);
    if (thread === null) {
      return yield* Effect.fail(fail("not-found", `Thread ${threadId} was not found.`));
    }
    if (thread.environment !== undefined) {
      return yield* Effect.fail(
        fail(
          "remote",
          `This thread's files live on ${thread.environment.name}, so they can't be opened here.`,
        ),
      );
    }
    return yield* Effect.try({
      try: () => readCheckoutFileAt(thread.cwd, path),
      catch: (cause) => toCheckoutFileError(path, cause),
    });
  });

  return CheckoutFileService.of({ read });
});

export const layer = Layer.effect(CheckoutFileService, make);
