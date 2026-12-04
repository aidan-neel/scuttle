import { DESKTOP_SAVE_FILE_MAX_BYTES, type DesktopSavedFile } from "@scuttle/contracts";
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";

const FALLBACK_FILE_NAME = "download";
const MAX_FILE_NAME_BYTES = 200;
const MAX_COLLISION_SUFFIX = 999;
const UNSAFE_CHARACTERS = /[\p{Cc}<>:"|?*\u202a-\u202e\u2066-\u2069]/gu;
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const splitExtension = (name: string): { readonly stem: string; readonly extension: string } => {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || name.length - dot > 16) return { stem: name, extension: "" };

  return { stem: name.slice(0, dot), extension: name.slice(dot) };
};

const truncateToBytes = (text: string, maxBytes: number): string => {
  let result = "";
  for (const character of text) {
    if (Buffer.byteLength(result + character, "utf8") > maxBytes) break;
    result += character;
  }

  return result;
};

/** Reduces an untrusted name to one safe file name with no directory part. */
export const sanitizeDownloadFileName = (raw: string): string => {
  const base = raw.split(/[/\\]/).at(-1) ?? "";
  const cleaned = base
    .replace(UNSAFE_CHARACTERS, "_")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .normalize("NFC");
  if (cleaned.length === 0) return FALLBACK_FILE_NAME;

  const named = WINDOWS_RESERVED_NAME.test(cleaned) ? `_${cleaned}` : cleaned;
  if (Buffer.byteLength(named, "utf8") <= MAX_FILE_NAME_BYTES) return named;

  const { stem, extension } = splitExtension(named);
  const kept = truncateToBytes(stem, MAX_FILE_NAME_BYTES - Buffer.byteLength(extension, "utf8"));

  return `${kept.trimEnd() || FALLBACK_FILE_NAME}${extension}`;
};

const candidateName = (fileName: string, attempt: number): string => {
  if (attempt === 0) return fileName;

  const { stem, extension } = splitExtension(fileName);

  return `${stem} (${attempt})${extension}`;
};

const isAlreadyExists = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "EEXIST";

/** Writes bytes to a new file in `directory`, adding " (n)" to the name instead of overwriting. */
export const writeUniqueFile = async (input: {
  readonly directory: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
}): Promise<DesktopSavedFile> => {
  const directory = NodePath.resolve(input.directory);
  const fileName = sanitizeDownloadFileName(input.fileName);
  await NodeFS.mkdir(directory, { recursive: true });

  for (let attempt = 0; attempt <= MAX_COLLISION_SUFFIX; attempt++) {
    const name = candidateName(fileName, attempt);
    const path = NodePath.join(directory, name);
    if (NodePath.dirname(path) !== directory) {
      throw new Error(`Refused to save "${name}" outside ${directory}.`);
    }

    try {
      await NodeFS.writeFile(path, input.bytes, { flag: "wx" });
    } catch (error) {
      if (isAlreadyExists(error)) continue;
      throw error;
    }

    return { path, fileName: name };
  }

  throw new Error(
    `Could not save "${fileName}": ${directory} already has ${MAX_COLLISION_SUFFIX} copies. Remove some and try again.`,
  );
};

export const decodeSaveFileBase64 = (base64: string): Uint8Array => {
  if (base64.length % 4 !== 0 || !BASE64.test(base64)) {
    throw new Error("The file to save was not valid base64 data.");
  }

  const bytes = Buffer.from(base64, "base64");
  if (bytes.byteLength > DESKTOP_SAVE_FILE_MAX_BYTES) {
    throw new Error(
      `The file is larger than the ${DESKTOP_SAVE_FILE_MAX_BYTES / 1024 / 1024} MB the desktop app can save.`,
    );
  }

  return bytes;
};

export interface DesktopFileSaver {
  readonly save: (input: {
    readonly fileName: string;
    readonly base64: string;
  }) => Promise<DesktopSavedFile>;
}

export const createDesktopFileSaver = (options: {
  readonly directory: string;
}): DesktopFileSaver => ({
  save: async (input) =>
    writeUniqueFile({
      directory: options.directory,
      fileName: input.fileName,
      bytes: decodeSaveFileBase64(input.base64),
    }),
});
