import type { SpeechModelInfo } from "@scuttle/contracts";

const GB = 1024 ** 3;
const MB = 1024 ** 2;

export const formatModelSize = (bytes: number): string =>
  bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`;

export const downloadProgress = (model: SpeechModelInfo): number =>
  model.size > 0 ? Math.min(1, Math.max(0, (model.downloaded ?? 0) / model.size)) : 0;

let displayNames: Intl.DisplayNames | null | undefined;

export function languageName(code: string): string {
  if (code === "auto") return "Detect automatically";
  if (displayNames === undefined) {
    try {
      displayNames = new Intl.DisplayNames(undefined, { type: "language" });
    } catch {
      displayNames = null;
    }
  }
  return displayNames?.of(code) ?? code.toUpperCase();
}

export function summarizeLanguages(languages: ReadonlyArray<string>): string {
  if (languages.length === 0) return "";
  if (languages.length <= 2) return languages.map(languageName).join(", ");
  return `${languages.length} languages`;
}
