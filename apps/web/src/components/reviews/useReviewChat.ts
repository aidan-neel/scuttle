import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";
import { useReviewStore } from "./useReviews.ts";

export interface ReviewChatControl {
  readonly draft: string;
  readonly setDraft: (draft: string) => void;
  readonly rerun: boolean;
  readonly setRerun: (rerun: boolean) => void;
  /** The message on its way to the server, shown until the reply lands. */
  readonly sending: string | null;
  readonly error: string | null;
  readonly send: () => Promise<void>;
}

/** Lives above the chat tab, so a draft and a pending reply survive a look at another tab. */
export function useReviewChat(reviewId: string): ReviewChatControl {
  const store = useReviewStore();
  const [draft, setDraft] = useState("");
  const [rerun, setRerun] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    const message = draft.trim();
    if (message.length === 0 || sending !== null) return;
    setSending(message);
    setDraft("");
    setError(null);
    try {
      await store.sendChat(reviewId, { message, rerun });
      setRerun(false);
    } catch (cause) {
      setDraft((current) => (current.length === 0 ? message : current));
      setError(describeApiError(cause, "Message not sent."));
    }
    setSending(null);
  };

  return { draft, setDraft, rerun, setRerun, sending, error, send };
}
