import * as Effect from "effect/Effect";

const decodeAttachmentHeaderName = (raw: string | null): string => {
  if (!raw) return "attachment";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const readUploadBytes = (read: () => Promise<ArrayBuffer>) =>
  Effect.tryPromise({
    try: read,
    catch: () => new Error("Failed to read uploaded attachment bytes."),
  }).pipe(Effect.map((buffer) => new Uint8Array(buffer)));

export const readUploadPayload = (request: Request) =>
  Effect.gen(function* () {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const formData = yield* Effect.tryPromise({
        try: () => request.formData(),
        catch: () => new Error("Request body must be valid multipart/form-data."),
      });
      const file = formData.get("file");
      if (!(file instanceof Blob)) {
        return yield* Effect.fail(new Error('Multipart upload must include a "file" field.'));
      }
      const rawName =
        "name" in file && typeof file.name === "string" && file.name.length > 0
          ? file.name
          : decodeAttachmentHeaderName(request.headers.get("x-attachment-name"));
      const mimeType = file.type || request.headers.get("x-attachment-mime-type") || "";
      const bytes = yield* readUploadBytes(() => file.arrayBuffer());
      return { name: rawName, mimeType, bytes };
    }

    const bytes = yield* readUploadBytes(() => request.arrayBuffer());
    return {
      name: decodeAttachmentHeaderName(request.headers.get("x-attachment-name")),
      mimeType: contentType,
      bytes,
    };
  });
