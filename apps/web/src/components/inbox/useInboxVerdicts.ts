import { describeApiError } from "@scuttle/client-runtime";
import { use, useState } from "react";
import { useReviewStore } from "@/components/reviews/useReviews.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { hideItems, SNOOZE_MS, unhideItems } from "./hiddenItems.ts";
import type { InboxEntry, InboxItem } from "./inboxModel.ts";
import { InboxSourcesContext } from "./inboxSources.ts";
import { runVerdict, type VerdictRequest } from "./runVerdict.ts";

export interface HiddenNotice {
  readonly label: string;
  readonly items: ReadonlyArray<InboxItem>;
}

const settledKey = (item: InboxItem) => `${item.id}@${item.stamp}`;

const without = <T>(set: ReadonlySet<T>, value: T): ReadonlySet<T> =>
  new Set([...set].filter((entry) => entry !== value));

/**
 * Gives each verdict to every item in its row. An answered item leaves at once, ahead of the
 * event that confirms it, and a failed one stays with its error.
 */
export function useInboxVerdicts() {
  const actions = useWorkspaceActions();
  const reviews = useReviewStore();
  const sources = use(InboxSourcesContext);
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [notice, setNotice] = useState<HiddenNotice | null>(null);

  const give = async (entry: InboxEntry, request: VerdictRequest): Promise<boolean> => {
    if (busy.has(entry.id)) return false;
    setBusy((current) => new Set(current).add(entry.id));
    setErrors(({ [entry.id]: _cleared, ...rest }) => rest);
    setNotice(null);

    const deps = { actions, reviews, sources, platformApi: getPlatformApi };
    const results = await Promise.allSettled(
      entry.members.map((item) => runVerdict(item, request, deps)),
    );
    const done = entry.members.filter((_, index) => results[index]?.status === "fulfilled");
    const hidden = entry.members.filter((_, index) => {
      const result = results[index];
      return result?.status === "fulfilled" && result.value === "hidden";
    });
    const failure = results.find((result) => result.status === "rejected");

    if (hidden.length > 0) hideItems(hidden, null);
    if (hidden.length > 0 && request.kind === "reject") {
      setNotice({ label: "Hidden", items: hidden });
    }
    setSettled((current) => new Set([...current, ...done.map(settledKey)]));
    setBusy((current) => without(current, entry.id));
    if (failure !== undefined) {
      const text = describeApiError(failure.reason, "Could not send that.");
      setErrors((current) => ({ ...current, [entry.id]: text }));
    }
    return failure === undefined;
  };

  const snooze = (entry: InboxEntry) => {
    hideItems(entry.members, Date.now() + SNOOZE_MS);
    setNotice({ label: "Snoozed for an hour", items: entry.members });
  };

  const undo = () => {
    if (notice === null) return;
    const restored = new Set(notice.items.map(settledKey));
    unhideItems(notice.items);
    setSettled((current) => new Set([...current].filter((key) => !restored.has(key))));
    setNotice(null);
  };

  return {
    busy,
    errors,
    notice,
    isSettled: (item: InboxItem) => settled.has(settledKey(item)),
    give,
    snooze,
    undo,
  };
}

export type InboxVerdicts = ReturnType<typeof useInboxVerdicts>;
