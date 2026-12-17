import { describeApiError } from "@scuttle/client-runtime";
import { environmentLabel, type Thread } from "@scuttle/contracts";
import { type ComponentProps, useState } from "react";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { getEnvironmentApi, isMovingAfterTurn } from "./environmentClient.ts";
import { EnvironmentPicker, type EnvironmentPickerNote } from "./EnvironmentPicker.tsx";
import { LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";
import type { LinkedEnvironments } from "./linkedEnvironments.ts";
import type { LiveMoveSubject } from "./MoveEnvironmentDialog.tsx";

type PickerLook = Omit<
  ComponentProps<typeof EnvironmentPicker>,
  "value" | "onValueChange" | "linked" | "disabled" | "note"
>;

const pendingNote = (
  thread: Thread,
  binding: Thread["environment"] | null,
  error: string | null,
): EnvironmentPickerNote | null => {
  if (error !== null) return { tone: "error", text: "Couldn’t switch", detail: error };

  const pending = thread.pendingEnvironmentMove;
  if (pending === undefined) return null;

  const to = environmentLabel(pending.to);
  if (!isMovingAfterTurn(thread))
    return { tone: "pending", text: "Moving…", detail: `Moving to ${to}.` };

  return {
    tone: "pending",
    text: "after this turn",
    detail: `Moves to ${to} when this turn ends. Pick ${environmentLabel(binding)} to stay.`,
  };
};

export function MoveEnvironmentPicker({
  subject,
  linked,
  ...look
}: PickerLook & {
  readonly subject: LiveMoveSubject;
  readonly linked: LinkedEnvironments;
}) {
  const [target, setTarget] = useState<TargetKey | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { thread } = subject;
  const workspace = useWorkspaceTarget();
  const { machines, selfId } = useFleet();
  const host =
    workspace.kind === "remote"
      ? machines.find((m) => m.environment.id === workspace.environmentId)?.environment
      : undefined;
  const binding = host ?? thread.environment ?? null;
  const pending = thread.pendingEnvironmentMove;

  const cancelMove = async () => {
    setError(null);

    try {
      const api = await getEnvironmentApi(workspace);
      await api.queueThreadMove(thread.id, { targetEnvironmentId: thread.environment?.id ?? null });
    } catch (cause) {
      setError(describeApiError(cause, "Couldn’t switch the machine for this conversation."));
    }
  };

  return (
    <>
      <EnvironmentPicker
        {...look}
        value={pending === undefined ? binding : pending.to?.id === selfId ? null : pending.to}
        linked={linked}
        note={pendingNote(thread, binding, error)}
        onValueChange={(next) => {
          if (next?.id === binding?.id) {
            if (pending) void cancelMove();
            return;
          }

          setError(null);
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
