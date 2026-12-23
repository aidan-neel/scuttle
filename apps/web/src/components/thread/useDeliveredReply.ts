import type { ThreadTurn } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { prefersSmooth } from "@/lib/motion.ts";
import { groupImageBlocks } from "./markdownImages.ts";
import { lexMarkdown } from "./markdownLex.ts";
import { groupMessageBlocks } from "./markdownMessages.ts";
import { trimSettledPendingLink } from "./markdownPendingLink.ts";

const pauseAfter = (characters: number) => Math.min(900, Math.max(350, characters * 5));

function messageEnds(source: string, complete: boolean) {
  const tokens = lexMarkdown(source);
  const boundary = complete
    ? tokens.length
    : tokens.findLastIndex((token) => token.type === "space");
  if (boundary < 0) return [];
  const blocks = tokens.slice(0, boundary);
  let length = 0;
  let lastEnd = 0;
  const previousEnds = blocks.map((block) => {
    const previous = lastEnd;
    length += block.raw.length;
    if (block.type !== "space") lastEnd = length;
    return previous;
  });
  const parts = groupImageBlocks(blocks);
  const breaks: number[] = [];
  for (const group of groupMessageBlocks(parts)) {
    const part = parts[group.index];
    // Galleries travel with the preceding message. Never split an inline image out of its paragraph.
    if (part?.kind !== "token" || part.token.type === "def") continue;
    const end = previousEnds[part.index];
    if (end !== undefined && end > (breaks.at(-1) ?? 0)) breaks.push(end);
  }
  breaks.push(complete ? source.length : length);
  return breaks;
}

export function transcriptText(turn: ThreadTurn) {
  const text = turn.assistantMessage;
  if (turn.status === "failed" && text.trim() === turn.error?.trim()) return "";
  return turn.status === "failed" || turn.status === "interrupted"
    ? trimSettledPendingLink(text)
    : text;
}

export function useDeliveredReply(turn: ThreadTurn, pendingSecret = false) {
  const running = turn.status === "running";
  const approval = turn.approvals.find((item) => item.status === "pending");
  // Thinking and tools are silent work, not writing, so they pause delivery and confirm the open paragraph.
  const working = turn.activities.some((item) => item.status === "running");
  const paused = running && (pendingSecret || approval !== undefined || working);
  const boundary = pendingSecret ? "secret" : (approval?.id ?? turn.activities.at(-1)?.id);
  const [cache, setCache] = useState({ source: "", running: true, ends: Array<number>() });
  const [sent, setSent] = useState(() => ({
    id: turn.id,
    live: running,
    boundary,
    content: paused ? turn.assistantMessage.replaceAll("\r\n", "\n") : "",
    delay: 0,
  }));
  const live = running || (sent.id === turn.id && sent.live && turn.status === "completed");
  const delay = live && !paused ? sent.delay : 0;
  // Start the gap when a bubble lands so a slow stream pays no extra delay.
  useEffect(() => {
    if (!delay) return;
    const timer = setTimeout(() => setSent((current) => ({ ...current, delay: 0 })), delay);
    return () => clearTimeout(timer);
  }, [delay, sent.content, sent.id]);

  if (!live) return { content: transcriptText(turn), typing: false };

  const text = turn.assistantMessage.replaceAll("\r\n", "\n");
  const same = turn.id === sent.id && text.startsWith(sent.content);
  const visible = same ? sent.content : "";
  const flush = paused && (!same || boundary !== sent.boundary);
  const split = text.lastIndexOf("\n\n");
  const source = !running ? text : split < 0 ? "" : text.slice(0, split + 2);
  const pace = !paused && (typeof window === "undefined" || prefersSmooth());
  let content = visible;
  let nextDelay = same && pace ? delay : 0;
  if (flush) {
    content = text;
  } else if (!nextDelay && source.length > visible.length) {
    const stale = cache.source !== source || cache.running !== running;
    const ends = stale ? messageEnds(source, !running) : cache.ends;
    if (stale) setCache({ source, running, ends });
    const end = pace ? ends.find((value) => value > visible.length) : ends.at(-1);
    if (end !== undefined && end > visible.length) {
      content = source.slice(0, end);
      if (pace) nextDelay = pauseAfter(end - visible.length);
    }
  }

  const pending = text.slice(content.length).trim().length > 0;
  const done = !running && !pending;
  if (
    done ||
    !same ||
    boundary !== sent.boundary ||
    content !== sent.content ||
    nextDelay !== sent.delay ||
    !sent.live
  ) {
    setSent({ id: turn.id, live: !done, boundary, content, delay: done ? 0 : nextDelay });
  }
  return { content, typing: !paused && pending };
}
