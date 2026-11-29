import { marked } from "marked";

// Passing options replaces marked's defaults, so GFM has to be restated.
export const lexMarkdown = (text: string, softWrapped = false) =>
  marked.lexer(text, { gfm: true, breaks: !softWrapped });
