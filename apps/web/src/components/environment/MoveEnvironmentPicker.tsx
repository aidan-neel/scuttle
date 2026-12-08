import { type ComponentProps, useState } from "react";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { EnvironmentPicker } from "./EnvironmentPicker.tsx";
import { LOCAL_TARGET, type TargetKey } from "./EnvironmentTargetList.tsx";
import type { LinkedEnvironments } from "./linkedEnvironments.ts";
import type { MoveSubject } from "./MoveEnvironmentDialog.tsx";

type PickerLook = Omit<
  ComponentProps<typeof EnvironmentPicker>,
  "value" | "onValueChange" | "linked" | "disabled"
>;

/** Shows where a thread or bot runs. Picking another machine opens the move and handoff to it. */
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
  const binding = subject.thread.environment ?? null;
  const status = subject.thread.status.kind;

  return (
    <>
      <EnvironmentPicker
        {...look}
        value={binding}
        linked={linked}
        disabled={status === "running" || status === "needs-input"}
        onValueChange={(next) => {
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
