import { describeApiError } from "@scuttle/client-runtime";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { useEffect, useState } from "react";
import { useThreadDetail, useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useCaptainMutation } from "../api.ts";
import type {
  CaptainPaneId,
  CaptainTab,
  PaneLoad,
  SideChatMessage,
  SideChatProps,
} from "../workspace/index.ts";
import { tabId } from "../workspace/tabModel.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";

const NEW_CHAT = "new";

export const sideChatMessages = (
  turns: ReadonlyArray<ThreadTurn>,
): ReadonlyArray<SideChatMessage> =>
  turns.flatMap(({ id, userMessage, assistantMessage }): ReadonlyArray<SideChatMessage> => [
    ...(userMessage.trim() === ""
      ? []
      : [{ id: `${id}:you`, author: "you" as const, text: userMessage.trim() }]),
    ...(assistantMessage.trim() === ""
      ? []
      : [{ id: `${id}:captain`, author: "captain" as const, text: assistantMessage.trim() }]),
  ]);

const transcriptOf = (messages: ReadonlyArray<SideChatMessage>) =>
  messages
    .map(({ author, text }) => `${author === "you" ? "Me" : "Side chat"}: ${text}`)
    .join("\n\n");

interface ChatState {
  readonly drafts: ReadonlyMap<string, string>;
  readonly error: { readonly chat: string; readonly message: string } | null;
}

/** The side chat in one half of the pane, or null while that half shows another tab. */
export function useSideChat({
  thread,
  pane,
  tab,
  onSendToThread,
}: {
  readonly thread: Thread;
  readonly pane: CaptainPaneId;
  readonly tab: CaptainTab | null;
  readonly onSendToThread: (prompt: string) => Promise<void>;
}): SideChatProps | null {
  const open = tab?.kind === "side-chat" ? tab : null;
  const chatId = open?.chatId ?? null;
  const chat = chatId ?? NEW_CHAT;
  const workbench = useCaptainWorkbench();
  const mutate = useCaptainMutation();
  const { loadThreadDetail, refreshWorkspace, sendTurn } = useWorkspaceActions();
  const detail = useThreadDetail(chat);
  const syncEpoch = useWorkspaceSelector((state) => state.syncEpoch);
  const [{ drafts, error }, setState] = useState<ChatState>({ drafts: new Map(), error: null });
  const [failedId, setFailedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (chatId === null) return;
    let active = true;
    setFailedId(null);
    void loadThreadDetail(chatId).catch(() => {
      if (active) setFailedId(chatId);
    });
    return () => {
      active = false;
    };
  }, [chatId, syncEpoch, attempt, loadThreadDetail]);

  if (open === null) return null;

  const turns = chatId === null ? [] : detail?.turns;
  const messages: PaneLoad<ReadonlyArray<SideChatMessage>> =
    turns !== undefined
      ? { kind: "ready", value: sideChatMessages(turns) }
      : failedId === chatId
        ? { kind: "failed", onRetry: () => setAttempt((count) => count + 1) }
        : { kind: "loading" };

  const setDraft = (text: string) =>
    setState((state) => ({ ...state, drafts: new Map(state.drafts).set(chat, text) }));

  /** Clears the draft at once and puts it back if the request fails. */
  const deliver = async (text: string, work: () => Promise<unknown>) => {
    setState((state) => ({ drafts: new Map(state.drafts).set(chat, ""), error: null }));
    try {
      await work();
    } catch (cause) {
      const message = describeApiError(cause, "Couldn't send. Try again.");
      setState((state) => ({
        drafts: new Map(state.drafts).set(chat, state.drafts.get(chat) || text),
        error: { chat, message },
      }));
    }
  };

  const startChat = async (prompt: string) => {
    setStarting(true);
    try {
      const created = await mutate((api) => api.createSideChat(thread.id, { prompt }));
      await refreshWorkspace().catch(() => undefined);
      workbench?.tabs.dispatch({
        type: "replace",
        pane,
        id: tabId(open),
        tab: { kind: "side-chat", chatId: created.id },
      });
    } finally {
      setStarting(false);
    }
  };

  return {
    captainName: thread.captain?.name ?? "thread",
    quote: workbench?.quotes.get(chat) ?? null,
    messages,
    working: starting || (detail !== undefined && isThreadBusy(detail.thread.status)),
    draft: drafts.get(chat) ?? "",
    error: error?.chat === chat ? error.message : null,
    onDraftChange: setDraft,
    onSend: (text) => {
      if (starting) return;
      void deliver(text, () =>
        chatId === null
          ? startChat(text)
          : sendTurn(chatId, {
              prompt: text,
              modelSelection: (detail?.thread ?? thread).modelSelection,
            }),
      );
    },
    onSendToCaptain: (text) =>
      void deliver(text, () =>
        onSendToThread(text || transcriptOf(messages.kind === "ready" ? messages.value : [])),
      ),
  };
}
