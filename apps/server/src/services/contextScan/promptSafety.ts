const MARKUP_RE = /<(\/?)(scuttle_|rule[\s>])/gi;

/** Breaks any `<scuttle_*>` or `<rule>` tag in repository text so it cannot open or close a prompt block. */
export const escapeMarkup = (text: string): string =>
  text.replace(
    MARKUP_RE,
    (_match, slash: string, tail: string) => `<${slash ? "\\/" : "\\"}${tail}`,
  );

/** Collapses repository text to one escaped line of at most `max` characters. */
export const toSingleLine = (text: string, max: number): string => {
  const flat = escapeMarkup(text.replace(/\s+/g, " ").trim());
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
};

/** Makes repository text safe inside a double-quoted prompt attribute. */
export const toAttributeValue = (text: string, max: number): string =>
  toSingleLine(text, max).replace(/"/g, "'");

const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  '"': "&quot;",
  "<": "&lt;",
  ">": "&gt;",
  "\n": "&#10;",
  "\r": "&#13;",
};

/** XML-escapes text for a double-quoted tag attribute without altering any other character. */
export const escapeXmlAttribute = (text: string): string =>
  text.replace(/[&"<>\n\r]/g, (char) => ATTRIBUTE_ESCAPES[char]!);

const CLOSING_TAG_RE = /<\/(scuttle_)/gi;

/** Keeps exact text readable but stops it from closing a `<scuttle_*>` block. */
export const escapeClosingTags = (text: string): string => text.replace(CLOSING_TAG_RE, "<\\/$1");
