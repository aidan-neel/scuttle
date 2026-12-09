import { describeApiError } from "@scuttle/client-runtime";
import { environmentLabel, type Thread } from "@scuttle/contracts";
import { type ComponentProps, useState } from "react";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { getEnvironmentApi } from "./environmentClient.ts";
import { EnvironmentPicker, type EnvironmentPickerNote } from "./EnvironmentPicker.tsx";
import { LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";
import type { LinkedEnvironments } from "./linkedEnvironments.ts";
import type { MoveSubject } from "./MoveEnvironmentDialog.tsx";

type PickerLook = Omit<
  ComponentProps<typeof EnvironmentPicker>,
  "value" | "onValueChange" | "linked" | "disabled" | "note"
>;

const isBusy = (thread: Thread) =>
  thread.status.kind === "running" || thread.status.kind === "needs-input";

const pendingNote = (thread: Thread, error: string | null): EnvironmentPickerNote | null => {
  if (error !== null) return { tone: "error", text: "Couldn’t switch", detail: error };

  const pending = thread.pendingEnvironmentMove;
  if (pending === undefined) return null;

  const to = environmentLabel(pending.to);
  if (!isBusy(thread)) return { tone: "pending", text: "Moving…", detail: `Moving to ${to}.` };

  return {
    tone: "pending",
    text: "after this turn",
    detail: `Moves to ${to} when this turn ends. Pick ${environmentLabel(thread.environment)} to stay.`,
  };
};

/**
 * Shows where a thread or bot runs. Picking another machine opens the move and handoff to it, or
 * queues the move while a turn runs.
 */
export function MoveEnvironmentPicker({
  subject,
  linked,
  ...look
}: PickerLook & {
  readonly subject: MoveSubject;
  readonly linked: LinkedEnvironments;
}) {
  const [target, setTarget] = useState<TargetKey | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { thread } = subject;
  const binding = thread.environment ?? null;
  const pending = thread.pendingEnvironmentMove;

  const queue = async (next: Thread["environment"] | null) => {
    setError(null);
    try {
      const api = await getEnvironmentApi();
      await api.queueThreadMove(thread.id, { targetEnvironmentId: next?.id ?? null });
    } catch (cause) {
      setError(describeApiError(cause, "Couldn’t switch the machine for this conversation."));
    }
  };

  return (
    <>
      <EnvironmentPicker
        {...look}
        value={pending === undefined ? binding : pending.to}
        linked={linked}
        note={pendingNote(thread, error)}
        onValueChange={(next) => {
          if (isBusy(thread) || pending !== undefined) {
            void queue(next);
            return;
          }

          if (next?.id === binding?.id) return;
          setTarget(next === null ? LOCAL_TARGET : next.id);
          setOpen(true);
        }}
      />
      <LazyMount when={open} onDismiss={() => setOpen(false)}>
        <LazyMoveEnvironmentDialog
          subject={subject}
          open={open}
          onOpenChange={setOpen}
          initialTarget={target}
        />
      </LazyMount>
    </>
  );
}
