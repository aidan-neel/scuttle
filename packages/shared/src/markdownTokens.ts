export interface MarkdownTokenNode {
  readonly type: string;
  readonly raw: string;
  readonly href?: string;
  readonly title?: string | null;
  readonly text?: string;
  readonly tokens?: ReadonlyArray<MarkdownTokenNode> | undefined;
  readonly items?: ReadonlyArray<MarkdownTokenNode>;
  readonly header?: ReadonlyArray<MarkdownTableCell>;
  readonly rows?: ReadonlyArray<ReadonlyArray<MarkdownTableCell>>;
}

interface MarkdownTableCell {
  readonly tokens: ReadonlyArray<MarkdownTokenNode>;
}

const OPAQUE_TYPES: ReadonlySet<string> = new Set(["image", "code", "codespan", "html"]);

/** Visits images and verbatim spans in document order, without entering an image's alt text. */
export const visitMarkdownImages = (
  tokens: ReadonlyArray<MarkdownTokenNode>,
  visit: (token: MarkdownTokenNode) => void,
): void => {
  for (const token of tokens) {
    if (OPAQUE_TYPES.has(token.type)) {
      visit(token);
      continue;
    }
    for (const cell of [...(token.header ?? []), ...(token.rows ?? []).flat()]) {
      visitMarkdownImages(cell.tokens, visit);
    }
    visitMarkdownImages(token.items ?? token.tokens ?? [], visit);
  }
};

/** An image's alt text with Markdown formatting and escapes removed. */
export const imageAltText = (token: MarkdownTokenNode): string => {
  const plain = (node: MarkdownTokenNode): string =>
    node.tokens !== undefined && node.tokens.length > 0
      ? node.tokens.map(plain).join("")
      : (node.text ?? "");
  return plain(token).replace(/\s+/g, " ").trim();
};

/** Builds image syntax whose alt text survives a Markdown round trip. */
export const formatMarkdownImage = (alt: string, url: string, title?: string | null): string => {
  const safeAlt = alt
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\[\]`*_<>&!~]/g, "\\$&");
  return `![${safeAlt}](${url}${title ? ` "${title.replace(/["\\]/g, "\\$&")}"` : ""})`;
};
