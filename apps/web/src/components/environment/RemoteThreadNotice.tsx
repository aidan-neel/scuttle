import { Globe as GlobeIcon } from "@mynaui/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { LazyMoveEnvironmentDialog } from "@/components/shell/lazyDialogs.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { isReachable, useFleet } from "@/lib/fleet.tsx";
import { threadDestination, threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { offlineLabel } from "./EnvironmentTargetList.tsx";
import type { MoveSubject, MoveMode } from "./MoveEnvironmentDialog.tsx";

export function RemoteThreadNotice({ subject }: { readonly subject: MoveSubject }) {
  const [mode, setMode] = useState<MoveMode | null>(null);
  const { thread } = subject;
  const navigate = useNavigate();
  const { machines, selfId } = useFleet();
  const target = useWorkspaceTarget();
  const environment = thread.environment;
  if (!environment) return null;

  if (target.kind === "remote") {
    if (!thread.remoteThreadId)
      return <p role="status">This thread is waiting to move to {environment.name}.</p>;
    const here = environment.id === selfId;
    const destination = threadLocation(thread.remoteThreadId, here ? undefined : environment.id);

    return (
      <Button size="sm" variant="primary" onClick={() => void navigate(destination)}>
        Open on {here ? "This machine" : environment.name}
      </Button>
    );
  }

  const machine = machines.find((entry) => entry.environment.id === environment.id);
  const offline = machine && !isReachable(machine);
  const outdated = offline && thread.remoteThreadId !== undefined;
  const name = environment.name;

  return (
    <>
      <div
        role="status"
        data-remote-thread-notice=""
        className="flex flex-wrap items-center gap-2 rounded-control border border-edge bg-panel/80 p-2 text-label text-fg-secondary"
      >
        <Icon icon={GlobeIcon} className="size-4 shrink-0 text-fg-muted" />
        <p className="min-w-0 flex-1 basis-40 wrap-anywhere">
          {offline
            ? `${name} · ${offlineLabel(machine.environment.lastSeenAt)}. Last saved “${thread.title}”.`
            : `This ${subject.kind === "bot" ? "agent" : "thread"} runs on ${name}.`}
        </p>
        {!thread.remoteThreadId ? (
          <Button
            size="sm"
            variant="primary"
            className="max-w-full"
            onClick={() => setMode("finish")}
          >
            <span className="truncate">Finish moving to {name}</span>
          </Button>
        ) : (
          !offline && (
            <Button
              size="sm"
              variant="primary"
              className="max-w-full"
              onClick={() => void navigate(threadDestination(thread))}
            >
              <span className="truncate">Open on {name}</span>
            </Button>
          )
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => setMode(outdated ? "discard" : "move")}
        >
          {outdated ? "Move back without latest work" : "Move back to This machine"}
        </Button>
      </div>
      <LazyMount when={mode !== null} onDismiss={() => setMode(null)}>
        <LazyMoveEnvironmentDialog
          subject={subject}
          mode={mode ?? "move"}
          open={mode !== null}
          onOpenChange={(open) => {
            if (!open) setMode(null);
          }}
        />
      </LazyMount>
    </>
  );
}
