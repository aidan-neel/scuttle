import type { ThreadTurn } from "@scuttle/contracts";
import { useState } from "react";
import { lexMarkdown } from "./markdownLex.ts";
import { trimSettledPendingLink } from "./markdownPendingLink.ts";

function completedMessages(candidate: string) {
  if (!candidate) return "";
  // Only top-level blank lines separate messages. A code block can contain its own blank lines.
  const blocks = lexMarkdown(candidate);
  const boundary = blocks.findLastIndex((block) => block.type === "space");
  if (boundary < 0) return "";
  return blocks
    .slice(0, boundary)
    .map((block) => block.raw)
    .join("");
}

export function useDeliveredReply(turn: ThreadTurn) {
  const text = turn.assistantMessage;
  const approval = turn.approvals.find((item) => item.status === "pending");
  const step = turn.activities.findLast((item) => item.kind !== "thinking");
  const paused = approval !== undefined || step?.status === "running";
  const boundary = approval?.id ?? step?.id;
  const [sent, setSent] = useState(() => ({ boundary, text: paused ? text : "" }));
  const [delivered, setDelivered] = useState({ prefix: "", text: "" });

  if (turn.status !== "running") {
    return {
      content: turn.status === "completed" ? text : trimSettledPendingLink(text),
      typing: false,
    };
  }

  // A tool or approval can end a message before the provider sends a paragraph break.
  const changed = sent.boundary !== boundary;
  const confirmed = changed && paused ? text : text.startsWith(sent.text) ? sent.text : "";
  if (changed || confirmed !== sent.text) setSent({ boundary, text: confirmed });

  const normalized = text.replaceAll("\r\n", "\n");
  const end = normalized.lastIndexOf("\n\n");
  const prefix = end < 0 ? "" : normalized.slice(0, end + 2);
  // The prefix holds every message but the open one, so a chunk inside that last message leaves
  // the lexer and the split alone.
  const stale = delivered.prefix !== prefix;
  const completed = stale ? completedMessages(prefix) : delivered.text;
  if (stale) setDelivered({ prefix, text: completed });
  return {
    content: completed.length > confirmed.length ? completed : confirmed,
    typing: !paused,
  };
}
