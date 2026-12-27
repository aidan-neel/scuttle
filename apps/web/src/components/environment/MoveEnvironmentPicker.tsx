import type { Thread } from "@scuttle/contracts";
import { type ComponentProps, useState } from "react";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import { bindingLabel } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { EnvironmentPicker, type EnvironmentPickerNote } from "./EnvironmentPicker.tsx";
import { LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";
import type { LinkedEnvironments } from "./linkedEnvironments.ts";
import { inSentence, type LiveMoveSubject } from "./moveSubject.ts";
import { usePendingMove } from "./usePendingMove.ts";

type PickerLook = Omit<
  ComponentProps<typeof EnvironmentPicker>,
  "value" | "onValueChange" | "linked" | "disabled" | "note"
>;

function usePendingNote(thread: Thread): EnvironmentPickerNote | null {
  const machine = useLocalMachine();
  const { pending, stage, error, cancel } = usePendingMove(thread);
  if (pending === undefined || stage === null) return null;

  const to = inSentence(bindingLabel(machine, pending.to));
  const dismiss = { label: "Cancel move", onSelect: () => void cancel() };
  if (error !== null) {
    return { tone: "error", text: "Couldn’t cancel", detail: error, action: dismiss };
  }

  switch (stage) {
    case "queued":
      return {
        tone: "pending",
        text: "after this turn",
        detail: `Moves to ${to} when this turn ends.`,
        action: dismiss,
      };
    case "moving":
      return { tone: "pending", text: "Moving…", detail: `Moving to ${to}.`, action: dismiss };
    case "failed":
      return {
        tone: "error",
        text: "Couldn’t move",
        detail: pending.failure ?? `Couldn’t move to ${to}.`,
        action: { ...dismiss, label: "Dismiss" },
      };
  }
}

/** Shows where a conversation runs, and opens the move dialog when another machine is picked. */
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
  const { thread } = subject;
  const note = usePendingNote(thread);
  const workspace = useWorkspaceTarget();
  const { machines, selfId } = useFleet();
  const host =
    workspace.kind === "remote"
      ? machines.find((m) => m.environment.id === workspace.environmentId)?.environment
      : undefined;
  const binding = host ?? thread.environment ?? null;
  const pending = thread.pendingEnvironmentMove;
  const waitsFor = pending?.failure === undefined ? pending?.to : undefined;

  return (
    <>
      <EnvironmentPicker
        {...look}
        value={waitsFor === undefined ? binding : waitsFor?.id === selfId ? null : waitsFor}
        linked={linked}
        note={note}
        onValueChange={(next) => {
          if (next?.id === binding?.id) {
            note?.action.onSelect();
            return;
          }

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
