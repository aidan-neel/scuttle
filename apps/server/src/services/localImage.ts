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

const ascii = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

/** Adds the formats browsers show but uploads do not store: AVIF and BMP. */
const detectViewableImageMimeType = (signature: Uint8Array): string | undefined => {
  const stored = detectImageMimeType(signature);
  if (stored !== undefined) return stored;
  if (ascii(signature, 4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(signature, 8, 12))) {
    return "image/avif";
  }
  return ascii(signature, 0, 2) === "BM" ? "image/bmp" : undefined;
};

const IMAGE_FORMATS = {
  stored: { detect: detectImageMimeType, names: "PNG, JPEG, GIF, or WebP" },
  viewable: { detect: detectViewableImageMimeType, names: "PNG, JPEG, GIF, WebP, AVIF, or BMP" },
} as const;

type ImageFormats = keyof typeof IMAGE_FORMATS;

interface OpenImage {
  readonly mimeType: string;
  readonly size: number;
}

const inspectOpenImage = (fd: number, path: string, formats: ImageFormats): OpenImage => {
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
  const { detect, names } = IMAGE_FORMATS[formats];
  const mimeType = detect(readExactly(fd, IMAGE_SIGNATURE_BYTES));
  if (mimeType === undefined) {
    throw invalid(
      `"${path}" is not a ${names} image. The file's contents decide, not its extension.`,
    );
  }
  return { mimeType, size: stat.size };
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

const withOpenImage = <A>(path: string, use: (fd: number) => A) =>
  Effect.try({
    try: () => {
      if (path.includes("\0")) throw invalid("Image paths cannot contain null bytes.");
      // O_NONBLOCK keeps open() from hanging on a FIFO before fstat can reject it.
      const fd = NodeFS.openSync(path, NodeFS.constants.O_RDONLY | NodeFS.constants.O_NONBLOCK);
      try {
        return use(fd);
      } finally {
        NodeFS.closeSync(fd);
      }
    },
    catch: (cause) => toAttachmentError(path, cause),
  });

/** Checks that `path` is an image it could read, reading only its signature. */
export const inspectLocalImage = Effect.fn("LocalImage.inspect")(function* (
  path: string,
  formats: ImageFormats = "stored",
) {
  return yield* withOpenImage(path, (fd) => inspectOpenImage(fd, path, formats));
});

export const readLocalImage = Effect.fn("LocalImage.read")(function* (
  path: string,
  formats: ImageFormats = "stored",
) {
  return yield* withOpenImage(path, (fd): SaveUploadInput => {
    const { mimeType, size } = inspectOpenImage(fd, path, formats);
    return { name: NodePath.basename(path), mimeType, bytes: readExactly(fd, size) };
  });
});
