import type { ReviewFinding } from "@scuttle/contracts";

export type DiffLineKind = "add" | "remove" | "context";

export type DiffRow =
  | { readonly kind: "hunk"; readonly text: string }
  | {
      readonly kind: DiffLineKind;
      readonly oldLine: number | null;
      readonly newLine: number | null;
      readonly text: string;
    };

export type DiffLine = Exclude<DiffRow, { readonly kind: "hunk" }>;

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/**
 * Rows of one file's unified patch. Lines are counted against each hunk header, so a removed line
 * that starts with `--` or an added one that starts with `++` is never mistaken for a file header.
 */
export const parsePatch = (patch: string): ReadonlyArray<DiffRow> => {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;

  for (const raw of patch.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (oldLeft <= 0 && newLeft <= 0) {
      const header = HUNK_HEADER.exec(line);
      if (header === null) continue;
      oldLine = Number(header[1]);
      oldLeft = Number(header[2] ?? 1);
      newLine = Number(header[3]);
      newLeft = Number(header[4] ?? 1);
      rows.push({ kind: "hunk", text: header[5] ?? "" });
      continue;
    }

    const text = line.slice(1);
    if (line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      rows.push({ kind: "add", oldLine: null, newLine, text });
      newLine += 1;
      newLeft -= 1;
    } else if (line.startsWith("-")) {
      rows.push({ kind: "remove", oldLine, newLine: null, text });
      oldLine += 1;
      oldLeft -= 1;
    } else {
      rows.push({ kind: "context", oldLine, newLine, text });
      oldLine += 1;
      newLine += 1;
      oldLeft -= 1;
      newLeft -= 1;
    }
  }

  return rows;
};

export const diffCode = (rows: ReadonlyArray<DiffRow>): string =>
  rows.flatMap((row) => (row.kind === "hunk" ? [] : [row.text])).join("\n");

const coversLine = (finding: ReviewFinding, line: number): boolean => {
  if (finding.startLine === undefined) return false;
  return line >= finding.startLine && line <= Math.max(finding.startLine, finding.endLine ?? 0);
};

export interface AnnotatedRow {
  readonly row: DiffRow;
  /** Findings whose range covers this line, most severe first. */
  readonly covering: ReadonlyArray<ReviewFinding>;
  /** Findings whose range ends on this line, shown right below it. */
  readonly anchored: ReadonlyArray<ReviewFinding>;
}

export interface AnnotatedDiff {
  readonly rows: ReadonlyArray<AnnotatedRow>;
  /** Findings on lines this patch does not show. */
  readonly outside: ReadonlyArray<ReviewFinding>;
}

export const annotateDiff = (
  rows: ReadonlyArray<DiffRow>,
  findings: ReadonlyArray<ReviewFinding>,
): AnnotatedDiff => {
  const anchorRow = new Map<ReviewFinding, number>();
  rows.forEach((row, index) => {
    if (row.kind === "hunk" || row.newLine === null) return;
    for (const finding of findings) {
      if (coversLine(finding, row.newLine)) anchorRow.set(finding, index);
    }
  });

  return {
    rows: rows.map((row, index) => ({
      row,
      covering:
        row.kind === "hunk" || row.newLine === null
          ? []
          : findings.filter((finding) => coversLine(finding, row.newLine ?? -1)),
      anchored: findings.filter((finding) => anchorRow.get(finding) === index),
    })),
    outside: findings.filter((finding) => !anchorRow.has(finding)),
  };
};

const FILE_NAMES: Readonly<Record<string, string>> = { dockerfile: "docker" };

export const pathLanguage = (path: string): string | undefined => {
  const name = path.split("/").at(-1)?.toLowerCase() ?? "";
  return FILE_NAMES[name] ?? (name.includes(".") ? name.split(".").at(-1) : undefined);
};

export const splitPath = (path: string): { readonly directory: string; readonly name: string } => {
  const cut = path.lastIndexOf("/") + 1;
  return { directory: path.slice(0, cut), name: path.slice(cut) };
};
