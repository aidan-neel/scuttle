const stripInline = (text: string): string =>
  text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`+([^`]+)`+/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\W)\*([^*]+)\*/g, "$1$2")
    .replace(/(^|\W)_([^_]+)_/g, "$1$2")
    .replace(/~~([^~]+)~~/g, "$1")
    .trim();

const TABLE_FENCE = /^\|[\s|:-]+\|$/;

/** A small markdown-to-text pass for one-line agent subtitles; full rendering lives in MarkdownView. */
export const markdownToPlainText = (source: string): string => {
  const parts: string[] = [];
  const listItems: string[] = [];
  const tableRows: string[] = [];
  const flushList = () => {
    if (listItems.length === 0) return;
    parts.push(listItems.join("; "));
    listItems.length = 0;
  };
  const flushTable = () => {
    if (tableRows.length === 0) return;
    parts.push(tableRows.join("; "));
    tableRows.length = 0;
  };
  let inCode = false;

  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```") || line.startsWith("~~~")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      if (line.length > 0) parts.push(line);
      continue;
    }
    if (line.length === 0) {
      flushList();
      flushTable();
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|")) {
      flushList();
      if (TABLE_FENCE.test(line)) continue;
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((cell) => stripInline(cell))
        .filter((cell) => cell.length > 0);
      if (cells.length > 0) tableRows.push(cells.join(" · "));
      continue;
    }
    flushTable();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading !== null) {
      flushList();
      if (heading[1]) parts.push(stripInline(heading[1]));
      continue;
    }
    const list = /^(?:[-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (list !== null) {
      if (list[1]) listItems.push(stripInline(list[1]));
      continue;
    }
    flushList();
    const quote = /^>\s?(.*)$/.exec(line);
    const text = stripInline(quote?.[1] ?? line);
    if (text.length > 0) parts.push(text);
  }
  flushList();
  flushTable();
  return parts.join(" ").replace(/\s+/g, " ").trim();
};
