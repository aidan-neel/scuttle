export const SCUTTLE_BLOCK_BEGIN =
  "<!-- BEGIN scuttle-stack: managed by Scuttle. Edits inside this block are overwritten. -->";
export const SCUTTLE_BLOCK_END = "<!-- END scuttle-stack -->";

interface BlockMarkers {
  readonly name: string;
  readonly begin: RegExp;
  readonly end: RegExp;
}

const SCUTTLE_MARKERS: BlockMarkers = {
  name: "Scuttle",
  begin: /<!-- BEGIN scuttle-stack\b[^\n]*?-->/g,
  end: /<!-- END scuttle-stack -->/g,
};

const ASTACK_MARKERS: BlockMarkers = {
  name: "astack",
  begin: /<!-- BEGIN astack\b[^\n]*?-->/g,
  end: /<!-- END astack -->/g,
};

interface Range {
  readonly start: number;
  readonly end: number;
}

type BlockSearch =
  | { readonly kind: "none" }
  | { readonly kind: "found"; readonly range: Range }
  | { readonly kind: "damaged" };

const findBlock = (text: string, markers: BlockMarkers): BlockSearch => {
  const begins = [...text.matchAll(markers.begin)];
  const ends = [...text.matchAll(markers.end)];
  const [begin] = begins;
  const [end] = ends;
  if (begin === undefined && end === undefined) return { kind: "none" };
  if (begin === undefined || end === undefined) return { kind: "damaged" };
  if (begins.length > 1 || ends.length > 1 || end.index < begin.index) return { kind: "damaged" };

  return { kind: "found", range: { start: begin.index, end: end.index + end[0].length } };
};

const overlaps = (a: Range, b: Range): boolean => a.start < b.end && b.start < a.end;

export type ManagedFile =
  | { readonly kind: "ready"; readonly block: Range | null; readonly hasAstackBlock: boolean }
  | { readonly kind: "conflict"; readonly detail: string; readonly hasAstackBlock: boolean };

/** Finds Scuttle's block and refuses any file where writing it could touch someone else's text. */
export const parseManagedFile = (text: string): ManagedFile => {
  const scuttle = findBlock(text, SCUTTLE_MARKERS);
  const astack = findBlock(text, ASTACK_MARKERS);
  const hasAstackBlock = astack.kind !== "none";
  const damaged = [
    { search: scuttle, name: SCUTTLE_MARKERS.name },
    { search: astack, name: ASTACK_MARKERS.name },
  ].find(({ search }) => search.kind === "damaged");
  if (damaged !== undefined) {
    return {
      kind: "conflict",
      detail: `The ${damaged.name} block markers are incomplete or repeated.`,
      hasAstackBlock,
    };
  }

  const block = scuttle.kind === "found" ? scuttle.range : null;
  if (block !== null && astack.kind === "found" && overlaps(block, astack.range)) {
    return {
      kind: "conflict",
      detail: "The Scuttle and astack blocks overlap.",
      hasAstackBlock,
    };
  }
  return { kind: "ready", block, hasAstackBlock };
};

/** Text that holds block markers itself would make the file ambiguous to both tools. */
export const containsBlockMarkers = (content: string): boolean =>
  /<!-- (?:BEGIN|END) (?:scuttle-stack|astack)\b/.test(content);

const lineEnding = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");

const renderBlock = (content: string, eol: string): string =>
  [SCUTTLE_BLOCK_BEGIN, content, SCUTTLE_BLOCK_END].join("\n").replace(/\r?\n/g, eol);

const appendBlock = (text: string, block: string, eol: string): string => {
  if (text.length === 0) return `${block}${eol}`;
  const gap = text.endsWith("\n") ? eol : `${eol}${eol}`;
  return `${text}${gap}${block}${eol}`;
};

const withoutBlock = (text: string, range: Range, eol: string): string => {
  const before = text.slice(0, range.start);
  const after = text.slice(range.end);
  if (after !== "" && after !== eol) return `${before}${after}`;
  return before.endsWith(`${eol}${eol}`) ? before.slice(0, -eol.length) : before;
};

/** The file with Scuttle's block holding `content`, or without the block when `content` is empty. */
export const withManagedBlock = (text: string, block: Range | null, content: string): string => {
  const eol = lineEnding(text);
  if (content.length === 0) return block === null ? text : withoutBlock(text, block, eol);

  const rendered = renderBlock(content, eol);
  return block === null
    ? appendBlock(text, rendered, eol)
    : `${text.slice(0, block.start)}${rendered}${text.slice(block.end)}`;
};
