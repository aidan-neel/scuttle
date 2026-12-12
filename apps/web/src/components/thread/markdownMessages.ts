import type { MarkdownPart } from "./markdownImages.ts";

type MessageGroup =
  | { readonly kind: "block"; readonly index: number }
  | { readonly kind: "bubble"; readonly index: number; readonly indices: number[] };

export const groupMessageBlocks = (parts: ReadonlyArray<MarkdownPart>) => {
  const groups: MessageGroup[] = [];
  let previousType = "";

  for (const [index, part] of parts.entries()) {
    const type = part.kind === "images" ? "images" : part.token.type;
    const previous = groups.at(-1);
    const continues = type === "list" || type === "blockquote" || previousType === "heading";
    previousType = type;

    if (type === "images" || type === "code" || type === "table" || type === "hr") {
      groups.push({ kind: "block", index });
    } else if (continues && previous?.kind === "bubble") {
      previous.indices.push(index);
    } else {
      groups.push({ kind: "bubble", index, indices: [index] });
    }
  }

  return groups;
};
