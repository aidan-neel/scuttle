import { codeSpanEnd, createFenceScan, lastProseParagraph } from "./markdownPendingCode.ts";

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

/** Where the paragraph's unfinished link or image starts, or -1 when it has none. */
const pendingLinkStart = (paragraph: string): number => {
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
    if (opener !== undefined && index + 1 === paragraph.length) {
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
  return first !== undefined && paragraph.length - first <= MAX_LINK_TEXT ? first : -1;
};

/**
 * Cuts a link or image at the end of a reply whose closing paren has not arrived, such as
 * `[SCUT-4](scuttle-thread://ab`, so a half-written link or chip never renders. A streaming
 * reply shows it once it closes; a stopped reply drops it. Fenced and inline code are left alone.
 */
export const trimPendingLink = (text: string, scan = createFenceScan()): string => {
  const paragraph = lastProseParagraph(text, scan, "[");
  if (paragraph === null) return text;

  const start = pendingLinkStart(paragraph);
  return start === -1 ? text : text.slice(0, text.length - paragraph.length + start);
};
