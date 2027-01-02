import type { PendingApproval, SteeringMessage } from "@scuttle/contracts";
import { groupImageBlocks } from "./markdownImages.ts";
import { lexMarkdown } from "./markdownLex.ts";
import { groupMessageBlocks } from "./markdownMessages.ts";

type ReplyRow =
  | { readonly kind: "text"; readonly start: number; readonly text: string }
  | { readonly kind: "steer"; readonly message: SteeringMessage }
  | { readonly kind: "question"; readonly approval: PendingApproval };

function replyBoundaries(text: string) {
  const ends = [0];
  let position = 0;

  for (const token of lexMarkdown(text)) {
    if (token.type === "paragraph") {
      for (const match of token.raw.matchAll(/\n/g)) ends.push(position + match.index + 1);
    }
    position += token.raw.length;
    ends.push(position);
  }

  return ends;
}

export function replyRows(
  delivered: string,
  original: string,
  questions: ReadonlyArray<PendingApproval>,
  steering: ReadonlyArray<SteeringMessage> = [],
) {
  const text = delivered.replaceAll("\r\n", "\n");
  const rows: ReplyRow[] = [];
  const ends = questions.length ? replyBoundaries(text) : [];
  let start = 0;
  const addText = (end: number) => {
    const part = text.slice(start, end);
    if (part.trim()) rows.push({ kind: "text", start, text: part });
    start = end;
  };

  const offsetInReply = (offset: number) =>
    Math.min(text.length, original.slice(0, offset).replaceAll("\r\n", "\n").length);
  const positioned = [
    ...questions.map((approval) => {
      const offset = approval.status === "resolved" ? approval.assistantMessageOffset : undefined;
      const target = offset === undefined ? text.length : offsetInReply(offset);
      return {
        target: ends.find((end) => end >= target) ?? text.length,
        at: approval.createdAt,
        row: { kind: "question" as const, approval },
      };
    }),
    ...steering.map((message) => ({
      target: offsetInReply(message.assistantMessageOffset),
      at: message.createdAt,
      row: { kind: "steer" as const, message },
    })),
  ];
  for (const { row, target } of positioned.sort(
    (a, b) => a.target - b.target || a.at.localeCompare(b.at),
  )) {
    addText(target);
    rows.push(row);
  }
  addText(text.length);

  return rows;
}

export const hasBubble = (row: ReplyRow) =>
  row.kind === "text" &&
  groupMessageBlocks(groupImageBlocks(lexMarkdown(row.text))).some(
    (group) => group.kind === "bubble",
  );
