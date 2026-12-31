import { use } from "react";
import { usePullRequestList } from "@/components/pulls/usePullRequests.ts";
import { useReviews } from "@/components/reviews/useReviews.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { buildInbox } from "./buildInbox.ts";
import { isHidden, useHiddenItems } from "./hiddenItems.ts";
import type { InboxItem } from "./inboxModel.ts";
import { InboxSourcesContext } from "./inboxSources.ts";
import { usePendingAsks } from "./usePendingAsks.ts";

const PULLS_GLANCE_MS = 5 * 60_000;

/** Everything that waits on the reader, minus what they snoozed or hid. */
export function useInbox(): ReadonlyArray<InboxItem> {
  const threads = useWorkspaceSelector((s) => s.threads);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const issues = useWorkspaceSelector((s) => s.issues);
  const projects = useWorkspaceSelector((s) => s.projects);
  const pulls = usePullRequestList(projects, { glanceMs: PULLS_GLANCE_MS });
  const reviews = useReviews();
  const asks = usePendingAsks(threads);
  const sources = use(InboxSourcesContext);
  const hidden = useHiddenItems();
  const nowMs = useMinuteNow();

  return buildInbox({
    threads,
    links,
    issues,
    pulls: pulls.state.kind === "ready" ? pulls.state.entries : [],
    reviews: reviews.kind === "ready" ? reviews.value : [],
    asks,
    sources,
    nowMs,
  }).filter((item) => !isHidden(item, hidden, nowMs));
}
