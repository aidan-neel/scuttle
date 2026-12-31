import { use } from "react";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { buildInbox } from "./buildInbox.ts";
import { isHidden, useHiddenItems } from "./hiddenItems.ts";
import { InboxSourcesContext } from "./inboxSources.ts";

const NO_ASKS = new Map<string, never>();

/** What waits on the reader, from workspace state alone, so the sidebar never asks a forge. */
export function useNeedsYouCount(): number {
  const threads = useWorkspaceSelector((s) => s.threads);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const issues = useWorkspaceSelector((s) => s.issues);
  const sources = use(InboxSourcesContext);
  const hidden = useHiddenItems();
  const nowMs = useMinuteNow();

  return buildInbox({
    threads,
    links,
    issues,
    pulls: [],
    reviews: [],
    asks: NO_ASKS,
    sources,
    nowMs,
  }).filter((item) => item.lane === "priority" && !isHidden(item, hidden, nowMs)).length;
}
