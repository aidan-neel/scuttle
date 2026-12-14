import { Globe as GlobeIcon } from "@mynaui/icons-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import type { MoveSubject } from "./MoveEnvironmentDialog.tsx";

/** Sits above the composer while a thread is bound to a machine this server can't run turns on. */
export function RemoteThreadNotice({ subject }: { readonly subject: MoveSubject }) {
  const [moveOpen, setMoveOpen] = useState(false);
  const environment = subject.thread.environment;
  if (environment === undefined) return null;

  return (
    <>
      <div
        role="status"
        data-remote-thread-notice=""
        className="flex items-center gap-2.5 rounded-control border border-edge bg-panel/80 py-1.5 pr-1.5 pl-3 text-label text-fg-secondary"
      >
        <Icon icon={GlobeIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
        <p className="min-w-0 flex-1 text-pretty">
          This {subject.kind === "bot" ? "Scuttlehead" : "thread"} runs on{" "}
          <span className="font-medium text-fg">{environment.name}</span>. Scuttle can’t start turns
          there from here yet, so move it back to keep working.
        </p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="shrink-0"
          onClick={() => setMoveOpen(true)}
        >
          Move back…
        </Button>
      </div>
      <LazyMount when={moveOpen} onDismiss={() => setMoveOpen(false)}>
        <LazyMoveEnvironmentDialog subject={subject} open={moveOpen} onOpenChange={setMoveOpen} />
      </LazyMount>
    </>
  );
}
