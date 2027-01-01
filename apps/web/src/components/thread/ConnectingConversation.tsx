import { Composer } from "@/components/home/Composer.tsx";
import { threadDraftKey } from "@/components/home/composerDrafts.ts";
import { threadComposerId } from "@/components/shell/composerIds.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { ComposerDock } from "@/components/thread/ComposerDock.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

export function ConnectingConversation({
  id,
  title,
  hostName,
}: {
  id: string;
  title: string | undefined;
  hostName: string;
}) {
  const modelSelection = useWorkspaceSelector((state) => state.defaultModelSelection);
  const providers = useWorkspaceSelector((state) => state.providers);

  return (
    <>
      <header className="desktop-drag flex h-11 shrink-0 items-center gap-2 border-b border-edge pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-2">
        <ExpandSidebarButton />
        <h1 className="truncate text-body font-medium text-fg">{title}</h1>
      </header>
      <p role="status" className="m-auto px-4 text-label text-fg-muted">
        Connecting to {hostName}…
      </p>
      <ComposerDock>
        <Composer
          id={threadComposerId(id)}
          draftKey={threadDraftKey(id)}
          disabled
          providers={providers}
          modelSelection={modelSelection}
          onModelSelectionChange={() => undefined}
          onSubmit={() => ({ kind: "failed" })}
        />
      </ComposerDock>
    </>
  );
}
