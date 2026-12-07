import { Eye as EyeIcon, Unlink as UnlinkIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PrLink, PrWatch } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { useEffect, useState } from "react";
import { prNumberLabel } from "@/components/thread/entityLinks.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { type Feedback, FeedbackLine } from "./fields.tsx";
import { openExternalUrl } from "./gitApi.ts";

export function useThreadPrLinks(threadId: string | null) {
  const [links, setLinks] = useState<ReadonlyArray<PrLink>>([]);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (threadId === null) return;
    let active = true;
    void getPlatformApi()
      .then((api) => api.listPrLinks(threadId))
      .then((items) => {
        if (active) setLinks(items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [threadId, reloadKey]);

  usePlatformEvents((event) => {
    if (event.kind === "prWatch.updated" && event.watch.threadId === threadId) {
      setReloadKey((key) => key + 1);
    }
  });

  return { links, refresh: () => setReloadKey((key) => key + 1) };
}

export const unwatchedLinks = (
  links: ReadonlyArray<PrLink>,
  watches: ReadonlyArray<PrWatch>,
): ReadonlyArray<PrLink> =>
  links.filter(
    (link) =>
      !watches.some(
        (watch) =>
          watch.repo === link.repo && watch.number === link.number && watch.status === "watching",
      ),
  );

function LinkRow({
  threadId,
  link,
  onChanged,
}: {
  readonly threadId: ThreadId;
  readonly link: PrLink;
  readonly onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    setFeedback(null);
    try {
      await run();
      onChanged();
    } catch (cause) {
      setFeedback({ tone: "error", text: describeApiError(cause, "That didn't work. Try again.") });
    }
    setBusy(false);
  };

  const watch = () =>
    act(async () => {
      const api = await getPlatformApi();
      const created = await api.watchPr({ threadId, url: link.url, until: "checks" });
      void api.pollPrWatch(created.id).catch(() => undefined);
    });

  const unlink = () =>
    act(async () =>
      (await getPlatformApi()).unlinkPr({ threadId, repo: link.repo, number: link.number }),
    );

  return (
    <li className="space-y-1 rounded-row px-2 py-1 hover:bg-fg/[0.03]">
      <div className="flex min-w-0 items-center gap-1">
        <span aria-hidden className="size-2 shrink-0 rounded-full border border-fg-faint" />
        <button
          type="button"
          tabIndex={0}
          onClick={() => openExternalUrl(link.url)}
          className="ml-1 min-w-0 flex-1 cursor-pointer truncate rounded-chip text-left text-label text-fg outline-none hover:underline focus-visible:shadow-focus"
        >
          <span className="font-mono text-fg-muted">{prNumberLabel(link)}</span>{" "}
          {link.title || link.repo}
        </button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void watch()}>
          <Icon icon={EyeIcon} />
          Watch
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Unlink ${prNumberLabel(link)}`}
          disabled={busy}
          onClick={() => void unlink()}
          className="hover:text-danger"
        >
          <Icon icon={UnlinkIcon} />
        </Button>
      </div>
      <FeedbackLine feedback={feedback} />
    </li>
  );
}

export function PrLinkedList({
  threadId,
  links,
  onChanged,
}: {
  readonly threadId: ThreadId;
  readonly links: ReadonlyArray<PrLink>;
  readonly onChanged: () => void;
}) {
  if (links.length === 0) return null;

  return (
    <div className="space-y-0.5">
      <h4 className="px-1 pt-1 text-meta text-fg-muted">Linked, not watched</h4>
      <ul aria-label="Linked pull requests" className="space-y-0.5">
        {links.map((link) => (
          <LinkRow
            key={`${link.repo}#${link.number}`}
            threadId={threadId}
            link={link}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </div>
  );
}
