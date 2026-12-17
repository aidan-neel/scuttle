import type { Thread } from "@scuttle/contracts";
import { useState, useSyncExternalStore } from "react";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { Button } from "@/components/ui/Button.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useFleet } from "@/lib/fleet.tsx";

const idle = () => () => {};

export function RemoteThreadActions({ thread }: { thread: Thread }) {
  const { local, selfId } = useFleet();
  const [open, setOpen] = useState(false);
  const read = () =>
    local?.store.getState().threads.find((candidate) => candidate.remoteThreadId === thread.id);
  const pointer = useSyncExternalStore(local?.store.subscribe ?? idle, read, read);
  if (thread.environment || (!pointer && !selfId)) return null;
  const busy = thread.status.kind === "running" || thread.status.kind === "needs-input";
  return (
    <>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => setOpen(true)}>
        Move back to This machine
      </Button>
      <LazyMount when={open} onDismiss={() => setOpen(false)}>
        <LazyMoveEnvironmentDialog
          subject={{ kind: "thread", thread: pointer ?? thread }}
          mode={pointer ? "move" : "return"}
          open={open}
          onOpenChange={setOpen}
        />
      </LazyMount>
    </>
  );
}
