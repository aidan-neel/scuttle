import { type DiffLine, parsePatch } from "@/components/reviews/reviewDiff.ts";
import { splitHunks } from "@/components/supervision/diffHunks.ts";

export interface ParsedHunk {
  readonly id: string;
  readonly filePath: string;
  /** `@@ −12,3 +12,4` */
  readonly range: string;
  /** The declaration git found above the hunk, or an empty string. */
  readonly symbol: string;
  readonly lines: ReadonlyArray<DiffLine>;
  /** What the content hash covers. Line numbers and context stay out, so a rebase keeps it. */
  readonly hashInput: string;
}

const DECLARATION =
  /\b(?:function\*?|class|const|let|var|interface|type|enum|def|fn|func|struct|trait|impl|mod)\s+([\w$]+)/;

const symbolOf = (context: string): string => DECLARATION.exec(context)?.[1] ?? context.trim();

const hunkHashInput = (filePath: string, hunkLines: ReadonlyArray<string>): string =>
  JSON.stringify([
    filePath,
    hunkLines
      .map((line) => line.replace(/\r$/, ""))
      .filter((line) => line.startsWith("+") || line.startsWith("-")),
  ]);

/** The hunks of one file's unified patch, in order. */
export const parseHunks = (filePath: string, patch: string): ReadonlyArray<ParsedHunk> =>
  splitHunks(filePath, patch).map((hunk) => {
    const rows = parsePatch(hunk.patch);
    const lines = rows.flatMap((row) => (row.kind === "hunk" ? [] : [row]));
    const changes = lines.flatMap(({ kind, text }) =>
      kind === "context" ? [] : [`${kind === "add" ? "+" : "-"}${text}`],
    );
    return {
      id: hunk.id,
      filePath,
      range: hunk.range.replace(/ @@$/, "").replace("-", "−"),
      symbol: symbolOf(rows.find((row) => row.kind === "hunk")?.text ?? ""),
      lines,
      hashInput: hunkHashInput(filePath, changes),
    };
  });

/** Browsers offer `crypto.subtle` only over HTTPS and on localhost. */
export const hashHunkInput = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

/** The hash `hunkVerdictStore` keeps a verdict under. */
export const computeHunkContentHash = (
  filePath: string,
  hunkLines: ReadonlyArray<string>,
): Promise<string> => hashHunkInput(hunkHashInput(filePath, hunkLines));
