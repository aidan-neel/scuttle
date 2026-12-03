import { marked, type Token, type Tokens } from "marked";

const isTable = (token: Token): token is Tokens.Table => token.type === "table";
const isList = (token: Token): token is Tokens.List => token.type === "list";

const blockText = (token: Token): string => {
  if (isTable(token)) {
    return [token.header, ...token.rows]
      .map((row) => row.map((cell) => inlineText(cell.tokens)).join(" · "))
      .join("; ");
  }
  if (isList(token)) return token.items.map(blockText).join("; ");
  if (token.type === "hr" || token.type === "br") return " ";
  if ("tokens" in token && token.tokens) return inlineText(token.tokens);
  return "text" in token && typeof token.text === "string" ? token.text : " ";
};

const inlineText = (tokens: ReadonlyArray<Token>): string => tokens.map(blockText).join("");

export const markdownToPlainText = (source: string): string => {
  const text = marked.lexer(source).map(blockText).join(" ");

  return text.replace(/\s+/g, " ").trim();
};
