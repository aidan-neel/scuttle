export interface DiffHunk {
  readonly id: string;
  readonly path: string;
  readonly header: string;
  /** The `@@` marker without the code git prints after it. */
  readonly range: string;
  readonly newStart: number;
  readonly newEnd: number;
  readonly additions: number;
  readonly deletions: number;
  /** The hunk alone, from its `@@` line down. */
  readonly patch: string;
}

const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/** Splits one file's unified patch into the hunks a reader can keep or reject. */
export const splitHunks = (path: string, patch: string): ReadonlyArray<DiffHunk> => {
  const groups: string[][] = [];
  for (const line of patch.replace(/\n$/, "").split("\n")) {
    if (HUNK_HEADER.test(line)) groups.push([line]);
    else groups.at(-1)?.push(line);
  }

  return groups.flatMap((lines) => {
    const header = lines[0] ?? "";
    const match = HUNK_HEADER.exec(header);
    if (match === null) return [];
    const newStart = Number(match[1]);
    const length = match[2] === undefined ? 1 : Number(match[2]);
    return [
      {
        id: `${path}:${header}`,
        path,
        header,
        range: match[0],
        newStart,
        newEnd: Math.max(newStart, newStart + length - 1),
        additions: lines.filter((line) => line.startsWith("+")).length,
        deletions: lines.filter((line) => line.startsWith("-")).length,
        patch: `${lines.join("\n")}\n`,
      },
    ];
  });
};

const longestFence = (text: string) =>
  Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));

const quoteHunk = ({ patch }: DiffHunk) => {
  const fence = "`".repeat(longestFence(patch) + 1);
  return `${fence}diff\n${patch}${fence}`;
};

const hunkPlace = ({ path, newStart, newEnd }: DiffHunk) =>
  `${path}, ${newStart === newEnd ? `line ${newStart}` : `lines ${newStart}-${newEnd}`}`;

/** The message that asks the agent to redo one hunk and nothing else. */
export const hunkRerollPrompt = (hunk: DiffHunk, comment: string): string =>
  [
    comment.trim(),
    `Change only this hunk in ${hunkPlace(hunk)}. Leave the rest of the diff as it is.`,
    quoteHunk(hunk),
  ].join("\n\n");

/** The message that takes a rejection back after the agent was asked to revert the hunk. */
export const hunkRestorePrompt = (hunk: DiffHunk): string =>
  [
    `Put this hunk in ${hunkPlace(hunk)} back as it was. Leave the rest of the diff as it is.`,
    quoteHunk(hunk),
  ].join("\n\n");

/** The message that asks the agent to take one hunk back out. */
export const hunkRejectPrompt = (hunk: DiffHunk): string =>
  [
    `Revert only this hunk in ${hunkPlace(hunk)}. Leave the rest of the diff as it is.`,
    quoteHunk(hunk),
  ].join("\n\n");
