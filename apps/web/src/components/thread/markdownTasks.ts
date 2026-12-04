import type { Token, Tokens } from "marked";

export const withoutTaskCheckbox = (tokens: ReadonlyArray<Token>): ReadonlyArray<Token> => {
  const [first, ...rest] = tokens;
  if (first?.type === "checkbox") return rest;
  if (first?.type !== "paragraph") return tokens;

  const paragraph = first as Tokens.Paragraph;

  return paragraph.tokens[0]?.type === "checkbox"
    ? [{ ...paragraph, tokens: paragraph.tokens.slice(1) }, ...rest]
    : tokens;
};
