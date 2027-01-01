import { resourceValue } from "@scuttle/client-runtime";
import type { Thread, ThreadAsk } from "@scuttle/contracts";
import type { ThreadAskId } from "@scuttle/shared/ids";
import { createContext, type ReactNode, use, useState } from "react";
import { useThreadAsks } from "../api.ts";
import { type CaptainTab, type CaptainTabsController, useCaptainTabs } from "../workspace/index.ts";
import { usePaneOpen } from "./paneOpenStore.ts";

export interface CaptainWorkbench {
  readonly thread: Thread;
  readonly tabs: CaptainTabsController;
  readonly paneOpen: boolean;
  readonly setPaneOpen: (open: boolean) => void;
  /** Opens the right pane on this tab. */
  readonly openTab: (tab: CaptainTab) => void;
  readonly asks: ReadonlyArray<ThreadAsk>;
  readonly pendingAsks: ReadonlyArray<ThreadAsk>;
  /** The question the dock shows, or null while it is collapsed. */
  readonly openAskId: ThreadAskId | null;
  readonly setOpenAskId: (askId: ThreadAskId | null) => void;
  /** The passage each side chat started from, by chat. */
  readonly quotes: ReadonlyMap<string, string>;
  readonly addQuote: (chatId: string, text: string) => void;
}

const WorkbenchContext = createContext<CaptainWorkbench | null>(null);

/** Null outside a thread page, where there is no pane or dock to open. */
export const useCaptainWorkbench = () => use(WorkbenchContext);

interface AskView {
  readonly threadId: string;
  readonly open: ThreadAskId | null;
  /** Questions that were pending at the last choice. Only newer ones open by themselves. */
  readonly known: ReadonlySet<ThreadAskId>;
}

const viewOf = (threadId: string): AskView => ({ threadId, open: null, known: new Set() });
const NO_ASKS: ReadonlyArray<ThreadAsk> = [];

export const askToShow = (
  pending: ReadonlyArray<ThreadAsk>,
  { open, known }: Pick<AskView, "open" | "known">,
): ThreadAskId | null => {
  if (open !== null && pending.some((ask) => ask.id === open)) return open;
  return pending.find((ask) => !known.has(ask.id))?.id ?? null;
};

export function CaptainWorkbenchProvider({
  thread,
  children,
}: {
  readonly thread: Thread;
  readonly children: ReactNode;
}) {
  const tabs = useCaptainTabs(thread.id);
  const pane = usePaneOpen(thread.id);
  const asks = resourceValue(useThreadAsks(thread.id)) ?? NO_ASKS;
  const pendingAsks = asks.filter((ask) => ask.status === "pending");
  const [stored, setView] = useState(() => viewOf(thread.id));
  const [quotes, setQuotes] = useState<ReadonlyMap<string, string>>(new Map());
  const view = stored.threadId === thread.id ? stored : viewOf(thread.id);

  return (
    <WorkbenchContext
      value={{
        thread,
        tabs,
        paneOpen: pane.open,
        setPaneOpen: pane.setOpen,
        openTab: (tab) => {
          tabs.dispatch({ type: "open", tab });
          pane.setOpen(true);
        },
        asks,
        pendingAsks,
        openAskId: askToShow(pendingAsks, view),
        setOpenAskId: (open) =>
          setView({
            threadId: thread.id,
            open,
            known: new Set(pendingAsks.map((ask) => ask.id)),
          }),
        quotes,
        addQuote: (chatId, text) => setQuotes((current) => new Map(current).set(chatId, text)),
      }}
    >
      {children}
    </WorkbenchContext>
  );
}
