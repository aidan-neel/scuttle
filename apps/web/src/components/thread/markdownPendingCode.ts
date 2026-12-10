const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/gm;

/** How far a stream's text has been scanned for fences: whole lines only, and the fence still open. */
export interface FenceScan {
  scanned: string;
  open: string | null;
}

export const createFenceScan = (): FenceScan => ({ scanned: "", open: null });

const afterFenceLine = (open: string | null, match: RegExpMatchArray): string | null => {
  const marker = match[1] ?? "";
  if (open === null) return marker;
  const closes = marker[0] === open[0] && marker.length >= open.length && !(match[2] ?? "").trim();
  return closes ? null : open;
};

/**
 * Whether `text` ends inside a fenced block. When `text` extends what `scan` saw, only the new
 * lines are read, so a streaming reply costs its tail instead of the whole message each tick.
 */
const isInsideFence = (text: string, scan: FenceScan): boolean => {
  if (!text.startsWith(scan.scanned)) {
    scan.scanned = "";
    scan.open = null;
  }
  const from = scan.scanned.length;
  const lineStart = text.lastIndexOf("\n") + 1;
  let open = scan.open;
  for (const match of text.slice(from).matchAll(FENCE_LINE)) {
    open = afterFenceLine(open, match);
    if (from + match.index < lineStart) scan.open = open;
  }
  scan.scanned = text.slice(0, lineStart);

  return open !== null;
};

const runEnd = (text: string, from: number): number => {
  let end = from;
  while (text[end] === "`") end += 1;
  return end;
};

const findClosingRun = (text: string, from: number, length: number): number => {
  let index = text.indexOf("`", from);
  while (index !== -1) {
    const end = runEnd(text, index);
    if (end - index === length) return index;
    index = text.indexOf("`", end);
  }
  return -1;
};

/** Where the code span opening at `index` ends, or -1 when its closing run has not arrived. */
export const codeSpanEnd = (text: string, index: number): number => {
  const length = runEnd(text, index) - index;
  const close = findClosingRun(text, index + length, length);
  return close === -1 ? -1 : close + length;
};

/**
 * The reply's last stretch of prose when it holds `marker` outside fenced code, or null. A fence
 * that closed inside the last paragraph ends the stretch before it, so prose on the line after a
 * closing fence counts and the fence's own lines never do.
 */
export const lastProseParagraph = (
  text: string,
  scan: FenceScan,
  marker: string,
): string | null => {
  const blankLine = text.lastIndexOf("\n\n");
  const paragraph = blankLine === -1 ? text : text.slice(blankLine + 2);
  if (!paragraph.includes(marker) || isInsideFence(text, scan)) return null;

  const lastFence = [...paragraph.matchAll(FENCE_LINE)].at(-1);
  const prose = lastFence ? paragraph.slice(lastFence.index + lastFence[0].length) : paragraph;

  return prose.includes(marker) ? prose : null;
};

const danglingOpener = (paragraph: string): { index: number; length: number } | null => {
  let index = 0;

  while (index < paragraph.length) {
    const char = paragraph[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char !== "`") {
      index += 1;
      continue;
    }

    const length = runEnd(paragraph, index) - index;
    const close = findClosingRun(paragraph, index + length, length);
    if (close === -1) return { index, length };
    index = close + length;
  }

  return null;
};

/**
 * While a reply streams, an inline code span whose closing backtick has not arrived yet reads as
 * raw backticks until it closes. Closing it ahead of time lets the pill grow word by word; an
 * opener with nothing after it yet is hidden. Fenced code and escaped backticks are left alone.
 */
export const closePendingCodeSpan = (text: string, scan = createFenceScan()): string => {
  const paragraph = lastProseParagraph(text, scan, "`");
  if (paragraph === null) return text;

  const opener = danglingOpener(paragraph);
  if (opener === null) return text;

  const openerAt = text.length - paragraph.length + opener.index;
  const after = text.slice(openerAt + opener.length);
  if (after.trim().length === 0) return text.slice(0, openerAt);
  return text + "`".repeat(opener.length);
};
