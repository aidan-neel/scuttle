import type { ThreadTurn, TurnMessageVersion } from "@scuttle/contracts";
import { type KeyboardEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { useCaptainMutation } from "../api.ts";
import { MessageVersionBar } from "../steering/index.ts";
import { useMessageVersions, useRefreshMessageVersions } from "../workApi.ts";

export function LiveMessageVersions({
  turn,
  enabled,
  shown,
  onShow,
  onEdit,
}: {
  readonly turn: ThreadTurn;
  /** Holds the request back until someone points at the message. */
  readonly enabled: boolean;
  readonly shown: TurnMessageVersion | null;
  readonly onShow: (version: TurnMessageVersion) => void;
  readonly onEdit: () => void;
}) {
  const load = useMessageVersions(turn.id, enabled);
  return (
    <MessageVersionBar
      versions={load.kind === "ready" ? load.value : []}
      activeId={shown?.id ?? null}
      onSelect={onShow}
      onCopy={() =>
        void navigator.clipboard
          .writeText(shown?.content ?? turn.userMessage)
          .catch(() => undefined)
      }
      onEdit={onEdit}
      className="absolute top-full right-0"
    />
  );
}

export function MessageEditor({
  turn,
  initial,
  onSaved,
  onCancel,
}: {
  readonly turn: ThreadTurn;
  readonly initial: string;
  readonly onSaved: (version: TurnMessageVersion) => void;
  readonly onCancel: () => void;
}) {
  const mutate = useCaptainMutation();
  const refresh = useRefreshMessageVersions();
  const [text, setText] = useState(initial);
  const [state, setState] = useState<"editing" | "saving" | "failed">("editing");
  const ready = text.trim() !== "" && text !== initial && state !== "saving";

  const save = async () => {
    if (!ready) return;
    setState("saving");
    try {
      const version = await mutate((api) => api.createMessageVersion(turn.id, text));
      refresh(turn.id);
      onSaved(version);
    } catch {
      setState("failed");
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void save();
    }
  };

  return (
    <div className="flex w-[30rem] max-w-full flex-col gap-2 rounded-card bg-composer p-2">
      <textarea
        aria-label="Edit message"
        tabIndex={0}
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-80 min-h-16 w-full resize-none bg-transparent px-1.5 py-1 text-[0.9375rem] leading-[1.5] text-fg outline-none"
      />
      <div className="flex items-center justify-end gap-1.5">
        {state === "failed" && (
          <span role="alert" className="mr-auto pl-1.5 text-label text-danger">
            Couldn't save. Try again.
          </span>
        )}
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!ready} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  );
}
