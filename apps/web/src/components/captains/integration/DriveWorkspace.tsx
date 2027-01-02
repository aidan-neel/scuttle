import { resourceValue } from "@scuttle/client-runtime";
import type { DriveScope } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useCaptainsList } from "../api.ts";
import { CaptainFace } from "../stream/CaptainFace.tsx";
import { DrivePane } from "../settings/index.ts";
import { useDiscardGuard } from "../settings/useDiscardGuard.tsx";
import type { DriveRef } from "../workApi.ts";
import { PaneFailed, PaneLoading } from "../workspace/PaneNotice.tsx";
import { useDrivePane } from "./useDrivePane.ts";

export const GLOBAL_DRIVE: DriveRef = { scope: "global", id: "" };

interface DriveChoice extends DriveRef {
  readonly value: string;
  readonly name: string;
  readonly path: string;
  readonly avatar: Parameters<typeof DrivePane>[0]["captain"]["avatar"];
}

const PRESET_AVATAR: DriveChoice["avatar"] = { kind: "preset", shape: "bean", color: "blue" };
const valueOf = (scope: DriveScope, id: string) => (scope === "global" ? scope : `${scope}:${id}`);

function useDriveChoices(): ReadonlyArray<DriveChoice> {
  const projects = useWorkspaceSelector((state) => state.projects);
  const captains = resourceValue(useCaptainsList()) ?? [];
  return [
    {
      ...GLOBAL_DRIVE,
      value: "global",
      name: "Global",
      path: "global",
      avatar: PRESET_AVATAR,
    },
    ...captains.map(({ threadId, captain }): DriveChoice => ({
      scope: "captain",
      id: threadId,
      value: valueOf("captain", threadId),
      name: captain.name,
      path: captain.drivePath,
      avatar: captain.avatar,
    })),
    ...projects.map(({ id, name }): DriveChoice => ({
      scope: "project",
      id,
      value: valueOf("project", id),
      name,
      path: `projects/${id}`,
      avatar: PRESET_AVATAR,
    })),
  ];
}

/** The full-page Drive: one picker for whose Drive, and the same file pane Captains have. */
export function DriveWorkspace({
  drive,
  initialPath = null,
  onDriveChange,
}: {
  readonly drive: DriveRef;
  readonly initialPath?: string | null;
  readonly onDriveChange: (drive: DriveRef) => void;
}) {
  const choices = useDriveChoices();
  const [dirty, setDirty] = useState(false);
  const { guard, dialog } = useDiscardGuard(dirty);
  const value = valueOf(drive.scope, drive.id);
  const choice = choices.find((candidate) => candidate.value === value);

  const header = (tools?: ReactNode) => (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className="desktop-drag flex h-12 border-b border-edge shrink-0 items-center gap-2.5 pr-2.5 pl-4.5 md:pr-[calc(0.625rem+var(--desktop-controls-inset))]"
    >
      <ExpandSidebarButton
        className="-mr-1"
        contentClassName="pr-1"
        buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
      />
      <h1 className="shrink-0 text-title font-semibold text-fg">Drive</h1>
      <Picker
        label="Drive"
        variant="field"
        value={value}
        placeholder="Choose a Drive"
        options={choices.map(({ value: option, scope, name, avatar }) => ({
          value: option,
          label: name,
          ...(scope === "captain" ? { icon: <CaptainFace avatar={avatar} size="header" /> } : {}),
        }))}
        onValueChange={(next) => {
          const picked = choices.find((candidate) => candidate.value === next);
          if (picked === undefined || next === value) return;
          guard(() => {
            setDirty(false);
            onDriveChange({ scope: picked.scope, id: picked.id });
          });
        }}
        className="min-w-0 max-w-56"
      />
      {tools ?? <span className="flex-1" />}
    </header>
  );

  return (
    <section
      aria-label="Drive"
      className="@container/pane flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <DriveFiles
        key={value}
        drive={drive}
        owner={{
          name: choice?.name ?? "Drive",
          avatar: choice?.avatar ?? PRESET_AVATAR,
          drivePath: choice?.path ?? value,
        }}
        initialPath={initialPath}
        header={header}
        onDirtyChange={setDirty}
      />
      {dialog}
    </section>
  );
}

function DriveFiles({
  drive,
  owner,
  initialPath,
  header,
  onDirtyChange,
}: {
  readonly drive: DriveRef;
  readonly owner: Parameters<typeof DrivePane>[0]["captain"];
  readonly initialPath: string | null;
  readonly header: (tools?: ReactNode) => ReactNode;
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const load = useDrivePane(drive, initialPath);
  if (load.kind === "ready") {
    return (
      <DrivePane
        {...load.value}
        captain={owner}
        renderHeader={header}
        onDirtyChange={onDirtyChange}
      />
    );
  }
  return (
    <>
      {header()}
      {load.kind === "failed" ? (
        <PaneFailed onRetry={load.onRetry} className="flex-1" />
      ) : (
        <PaneLoading className="flex-1" />
      )}
    </>
  );
}
