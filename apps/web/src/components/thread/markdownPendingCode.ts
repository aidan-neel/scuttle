const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/gm;

const isInsideFence = (text: string): boolean => {
  let open: string | null = null;

  for (const match of text.matchAll(FENCE_LINE)) {
    const marker = match[1] ?? "";
    if (open === null) open = marker;
    else if (marker[0] === open[0] && marker.length >= open.length && !(match[2] ?? "").trim()) {
      open = null;
    }
  }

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
export const closePendingCodeSpan = (text: string): string => {
  const blankLine = text.lastIndexOf("\n\n");
  const paragraph = blankLine === -1 ? text : text.slice(blankLine + 2);
  if (!paragraph.includes("`")) return text;
  if (new RegExp(FENCE_LINE.source, "m").test(paragraph) || isInsideFence(text)) return text;

  const opener = danglingOpener(paragraph);
  if (opener === null) return text;

  const openerAt = text.length - paragraph.length + opener.index;
  const after = text.slice(openerAt + opener.length);
  if (after.trim().length === 0) return text.slice(0, openerAt);
  return text + "`".repeat(opener.length);
};
