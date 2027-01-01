import type { Thread } from "@scuttle/contracts";
import { Cog, UserPlus } from "@mynaui/icons-react";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { crewOf } from "../sidebar/sidebarModel.ts";
import { useSidebarActions } from "../sidebar/useSidebarActions.ts";
import { CaptainFace, CrewMarks, PanelButton } from "../stream/index.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";
import { useOpenCaptainSettings } from "./openCaptainSettings.ts";

export function CaptainTitle({ thread }: { readonly thread: Thread }) {
  return (
    <>
      {thread.captain !== undefined && <CaptainFace avatar={thread.captain.avatar} size="header" />}
      <h1
        data-thread-title=""
        className="min-w-0 truncate text-[0.875rem] font-medium tracking-[-0.01em] text-fg"
      >
        {thread.captain?.name ?? thread.title}
      </h1>
    </>
  );
}

function CaptainButton({ thread }: { readonly thread: Thread }) {
  const openSettings = useOpenCaptainSettings();
  const { actions, failed } = useSidebarActions();

  if (thread.captain !== undefined) {
    return (
      <Button
        variant="ghost"
        size="icon"
        aria-label="Captain settings"
        onClick={() => openSettings(thread.id)}
        className="text-fg-muted"
      >
        <Icon icon={Cog} />
      </Button>
    );
  }
  // Crew already belong to a Captain, and another machine's threads are changed there.
  if (thread.captainThreadId !== undefined || thread.environment !== undefined) return null;
  return (
    <>
      {failed && (
        <span role="alert" className="text-label text-danger">
          Couldn't make Captain.
        </span>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Make Captain"
        onClick={() => void actions.promote(thread)}
        className="text-fg-muted"
      >
        <Icon icon={UserPlus} />
      </Button>
    </>
  );
}

/** The right end of a thread's header: its Crew, the Captain action, more actions, the pane. */
export function CaptainHeaderControls({
  thread,
  menu,
}: {
  readonly thread: Thread;
  readonly menu: ReactNode;
}) {
  const navigate = useNavigate();
  const threads = useWorkspaceSelector((state) => state.threads);
  const workbench = useCaptainWorkbench();
  const crew = crewOf(threads, thread.id).map(({ id, title }) => ({ threadId: id, name: title }));

  return (
    <>
      <CrewMarks crew={crew} onOpenCrew={(id) => void navigate(threadLocation(id))} />
      <CaptainButton thread={thread} />
      {menu}
      {workbench !== null && (
        <PanelButton
          paneOpen={workbench.paneOpen}
          onTogglePane={() => workbench.setPaneOpen(!workbench.paneOpen)}
        />
      )}
    </>
  );
}
