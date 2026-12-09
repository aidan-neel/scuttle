import {
  codeSpanEnd,
  createFenceScan,
  type FenceScan,
  lastProseParagraph,
} from "./markdownPendingCode.ts";

const MAX_LINK_TEXT = 200;
const TASK_BOX = /^[ xX]$/;

/** Where the destination opening at `from` closes, -1 while it is still arriving, or -2 when a line ends first. */
const destinationEnd = (text: string, from: number): number => {
  let depth = 0;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (char === "\n") return -2;
    else if (char === "(") depth += 1;
    else if (char === ")" && --depth === 0) return index + 1;
  }
  return -1;
};

const openerAt = (line: string, index: number): number =>
  line[index - 1] === "!" ? index - 1 : index;

/**
 * Where the paragraph's unfinished link or image starts, or -1 when it has none. A reply that is
 * still streaming also holds back a label that may yet get its destination; a `settled` one has
 * nothing more coming, so only a destination cut off mid-way counts.
 */
const pendingLinkStart = (paragraph: string, settled: boolean): number => {
  const openers: number[] = [];
  let index = 0;

  while (index < paragraph.length) {
    const char = paragraph[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "`") {
      const end = codeSpanEnd(paragraph, index);
      if (end === -1) break;
      index = end;
      continue;
    }
    if (char === "\n") openers.length = 0;
    if (char === "[") openers.push(openerAt(paragraph, index));
    if (char !== "]") {
      index += 1;
      continue;
    }

    const opener = openers.pop();
    const label = opener === undefined ? "" : paragraph.slice(opener, index).replace(/^!?\[/, "");
    if (!settled && opener !== undefined && index + 1 === paragraph.length) {
      return label.trim().length > 0 && !TASK_BOX.test(label) ? opener : -1;
    }
    if (opener === undefined || paragraph[index + 1] !== "(") {
      index += 1;
      continue;
    }

    const end = destinationEnd(paragraph, index + 1);
    if (end === -1) return opener;
    index = end === -2 ? index + 1 : end;
  }

  const first = openers[0];
  return !settled && first !== undefined && paragraph.length - first <= MAX_LINK_TEXT ? first : -1;
};

const trimPending = (text: string, scan: FenceScan, settled: boolean): string => {
  const paragraph = lastProseParagraph(text, scan, "[");
  if (paragraph === null) return text;

  const start = pendingLinkStart(paragraph, settled);
  return start === -1 ? text : text.slice(0, text.length - paragraph.length + start);
};

/**
 * Cuts a link or image at the end of a streaming reply that has not finished, such as
 * `[SCUT-4](scuttle-thread://ab` or a bare `[SCUT`, so a half-written link or chip never renders.
 * The reply shows it once it closes or once it is clearly not a link. Fenced and inline code are
 * left alone.
 */
export const trimPendingLink = (text: string, scan = createFenceScan()): string =>
  trimPending(text, scan, false);

/**
 * The same cut for a reply that stopped or failed. Plain brackets such as `[0, 5)` or `[1]` are
 * text there, so only a destination that never closed is dropped.
 */
export const trimSettledPendingLink = (text: string): string =>
  trimPending(text, createFenceScan(), true);
