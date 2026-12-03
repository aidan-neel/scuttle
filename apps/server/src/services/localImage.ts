import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import {
  AttachmentServiceError,
  detectImageMimeType,
  IMAGE_SIGNATURE_BYTES,
  MAX_ATTACHMENT_BYTES,
  type SaveUploadInput,
} from "./AttachmentService.ts";

const readExactly = (fd: number, length: number): Uint8Array => {
  const bytes = new Uint8Array(length);
  let offset = 0;
  while (offset < length) {
    const read = NodeFS.readSync(fd, bytes, offset, length - offset, offset);
    if (read === 0) break;
    offset += read;
  }
  return bytes.subarray(0, offset);
};

const invalid = (detail: string) =>
  new AttachmentServiceError({ reason: "invalid_payload", detail });

const readOpenImage = (fd: number, path: string): SaveUploadInput => {
  const stat = NodeFS.fstatSync(fd);
  if (!stat.isFile()) {
    throw invalid(`"${path}" is not a regular file. Pass the path of an image file.`);
  }
  if (stat.size > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentServiceError({
      reason: "too_large",
      detail: `"${path}" exceeds the 20 MB image limit. Send a smaller or compressed version.`,
    });
  }
  const mimeType = detectImageMimeType(readExactly(fd, IMAGE_SIGNATURE_BYTES));
  if (mimeType === undefined) {
    throw invalid(
      `"${path}" is not a PNG, JPEG, GIF, or WebP image. The file's contents decide, not its extension.`,
    );
  }
  return { name: NodePath.basename(path), mimeType, bytes: readExactly(fd, stat.size) };
};

const toAttachmentError = (path: string, cause: unknown): AttachmentServiceError => {
  if (cause instanceof AttachmentServiceError) return cause;
  const missing = cause instanceof Error && "code" in cause && cause.code === "ENOENT";
  return new AttachmentServiceError({
    reason: missing ? "not_found" : "io",
    detail: missing
      ? `No file exists at "${path}". Check the path; relative paths start at the thread's working directory.`
      : `Could not read "${path}": ${cause instanceof Error ? cause.message : String(cause)}`,
  });
};

export const readLocalImage = Effect.fn("LocalImage.read")(function* (path: string) {
  return yield* Effect.try({
    try: () => {
      if (path.includes("\0")) throw invalid("Image paths cannot contain null bytes.");
      // O_NONBLOCK keeps open() from hanging on a FIFO before fstat can reject it.
      const fd = NodeFS.openSync(path, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NONBLOCK);
      try {
        return readOpenImage(fd, path);
      } finally {
        NodeFS.closeSync(fd);
      }
    },
    catch: (cause) => toAttachmentError(path, cause),
  });
});
